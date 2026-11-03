// Service workers can't dynamically import the WASM runtime, so the model runs
// in an offscreen page and this worker only opens it and relays requests.
let opening = null;

async function ensureOffscreen() {
  // hasDocument turns true before the page has loaded, and a message sent then has
  // no listener to reach, so a load in progress must be waited for.
  if ((await chrome.offscreen.hasDocument()) && !opening) return;
  opening ??= chrome.offscreen
    .createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Runs the local text embedding model that scores posts.',
    })
    .finally(() => {
      opening = null;
    });
  await opening;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type !== 'embed') return false;
  ensureOffscreen()
    .then(() => chrome.runtime.sendMessage({ type: 'embed-run', texts: message.texts }))
    .then(reply)
    .catch((error) => reply({ error: String(error) }));
  return true;
});
