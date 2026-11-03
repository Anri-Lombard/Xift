globalThis.Xift = globalThis.Xift || {};

Xift.isFeed = () => location.pathname === '/home';

// X ships no stable test ids, so everything here hangs off semantic markup:
// the permalink, the engagement group's aria-label and the auto-direction text.
Xift.topLevelPosts = (root = document) =>
  [...root.querySelectorAll('article')].filter((a) => !a.parentElement.closest('article'));

function parseCounts(label) {
  const counts = { likes: 0, bookmarks: 0 };
  for (const [, n, name] of label.matchAll(/([\d,.]+)\s+([a-z]+)/gi)) {
    const key = name.toLowerCase().replace(/^reply$/, 'replies').replace(/s?$/, 's');
    if (key in counts) counts[key] = Number(n.replace(/[,.]/g, ''));
  }
  return counts;
}

function isAd(article) {
  return [...article.querySelectorAll('span, div')].some(
    (e) => !e.children.length && /^(Ad|Promoted)$/.test(e.textContent.trim())
  );
}

Xift.parsePost = (article) => {
  const group = article.querySelector('[role="group"][aria-label]');
  if (!group) return null;

  const permalink = article.querySelector('a[href*="/status/"]')?.getAttribute('href') || '';
  const match = permalink.match(/^\/([^/]+)\/status\/(\d+)/);
  const body = article.querySelector('div[dir="auto"]');
  const textNode = body?.cloneNode(true);
  textNode?.querySelectorAll('button').forEach((b) => b.remove());
  const handle = match?.[1] || article.querySelector('a[href^="/"] img[alt^="@"]')?.alt.slice(1) || '';
  const text = textNode?.textContent.trim() || '';

  return {
    id: match?.[2] || `nolink:${handle}:${text.slice(0, 40)}`,
    handle: handle.toLowerCase(),
    text,
    ad: isAd(article),
    ...parseCounts(group.getAttribute('aria-label')),
  };
};
