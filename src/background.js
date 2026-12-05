// Runs the pure-JS static embedding lookup in the service worker so every open X tab
// shares one ~17 MB copy that Chrome reclaims automatically after 30 idle seconds.
importScripts('embed.js');

let ready = null;

function loadModel() {
  ready ??= Promise.all([
    fetch(chrome.runtime.getURL('docs/model/potion.bin')).then((r) => {
      if (!r.ok) throw new Error(`potion.bin HTTP ${r.status}`);
      return r.arrayBuffer();
    }),
    fetch(chrome.runtime.getURL('docs/model/vocab.txt')).then((r) => {
      if (!r.ok) throw new Error(`vocab.txt HTTP ${r.status}`);
      return r.text();
    }),
  ])
    .then(([buffer, vocabText]) => Xift.loadEmbedder(buffer, vocabText))
    .catch((error) => {
      ready = null;
      throw error;
    });
  return ready;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== 'embed' || !Array.isArray(message.texts)) return false;
  loadModel()
    .then((embedder) => ({
      vectors: message.texts.map((text) => (text ? Array.from(embedder.embed(String(text))) : null)),
    }))
    .catch((error) => ({ error: String(error) }))
    .then(reply);
  return true;
});
