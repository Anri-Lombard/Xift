(() => {
  const DEFAULT_SETTINGS = { enabled: true, strictness: 'balanced', mode: 'collapse', scope: 'home' };
  const SVG = 'http://www.w3.org/2000/svg';
  const MAX_VECTORS = 3000;
  // Refitting can take ~100 ms at 1,500 examples, so run after the animation starts.
  const TRAIN_AFTER_MS = 800;
  const KEPT_NOTE_MS = 1500;
  const SCAN_AFTER_MS = 120;
  const RETRY_EMBED_MS = 250;
  const MENU_TTL_MS = 15000;
  const MENU_SCROLL_PX = 120;
  const MAX_FALLING = 3;
  const NG_DIM = 2048;

  let settings = DEFAULT_SETTINGS;
  let model;
  let stats = { day: '', seen: 0, hidden: 0 };
  // Unlabeled feed averages accumulated since the last flush.
  let seenSum = [];
  let seenNgSum = null;
  let seenCount = 0;
  // Pending clicks and mutes held here so pagehide/visibilitychange can flush them.
  const unsaved = [];

  // Verdicts stick for the session so the feed doesn't jump under the reader after a click.
  const verdicts = new Map();
  const vectors = new Map();
  const counted = new Set();
  const revealed = new Set();
  const rendered = new WeakMap();
  const running = new WeakMap();

  const status = document.createElement('div');
  status.className = 'xift-status';
  status.setAttribute('role', 'status');

  function today() {
    return new Date().toLocaleDateString('en-CA');
  }

  function saveStatsLater() {
    clearTimeout(saveStatsLater.timer);
    saveStatsLater.timer = setTimeout(() => {
      if (chrome.runtime?.id) chrome.storage.local.set({ stats });
    }, 500);
  }

  function count(id, hidden) {
    if (counted.has(id)) return;
    counted.add(id);
    if (stats.day !== today()) stats = { day: today(), seen: 0, hidden: 0 };
    stats.seen += 1;
    if (hidden) stats.hidden += 1;
    saveStatsLater();
  }

  const hides = (verdict) => verdict.score >= Xift.THRESHOLDS[settings.strictness];

  function noteFor(post, verdict, how) {
    const who = post.handle ? `@${post.handle}` : '';
    if (verdict.muted) return who ? `Muted ${who}` : 'Muted author';
    if (how.mine || verdict.mine) return who ? `Sifted by you · ${who}` : 'Sifted by you';
    const reasons = verdict.reasons.join(', ') || 'your settings';
    return who ? `Sifted ${who}: ${reasons}` : `Sifted: ${reasons}`;
  }

  // Wait for the embedding before hiding so signal-only guesses don't flicker posts on load.
  function verdictFor(post) {
    if (verdicts.has(post.id)) return verdicts.get(post.id);
    if (post.ad) {
      const verdict = { score: 1, reasons: ['ad'] };
      verdicts.set(post.id, verdict);
      count(post.id, true);
      return verdict;
    }
    const text = Xift.scoringText(post);
    if (text && !vectors.has(post.id)) return { score: 0, reasons: [] };
    const verdict = Xift.judge(model, post, vectors.get(post.id) || null);
    verdicts.set(post.id, verdict);
    count(post.id, hides(verdict));
    return verdict;
  }

  // Service workers wake quickly, but retry once if a message lands during shutdown.
  async function embed(posts) {
    if (!chrome.runtime?.id || !posts.length) return;
    const texts = posts.map((p) => Xift.scoringText(p));
    const ask = () => chrome.runtime.sendMessage({ type: 'embed', texts }).catch(() => null);
    let reply = await ask();
    if (!reply?.vectors) {
      await new Promise((done) => setTimeout(done, RETRY_EMBED_MS));
      if (chrome.runtime?.id) reply = await ask();
    }
    posts.forEach((post, i) => {
      const vector = reply?.vectors?.[i] || null;
      vectors.set(post.id, vector);
      if (!vector) return;
      seenSum = seenSum.length === vector.length ? seenSum.map((x, k) => x + vector[k]) : [...vector];
      const ng = Xift.extractNg(texts[i]);
      if (ng.idxs.length) {
        seenNgSum ??= new Float32Array(NG_DIM);
        for (let k = 0; k < ng.idxs.length; k++) seenNgSum[ng.idxs[k]] += ng.vals[k];
      }
      seenCount += 1;
    });
    for (const id of vectors.keys()) {
      if (vectors.size <= MAX_VECTORS) break;
      vectors.delete(id);
    }
  }

  async function refine(batch) {
    await embed(batch.map(([, post]) => post));
    let falling = 0;
    for (const [article, post] of batch) {
      if (rendered.get(article) !== post.id || running.has(article) || !settings.enabled) continue;
      if (!hides(verdictFor(post)) || article.hasAttribute('data-xift-hidden') || revealed.has(post.id)) continue;
      const box = article.getBoundingClientRect();
      const onScreen = box.bottom > 0 && box.top < innerHeight;
      render(article, post, { falling: onScreen && falling++ < MAX_FALLING, keyboard: article.contains(document.activeElement) });
    }
  }

  function button(text, onClick, { className = '', tip = '', label: ariaLabel = '' } = {}) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.textContent = text;
    if (tip) el.title = tip;
    if (ariaLabel) el.setAttribute('aria-label', ariaLabel);
    el.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      // A keyboard click has detail 0, and its button is about to be removed.
      const keyboard = event.detail === 0;
      if (!keyboard && el.closest('[data-xift-fresh]')) return;
      onClick(keyboard);
    });
    return el;
  }

  function clearMarks(article) {
    running.get(article)?.();
    running.delete(article);
    article.parentElement?.querySelector(':scope > .xift-row')?.remove();
    article.querySelector(':scope > .xift-mark')?.remove();
    article.removeAttribute('data-xift-hidden');
    article.removeAttribute('data-xift-post');
    Xift.postContainer(article)?.removeAttribute('data-xift-gone');
  }

  function flushSeenInto(target) {
    if (!seenCount) return false;
    Xift.addSeen(target, seenSum, seenCount, seenNgSum);
    seenSum = [];
    seenNgSum = null;
    seenCount = 0;
    return true;
  }

  function applyUnsaved(target) {
    const hadSeen = flushSeenInto(target);
    const pending = unsaved.splice(0);
    for (const item of pending) {
      if (item.type === 'mute') Xift.muteAuthor(target, item.handle);
      else if (item.type === 'unmute') Xift.unmuteAuthor(target, item.handle);
      else Xift.train(target, item.post, item.vector, item.isSlop, Xift.LABEL_WEIGHTS[item.kind], Xift.SEEDS, { mine: item.kind === 'slop' });
    }
    return hadSeen || pending.length > 0;
  }

  // Cross-tab lock prevents two open X tabs from overwriting each other's training.
  function savePending(includeSeenOnly = false) {
    if (!chrome.runtime?.id) return;
    if (!unsaved.length && (!includeSeenOnly || !seenCount)) return;
    const run = async () => {
      if (!chrome.runtime?.id) return;
      if (!unsaved.length && (!includeSeenOnly || !seenCount)) return;
      const saved = await chrome.storage.local.get('model');
      model = Xift.migrateModel(saved.model);
      if (applyUnsaved(model)) await chrome.storage.local.set({ model });
    };
    if (navigator.locks?.request) navigator.locks.request('xift-train', run);
    else run();
  }

  async function label(post, isSlop, kind) {
    if (Xift.scoringText(post) && !vectors.has(post.id)) await embed([post]);
    unsaved.push({ type: 'label', post, vector: vectors.get(post.id) || null, isSlop, kind });
    setTimeout(() => savePending(false), TRAIN_AFTER_MS);
  }

  function muteHandle(handle) {
    const clean = (handle || '').replace(/^@+/, '').toLowerCase();
    if (!clean) return;
    Xift.muteAuthor(model, clean);
    unsaved.push({ type: 'mute', handle: clean });
    savePending(false);
    // Re-score visible posts so other tweets from this author hide at once.
    verdicts.clear();
    status.textContent = `Muted @${clean}`;
    rerender();
  }

  function hideNow(article) {
    article.setAttribute('data-xift-hidden', '');
    if (settings.mode === 'remove') Xift.postContainer(article)?.setAttribute('data-xift-gone', '');
    running.delete(article);
  }

  function render(article, post, how = {}) {
    const wasHidden = article.hasAttribute('data-xift-hidden');
    clearMarks(article);
    if (!settings.enabled) return;
    article.setAttribute('data-xift-post', '');
    const verdict = verdictFor(post);

    if (!hides(verdict)) {
      addSlopButton(article, post);
      if (how.kept) {
        const row = addRow(article, 'Kept. Xift will learn from that.', []);
        setTimeout(() => row.isConnected && Xift.closeRow(row), KEPT_NOTE_MS);
        if (wasHidden) running.set(article, Xift.siftIn(article, row, () => running.delete(article)));
      }
      if (how.keyboard) article.querySelector(':scope > .xift-mark')?.focus({ preventScroll: true });
      return;
    }

    const noteText = noteFor(post, verdict, how);
    const keep = button('Not slop', (keyboard) => markKeep(article, post, keyboard), {
      className: 'xift-keep',
      tip: 'Bring this back and show more like it',
      label: `Not slop: ${post.handle || 'post'}`,
    });

    if (revealed.has(post.id)) {
      const again = button('Sift it', (keyboard) => {
        revealed.delete(post.id);
        render(article, post, { falling: true, keyboard });
      }, { tip: 'Hide this post again', label: `Hide again: ${post.handle || 'post'}` });
      addRow(article, noteText, [again, keep]);
      if (how.peeking) running.set(article, Xift.peek(article, () => running.delete(article)));
      if (how.keyboard) again.focus({ preventScroll: true });
      return;
    }

    const peek = button('Peek', (keyboard) => {
      revealed.add(post.id);
      render(article, post, { peeking: true, keyboard });
    }, { tip: 'Show this post without teaching anything', label: `Peek at: ${post.handle || 'post'}` });

    const actions = [peek, keep];
    if ((how.mine || verdict.mine) && post.handle && !verdict.muted && !(model.mutedAuthors || []).includes(post.handle)) {
      actions.unshift(
        button(`Mute @${post.handle}`, () => muteHandle(post.handle), {
          className: 'xift-mute',
          tip: `Always hide posts from @${post.handle}`,
          label: `Mute @${post.handle}`,
        })
      );
    }

    const row = settings.mode === 'remove' ? null : addRow(article, noteText, actions, how.falling);
    const focusPeek = () => how.keyboard && peek.focus({ preventScroll: true });
    if (how.falling) {
      running.set(article, Xift.siftOut(article, row, () => hideNow(article), focusPeek));
    } else {
      hideNow(article);
      if (row) Xift.holdClicks(row);
      focusPeek();
    }
  }

  function markKeep(article, post, keyboard) {
    if (post.handle && (model.mutedAuthors || []).includes(post.handle)) {
      Xift.unmuteAuthor(model, post.handle);
      unsaved.push({ type: 'unmute', handle: post.handle });
    }
    label(post, false, 'keep');
    verdicts.set(post.id, { score: 0, reasons: [] });
    revealed.delete(post.id);
    status.textContent = `Kept post${post.handle ? ` by @${post.handle}` : ''}`;
    render(article, post, { kept: true, keyboard });
  }

  function markSlop(article, post, pill, keyboard) {
    label(post, true, 'slop');
    verdicts.set(post.id, { score: 1, reasons: [], mine: true });
    revealed.delete(post.id);
    status.textContent = `Hidden post${post.handle ? ` by @${post.handle}` : ''}`;
    Xift.shedPill(pill);
    render(article, post, { falling: true, mine: true, keyboard });
  }

  function addRow(article, text, buttons, waiting = false) {
    const row = document.createElement('div');
    row.className = 'xift-row';
    row.hidden = waiting;
    const dot = document.createElement('span');
    dot.className = waiting ? 'xift-dot xift-dot-waiting' : 'xift-dot';
    const note = document.createElement('span');
    note.className = 'xift-note';
    note.textContent = text;
    note.title = text;
    row.append(dot, note, ...buttons);
    row.addEventListener('click', (event) => event.stopPropagation());
    article.before(row);
    return row;
  }

  // The logo's x with its dissolving leg, small enough to sit in the button.
  function sieveGlyph() {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M3.5 3.5 12.5 12.5', 'M12.5 3.5 9.6 6.4']) {
      const leg = document.createElementNS(SVG, 'path');
      leg.setAttribute('class', 'xift-leg');
      leg.setAttribute('d', d);
      svg.append(leg);
    }
    for (const [cx, cy, r] of [[6.9, 9.1, 1.2], [4.9, 11.1, 1.2], [2.8, 13.2, 1.6]]) {
      const speck = document.createElementNS(SVG, 'circle');
      speck.setAttribute('class', 'xift-speck');
      speck.setAttribute('cx', cx);
      speck.setAttribute('cy', cy);
      speck.setAttribute('r', r);
      svg.append(speck);
    }
    return svg;
  }

  function addSlopButton(article, post) {
    const el = button('', (keyboard) => markSlop(article, post, el, keyboard), {
      className: 'xift-mark',
      tip: 'Hide this and show fewer like it',
      label: `Mark as slop${post.handle ? `: @${post.handle}` : ''}`,
    });
    const word = document.createElement('span');
    word.textContent = 'Slop';
    el.append(sieveGlyph(), word);
    article.append(el);
  }

  // X sets colours and fonts on inner elements, so controls can't simply inherit.
  function matchTheme(article) {
    const style = getComputedStyle(article.querySelector('[data-testid="tweetText"], div[dir="auto"]') || article);
    const root = document.documentElement.style;
    root.setProperty('--xift-ink', style.color);
    root.setProperty('--xift-font', style.fontFamily);
    root.setProperty('--xift-bg', getComputedStyle(document.body).backgroundColor);
  }

  // Settings changed off-feed still have to reach feed posts on SPA return.
  let stale = false;
  let lastPath = location.pathname;

  function renderFeed(everything) {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      everything = true;
    }
    if (!Xift.isFeed(settings.scope)) {
      document.querySelectorAll('article[data-xift-post]').forEach((article) => {
        clearMarks(article);
        rendered.delete(article);
      });
      stale = stale || everything;
      return;
    }
    const articles = Xift.topLevelPosts(document, settings.scope);
    if (!articles.length) {
      stale = stale || everything;
      return;
    }
    const all = everything || stale;
    stale = false;
    matchTheme(articles[0]);
    const fresh = [];
    for (const article of articles) {
      const post = Xift.parsePost(article);
      if (!post) {
        if (rendered.has(article)) {
          clearMarks(article);
          rendered.delete(article);
        }
        continue;
      }
      if (!all && rendered.get(article) === post.id) continue;
      rendered.set(article, post.id);
      render(article, post);
      if (settings.enabled && !post.ad && Xift.scoringText(post) && !vectors.has(post.id)) fresh.push([article, post]);
    }
    if (fresh.length) refine(fresh);
  }

  const observer = new MutationObserver(() => scheduleScan());
  const themeObserver = new MutationObserver(() => {
    const first = document.querySelector('article[data-xift-post]');
    if (first) matchTheme(first);
  });

  // Reloading the extension orphans this script, so take its marks off the page and stop.
  function retire() {
    observer.disconnect();
    themeObserver.disconnect();
    settings = { ...settings, enabled: false };
    document.querySelectorAll('article[data-xift-post]').forEach(clearMarks);
    status.remove();
  }

  function scan() {
    if (chrome.runtime?.id) renderFeed(false);
    else retire();
  }

  function rerender() {
    if (chrome.runtime?.id) renderFeed(true);
    else retire();
  }

  function scheduleScan() {
    if (scheduleScan.pending) return;
    scheduleScan.pending = true;
    setTimeout(() => {
      scheduleScan.pending = false;
      scan();
    }, SCAN_AFTER_MS);
  }

  // Dual-UI passive Like/Bookmark capture plus safe detached-portal More menu capture.
  let pendingMenu = null;

  function armMenu(target) {
    if (!settings.enabled || !Xift.isFeed(settings.scope)) return;
    const opener = target?.closest?.('button[aria-label="More"], [data-testid="caret"]');
    const article = opener?.closest?.('article');
    if (!article) return;
    if (!Xift.topLevelPosts(document, settings.scope).includes(article)) return;
    const post = Xift.parsePost(article);
    if (post && !post.ad) pendingMenu = { post, scrollY, at: Date.now() };
  }

  document.addEventListener('pointerdown', (event) => armMenu(event.target), true);
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') pendingMenu = null;
      else if (event.key === 'Enter' || event.key === ' ') armMenu(event.target);
    },
    true
  );
  addEventListener(
    'scroll',
    () => {
      if (pendingMenu && Math.abs(scrollY - pendingMenu.scrollY) > MENU_SCROLL_PX) pendingMenu = null;
    },
    { passive: true }
  );

  // Bookmarking is a deliberate keep; a like counts for less. This only reads clicks.
  document.addEventListener(
    'click',
    (event) => {
      if (!settings.enabled) return;

      const action = event.target.closest?.(
        '[data-engagement-action="like"], [data-engagement-action="bookmark"], [data-testid="like"], [data-testid="bookmark"]'
      );
      if (action) {
        const article = action.closest('article');
        const already = action.matches('[aria-pressed="true"]') || action.querySelector('[aria-pressed="true"]');
        if (article && !already) {
          const post = Xift.parsePost(article);
          const kind = action.dataset.engagementAction || action.dataset.testid;
          if (post && !post.ad && (kind === 'like' || kind === 'bookmark')) label(post, false, kind);
        }
        pendingMenu = null;
        return;
      }

      if (!pendingMenu) return;
      if (Date.now() - pendingMenu.at > MENU_TTL_MS) {
        pendingMenu = null;
        return;
      }
      if (event.target.closest?.('button[aria-label="More"], [data-testid="caret"]')) return;

      const item = event.target.closest?.('[role="menuitem"]');
      const menu = item?.closest?.('[role="menu"], [data-testid="Dropdown"]');
      if (item && menu) {
        const text = item.textContent.trim();
        const low = text.toLowerCase();
        if (/not interested/i.test(text)) {
          label(pendingMenu.post, true, 'notInterested');
        } else if (/^(mute|block)\b/i.test(text) && pendingMenu.post.handle && low.includes(`@${pendingMenu.post.handle}`)) {
          muteHandle(pendingMenu.post.handle);
        }
      }
      pendingMenu = null;
    },
    true
  );

  // Flush pending clicks AND unlabeled feed averages before the tab sleeps or closes.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') savePending(true);
  });
  addEventListener('pagehide', () => {
    if (!chrome.runtime?.id || (!unsaved.length && !seenCount)) return;
    if (applyUnsaved(model)) chrome.storage.local.set({ model });
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings) settings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };
    if (changes.model) model = Xift.migrateModel(changes.model.newValue);
    if (changes.stats) stats = changes.stats.newValue;
    if (changes.reset || changes.rulesUpdated) verdicts.clear();
    if (changes.settings || changes.reset || changes.rulesUpdated) rerender();
  });

  chrome.storage.local.get(['settings', 'model', 'stats'], (saved) => {
    settings = { ...DEFAULT_SETTINGS, ...saved.settings };
    model = Xift.migrateModel(saved.model);
    if (saved.stats) stats = saved.stats;
    document.documentElement.append(status);
    observer.observe(document.body, { childList: true, subtree: true });
    themeObserver.observe(document.body, { attributes: true, attributeFilter: ['style', 'class'] });
    scan();
  });
})();
