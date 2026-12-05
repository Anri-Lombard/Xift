globalThis.Xift = globalThis.Xift || {};

// Logistic regression over writing signals, author/domain, static embeddings and
// sparse signed hashed n-grams. Refits over every stored example on each click with
// decoupled per-block ridges so authors, signals and text features adapt at their own pace.
const MAX_EXAMPLES = 1500;
const POWER_ROUNDS = 12;
const POWER_MARGIN = 1.3;
const NG_DIM = 2048;
const NG_MASK = NG_DIM - 1;
const TASTE_SCALE = 8;
const TASTE_HIDE_FLOOR_FEED = 0.35;
const TASTE_HIDE_FLOOR_COLD = 0.42;
const TASTE_KEEP_FLOOR = 0.25;
const MIN_FEED_COUNT = 10;

Xift.Tuning = {
  BIAS: -2.5,
  RIDGE: 0.45,
  NG_RIDGE: 0.6,
  AUTHOR_RIDGE: 0.4,
  SIGNAL_RIDGE: 3,
  ITERATIONS: 60,
  SEED_WEIGHT: 0.7,
  FEED_KEEP: 0.18,
};
// A Not slop click is an explicit correction, so it counts twice.
Xift.LABEL_WEIGHTS = { slop: 1, keep: 2, bookmark: 1, like: 0.4, notInterested: 0.75 };
Xift.THRESHOLDS = { calm: 0.7, balanced: 0.5, strict: 0.3 };

Xift.fnv1a = (str) => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

Xift.hashId = (id) => (id ? Xift.fnv1a(String(id)).toString(16).padStart(8, '0') : '');

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// One signed byte per dimension. Unit vectors rarely pass 0.5 in any dimension,
// so scaling by 254 spends the byte on the range that occurs.
Xift.packVector = (vector) => {
  const bytes = new Uint8Array(vector.length);
  for (let i = 0; i < vector.length; i++) {
    bytes[i] = Math.max(-127, Math.min(127, Math.round(vector[i] * 254))) & 0xff;
  }
  return bytesToBase64(bytes);
};

function unpackVector(packed) {
  const binary = atob(packed);
  const vector = new Float64Array(binary.length);
  for (let i = 0; i < binary.length; i++) vector[i] = ((binary.charCodeAt(i) << 24) >> 24) / 254;
  return vector;
}

Xift.extractNg = (text) => {
  if (!text) return { idxs: new Uint16Array(0), vals: new Float32Array(0) };
  const low = String(text).replace(/https?:\/\/\S+/gi, ' __url__ ').toLowerCase().slice(0, 320);
  const acc = new Map();
  const add = (key, w) => {
    const h = Xift.fnv1a(key);
    const idx = h & NG_MASK;
    acc.set(idx, (acc.get(idx) || 0) + (h & 0x80000000 ? -w : w));
  };
  const words = low.match(/[a-z0-9']+/g) || [];
  for (let i = 0; i < words.length; i++) {
    add(`w:${words[i]}`, 1);
    if (i + 1 < words.length) add(`b:${words[i]}_${words[i + 1]}`, 1);
  }
  const pad = ` ${low} `;
  for (let i = 0; i <= pad.length - 4; i++) add(`c4:${pad.slice(i, i + 4)}`, 0.5);
  let n2 = 0;
  for (const v of acc.values()) n2 += v * v;
  if (!n2) return { idxs: new Uint16Array(0), vals: new Float32Array(0) };
  const inv = 1 / Math.sqrt(n2);
  const sorted = [...acc.entries()].sort((a, b) => a[0] - b[0]);
  const idxs = new Uint16Array(sorted.length);
  const vals = new Float32Array(sorted.length);
  for (let i = 0; i < sorted.length; i++) {
    idxs[i] = sorted[i][0];
    vals[i] = sorted[i][1] * inv;
  }
  return { idxs, vals };
};

// 3 bytes per non-zero quantized bucket: Uint16LE index + signed Int8 value.
Xift.packSparseNg = (ng) => {
  if (!ng?.idxs?.length) return '';
  const kept = [];
  for (let i = 0; i < ng.idxs.length; i++) {
    const q = Math.max(-127, Math.min(127, Math.round(ng.vals[i] * 254)));
    if (q !== 0) kept.push([ng.idxs[i], q]);
  }
  const bytes = new Uint8Array(kept.length * 3);
  for (let i = 0; i < kept.length; i++) {
    const [idx, q] = kept[i];
    bytes[i * 3] = idx & 0xff;
    bytes[i * 3 + 1] = (idx >> 8) & 0xff;
    bytes[i * 3 + 2] = q & 0xff;
  }
  return bytesToBase64(bytes);
};

Xift.unpackSparseNg = (packed) => {
  if (!packed) return { idxs: new Uint16Array(0), vals: new Float32Array(0) };
  const bin = atob(packed);
  const count = (bin.length / 3) | 0;
  const idxs = new Uint16Array(count);
  const vals = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    idxs[i] = bin.charCodeAt(i * 3) | (bin.charCodeAt(i * 3 + 1) << 8);
    vals[i] = ((bin.charCodeAt(i * 3 + 2) << 24) >> 24) / 254;
  }
  return { idxs, vals };
};

function packFloat32(arr) {
  return bytesToBase64(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
}

function unpackFloat32(packed, length) {
  if (!packed) return new Float32Array(length);
  const bin = atob(packed);
  if (bin.length !== length * 4) return new Float32Array(length);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

function normaliseHandle(value) {
  return String(value || '').trim().replace(/^@+/, '').toLowerCase();
}

function normaliseDomain(value) {
  return String(value || '')
    .trim()
    .replace(/^domain:/i, '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./i, '')
    .toLowerCase();
}

function domainMatches(postDomain, ruleDomain) {
  return Boolean(postDomain && ruleDomain && (postDomain === ruleDomain || postDomain.endsWith(`.${ruleDomain}`)));
}

function startWeight(model, feature) {
  if (model.start && Object.hasOwn(model.start, feature)) return model.start[feature];
  return feature.startsWith('s:') ? Xift.SIGNALS[feature.slice(2)]?.weight ?? 0 : 0;
}

function weightOf(model, feature) {
  if (model.weights && Object.hasOwn(model.weights, feature)) return model.weights[feature];
  return startWeight(model, feature);
}

function sparseFeatures(post) {
  const features = Xift.detectSignals(post).map((name) => `s:${name}`);
  const handle = normaliseHandle(post.handle);
  const domain = normaliseDomain(post.cardDomain);
  if (handle) features.push(`a:${handle}`);
  if (domain) features.push(`d:${domain}`);
  return features;
}

function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function normOf(arr) {
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i] * arr[i];
  return Math.sqrt(sum);
}

function centerNorm(vector, mu) {
  const out = new Float64Array(vector.length);
  let n2 = 0;
  for (let i = 0; i < vector.length; i++) {
    const c = vector[i] - (mu[i] || 0);
    out[i] = c;
    n2 += c * c;
  }
  if (n2 > 0) {
    const inv = 1 / Math.sqrt(n2);
    for (let i = 0; i < out.length; i++) out[i] *= inv;
  }
  return out;
}

let cachedSeedMean = null;
let cachedSeedSource = null;

function seedMean(size, seeds = Xift.SEEDS || []) {
  if (cachedSeedMean && cachedSeedSource === seeds && cachedSeedMean.length === size) return cachedSeedMean;
  const mean = new Float64Array(size);
  let count = 0;
  for (const s of seeds) {
    if (!s.v) continue;
    const v = unpackVector(s.v);
    if (v.length !== size) continue;
    for (let i = 0; i < size; i++) mean[i] += v[i];
    count += 1;
  }
  if (count) for (let i = 0; i < size; i++) mean[i] /= count;
  cachedSeedMean = mean;
  cachedSeedSource = seeds;
  return mean;
}

// Largest eigenvalue of the data's weighted second-moment matrix. The cheap bound,
// the sum of squared row norms, grows with history and would shrink the step until
// new clicks barely registered.
function largestEigenvalue(rows, denseSize, ngSize, slot, length) {
  let vector = new Float64Array(length);
  for (let i = 0; i < length; i++) vector[i] = 1 + (i % 7);
  let eigenvalue = 0;
  const next = new Float64Array(length);
  for (let round = 0; round < POWER_ROUNDS; round++) {
    next.fill(0);
    for (const r of rows) {
      let sum = 0;
      if (r.v) for (let i = 0; i < denseSize; i++) sum += vector[i] * r.v[i];
      if (ngSize && r.ng) {
        const { idxs, vals } = r.ng;
        for (let k = 0; k < idxs.length; k++) sum += vector[denseSize + idxs[k]] * vals[k];
      }
      for (const f of r.f) sum += vector[slot.get(f)];
      sum *= r.w;
      if (r.v) for (let i = 0; i < denseSize; i++) next[i] += sum * r.v[i];
      if (ngSize && r.ng) {
        const { idxs, vals } = r.ng;
        for (let k = 0; k < idxs.length; k++) next[denseSize + idxs[k]] += sum * vals[k];
      }
      for (const f of r.f) next[slot.get(f)] += sum;
    }
    eigenvalue = normOf(next);
    if (!eigenvalue) return 0;
    const inv = 1 / eigenvalue;
    for (let i = 0; i < length; i++) vector[i] = next[i] * inv;
  }
  return eigenvalue;
}

// People click Slop far more than they click Not slop, and a model fed only Slop
// learns that everything is slop. Posts scrolled past unmarked are mostly fine, so
// the average post seen stands in as a keep, sized to the imbalance in the clicks.
function feedKeepRow(model, rows, denseSize, hasNg) {
  // Keeps count once regardless of weight, so weighting corrections up doesn't shrink the anchor.
  const imbalance = model.examples.reduce((sum, e) => sum + (e.y ? e.w : -1), 0);
  const { FEED_KEEP } = Xift.Tuning;
  if (imbalance <= 0 || !FEED_KEEP) return null;

  let v = null;
  if (denseSize) {
    const source = model.seenSum?.length === denseSize ? [model.seenSum] : rows.filter((r) => r.v).map((r) => r.v);
    if (source.length) {
      const sum = new Float64Array(denseSize);
      for (const vec of source) for (let i = 0; i < denseSize; i++) sum[i] += vec[i];
      const norm = normOf(sum) || 1;
      for (let i = 0; i < denseSize; i++) sum[i] /= norm;
      v = sum;
    }
  }

  let ng = null;
  if (hasNg) {
    const acc = new Float64Array(NG_DIM);
    if (model.seenNgSum) {
      const seenNg = unpackFloat32(model.seenNgSum, NG_DIM);
      for (let i = 0; i < NG_DIM; i++) acc[i] = seenNg[i];
    } else {
      for (const r of rows) {
        if (!r.ng) continue;
        const { idxs, vals } = r.ng;
        for (let k = 0; k < idxs.length; k++) acc[idxs[k]] += vals[k];
      }
    }
    const norm = normOf(acc);
    if (norm > 0) {
      const inv = 1 / norm;
      const nz = [];
      for (let i = 0; i < NG_DIM; i++) if (acc[i] !== 0) nz.push(i);
      const idxs = new Uint16Array(nz.length);
      const vals = new Float32Array(nz.length);
      for (let k = 0; k < nz.length; k++) {
        idxs[k] = nz[k];
        vals[k] = acc[nz[k]] * inv;
      }
      ng = { idxs, vals };
    }
  }

  if (!v && !ng) return null;
  return { v, ng, f: [], y: 0, w: FEED_KEEP * imbalance };
}

Xift.addSeen = (model, sum, count, ngSum = null) => {
  if (!count) return;
  if (sum?.length) {
    model.seenSum = sum.map((x, i) => Math.round(((model.seenSum?.[i] || 0) + x) * 1e3) / 1e3);
  }
  model.seenCount = (model.seenCount || 0) + count;
  if (ngSum?.length === NG_DIM) {
    const prev = unpackFloat32(model.seenNgSum, NG_DIM);
    for (let i = 0; i < NG_DIM; i++) prev[i] += ngSum[i];
    model.seenNgSum = packFloat32(prev);
  }
};

// Accelerated gradient descent, with a step set from the logistic loss's largest
// possible curvature, so it needs no tuning per user.
function fit(model, seeds) {
  const { BIAS, RIDGE, NG_RIDGE, AUTHOR_RIDGE, SIGNAL_RIDGE, ITERATIONS, SEED_WEIGHT } = Xift.Tuning;
  const rows = [
    ...seeds.map((s) => ({
      v: s.v ? unpackVector(s.v) : null,
      ng: s.g ? Xift.unpackSparseNg(s.g) : null,
      f: [],
      y: s.y,
      w: s.w ?? SEED_WEIGHT,
    })),
    ...model.examples.map((e) => ({
      v: e.v ? unpackVector(e.v) : null,
      ng: e.g ? Xift.unpackSparseNg(e.g) : null,
      f: e.f || [],
      y: e.y,
      w: e.w,
    })),
  ].filter((r) => r.w > 0);

  const denseSize = rows.find((r) => r.v)?.v.length || 0;
  const hasNg = rows.some((r) => r.ng?.idxs.length);
  const ngSize = hasNg ? NG_DIM : 0;
  const feedKeep = feedKeepRow(model, rows, denseSize, hasNg);
  if (feedKeep) rows.push(feedKeep);

  const names = [...new Set(rows.flatMap((r) => r.f))];
  const denseTotal = denseSize + ngSize;
  const slot = new Map(names.map((name, i) => [name, denseTotal + i]));
  const totalDim = denseTotal + names.length;
  const start = new Float64Array(totalDim);
  const ridge = new Float64Array(totalDim);
  ridge.fill(RIDGE, 0, denseSize);
  ridge.fill(NG_RIDGE, denseSize, denseTotal);
  for (const name of names) {
    const idx = slot.get(name);
    start[idx] = startWeight(model, name);
    ridge[idx] = name.startsWith('s:') ? SIGNAL_RIDGE : AUTHOR_RIDGE;
  }

  const maxRidge = Math.max(RIDGE, NG_RIDGE, AUTHOR_RIDGE, SIGNAL_RIDGE);
  const eig = rows.length ? largestEigenvalue(rows, denseSize, ngSize, slot, totalDim) : 0;
  const step = 1 / (0.25 * POWER_MARGIN * eig + maxRidge);

  const current = Float64Array.from(start);
  const lookahead = Float64Array.from(start);
  const gradient = new Float64Array(totalDim);

  for (let iteration = 1; iteration <= ITERATIONS; iteration++) {
    for (let i = 0; i < totalDim; i++) gradient[i] = ridge[i] * (lookahead[i] - start[i]);
    for (const r of rows) {
      let sum = BIAS;
      if (r.v) for (let i = 0; i < denseSize; i++) sum += lookahead[i] * r.v[i];
      if (ngSize && r.ng) {
        const { idxs, vals } = r.ng;
        for (let k = 0; k < idxs.length; k++) sum += lookahead[denseSize + idxs[k]] * vals[k];
      }
      for (const f of r.f) sum += lookahead[slot.get(f)];
      const clamped = Math.max(-500, Math.min(500, sum));
      const residual = r.w * (1 / (1 + Math.exp(-clamped)) - r.y);
      if (r.v) for (let i = 0; i < denseSize; i++) gradient[i] += residual * r.v[i];
      if (ngSize && r.ng) {
        const { idxs, vals } = r.ng;
        for (let k = 0; k < idxs.length; k++) gradient[denseSize + idxs[k]] += residual * vals[k];
      }
      for (const f of r.f) gradient[slot.get(f)] += residual;
    }
    const momentum = (iteration - 1) / (iteration + 2);
    for (let i = 0; i < totalDim; i++) {
      const wNew = lookahead[i] - step * gradient[i];
      lookahead[i] = wNew + momentum * (wNew - current[i]);
      current[i] = wNew;
    }
  }

  model.bias = BIAS;
  model.dense = Array.from(current.subarray(0, denseSize), (w) => Math.round(w * 1e4) / 1e4);
  model.ng = ngSize ? Array.from(current.subarray(denseSize, denseTotal), (w) => Math.round(w * 1e4) / 1e4) : [];
  model.weights = Object.fromEntries(names.map((name) => [name, Math.round(current[slot.get(name)] * 1e4) / 1e4]));
}

function pruneUnknownSignals(map) {
  const clean = {};
  for (const [feature, weight] of Object.entries(map || {})) {
    if (typeof weight !== 'number' || !Number.isFinite(weight)) continue;
    if (feature.startsWith('s:') && !Object.hasOwn(Xift.SIGNALS, feature.slice(2))) continue;
    clean[feature] = weight;
  }
  return clean;
}

Xift.newModel = (seeds = Xift.SEEDS || []) => {
  const model = {
    version: 3,
    bias: Xift.Tuning.BIAS,
    start: {},
    weights: {},
    dense: [],
    ng: [],
    seenSum: [],
    seenCount: 0,
    seenNgSum: '',
    mutedAuthors: [],
    tasteRules: [],
    examples: [],
    labels: 0,
  };
  fit(model, seeds);
  return model;
};

// Migrates v1 (word weights) and v2 (384d MiniLM) cleanly to v3 (256d Potion + Ng2k).
// Keeps learned author/domain/signal weights as starting points and drops unknown signals.
Xift.migrateModel = (saved, seeds = Xift.SEEDS || []) => {
  if (saved?.version === 3) {
    saved.start = pruneUnknownSignals(saved.start);
    saved.weights = pruneUnknownSignals(saved.weights);
    saved.dense = Array.isArray(saved.dense) ? saved.dense : [];
    saved.ng = Array.isArray(saved.ng) ? saved.ng : [];
    saved.seenSum = Array.isArray(saved.seenSum) ? saved.seenSum : [];
    saved.seenCount = Number.isFinite(saved.seenCount) ? saved.seenCount : 0;
    saved.seenNgSum = typeof saved.seenNgSum === 'string' ? saved.seenNgSum : '';
    saved.mutedAuthors = Array.isArray(saved.mutedAuthors) ? saved.mutedAuthors.map(normaliseHandle).filter(Boolean) : [];
    saved.tasteRules = Array.isArray(saved.tasteRules) ? saved.tasteRules : [];
    saved.examples = Array.isArray(saved.examples) ? saved.examples : [];
    saved.labels = Number.isFinite(saved.labels) ? saved.labels : 0;
    return saved;
  }
  const model = Xift.newModel(seeds);
  for (const [feature, weight] of Object.entries(saved?.weights || {})) {
    if (typeof weight !== 'number' || !Number.isFinite(weight)) continue;
    if (
      feature.startsWith('a:') ||
      feature.startsWith('d:') ||
      (feature.startsWith('s:') && Object.hasOwn(Xift.SIGNALS, feature.slice(2)))
    ) {
      model.start[feature] = weight;
    }
  }
  model.labels = Number.isFinite(saved?.labels) ? saved.labels : 0;
  if (Object.keys(model.start).length) fit(model, seeds);
  return model;
};

function sameExample(example, idHash, packed, features) {
  if (idHash && example.h) return example.h === idHash;
  if (packed === null || !example.v) return false;
  return example.v === packed && (example.f || []).join() === features.join();
}

function classifyRule(rule) {
  const raw = String(rule?.text || '').trim();
  if (!raw) return null;
  if (raw.startsWith('@')) return { kind: 'handle', value: normaliseHandle(raw), y: rule.y ? 1 : 0 };
  if (/^domain:/i.test(raw)) return { kind: 'domain', value: normaliseDomain(raw), y: rule.y ? 1 : 0 };
  return { kind: 'nl', value: raw, y: rule.y ? 1 : 0, v: rule.v || null };
}

function tasteDelta(model, vector, nlRules, seeds = Xift.SEEDS || []) {
  if (!vector || !nlRules.length) return { hideBoost: 0, keepShield: 0 };
  const hasFeed = (model.seenCount || 0) >= MIN_FEED_COUNT && model.seenSum?.length === vector.length;
  const mu = hasFeed ? model.seenSum.map((x) => x / model.seenCount) : seedMean(vector.length, seeds);
  const vc = centerNorm(vector, mu);
  const hideFloor = hasFeed ? TASTE_HIDE_FLOOR_FEED : TASTE_HIDE_FLOOR_COLD;
  let maxHide = -Infinity;
  let maxKeep = -Infinity;
  for (const rule of nlRules) {
    if (!rule.v) continue;
    const rv = unpackVector(rule.v);
    if (rv.length !== vector.length) continue;
    const sim = dot(vc, centerNorm(rv, mu));
    if (rule.y === 1) {
      if (sim > maxHide) maxHide = sim;
    } else if (sim > maxKeep) {
      maxKeep = sim;
    }
  }
  const hideBoost = maxHide > -Infinity ? TASTE_SCALE * Math.max(0, maxHide - hideFloor) : 0;
  const keepShield = maxKeep > -Infinity ? TASTE_SCALE * Math.max(0, maxKeep - TASTE_KEEP_FLOOR) : 0;
  return { hideBoost, keepShield };
}

Xift.judge = (model, post, vector = null, ng = null, seeds = Xift.SEEDS || []) => {
  const idHash = post.idHash || Xift.hashId(post.id);
  const features = sparseFeatures(post);
  const packed = vector ? Xift.packVector(vector) : null;

  // 1. Explicit user verdict persists across reloads (including media-only posts via idHash).
  const own = (model.examples || []).find((e) => sameExample(e, idHash, packed, features));
  if (own) return { score: own.y, logit: own.y ? Infinity : -Infinity, reasons: [], mine: Boolean(own.y === 1 && own.m) };

  // 2. Deterministic author/domain overrides and muted accounts.
  const handle = normaliseHandle(post.handle);
  const domain = normaliseDomain(post.cardDomain);
  const parsedRules = (model.tasteRules || []).map(classifyRule).filter(Boolean);
  const nlRules = [];
  let hideRuleHit = null;
  for (const r of parsedRules) {
    if (r.kind === 'handle' && handle && r.value === handle) {
      if (r.y === 0) return { score: 0, logit: -Infinity, reasons: [], keptByRule: true };
      hideRuleHit = 'your taste rule';
    } else if (r.kind === 'domain' && domainMatches(domain, r.value)) {
      if (r.y === 0) return { score: 0, logit: -Infinity, reasons: [], keptByRule: true };
      hideRuleHit = hideRuleHit || 'your taste rule';
    } else if (r.kind === 'nl') {
      nlRules.push(r);
    }
  }
  if (handle && (model.mutedAuthors || []).includes(handle)) {
    return { score: 1, logit: Infinity, reasons: ['author you muted'], muted: true };
  }
  if (hideRuleHit) {
    return { score: 1, logit: Infinity, reasons: [hideRuleHit] };
  }

  // 3. Logistic regression + additive hinged NL taste rules.
  let sum = model.bias;
  const parts = [];
  for (const f of features) {
    const weight = weightOf(model, f);
    sum += weight;
    if (weight > 0.1) {
      const label = f.startsWith('s:')
        ? Xift.SIGNALS[f.slice(2)]?.label
        : f.startsWith('d:')
          ? 'a link domain you sifted'
          : 'an author you sifted';
      if (label) parts.push([label, weight]);
    }
  }

  let textContrib = 0;
  if (vector && model.dense?.length === vector.length) {
    textContrib += dot(model.dense, vector);
  }
  if (model.ng?.length === NG_DIM) {
    const ngVec = ng || Xift.extractNg(Xift.scoringText(post));
    const { idxs, vals } = ngVec;
    for (let k = 0; k < idxs.length; k++) textContrib += model.ng[idxs[k]] * vals[k];
  }
  sum += textContrib;
  if (textContrib > 0.5) parts.push(['reads like slop', textContrib]);

  const { hideBoost, keepShield } = tasteDelta(model, vector, nlRules, seeds);
  sum += hideBoost - keepShield;
  if (hideBoost > 0.5) parts.push(['matches your taste rule', hideBoost]);

  parts.sort((a, b) => b[1] - a[1]);
  const clamped = Math.max(-500, Math.min(500, sum));
  return {
    score: 1 / (1 + Math.exp(-clamped)),
    logit: sum,
    reasons: parts.slice(0, 3).map(([label]) => label),
  };
};

Xift.train = (model, post, vector, isSlop, weight = 1, seeds = Xift.SEEDS || [], opts = {}) => {
  const idHash = post.idHash || Xift.hashId(post.id);
  const packed = vector ? Xift.packVector(vector) : null;
  const ngPacked = Xift.packSparseNg(Xift.extractNg(Xift.scoringText(post)));
  const features = sparseFeatures(post);
  const earlier = model.examples.findIndex((e) => sameExample(e, idHash, packed, features));
  if (earlier >= 0) model.examples.splice(earlier, 1);
  else model.labels += 1;
  const entry = { h: idHash, v: packed, g: ngPacked, f: features, y: isSlop ? 1 : 0, w: weight };
  if (opts.mine) entry.m = 1;
  model.examples.push(entry);
  if (model.examples.length > MAX_EXAMPLES) model.examples.shift();
  fit(model, seeds);
};

Xift.muteAuthor = (model, handle) => {
  const clean = normaliseHandle(handle);
  if (!clean) return false;
  model.mutedAuthors = model.mutedAuthors || [];
  if (model.mutedAuthors.includes(clean)) return false;
  model.mutedAuthors.push(clean);
  return true;
};

Xift.unmuteAuthor = (model, handle) => {
  const clean = normaliseHandle(handle);
  if (!clean || !model.mutedAuthors?.length) return false;
  const next = model.mutedAuthors.filter((h) => h !== clean);
  if (next.length === model.mutedAuthors.length) return false;
  model.mutedAuthors = next;
  return true;
};

Xift.exportModel = (model, settings = {}) => ({
  format: 'xift-v3',
  exportedAt: new Date().toISOString(),
  settings: {
    enabled: Boolean(settings.enabled ?? true),
    strictness: ['calm', 'balanced', 'strict'].includes(settings.strictness) ? settings.strictness : 'balanced',
    mode: ['collapse', 'remove'].includes(settings.mode) ? settings.mode : 'collapse',
    scope: ['home', 'replies'].includes(settings.scope) ? settings.scope : 'home',
  },
  model: {
    version: 3,
    bias: model.bias,
    start: pruneUnknownSignals(model.start),
    weights: pruneUnknownSignals(model.weights),
    dense: [...(model.dense || [])],
    ng: [...(model.ng || [])],
    seenSum: [...(model.seenSum || [])],
    seenCount: model.seenCount || 0,
    seenNgSum: model.seenNgSum || '',
    mutedAuthors: [...(model.mutedAuthors || [])],
    tasteRules: (model.tasteRules || []).map((r) => ({ text: r.text, y: r.y ? 1 : 0, ...(r.v ? { v: r.v } : {}) })),
    examples: (model.examples || []).map((e) => ({
      h: e.h || '',
      v: e.v || null,
      g: e.g || '',
      f: [...(e.f || [])],
      y: e.y ? 1 : 0,
      w: e.w,
      ...(e.m ? { m: 1 } : {}),
    })),
    labels: model.labels || 0,
  },
});

Xift.importModel = (raw) => {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || typeof data !== 'object' || data.format !== 'xift-v3') {
    throw new Error('Unrecognised file format (expected xift-v3).');
  }
  const m = data.model;
  if (!m || typeof m !== 'object' || m.version !== 3) {
    throw new Error('Unsupported Xift model version.');
  }
  if (!Array.isArray(m.dense) || !Array.isArray(m.ng) || !Array.isArray(m.examples)) {
    throw new Error('Corrupt Xift model arrays.');
  }
  if (m.examples.length > MAX_EXAMPLES) {
    throw new Error(`Too many examples (max ${MAX_EXAMPLES}).`);
  }
  if (!m.dense.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new Error('Invalid dense weights.');
  }
  if (m.ng.length && (m.ng.length !== NG_DIM || !m.ng.every((n) => typeof n === 'number' && Number.isFinite(n)))) {
    throw new Error('Invalid n-gram weights.');
  }
  const examples = m.examples.map((e) => {
    if (!e || typeof e !== 'object' || (e.y !== 0 && e.y !== 1) || typeof e.w !== 'number' || !Number.isFinite(e.w) || e.w < 0) {
      throw new Error('Invalid training example.');
    }
    if (!Array.isArray(e.f) || !e.f.every((f) => typeof f === 'string')) {
      throw new Error('Invalid example feature list.');
    }
    const cleanF = e.f.filter((f) => !f.startsWith('s:') || Object.hasOwn(Xift.SIGNALS, f.slice(2)));
    const entry = {
      h: typeof e.h === 'string' ? e.h : '',
      v: typeof e.v === 'string' ? e.v : null,
      g: typeof e.g === 'string' ? e.g : '',
      f: cleanF,
      y: e.y,
      w: e.w,
    };
    if (e.m) entry.m = 1;
    return entry;
  });
  const tasteRules = (Array.isArray(m.tasteRules) ? m.tasteRules : []).map((r) => {
    if (!r || typeof r !== 'object' || typeof r.text !== 'string' || (r.y !== 0 && r.y !== 1)) {
      throw new Error('Invalid taste rule.');
    }
    return { text: r.text.trim(), y: r.y, ...(typeof r.v === 'string' && r.v ? { v: r.v } : {}) };
  }).filter((r) => r.text);

  const model = {
    version: 3,
    bias: typeof m.bias === 'number' && Number.isFinite(m.bias) ? m.bias : Xift.Tuning.BIAS,
    start: pruneUnknownSignals(m.start),
    weights: pruneUnknownSignals(m.weights),
    dense: [...m.dense],
    ng: [...m.ng],
    seenSum: Array.isArray(m.seenSum) && m.seenSum.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [...m.seenSum] : [],
    seenCount: Number.isFinite(m.seenCount) && m.seenCount >= 0 ? Math.floor(m.seenCount) : 0,
    seenNgSum: typeof m.seenNgSum === 'string' ? m.seenNgSum : '',
    mutedAuthors: [...new Set((Array.isArray(m.mutedAuthors) ? m.mutedAuthors : []).map(normaliseHandle).filter(Boolean))],
    tasteRules,
    examples,
    labels: Number.isFinite(m.labels) && m.labels >= 0 ? Math.floor(m.labels) : examples.length,
  };
  const s = data.settings || {};
  const settings = {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : true,
    strictness: ['calm', 'balanced', 'strict'].includes(s.strictness) ? s.strictness : 'balanced',
    mode: ['collapse', 'remove'].includes(s.mode) ? s.mode : 'collapse',
    scope: ['home', 'replies'].includes(s.scope) ? s.scope : 'home',
  };
  return { model, settings };
};
