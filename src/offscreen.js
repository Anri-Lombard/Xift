import * as ort from '../vendor/ort/ort.wasm.min.mjs';

const MAX_TOKENS = 128;
// The model holds a few hundred MB, so it leaves memory when the feed goes quiet.
const IDLE_CLOSE_MS = 5 * 60 * 1000;
const CLS = '[CLS]';
const SEP = '[SEP]';
const UNK = '[UNK]';

ort.env.wasm.wasmPaths = chrome.runtime.getURL('vendor/ort/');
// Threaded WASM needs cross-origin isolation, which extension pages don't have.
ort.env.wasm.numThreads = 1;

let idleTimer;
let inFlight = 0;
const ready = (async () => {
  const vocabText = await (await fetch(chrome.runtime.getURL('model/vocab.txt'))).text();
  const vocab = new Map(vocabText.split('\n').map((token, index) => [token.trim(), index]));
  const session = await ort.InferenceSession.create(chrome.runtime.getURL('model/model_quantized.onnx'), {
    executionProviders: ['wasm'],
  });
  return { vocab, session };
})();

// Matches BERT's uncased tokenizer: lowercase, strip accents, split punctuation
// and CJK characters, then greedy longest-match WordPiece.
function basicTokens(text) {
  const normalised = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\u{FFFD}]/gu, (c) => (/\s/.test(c) ? ' ' : ''))
    .replace(/[\p{P}\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E一-鿿㐀-䶿豈-﫿\u{20000}-\u{2FA1F}]/gu, ' $& ');
  return normalised.split(/\s+/).filter(Boolean);
}

function wordPiece(word, vocab) {
  if (word.length > 100) return [vocab.get(UNK)];
  const pieces = [];
  let start = 0;
  while (start < word.length) {
    let end = word.length;
    let id;
    while (start < end) {
      const piece = (start > 0 ? '##' : '') + word.slice(start, end);
      id = vocab.get(piece);
      if (id !== undefined) break;
      end -= 1;
    }
    if (id === undefined) return [vocab.get(UNK)];
    pieces.push(id);
    start = end;
  }
  return pieces;
}

function encode(text, vocab) {
  const ids = [vocab.get(CLS)];
  for (const word of basicTokens(text)) {
    ids.push(...wordPiece(word, vocab));
    if (ids.length >= MAX_TOKENS - 1) break;
  }
  ids.length = Math.min(ids.length, MAX_TOKENS - 1);
  ids.push(vocab.get(SEP));
  return ids;
}

async function embedOne(text, { vocab, session }) {
  const ids = encode(text, vocab);
  const n = ids.length;
  const tensor = (values) => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), [1, n]);
  const output = await session.run({
    input_ids: tensor(ids),
    attention_mask: tensor(ids.map(() => 1)),
    token_type_ids: tensor(ids.map(() => 0)),
  });
  const { data, dims } = output.last_hidden_state;
  const size = dims[2];
  const vector = new Array(size).fill(0);
  for (let t = 0; t < n; t++) {
    for (let i = 0; i < size; i++) vector[i] += data[t * size + i];
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((v) => v / norm);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'embed-run') return false;
  clearTimeout(idleTimer);
  inFlight += 1;
  ready
    .then(async (model) => {
      const vectors = [];
      for (const text of message.texts) vectors.push(await embedOne(text, model));
      return { vectors };
    })
    .catch((error) => ({ error: String(error) }))
    .then(reply)
    .finally(() => {
      inFlight -= 1;
      if (!inFlight) idleTimer = setTimeout(() => window.close(), IDLE_CLOSE_MS);
    });
  return true;
});
