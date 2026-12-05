globalThis.Xift = globalThis.Xift || {};

// Pure-JS static WordPiece embedder for per-row symmetric int8 potion.bin.
// Runs directly in the MV3 service worker, browser demo and Node tests with zero WASM.
(() => {
  const MAGIC = 0x54464958; // 'XIFT' little-endian
  const MAX_TOKENS = 128;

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

  function wordPiece(word, vocab, unkId) {
    if (word.length > 100) return unkId !== undefined ? [unkId] : [];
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
      if (id === undefined) return unkId !== undefined ? [unkId] : [];
      pieces.push(id);
      start = end;
    }
    return pieces;
  }

  Xift.loadEmbedder = (input, vocabText) => {
    const raw = ArrayBuffer.isView(input)
      ? input.byteOffset % 4 === 0
        ? { buffer: input.buffer, offset: input.byteOffset, length: input.byteLength }
        : { buffer: input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength), offset: 0, length: input.byteLength }
      : { buffer: input, offset: 0, length: input.byteLength };
    if (raw.length < 16) throw new Error('Invalid potion.bin: truncated header');

    const header = new DataView(raw.buffer, raw.offset, 16);
    if (header.getUint32(0, true) !== MAGIC || header.getUint32(4, true) !== 1) {
      throw new Error('Invalid potion.bin header');
    }
    const vocabSize = header.getUint32(8, true);
    const dim = header.getUint32(12, true);
    const scalesBytes = vocabSize * 4;
    if (raw.length < 16 + scalesBytes + vocabSize * dim) {
      throw new Error('Invalid potion.bin: truncated payload');
    }

    const scales = new Float32Array(raw.buffer, raw.offset + 16, vocabSize);
    const qMat = new Int8Array(raw.buffer, raw.offset + 16 + scalesBytes, vocabSize * dim);
    const vocab = new Map();
    const lines = vocabText.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const token = lines[i].replace(/\r$/, '');
      if (token) vocab.set(token, i);
    }
    const unkId = vocab.get('[UNK]');

    function embed(text) {
      const vec = new Float32Array(dim);
      if (!text) return vec;
      const ids = [];
      for (const word of basicTokens(String(text))) {
        for (const id of wordPiece(word, vocab, unkId)) {
          if (id < vocabSize) ids.push(id);
          if (ids.length >= MAX_TOKENS) break;
        }
        if (ids.length >= MAX_TOKENS) break;
      }
      for (let k = 0; k < ids.length; k++) {
        const id = ids[k];
        const base = id * dim;
        const sc = scales[id];
        for (let d = 0; d < dim; d++) vec[d] += qMat[base + d] * sc;
      }
      let normSq = 0;
      for (let d = 0; d < dim; d++) normSq += vec[d] * vec[d];
      if (normSq > 0) {
        const inv = 1 / Math.sqrt(normSq);
        for (let d = 0; d < dim; d++) vec[d] *= inv;
      }
      return vec;
    }

    return { dim, vocabSize, embed };
  };
})();
