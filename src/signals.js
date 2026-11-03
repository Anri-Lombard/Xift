globalThis.Xift = globalThis.Xift || {};

// Starting weights only. Every signal is a model feature, so clicks can move
// any of them, and a pattern one person hates can be neutral for another.
// A lone moderate signal must stay below the hide threshold: "here's why" is
// common in good posts, and only combines into a hide with other evidence.
// Popularity and format stay out: a verified badge, a large reach or a short
// caption on a video say nothing about quality, and they are common enough that
// a few clicks on such posts would hide the whole group.
Xift.SIGNALS = {
  bait: { weight: 3.5, label: 'asks for engagement' },
  grift: { weight: 3, label: 'money or growth pitch' },
  alarm: { weight: 2, label: 'alarm headline' },
  hype: { weight: 2, label: 'hype phrasing' },
  rage: { weight: 2, label: 'outrage phrasing' },
  listicle: { weight: 1.5, label: 'listicle hook' },
  thread: { weight: 1.5, label: 'thread hook' },
  hashtags: { weight: 1.5, label: 'hashtag stuffing' },
  shouting: { weight: 1.5, label: 'all caps' },
  broetry: { weight: 1.2, label: 'one-line-per-sentence style' },
  emoji: { weight: 1.2, label: 'emoji heavy' },
  saved: { weight: -0.8, label: 'often bookmarked' },
  substantive: { weight: -0.8, label: 'long and plain' },
};

const PATTERNS = {
  bait: [
    /\b(like|rt|retweet|repost|share)\b[^.!?\n]{0,25}\bif\b/i,
    /\b(comment|reply)\b[^.!?\n]{0,20}\b(and i('|’)?ll|below|to get|for the)\b/i,
    /\b(comment|reply)\s+["'“‘]?[A-Z]{2,}\b/,
    /\b(drop|leave) (a|an|your)\b[^.!?\n]{0,20}\b(below|comments?)\b/i,
    /\bfollow (me )?(for|to)\b/i,
    /\b(bookmark|save) this\b/i,
    /\b(who else|tag (a|someone)|agree\?|thoughts\?$|don('|’)t scroll|wait for it|you won('|’)t believe)\b/im,
  ],
  grift: [
    /\$\s?\d[\d,.]*\s?k?\s*(\/|a |per )\s*(mo|month|day|week|year)\b/i,
    /\b\d+k?\s*(mrr|arr)\b/i,
    /\b(passive income|side hustle|make money|financial freedom|quit my (9|job)|dm me|link in (my )?bio|my (free )?(course|guide|newsletter)|free guide|airdrop|1000x|100x gem|to the moon)\b/i,
  ],
  alarm: [/^\s*(🚨|BREAKING\b|JUST IN\b|ALERT\b|URGENT\b|HUGE\b|WOW\b|HOLY\b)/],
  hype: [
    /\b(changes everything|game[- ]?changer|mind[- ]?blow|nobody('|’)?s? (is )?talking about|most people (don('|’)t|have no|won('|’)t)|you('|’)re (still )?\w+ing (it )?wrong|is (absolutely |literally )?insane|i('|’)m (speechless|shocked)|just (killed|destroyed|dropped)|rip \w+|is dead\b|it('|’)s over\b|we('|’)re so back|unreal|you need to see this|here('|’)s why|here('|’)s how|steal (this|my))\b/i,
  ],
  rage: [
    /\b(disgusting|traitors?|wake up|they don('|’)t want you to know|exposed|slams?|destroys|owned|shameful|pathetic|sheep|woke)\b/i,
  ],
  listicle: [/^\s*\d+\s+(\w+\s+){0,3}(things|ways|tools|prompts|lessons|habits|tips|books|reasons|mistakes|sites|hacks)\b/i],
  thread: [/🧵|\b(a thread|thread:)\s*$/im],
};

function wordsOf(text) {
  return text.replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
}

Xift.detectSignals = (post) => {
  const { text } = post;
  const found = new Set();
  for (const [name, patterns] of Object.entries(PATTERNS)) {
    if (patterns.some((p) => p.test(text))) found.add(name);
  }

  const words = wordsOf(text);
  const emoji = text.match(/\p{Extended_Pictographic}/gu)?.length || 0;
  const hashtags = text.match(/(^|\s)#\p{L}/gu)?.length || 0;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const capsWords = words.filter((w) => w.length > 1 && w === w.toUpperCase() && /\p{L}/u.test(w)).length;

  if (hashtags >= 3) found.add('hashtags');
  if (emoji >= 4 || (words.length && emoji / words.length > 0.15)) found.add('emoji');
  if (words.length >= 5 && capsWords / words.length > 0.5) found.add('shouting');
  if (lines.length >= 5 && words.length / lines.length < 9) found.add('broetry');
  if (post.likes >= 100 && post.bookmarks / post.likes >= 0.25) found.add('saved');
  if (words.length >= 50 && emoji <= 1 && !found.has('broetry')) found.add('substantive');
  return [...found];
};

