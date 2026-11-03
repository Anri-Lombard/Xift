(() => {
  const DEFAULT_SETTINGS = { enabled: true, strictness: 'balanced', mode: 'collapse' };
  const SVG = 'http://www.w3.org/2000/svg';
  const MAX_VECTORS = 3000;
  // Refitting can take a few hundred ms with a long history, which would stall
  // the animation if it ran on the click.
  const TRAIN_AFTER_MS = 800;
  const KEPT_NOTE_MS = 1500;

  let settings = DEFAULT_SETTINGS;
  let model;
  let stats = { day: '', seen: 0, hidden: 0 };
  // Embeddings seen since the last save, added to the model's feed average then.
  let seenSum = [];
  let seenCount = 0;

  // Verdicts stick for the session. Rescoring a post already on screen would
  // make the feed jump under the reader after every click.
  const verdicts = new Map();
  const vectors = new Map();
  const counted = new Set();
  const revealed = new Set();
  const rendered = new WeakMap();
  const running = new WeakMap();

  function today() {
    return new Date().toLocaleDateString('en-CA');
  }

  function saveStatsLater() {
    clearTimeout(saveStatsLater.timer);
    saveStatsLater.timer = setTimeout(() => {
      // Reloading the extension orphans this script in tabs already open.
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

  function verdictFor(post) {
    if (verdicts.has(post.id)) return verdicts.get(post.id);
    const verdict = post.ad ? { score: 1, reasons: ['ad'] } : Xift.judge(model, post, vectors.get(post.id));
    // Until the embedding arrives this is a first guess from the writing signals.
    if (post.ad || !post.text || vectors.has(post.id)) {
      verdicts.set(post.id, verdict);
      count(post.id, hides(verdict));
    }
    return verdict;
  }

  // A failed embedding is stored as null so the post settles on its signals alone.
  async function embed(posts) {
    if (!chrome.runtime?.id) return;
    const reply = await chrome.runtime.sendMessage({ type: 'embed', texts: posts.map((p) => p.text) }).catch(() => null);
    posts.forEach((post, i) => {
      const vector = reply?.vectors?.[i] || null;
      vectors.set(post.id, vector);
      if (!vector) return;
      seenSum = seenSum.length ? seenSum.map((x, k) => x + vector[k]) : [...vector];
      seenCount += 1;
    });
    for (const id of vectors.keys()) {
      if (vectors.size <= MAX_VECTORS) break;
      vectors.delete(id);
    }
  }

  async function refine(batch) {
    await embed(batch.map(([, post]) => post));
    for (const [article, post] of batch) {
      if (rendered.get(article) !== post.id || running.has(article) || !settings.enabled) continue;
      const shown = !article.hasAttribute('data-xift-hidden');
      if (hides(verdictFor(post)) === shown) render(article, post);
    }
  }

  function button(text, onClick, className = '') {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.textContent = text;
    el.addEventListener('click', (event) => {
      // Posts sit inside a link-like container that navigates on any click.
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
    article.closest('li')?.removeAttribute('data-xift-gone');
  }

  // Trains on the stored copy and saves at once, so another X tab's clicks aren't
  // overwritten. The queue keeps this tab's own clicks from racing each other.
  let trainQueue = Promise.resolve();
  async function label(post, isSlop, kind) {
    if (post.text && !vectors.has(post.id)) await embed([post]);
    setTimeout(() => {
      trainQueue = trainQueue.then(async () => {
        if (!chrome.runtime?.id) return;
        const saved = await chrome.storage.local.get('model');
        model = Xift.migrateModel(saved.model);
        Xift.addSeen(model, seenSum, seenCount);
        seenSum = [];
        seenCount = 0;
        Xift.train(model, post, vectors.get(post.id) || null, isSlop, Xift.LABEL_WEIGHTS[kind]);
        await chrome.storage.local.set({ model });
      });
    }, TRAIN_AFTER_MS);
  }

  function hideNow(article) {
    article.setAttribute('data-xift-hidden', '');
    if (settings.mode === 'remove') article.closest('li')?.setAttribute('data-xift-gone', '');
    running.delete(article);
  }

  function render(article, post, how = {}) {
    const wasHidden = article.hasAttribute('data-xift-hidden');
    clearMarks(article);
    if (!settings.enabled) return;
    const verdict = verdictFor(post);

    if (!hides(verdict)) {
      addSlopButton(article, post);
      if (how.kept) {
        const row = addRow(article, 'Kept. Xift will learn from that.', []);
        setTimeout(() => row.isConnected && Xift.closeRow(row), KEPT_NOTE_MS);
        if (wasHidden) {
          running.set(article, Xift.siftIn(article, row, () => running.delete(article)));
        }
      }
      if (how.keyboard) article.querySelector(':scope > .xift-mark')?.focus({ preventScroll: true });
      return;
    }

    const reasons = verdict.reasons.join(', ') || 'your settings';
    const keep = button('Not slop', (keyboard) => markKeep(article, post, keyboard), 'xift-keep');

    if (revealed.has(post.id)) {
      const again = button('Sift it', (keyboard) => {
        revealed.delete(post.id);
        render(article, post, { falling: true, keyboard });
      });
      addRow(article, `Sifted: ${reasons}`, [again, keep]);
      if (how.peeking) running.set(article, Xift.peek(article, () => running.delete(article)));
      if (how.keyboard) again.focus({ preventScroll: true });
      return;
    }

    const peek = button('Peek', (keyboard) => {
      revealed.add(post.id);
      render(article, post, { peeking: true, keyboard });
    });
    const row =
      settings.mode === 'remove'
        ? null
        : addRow(article, how.mine ? 'Sifted by you' : `Sifted: ${reasons}`, [peek, keep], how.falling);
    const focusPeek = () => how.keyboard && peek.focus({ preventScroll: true });
    if (how.falling) {
      running.set(article, Xift.siftOut(article, row, () => hideNow(article), focusPeek));
    } else {
      hideNow(article);
      focusPeek();
    }
  }

  function markKeep(article, post, keyboard) {
    label(post, false, 'keep');
    verdicts.set(post.id, { score: 0, reasons: [] });
    revealed.delete(post.id);
    render(article, post, { kept: true, keyboard });
  }

  function markSlop(article, post, pill, keyboard) {
    label(post, true, 'slop');
    verdicts.set(post.id, { score: 1, reasons: [] });
    revealed.delete(post.id);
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
    const el = button('', (keyboard) => markSlop(article, post, el, keyboard), 'xift-mark');
    const word = document.createElement('span');
    word.textContent = 'Slop';
    el.append(sieveGlyph(), word);
    el.title = 'Hide this and show fewer like it';
    article.append(el);
  }

  // X sets colours and fonts on inner elements, so controls can't simply inherit.
  function matchTheme(article) {
    const style = getComputedStyle(article.querySelector('div[dir="auto"]') || article);
    const root = document.documentElement.style;
    root.setProperty('--xift-ink', style.color);
    root.setProperty('--xift-font', style.fontFamily);
    root.setProperty('--xift-bg', getComputedStyle(document.body).backgroundColor);
  }

  function renderFeed(everything) {
    if (!Xift.isFeed()) return;
    const fresh = [];
    const articles = Xift.topLevelPosts();
    if (articles.length) matchTheme(articles[0]);
    for (const article of articles) {
      const post = Xift.parsePost(article);
      if (!post || (!everything && rendered.get(article) === post.id)) continue;
      rendered.set(article, post.id);
      render(article, post);
      if (settings.enabled && post.text && !post.ad && !vectors.has(post.id)) fresh.push([article, post]);
    }
    if (fresh.length) refine(fresh);
  }

  const scan = () => renderFeed(false);
  const rerender = () => renderFeed(true);

  function scheduleScan() {
    if (scheduleScan.pending) return;
    scheduleScan.pending = true;
    requestAnimationFrame(() => {
      scheduleScan.pending = false;
      scan();
    });
  }

  // Bookmarking is a deliberate keep. A like counts for less, since people also
  // like posts to be polite or to agree. This only reads the click.
  document.addEventListener(
    'click',
    (event) => {
      const action = event.target.closest?.(
        '[data-engagement-action="like"], [data-engagement-action="bookmark"]'
      );
      const article = action?.closest('article');
      if (!article || !settings.enabled || action.querySelector('[aria-pressed="true"]')) return;
      const post = Xift.parsePost(article);
      if (post) label(post, false, action.dataset.engagementAction);
    },
    true
  );

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings) {
      settings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };
      rerender();
    }
    // Another X tab may have trained or counted. Adopting its copy stops this
    // tab's next save from overwriting that work.
    if (changes.model) model = changes.model.newValue || Xift.newModel();
    if (changes.stats) stats = changes.stats.newValue;
    if (changes.reset) {
      verdicts.clear();
      rerender();
    }
  });

  chrome.storage.local.get(['settings', 'model', 'stats'], (saved) => {
    settings = { ...DEFAULT_SETTINGS, ...saved.settings };
    model = Xift.migrateModel(saved.model);
    if (saved.stats) stats = saved.stats;
    new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });
    scan();
  });
})();
