// Zero-dependency Node verification suite for Xift v0.4.
// Run from project root: node tools/test/unit.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import vm from 'node:vm';

const ROOT = resolve(import.meta.dirname, '../..');
const ML_BENCH = process.env.XIFT_ML_BENCH || '';

function loadXift(files = ['src/embed.js', 'src/parse.js', 'src/signals.js', 'src/seeds.js', 'src/model.js']) {
  const ctx = vm.createContext({
    console,
    URL,
    atob,
    btoa,
    Float32Array,
    Float64Array,
    Int8Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    Map,
    Set,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    location: { pathname: '/home', protocol: 'https:' },
  });
  ctx.globalThis = ctx;
  for (const rel of files) {
    vm.runInContext(readFileSync(join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }
  return ctx.Xift;
}

// --- Lightweight DOM shim (zero external dependencies) for parse.js fixture tests ---
class TextNode {
  constructor(text, ownerDocument) {
    this.nodeType = 3;
    this.textContent = String(text);
    this.ownerDocument = ownerDocument;
    this.parentElement = null;
  }
  cloneNode() {
    return new TextNode(this.textContent, this.ownerDocument);
  }
  remove() {
    if (!this.parentElement) return;
    const i = this.parentElement.childNodes.indexOf(this);
    if (i >= 0) this.parentElement.childNodes.splice(i, 1);
    this.parentElement = null;
  }
}

class ElementNode {
  constructor(tag, attrs = {}, children = [], ownerDocument = null) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.childNodes = [];
    this.parentElement = null;
    this.ownerDocument = ownerDocument || { createTextNode: (t) => new TextNode(t, null) };
    for (const child of children) this.append(child);
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent).join('');
  }
  getAttribute(name) {
    return Object.hasOwn(this.attrs, name) ? String(this.attrs[name]) : null;
  }
  hasAttribute(name) {
    return Object.hasOwn(this.attrs, name);
  }
  append(child) {
    const node = typeof child === 'string' ? new TextNode(child, this.ownerDocument) : child;
    node.parentElement = this;
    node.ownerDocument = this.ownerDocument;
    this.childNodes.push(node);
    return node;
  }
  remove() {
    if (!this.parentElement) return;
    const i = this.parentElement.childNodes.indexOf(this);
    if (i >= 0) this.parentElement.childNodes.splice(i, 1);
    this.parentElement = null;
  }
  replaceWith(node) {
    if (!this.parentElement) return;
    const i = this.parentElement.childNodes.indexOf(this);
    if (i < 0) return;
    node.parentElement = this.parentElement;
    node.ownerDocument = this.ownerDocument;
    this.parentElement.childNodes[i] = node;
    this.parentElement = null;
  }
  cloneNode(deep = false) {
    const copy = new ElementNode(this.tagName, this.attrs, [], this.ownerDocument);
    if (deep) {
      for (const c of this.childNodes) copy.append(c.cloneNode(true));
    }
    return copy;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  matches(selector) {
    return selector.split(',').some((part) => matchCompound(this, part.trim()));
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function matchSimple(el, token) {
  const tagMatch = token.match(/^[a-zA-Z0-9-]+/);
  if (tagMatch && el.tagName !== tagMatch[0].toUpperCase()) return false;
  const attrRegex = /\[([^\]=^$*]+)(?:(\^|\$|\*)?="([^"]*)")?\]/g;
  for (const [, name, op, val] of token.matchAll(attrRegex)) {
    if (!el.hasAttribute(name)) return false;
    if (val !== undefined) {
      const actual = el.getAttribute(name) || '';
      if (!op && actual !== val) return false;
      if (op === '^' && !actual.startsWith(val)) return false;
      if (op === '$' && !actual.endsWith(val)) return false;
      if (op === '*' && !actual.includes(val)) return false;
    }
  }
  return true;
}

function matchCompound(el, selector) {
  const parts = selector.split(/\s+/).filter(Boolean);
  if (!matchSimple(el, parts[parts.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i--) {
    let found = false;
    while (cur) {
      if (matchSimple(cur, parts[i])) {
        found = true;
        cur = cur.parentElement;
        break;
      }
      cur = cur.parentElement;
    }
    if (!found) return false;
  }
  return true;
}

const doc = { createTextNode: (t) => new TextNode(t, doc) };
const h = (tag, attrs = {}, children = []) => new ElementNode(tag, attrs, children, doc);

function loadNpyFloat32(path) {
  const buf = readFileSync(path);
  const hlen = buf.readUInt16LE(8);
  const hdr = buf.subarray(10, 10 + hlen).toString('latin1');
  const shape = hdr.match(/\(([^)]+)\)/)[1].split(',').filter(Boolean).map((s) => Number(s.trim()));
  const raw = buf.subarray(10 + hlen);
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  return { arr: new Float32Array(ab), shape };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

const Xift = loadXift();
const potionBuf = readFileSync(join(ROOT, 'docs/model/potion.bin'));
const vocabTxt = readFileSync(join(ROOT, 'docs/model/vocab.txt'), 'utf8');
const embedder = Xift.loadEmbedder(potionBuf, vocabTxt);

// 1. Embedder parity + seeds.js byte-for-byte parity
test('embed.js loads potion.bin (V=29528, D=256) and matches seeds.js byte-for-byte', () => {
  assert.equal(embedder.vocabSize, 29528);
  assert.equal(embedder.dim, 256);
  const source = JSON.parse(readFileSync(join(ROOT, 'tools/seeds.source.json'), 'utf8'));
  const texts = [...source.slop, ...source.substance];
  assert.equal(Xift.SEEDS.length, texts.length);
  for (let i = 0; i < texts.length; i++) {
    const v = embedder.embed(texts[i]);
    const packedV = Xift.packVector(v);
    const packedG = Xift.packSparseNg(Xift.extractNg(texts[i]));
    assert.equal(Xift.SEEDS[i].v, packedV, `seed ${i} v mismatch`);
    assert.equal(Xift.SEEDS[i].g, packedG, `seed ${i} g mismatch`);
  }
});

test('embed.js parity against ml-bench Python potion8m_int8 embeddings (min_cos >= 0.9999)', () => {
  if (!ML_BENCH) {
    console.log('  (skipping optional XIFT_ML_BENCH parity check: env var unset)');
    return;
  }
  const xFeedPath = join(ML_BENCH, 'datasets/x_feed.jsonl');
  const pyEmbPath = join(ML_BENCH, 'embeddings/potion8m_int8__x_feed.npy');
  if (!existsSync(xFeedPath) || !existsSync(pyEmbPath)) {
    console.log('  (skipping optional XIFT_ML_BENCH parity check: files absent)');
    return;
  }
  const rows = readFileSync(xFeedPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const { arr: pyArr, shape } = loadNpyFloat32(pyEmbPath);
  assert.equal(shape[0], rows.length);
  assert.equal(shape[1], 256);
  let minCos = 1;
  for (let i = 0; i < rows.length; i++) {
    const v = embedder.embed(rows[i].text);
    let dot = 0;
    const base = i * 256;
    for (let d = 0; d < 256; d++) dot += v[d] * pyArr[base + d];
    if (dot < minCos) minCos = dot;
  }
  assert.ok(minCos >= 0.9999, `expected min_cos >= 0.9999, got ${minCos}`);
});

// 2. Ng2k extraction, 3-byte sparse int8 packing, and G3 constants
test('Ng2k sparse int8 packing round-trip, URL normalization, no cs:, and locked G3 constants', () => {
  assert.deepEqual({ ...Xift.Tuning }, {
    BIAS: -2.5,
    RIDGE: 0.45,
    NG_RIDGE: 0.6,
    AUTHOR_RIDGE: 0.4,
    SIGNAL_RIDGE: 3,
    ITERATIONS: 60,
    SEED_WEIGHT: 0.7,
    FEED_KEEP: 0.18,
  });
  assert.deepEqual({ ...Xift.LABEL_WEIGHTS }, { slop: 1, keep: 2, bookmark: 1, like: 0.4, notInterested: 0.75 });

  // Case-insensitivity proves cs: case-sensitive char 3-grams are absent.
  const g1 = Xift.packSparseNg(Xift.extractNg('Check https://example.com/abc WOW!!!'));
  const g2 = Xift.packSparseNg(Xift.extractNg('check https://other.org/xyz wow!!!'));
  assert.equal(g1, g2);

  const ng = Xift.extractNg('Debugging a memory leak in the parser: the traces and actual cause');
  assert.ok(ng.idxs.length > 20);
  const packed = Xift.packSparseNg(ng);
  const unpacked = Xift.unpackSparseNg(packed);
  assert.ok(unpacked.idxs.length > 0 && unpacked.idxs.length <= ng.idxs.length);
  for (let i = 0; i < unpacked.idxs.length; i++) {
    assert.ok(unpacked.idxs[i] < 2048);
    assert.notEqual(unpacked.vals[i], 0);
  }
  assert.equal(Xift.packSparseNg(Xift.extractNg('')), '');
});

// 3. Signals regressions (caseless scripts, Twemoji, structural vs lexical split, cliche, broetry_short)
test('signals.js caseless-script shouting fix, cliche, broetry_short, and structural vs lexical split', () => {
  // Caseless scripts must NEVER trigger shouting
  const caselessPosts = [
    'これは 日本語 の テスト 投稿 です 今日は 晴れ',
    '这是 中文 测试 帖子 今天 天气 很好',
    'هذا نص عربي للاختبار اليوم جميل جدا',
    'זה טקסט בעברית לבדיקה היום יפה מאוד',
    'यह हिंदी में एक परीक्षण पोस्ट है आज अच्छा दिन है',
  ];
  for (const text of caselessPosts) {
    assert.ok(!Xift.detectSignals({ text, likes: 0, bookmarks: 0 }).includes('shouting'), `false shouting on: ${text}`);
  }

  // English ALL CAPS still triggers shouting
  assert.ok(Xift.detectSignals({ text: 'THIS WHOLE POST IS SHOUTING LOUDLY NOW', likes: 0, bookmarks: 0 }).includes('shouting'));

  // cliche + broetry_short (3-4 short lines) mutually exclusive with broetry (5+ lines)
  const clicheSigs = Xift.detectSignals({ text: 'Hot take: latency matters.\nRead that again.', likes: 0, bookmarks: 0 });
  assert.ok(clicheSigs.includes('cliche'));

  const shortBro = Xift.detectSignals({ text: 'Stop scrolling.\n\nMost teams miss this.\n\nShip faster.', likes: 0, bookmarks: 0 });
  assert.ok(shortBro.includes('broetry_short'));
  assert.ok(!shortBro.includes('broetry'));
  assert.ok(shortBro.includes('cliche'));

  const fullBro = Xift.detectSignals({ text: 'Line one.\nLine two.\nLine three.\nLine four.\nLine five.', likes: 0, bookmarks: 0 });
  assert.ok(fullBro.includes('broetry'));
  assert.ok(!fullBro.includes('broetry_short'));

  // Strict structural vs lexical split:
  // Outer post is short & plain; quotedText has 4 short lines + BREAKING alarm; altText has 60 plain words.
  // Structural signals (broetry_short, substantive) MUST NOT fire from quotedText/altText,
  // while lexical signals (alarm, bait) MUST fire on quotedText/cardTitle!
  const splitPost = {
    text: 'Interesting point.',
    quotedText: 'BREAKING: one.\nTwo.\nThree.\nFour.',
    cardTitle: "Comment PLAYBOOK and I'll DM you the guide",
    altText: Array.from({ length: 60 }, (_, i) => `word${i}`).join(' '),
    likes: 0,
    bookmarks: 0,
  };
  const splitSigs = Xift.detectSignals(splitPost);
  assert.ok(splitSigs.includes('alarm'), 'alarm should match quotedText start anchor');
  assert.ok(splitSigs.includes('bait'), 'bait should match cardTitle');
  assert.ok(!splitSigs.includes('broetry_short'), 'broetry_short must NOT run on quotedText');
  assert.ok(!splitSigs.includes('substantive'), 'substantive must NOT run on altText');
});

// 4. parse.js XDS + Legacy DOM fixtures + Reply thread protection
test('parse.js XDS fixture: Twemoji, quote isolation, empty-body no-bleed, link card, alt text, safe isAd', () => {
  const quotedArticle = h('article', {}, [
    h('a', { href: '/grifter/status/999' }, ['1h']),
    h('div', { dir: 'auto' }, [
      h('img', { alt: '🚨', src: 'https://abs-0.twimg.com/emoji/v2/svg/1f6a8.svg' }),
      'BREAKING: 100x gem airdrop!',
    ]),
    h('div', { role: 'group', 'aria-label': '5000 likes, 10 bookmarks' }),
  ]);

  const outerArticle = h('article', {}, [
    h('a', { href: '/alice/status/123456' }, ['2h']),
    h('div', { dir: 'auto' }, [
      'A thread ',
      h('img', { alt: '🧵', src: 'https://abs-0.twimg.com/emoji/v2/svg/1f9f5.svg' }),
      ' about an ',
      h('span', {}, ['Ad']),
      ' network benchmark.',
      h('button', {}, ['Show more']),
    ]),
    h('a', { href: 'https://t.co/xyz', target: '_blank' }, [
      h('span', {}, ['arxiv.org']),
      h('span', {}, ['Fast Linear Attention Kernels on Consumer GPUs']),
    ]),
    h('img', { alt: '@alice', src: 'https://pbs.twimg.com/avatar.jpg' }),
    h('img', { alt: 'Image', src: 'https://pbs.twimg.com/media/1.jpg' }),
    h('img', { alt: 'Latency plot showing p95 dropping from 32ms to 6ms', src: 'https://pbs.twimg.com/media/2.jpg' }),
    quotedArticle,
    h('div', { role: 'group', 'aria-label': '1.2K likes, 420 bookmarks' }),
  ]);
  const wrapper = h('li', {}, [outerArticle]);

  const post = Xift.parsePost(outerArticle);
  assert.equal(post.id, '123456');
  assert.equal(post.idHash.length, 8);
  assert.equal(post.handle, 'alice');
  assert.equal(post.text, 'A thread 🧵 about an Ad network benchmark.');
  assert.equal(post.quotedText, '🚨BREAKING: 100x gem airdrop!');
  assert.equal(post.cardDomain, 'arxiv.org');
  assert.equal(post.cardTitle, 'Fast Linear Attention Kernels on Consumer GPUs');
  assert.equal(post.altText, 'Latency plot showing p95 dropping from 32ms to 6ms');
  assert.equal(post.ad, false, 'organic span "Ad" inside body must NOT flag as ad');
  assert.equal(post.likes, 1200);
  assert.equal(post.bookmarks, 420);
  assert.equal(Xift.postContainer(outerArticle), wrapper);
  // Restored Twemoji triggers thread + alarm (from quote) + saved (420/1200 >= 0.25)
  const sigs = Xift.detectSignals(post);
  assert.ok(sigs.includes('thread'));
  assert.ok(sigs.includes('alarm'));
  assert.ok(sigs.includes('saved'));

  // Empty-body outer quote tweet must NOT bleed quote text/handle/id/counts into outer post
  const emptyOuter = h('article', {}, [
    h('a', { href: '/bob/status/777' }, ['5m']),
    quotedArticle.cloneNode(true),
    h('div', { role: 'group', 'aria-label': '12 likes, 1 bookmark' }),
  ]);
  const emptyPost = Xift.parsePost(emptyOuter);
  assert.equal(emptyPost.id, '777');
  assert.equal(emptyPost.handle, 'bob');
  assert.equal(emptyPost.text, '');
  assert.equal(emptyPost.quotedText, '🚨BREAKING: 100x gem airdrop!');
  assert.equal(emptyPost.likes, 12);

  // Real ad disclosure outside body MUST mark ad=true
  const realAd = h('article', {}, [
    h('span', {}, ['Promoted']),
    h('div', { dir: 'auto' }, ['Try our cloud platform today']),
    h('div', { role: 'group', 'aria-label': '50 likes, 2 bookmarks' }),
  ]);
  assert.equal(Xift.parsePost(realAd).ad, true);
});

test('parse.js Legacy RNW fixture and Reply-Thread protection', () => {
  const legacyArticle = h('article', {}, [
    h('div', { 'data-testid': 'User-Name' }, [h('a', { href: '/carol' }, ['Carol'])]),
    h('div', { 'data-testid': 'placementTracking' }, [h('span', {}, ['Ad'])]),
    h('div', { 'data-testid': 'tweetText' }, ['Legacy UI post with ', h('img', { alt: '🔥' }), ' fire']),
    h('div', { 'data-testid': 'card.wrapper' }, [
      h('a', { href: 'https://www.dailymail.co.uk/news/1' }, [
        h('span', {}, ['From dailymail.co.uk']),
        h('span', {}, ['SHOCKING: Celebrities furious over viral clip']),
      ]),
    ]),
    h('div', { role: 'group', 'aria-label': '3.4M likes, 1,250 bookmarks' }),
  ]);
  const cell = h('div', { 'data-testid': 'cellInnerDiv' }, [legacyArticle]);
  const lp = Xift.parsePost(legacyArticle);
  assert.equal(lp.handle, 'carol');
  assert.equal(lp.text, 'Legacy UI post with 🔥 fire');
  assert.equal(lp.cardDomain, 'dailymail.co.uk');
  assert.equal(lp.cardTitle, 'SHOCKING: Celebrities furious over viral clip');
  assert.equal(lp.ad, true);
  assert.equal(lp.likes, 3400000);
  assert.equal(lp.bookmarks, 1250);
  assert.equal(Xift.postContainer(legacyArticle), cell);

  // Reply thread protection: parent (including prefix-colliding ID 2001!), focal (200),
  // and OP self-reply must be excluded; 3rd-party replies included.
  const mkPost = (user, id, text) =>
    h('article', {}, [
      h('a', { href: `/${user}/status/${id}` }, ['1m']),
      h('div', { dir: 'auto' }, [text]),
      h('div', { role: 'group', 'aria-label': '10 likes, 0 bookmarks' }),
    ]);
  const parent = mkPost('someone', '2001', 'Parent tweet with prefix-colliding id');
  const focal = mkPost('author', '200', 'Focal tweet');
  const opSelfReply = mkPost('author', '201', 'Thread continuation by OP');
  const replyGuy = mkPost('replyguy', '202', 'Great post! Follow me for more AI tips');
  const root = h('div', {}, [parent, focal, opSelfReply, replyGuy]);

  assert.equal(Xift.isFeed('home', '/home'), true);
  assert.equal(Xift.isFeed('home', '/home/'), true);
  assert.equal(Xift.isFeed('home', '/author/status/200'), false);
  assert.equal(Xift.isFeed('replies', '/author/status/200'), true);
  assert.deepEqual([...Xift.topLevelPosts(root, 'home', '/author/status/200')], []);
  assert.deepEqual([...Xift.topLevelPosts(root, 'replies', '/author/status/200')], [replyGuy]);
});

// 5. Taste Rules (deterministic + all 4 NL edge cases)
test('Taste Rules: deterministic overrides + all 4 additive NL edge cases', () => {
  const model = Xift.newModel(Xift.SEEDS);
  const plainPost = {
    id: 'p1',
    handle: 'alice',
    cardDomain: 'sub.tabloid.com',
    text: 'Quarterly infrastructure update on database connection pooling and write latency.',
    likes: 10,
    bookmarks: 2,
  };
  const plainVec = embedder.embed(plainPost.text);

  // Deterministic domain Hide, overridden by explicit Keep @handle
  model.tasteRules = [{ text: 'domain:tabloid.com', y: 1 }];
  assert.equal(Xift.judge(model, plainPost, plainVec).score, 1);

  model.tasteRules.push({ text: '@alice', y: 0 });
  assert.equal(Xift.judge(model, plainPost, plainVec).score, 0);

  // Muted author hides unless explicitly kept by @handle rule
  model.tasteRules = [];
  Xift.muteAuthor(model, '@Alice');
  const mutedVerdict = Xift.judge(model, plainPost, plainVec);
  assert.equal(mutedVerdict.score, 1);
  assert.equal(mutedVerdict.muted, true);
  Xift.unmuteAuthor(model, 'alice');
  assert.ok(Xift.judge(model, plainPost, plainVec).score < 0.5);

  // All 4 NL edge cases
  const cryptoPost = {
    id: 'c1',
    handle: 'shill',
    text: 'New memecoin token launch with staking rewards and airdrop farming opportunities',
    likes: 0,
    bookmarks: 0,
  };
  const mlPost = {
    id: 'm1',
    handle: 'mleng',
    text: 'Benchmarking custom CUDA flash attention kernels and quantized matrix multiplication in PyTorch',
    likes: 0,
    bookmarks: 0,
  };
  const cryptoVec = embedder.embed(cryptoPost.text);
  const mlVec = embedder.embed(mlPost.text);
  const hideRule = { text: 'crypto memecoin token airdrop giveaway', y: 1, v: Xift.packVector(embedder.embed('crypto memecoin token airdrop giveaway')) };
  const keepRule = { text: 'PyTorch CUDA kernels and systems engineering', y: 0, v: Xift.packVector(embedder.embed('PyTorch CUDA kernels and systems engineering')) };

  const baseCrypto = Xift.judge(model, cryptoPost, cryptoVec).logit;
  const baseMl = Xift.judge(model, mlPost, mlVec).logit;

  // (a) Cold Hide-only (seenCount === 0, SEED_MEAN fallback, hideFloor = 0.42)
  model.tasteRules = [hideRule];
  const coldHideCrypto = Xift.judge(model, cryptoPost, cryptoVec);
  const coldHideMl = Xift.judge(model, mlPost, mlVec);
  assert.ok(coldHideCrypto.logit > baseCrypto + 0.5, 'cold hide rule should boost matching post');
  assert.ok(coldHideCrypto.reasons.includes('matches your taste rule'));
  assert.ok(Math.abs(coldHideMl.logit - baseMl) < 0.05, 'cold hide rule should not penalize unrelated ML post');

  // (b) Cold Keep-only
  model.tasteRules = [keepRule];
  const coldKeepMl = Xift.judge(model, mlPost, mlVec);
  assert.ok(coldKeepMl.logit < baseMl - 0.5, 'keep rule should shield matching ML post');

  // (c) Cold Both
  model.tasteRules = [hideRule, keepRule];
  assert.ok(Xift.judge(model, cryptoPost, cryptoVec).logit > baseCrypto + 0.5);
  assert.ok(Xift.judge(model, mlPost, mlVec).logit < baseMl - 0.5);

  // (d) Warm feed mu (seenCount >= 10, hideFloor = 0.35)
  const neutralSamples = [
    'Morning coffee before heading to the office',
    'Interesting history of municipal water systems in Europe',
    'Weekend hike up Table Mountain with clear skies',
    'Notes from reading an old biography on bridge building',
    'Recipe for sourdough bread with higher hydration',
    'Weather forecast calls for wind along the coast tomorrow',
    'Review of a quiet documentary about acoustic guitars',
    'Comparing bicycle tire pressures for wet roads',
    'Local library added a set of archival maps',
    'Short summary of today football match results',
  ];
  let sum = new Array(256).fill(0);
  const ngSum = new Float32Array(2048);
  for (const t of neutralSamples) {
    const v = embedder.embed(t);
    for (let d = 0; d < 256; d++) sum[d] += v[d];
    const ng = Xift.extractNg(t);
    for (let k = 0; k < ng.idxs.length; k++) ngSum[ng.idxs[k]] += ng.vals[k];
  }
  Xift.addSeen(model, sum, neutralSamples.length, ngSum);
  assert.equal(model.seenCount, 10);
  const warmCrypto = Xift.judge(model, cryptoPost, cryptoVec);
  const warmMl = Xift.judge(model, mlPost, mlVec);
  assert.ok(warmCrypto.logit > baseCrypto + 0.5);
  assert.ok(warmMl.logit < baseMl - 0.5);
});

// 6. Reload verdict persistence (including null-vector media posts), feedKeepRow safety, migrateModel, export/import
test('model.js reload persistence (incl. null-vector), feedKeepRow empty-source safety, migrateModel, export/import (<1e-12)', () => {
  // Empty-source feedKeepRow must never throw
  const emptyModel = Xift.newModel([]);
  const mediaPost = { id: 'media_99', handle: 'memer', text: '', likes: 0, bookmarks: 0 };
  Xift.train(emptyModel, mediaPost, null, true, 1, [], { mine: true });
  assert.equal(emptyModel.labels, 1);
  // Persists across reload even with vector === null via idHash!
  const v1 = Xift.judge(emptyModel, mediaPost, null);
  assert.equal(v1.score, 1);
  assert.equal(v1.mine, true);
  // Clicking Not slop on the same null-vector post replaces first verdict without incrementing labels!
  Xift.train(emptyModel, mediaPost, null, false, 2, []);
  assert.equal(emptyModel.labels, 1);
  assert.equal(emptyModel.examples.length, 1);
  assert.equal(Xift.judge(emptyModel, mediaPost, null).score, 0);

  // migrateModel from v1 and v2 with unknown signal keys must not throw
  const legacyV2 = {
    version: 2,
    bias: -2.5,
    dense: new Array(384).fill(0.1),
    weights: { 's:bait': 3.2, 's:removed_legacy_signal': 1.9, 'a:knownspam': 2.1 },
    examples: [{ v: 'AAAA', f: ['s:removed_legacy_signal'], y: 1, w: 1 }],
    labels: 14,
  };
  const migrated = Xift.migrateModel(legacyV2, Xift.SEEDS);
  assert.equal(migrated.version, 3);
  assert.equal(migrated.dense.length, 256);
  assert.equal(migrated.ng.length, 2048);
  assert.equal(migrated.labels, 14);
  assert.equal(migrated.start['a:knownspam'], 2.1);
  assert.equal(migrated.start['s:bait'], 3.2);
  assert.equal(migrated.start['s:removed_legacy_signal'], undefined);

  // Train, add taste rule + muted author, then export -> import round-trip (<1e-12 parity)
  const pSlop = { id: 's1', handle: 'grift1', cardDomain: 'pump.io', text: 'Comment AI and get my secret 100x crypto playbook', likes: 20, bookmarks: 1 };
  const pGood = { id: 'g1', handle: 'eng1', cardDomain: 'arxiv.org', text: 'Measured tail latency on quantized static embeddings across 600 posts', likes: 90, bookmarks: 30 };
  Xift.train(migrated, pSlop, embedder.embed(pSlop.text), true, 1, Xift.SEEDS, { mine: true });
  Xift.train(migrated, pGood, embedder.embed(pGood.text), false, 2, Xift.SEEDS);
  Xift.muteAuthor(migrated, 'spammer99');
  migrated.tasteRules = [
    { text: 'memecoin airdrop', y: 1, v: Xift.packVector(embedder.embed('memecoin airdrop')) },
    { text: 'domain:arxiv.org', y: 0 },
  ];

  const exported = Xift.exportModel(migrated, { enabled: true, strictness: 'strict', mode: 'collapse', scope: 'replies' });
  const json = JSON.stringify(exported);
  assert.ok(!json.includes('Comment AI'), 'export must never store post text');
  assert.ok(!json.includes('Measured tail latency'), 'export must never store post text');

  const { model: imported, settings: impSettings } = Xift.importModel(json);
  assert.deepEqual({ ...impSettings }, { enabled: true, strictness: 'strict', mode: 'collapse', scope: 'replies' });

  const testCases = [
    pSlop,
    pGood,
    { id: 'u1', handle: 'spammer99', text: 'Hello world', likes: 0, bookmarks: 0 },
    { id: 'u2', handle: 'newuser', text: 'BREAKING: This changes everything! Comment YES below', likes: 0, bookmarks: 0 },
    { id: 'u3', handle: 'newuser2', text: 'Token airdrop farming and memecoin launch soon', likes: 0, bookmarks: 0 },
    { id: 'u4', handle: 'newuser3', text: 'Detailed postmortem on TCP congestion control', likes: 150, bookmarks: 60 },
  ];
  for (const tc of testCases) {
    const v = embedder.embed(Xift.scoringText(tc));
    const a = Xift.judge(migrated, tc, v);
    const b = Xift.judge(imported, tc, v);
    assert.ok(Math.abs(a.score - b.score) < 1e-12, `round-trip diff on ${tc.id}: ${a.score} vs ${b.score}`);
  }

  // Invalid import throws cleanly
  assert.throws(() => Xift.importModel('{"format":"wrong"}'), /Unrecognised/);
  assert.throws(() => Xift.importModel('{"format":"xift-v3","model":{"version":2}}'), /Unsupported/);
});

// 7. docs/index.html syntax + <1e-12 parity against shipped src/*.js (both Ng2k-only and full Potion-8M + Taste Rules)
test('docs/index.html <script> passes node --check and matches shipped src/*.js to <1e-12', () => {
  const html = readFileSync(join(ROOT, 'docs/index.html'), 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'docs/index.html must contain <script>');
  const scriptSrc = match[1];
  const tmpFile = join(tmpdir(), `xift-docs-check-${process.pid}.js`);
  writeFileSync(tmpFile, scriptSrc, 'utf8');
  try {
    execFileSync(process.execPath, ['--check', tmpFile]);
  } finally {
    unlinkSync(tmpFile);
  }

  const demoCtx = vm.createContext({
    console,
    URL,
    atob,
    btoa,
    Float32Array,
    Float64Array,
    Int8Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    Map,
    Set,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    location: { protocol: 'file:', pathname: '/' },
  });
  demoCtx.globalThis = demoCtx;
  vm.runInContext(scriptSrc, demoCtx, { filename: 'docs/index.html' });
  const demo = demoCtx.__xiftDemo;
  assert.ok(demo, '__xiftDemo must be exposed');

  const refModel = Xift.newModel(Xift.SEEDS);
  const cases = [
    { id: 't1', handle: 'g1', text: "I made $47k/mo with one simple side hustle. Comment PLAYBOOK and I'll DM you my free guide.", likes: 320, bookmarks: 18, ad: false },
    { id: 't2', handle: 'g2', text: "BREAKING: This new workflow is literally insane 🚀🔥🤯💯\n\nOld tools are dead.\n\nYou're doing it wrong.\n\n#AI #LLM #Tech", likes: 140, bookmarks: 12, ad: false },
    { id: 't3', handle: 'g3', text: 'Most founders spend six months perfecting architecture nobody asked for while one focused builder ships in a weekend and takes the whole market.', likes: 88, bookmarks: 6, ad: false },
    { id: 't4', handle: 'g4', text: '7 tools that make debugging SQL queries faster.\n\nA thread 🧵', likes: 45, bookmarks: 9, ad: false },
    { id: 't5', handle: 'g5', text: 'We profiled our inference server after latency drifted from 32ms to 44ms overnight. Pooling connections and sending raw float bytes brought p95 back under 6ms.', likes: 240, bookmarks: 92, ad: false },
    { id: 't6', handle: 'g6', text: 'Stop scrolling. Hot take: nobody reads docs anymore. Read that again.', likes: 10, bookmarks: 0, ad: false },
    { id: 't7', handle: 'g7', text: 'Short line one.\nShort line two.\nShort line three.', likes: 0, bookmarks: 0, ad: false },
    { id: 't8', handle: 'g8', text: 'これは 日本語 の テスト 投稿 です 今日は 晴れ', likes: 0, bookmarks: 0, ad: false },
    { id: 't9', handle: 'g9', text: 'Interesting.', quotedText: 'BREAKING: 100x gem airdrop!', cardDomain: 'pump.io', likes: 0, bookmarks: 0, ad: false },
    { id: 't10', handle: 'g10', text: 'Normal link share', cardDomain: 'arxiv.org', likes: 200, bookmarks: 80, ad: false },
    { id: 't11', handle: 'g11', text: 'Sponsored ad test', likes: 0, bookmarks: 0, ad: true },
    { id: 't12', handle: 'g12', text: '', likes: 0, bookmarks: 0, ad: false },
  ];

  // Mode A: Instant mode (before potion.bin loads -> vector === null, Ng2k + signals)
  for (const tc of cases) {
    const demoRes = demo.inspectPost(tc, []);
    const refRes = tc.ad ? { score: 1 } : Xift.judge(refModel, tc, null);
    assert.ok(Math.abs(demoRes.score - refRes.score) < 1e-12, `instant parity failed on ${tc.id}`);
  }

  // Mode B: Full Potion-8M engine + Taste Rules loaded
  demo.setEmbedder(embedder);
  const rules = [
    ...demo.parseRuleLines('crypto memecoin airdrop\n@g9', 1),
    ...demo.parseRuleLines('inference latency and systems\ndomain:arxiv.org', 0),
  ];
  const refWithRules = { ...refModel, tasteRules: rules };
  for (const tc of cases) {
    const demoRes = demo.inspectPost(tc, rules);
    const v = tc.ad || !Xift.scoringText(tc) ? null : embedder.embed(Xift.scoringText(tc));
    const refRes = tc.ad ? { score: 1 } : Xift.judge(refWithRules, tc, v);
    assert.ok(Math.abs(demoRes.score - refRes.score) < 1e-12, `full-engine parity failed on ${tc.id}: ${demoRes.score} vs ${refRes.score}`);
  }
});

console.log(`\nALL ${passed} TEST SUITES PASSED`);
