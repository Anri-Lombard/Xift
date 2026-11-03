globalThis.Xift = globalThis.Xift || {};

// Logistic regression over writing signals, the author and the post's embedding.
// It refits over every stored example on each click. The ridge pulls weights back
// to where they started, so a handful of clicks can't swing the whole feed, and
// the bias stays fixed because hiding should need evidence.
const MAX_EXAMPLES = 1500;
const POWER_ROUNDS = 12;
const POWER_MARGIN = 1.3;

// A signal covers a whole class of posts, so it moves far less per click than an
// author or the embedding does.
Xift.Tuning = { BIAS: -2.5, RIDGE: 0.3, SIGNAL_RIDGE: 3, ITERATIONS: 60, SEED_WEIGHT: 0.5, FEED_KEEP: 0.1 };
Xift.LABEL_WEIGHTS = { slop: 1, keep: 1, bookmark: 1, like: 0.4 };
Xift.THRESHOLDS = { calm: 0.7, balanced: 0.5, strict: 0.3 };

// One signed byte per dimension. Unit vectors of this size rarely pass 0.5 in any
// dimension, so the scale spends the byte on the range that occurs.
Xift.packVector = (vector) => {
  const bytes = new Uint8Array(vector.length);
  vector.forEach((v, i) => {
    bytes[i] = Math.max(-127, Math.min(127, Math.round(v * 254))) & 0xff;
  });
  return btoa(String.fromCharCode(...bytes));
};

function unpackVector(packed) {
  const binary = atob(packed);
  const vector = new Float64Array(binary.length);
  for (let i = 0; i < binary.length; i++) vector[i] = ((binary.charCodeAt(i) << 24) >> 24) / 254;
  return vector;
}

function startWeight(model, feature) {
  if (feature in model.start) return model.start[feature];
  return feature.startsWith('s:') ? Xift.SIGNALS[feature.slice(2)].weight : 0;
}

function weightOf(model, feature) {
  return feature in model.weights ? model.weights[feature] : startWeight(model, feature);
}

function sparseFeatures(post) {
  const features = Xift.detectSignals(post).map((name) => `s:${name}`);
  if (post.handle) features.push(`a:${post.handle}`);
  return features;
}

function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

// Largest eigenvalue of the data's weighted second-moment matrix. The cheap bound,
// the sum of squared row norms, grows with history and would shrink the step until
// new clicks barely registered.
function largestEigenvalue(rows, size, slot, length) {
  let vector = new Float64Array(length).map((_, i) => 1 + (i % 7));
  let eigenvalue = 0;
  for (let round = 0; round < POWER_ROUNDS; round++) {
    const next = new Float64Array(length);
    for (const r of rows) {
      let sum = 0;
      if (r.v) for (let i = 0; i < size; i++) sum += vector[i] * r.v[i];
      for (const f of r.f) sum += vector[slot.get(f)];
      sum *= r.w;
      if (r.v) for (let i = 0; i < size; i++) next[i] += sum * r.v[i];
      for (const f of r.f) next[slot.get(f)] += sum;
    }
    eigenvalue = Math.hypot(...next);
    if (!eigenvalue) return 0;
    vector = next.map((x) => x / eigenvalue);
  }
  return eigenvalue;
}

// People click Slop far more than they click Not slop, and a model fed only Slop
// learns that everything is slop. Posts scrolled past unmarked are mostly fine, so
// the average post seen stands in as a keep, sized to the imbalance in the clicks.
function feedKeepRow(model, rows) {
  const imbalance = model.examples.reduce((sum, e) => sum + (e.y ? e.w : -e.w), 0);
  const { FEED_KEEP } = Xift.Tuning;
  if (imbalance <= 0 || !FEED_KEEP) return null;
  const source = model.seenSum?.length ? [model.seenSum] : rows.filter((r) => r.v).map((r) => r.v);
  const sum = new Float64Array(source[0].length);
  for (const vector of source) for (let i = 0; i < sum.length; i++) sum[i] += vector[i];
  const norm = Math.hypot(...sum) || 1;
  return { v: sum.map((x) => x / norm), f: [], y: 0, w: FEED_KEEP * imbalance };
}

Xift.addSeen = (model, sum, count) => {
  if (!count) return;
  model.seenSum = sum.map((x, i) => Math.round(((model.seenSum?.[i] || 0) + x) * 1e3) / 1e3);
};

// Accelerated gradient descent, with a step set from the logistic loss's largest
// possible curvature, so it needs no tuning per user.
function fit(model, seeds) {
  const { BIAS, RIDGE, SIGNAL_RIDGE, ITERATIONS, SEED_WEIGHT } = Xift.Tuning;
  const rows = [
    ...seeds.map((s) => ({ v: unpackVector(s.v), f: [], y: s.y, w: s.w ?? SEED_WEIGHT })),
    ...model.examples.map((e) => ({ v: e.v ? unpackVector(e.v) : null, f: e.f, y: e.y, w: e.w })),
  ].filter((r) => r.w > 0);
  const feedKeep = feedKeepRow(model, rows);
  if (feedKeep) rows.push(feedKeep);
  const size = rows.find((r) => r.v)?.v.length || 0;
  const names = [...new Set(rows.flatMap((r) => r.f))];
  const slot = new Map(names.map((name, i) => [name, size + i]));
  const start = new Float64Array(size + names.length);
  const ridge = new Float64Array(size + names.length).fill(RIDGE);
  names.forEach((name) => {
    start[slot.get(name)] = startWeight(model, name);
    if (name.startsWith('s:')) ridge[slot.get(name)] = SIGNAL_RIDGE;
  });

  const curvature = 0.25 * POWER_MARGIN * largestEigenvalue(rows, size, slot, start.length) + Math.max(RIDGE, SIGNAL_RIDGE);
  const step = 1 / curvature;

  let current = Float64Array.from(start);
  let lookahead = Float64Array.from(start);
  let previous = Float64Array.from(start);
  const gradient = new Float64Array(start.length);
  for (let iteration = 1; iteration <= ITERATIONS; iteration++) {
    for (let i = 0; i < gradient.length; i++) gradient[i] = ridge[i] * (lookahead[i] - start[i]);
    for (const r of rows) {
      let sum = BIAS;
      if (r.v) for (let i = 0; i < size; i++) sum += lookahead[i] * r.v[i];
      for (const f of r.f) sum += lookahead[slot.get(f)];
      const residual = r.w * (1 / (1 + Math.exp(-sum)) - r.y);
      if (r.v) for (let i = 0; i < size; i++) gradient[i] += residual * r.v[i];
      for (const f of r.f) gradient[slot.get(f)] += residual;
    }
    previous = current;
    current = lookahead.map((w, i) => w - step * gradient[i]);
    const momentum = (iteration - 1) / (iteration + 2);
    lookahead = current.map((w, i) => w + momentum * (w - previous[i]));
  }

  model.bias = BIAS;
  model.dense = Array.from(current.subarray(0, size), (w) => Math.round(w * 1e4) / 1e4);
  model.weights = Object.fromEntries(names.map((name) => [name, Math.round(current[slot.get(name)] * 1e4) / 1e4]));
}

Xift.newModel = (seeds = Xift.SEEDS || []) => {
  const model = { version: 2, bias: Xift.Tuning.BIAS, start: {}, weights: {}, dense: [], examples: [], labels: 0 };
  fit(model, seeds);
  return model;
};

// Version 1 kept word weights and no vectors, so there is nothing to refit on. Its
// signal and author weights still hold what the user taught, so they become starts.
Xift.migrateModel = (saved) => {
  if (saved?.version === 2) return saved;
  const model = Xift.newModel();
  for (const [feature, weight] of Object.entries(saved?.weights || {})) {
    if (feature.startsWith('a:') || (feature.startsWith('s:') && Object.hasOwn(Xift.SIGNALS, feature.slice(2)))) {
      model.start[feature] = weight;
    }
  }
  model.labels = saved?.labels || 0;
  return model;
};

Xift.judge = (model, post, vector) => {
  let sum = model.bias;
  const parts = [];
  for (const f of sparseFeatures(post)) {
    const weight = weightOf(model, f);
    sum += weight;
    if (weight > 0.1) parts.push([f.startsWith('s:') ? Xift.SIGNALS[f.slice(2)].label : 'an author you sifted', weight]);
  }
  if (vector && model.dense.length) {
    const similarity = dot(model.dense, vector);
    sum += similarity;
    if (similarity > 0.5) parts.push(['reads like slop', similarity]);
  }
  parts.sort((a, b) => b[1] - a[1]);
  return { score: 1 / (1 + Math.exp(-sum)), reasons: parts.slice(0, 3).map(([label]) => label) };
};

Xift.train = (model, post, vector, isSlop, weight = 1, seeds = Xift.SEEDS || []) => {
  const packed = vector ? Xift.packVector(vector) : null;
  // A second verdict on the same post replaces the first, so Slop then Not slop
  // cancels out. The vector identifies the post without storing its id.
  const earlier = packed === null ? -1 : model.examples.findIndex((e) => e.v === packed);
  if (earlier >= 0) model.examples.splice(earlier, 1);
  else model.labels += 1;
  model.examples.push({ v: packed, f: sparseFeatures(post), y: isSlop ? 1 : 0, w: weight });
  if (model.examples.length > MAX_EXAMPLES) model.examples.shift();
  fit(model, seeds);
};
