globalThis.Xift = globalThis.Xift || {};

// X ships two DOM variants (new XDS/Tailwind without test ids and legacy
// React-Native-Web with data-testid) and no public client API, so parsing hangs
// off semantic markup while isolating nested quote tweets from the outer post.
(() => {
  const QUOTE_SELECTOR = 'article, [data-testid="quoteTweet"], [aria-label="Embedded post"]';
  const PLACEHOLDER_ALT = /^(image|embedded video|gif|video|media|avatar|profile photo)$/i;
  const DOMAIN_LINE = /^(?:from\s+)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;
  const COUNT_MULT = { k: 1e3, m: 1e6, b: 1e9 };

  function fnv1aHex(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function isHomePath(pathname) {
    return /^\/home\/?$/.test(pathname || '');
  }

  function statusRoute(pathname) {
    const match = (pathname || '').match(/^\/([^/]+)\/status\/(\d+)(?:\/|$)/);
    return match ? { handle: match[1].toLowerCase(), id: match[2] } : null;
  }

  function isInside(el, container) {
    return Boolean(el && container && (el === container || container.contains(el)));
  }

  function findQuote(article) {
    return article.querySelector(QUOTE_SELECTOR);
  }

  function ownAll(article, selector, quote) {
    return [...article.querySelectorAll(selector)].filter((el) => !isInside(el, quote));
  }

  function own(article, selector, quote) {
    for (const el of article.querySelectorAll(selector)) {
      if (!isInside(el, quote)) return el;
    }
    return null;
  }

  // X renders emojis as <img alt="🚨"> inside text containers, which .textContent drops.
  function textWithEmoji(node) {
    if (!node) return '';
    const clone = node.cloneNode(true);
    clone.querySelectorAll('button').forEach((b) => b.remove());
    const doc = node.ownerDocument || document;
    clone.querySelectorAll('img[alt]').forEach((img) => {
      img.replaceWith(doc.createTextNode(img.getAttribute('alt') || ''));
    });
    return clone.textContent.trim();
  }

  function parseCounts(label) {
    const counts = { likes: 0, bookmarks: 0 };
    for (const [, raw, suffix, name] of (label || '').matchAll(/([\d,.]+)\s*([kmb])?\s+([a-z]+)/gi)) {
      const key = name.toLowerCase().replace(/s?$/, 's');
      if (!(key in counts)) continue;
      const mult = suffix ? COUNT_MULT[suffix.toLowerCase()] || 1 : 1;
      const num = suffix ? Number(raw.replace(/,/g, '')) * mult : Number(raw.replace(/[,.]/g, ''));
      if (Number.isFinite(num)) counts[key] = Math.round(num);
    }
    return counts;
  }

  function parseStatusLink(article, quote) {
    for (const link of ownAll(article, 'a[href*="/status/"]', quote)) {
      const href = link.getAttribute('href') || '';
      const match = href.match(/(?:^|https?:\/\/[^/]+)\/([^/]+)\/status\/(\d+)/);
      if (match) return { handle: match[1], id: match[2] };
    }
    return null;
  }

  function parseHandle(article, quote, status) {
    if (status?.handle) return status.handle.toLowerCase();
    const avatar = own(article, 'a[href^="/"] img[alt^="@"]', quote);
    if (avatar) return (avatar.getAttribute('alt') || '').slice(1).toLowerCase();
    const userLink = own(article, '[data-testid="User-Name"] a[href^="/"]', quote);
    if (userLink) return (userLink.getAttribute('href') || '').slice(1).split('/')[0].toLowerCase();
    return '';
  }

  function findCard(article, quote, body) {
    const legacy = own(article, '[data-testid="card.wrapper"]', quote);
    if (legacy) return legacy;
    for (const link of ownAll(article, 'a[href^="http"][target="_blank"]', quote)) {
      if (isInside(link, body)) continue;
      const href = link.getAttribute('href') || '';
      if (/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i.test(href)) continue;
      return link;
    }
    return null;
  }

  function extractCard(card) {
    if (!card) return { cardDomain: '', cardTitle: '' };
    let cardDomain = '';
    const titleParts = [];
    const seen = new Set();
    const leaves = [...card.querySelectorAll('span, div, p, h1, h2, h3')].filter((el) => !el.children.length);
    const texts = leaves.length ? leaves.map((el) => el.textContent.trim()) : [card.textContent.trim()];

    for (const raw of texts) {
      if (!raw || seen.has(raw)) continue;
      seen.add(raw);
      const domMatch = raw.match(DOMAIN_LINE);
      if (domMatch && !cardDomain) {
        cardDomain = domMatch[1].toLowerCase();
        continue;
      }
      if (raw.length >= 6 && raw.toLowerCase() !== cardDomain && !/^from\s+/i.test(raw)) {
        titleParts.push(raw);
      }
    }

    if (!cardDomain) {
      const anchor = card.matches?.('a[href]') ? card : card.querySelector('a[href]');
      const href = anchor?.getAttribute('href') || '';
      try {
        const host = new URL(href).hostname.replace(/^www\./i, '').toLowerCase();
        if (host && !/^(t\.co|x\.com|twitter\.com|pic\.twitter\.com)$/.test(host)) cardDomain = host;
      } catch {
        // Ignore malformed or relative URLs.
      }
    }

    return { cardDomain, cardTitle: titleParts.join(' - ').slice(0, 200) };
  }

  function findBody(article, quote, card) {
    const legacy = own(article, '[data-testid="tweetText"]', quote);
    if (legacy) return legacy;
    for (const el of ownAll(article, 'div[dir="auto"]', quote)) {
      if (isInside(el, card)) continue;
      if (el.closest?.('[data-testid="socialContext"], [data-testid="User-Name"]')) continue;
      return el;
    }
    return null;
  }

  function extractQuotedText(quote) {
    if (!quote) return '';
    const qBody =
      quote.querySelector('[data-testid="tweetText"]') ||
      [...quote.querySelectorAll('div[dir="auto"]')].find(
        (el) => !el.closest?.('[data-testid="socialContext"], [data-testid="User-Name"]')
      );
    return textWithEmoji(qBody);
  }

  function extractAltText(article, quote, body, card) {
    const alts = [];
    const seen = new Set();
    for (const img of ownAll(article, 'img[alt]', quote)) {
      if (isInside(img, body) || isInside(img, card)) continue;
      if ((img.getAttribute('src') || '').includes('/emoji/')) continue;
      const alt = (img.getAttribute('alt') || '').trim();
      if (alt.length < 4 || alt.startsWith('@') || PLACEHOLDER_ALT.test(alt) || seen.has(alt)) continue;
      seen.add(alt);
      alts.push(alt);
    }
    return alts.join('\n');
  }

  function isAd(article, quote, body) {
    if (own(article, '[data-testid="placementTracking"]', quote)) return true;
    return ownAll(article, 'span, div', quote).some(
      (el) => !el.children.length && !isInside(el, body) && /^(Ad|Promoted|Sponsored)$/i.test(el.textContent.trim())
    );
  }

  Xift.isFeed = (scope = 'home', pathname = location.pathname) =>
    isHomePath(pathname) || (scope === 'replies' && Boolean(statusRoute(pathname)));

  Xift.postContainer = (article) => article.closest?.('li, [data-testid="cellInnerDiv"]') || null;

  Xift.topLevelPosts = (root = document, scope = 'home', pathname = location.pathname) => {
    const articles = [...root.querySelectorAll('article')].filter((a) => !a.parentElement?.closest?.('article'));
    if (isHomePath(pathname)) return articles;
    const route = scope === 'replies' ? statusRoute(pathname) : null;
    if (!route) return [];

    // On a status thread, never filter the focal post, the parent chain above it, or the OP's own replies.
    const focalRe = new RegExp(`/status/${route.id}(?:/|\\?|#|$)`);
    const focalIdx = articles.findIndex((article) => {
      const quote = findQuote(article);
      return ownAll(article, 'a[href*="/status/"]', quote).some((link) => focalRe.test(link.getAttribute('href') || ''));
    });
    if (focalIdx < 0) return [];

    return articles.slice(focalIdx + 1).filter((article) => {
      const quote = findQuote(article);
      const handle = parseHandle(article, quote, parseStatusLink(article, quote));
      return !handle || handle !== route.handle;
    });
  };

  Xift.parsePost = (article, meta = null) => {
    const quote = findQuote(article);
    const group = own(article, '[role="group"][aria-label]', quote);
    if (!group) return null;

    const status = parseStatusLink(article, quote);
    const handle = parseHandle(article, quote, status);
    const legacyBody = own(article, '[data-testid="tweetText"]', quote);
    const card = findCard(article, quote, legacyBody);
    const body = legacyBody || findBody(article, quote, card);
    const text = textWithEmoji(body);
    const quotedText = extractQuotedText(quote);
    const { cardDomain, cardTitle } = extractCard(card);
    const altText = extractAltText(article, quote, body, card);
    const id = status?.id || `nolink:${handle}:${(text || quotedText || altText).slice(0, 40)}`;

    return {
      id,
      idHash: fnv1aHex(id),
      handle,
      text,
      quotedText,
      cardDomain,
      cardTitle,
      altText,
      ad: isAd(article, quote, body),
      ...parseCounts(group.getAttribute('aria-label')),
      ...(meta || {}),
    };
  };
})();
