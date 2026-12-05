const DEFAULT_SETTINGS = { enabled: true, strictness: 'balanced', mode: 'collapse', scope: 'home' };

const today = document.getElementById('today');
const labels = document.getElementById('labels');
const reset = document.getElementById('reset');
const removeHint = document.getElementById('remove-hint');
const rulesCount = document.getElementById('rules-count');
const rulesHide = document.getElementById('rules-hide');
const rulesKeep = document.getElementById('rules-keep');
const saveRulesBtn = document.getElementById('save-rules');
const rulesStatus = document.getElementById('rules-status');
const mutedWrap = document.getElementById('muted-wrap');
const mutedChips = document.getElementById('muted-chips');
const exportBtn = document.getElementById('export-btn');
const importBtn = document.getElementById('import-btn');
const importFile = document.getElementById('import-file');
const ioStatus = document.getElementById('io-status');

let currentSettings = { ...DEFAULT_SETTINGS };
let currentStats = null;

function showToday(settings, stats) {
  document.body.classList.toggle('off', !settings.enabled);
  document.getElementById('state').textContent = settings.enabled ? 'On' : 'Off';
  removeHint.hidden = settings.mode !== 'remove';
  if (!settings.enabled) {
    today.textContent = "Off. Your feed isn't being filtered.";
  } else if (stats?.day === new Date().toLocaleDateString('en-CA') && stats.seen) {
    today.textContent = `Hid ${stats.hidden} of ${stats.seen} posts today.`;
  } else {
    today.textContent =
      settings.scope === 'replies'
        ? 'No posts checked yet today. Runs on x.com home and replies.'
        : 'No posts checked yet today. Runs on your x.com home feed.';
  }
}

function showTraining(count) {
  labels.textContent = count
    ? `Learned from ${count} ${count === 1 ? 'click' : 'clicks'}`
    : 'Click Slop or Not slop to teach it.';
  reset.hidden = !count;
}

function showRules(model) {
  const rules = model?.tasteRules || [];
  const muted = model?.mutedAuthors || [];
  rulesHide.value = rules.filter((r) => r.y === 1).map((r) => r.text).join('\n');
  rulesKeep.value = rules.filter((r) => r.y === 0).map((r) => r.text).join('\n');
  const total = rules.length + muted.length;
  rulesCount.textContent = total ? `${total}` : '';

  mutedChips.textContent = '';
  mutedWrap.hidden = !muted.length;
  for (const handle of muted) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = `@${handle} ×`;
    chip.title = `Unmute @${handle}`;
    chip.addEventListener('click', () => unmute(handle));
    mutedChips.append(chip);
  }
}

function syncRadioControls(settings) {
  document.getElementById('enabled').checked = settings.enabled;
  for (const name of ['strictness', 'mode', 'scope']) {
    const inputs = [...document.querySelectorAll(`input[name="${name}"]`)];
    const current = inputs.find((input) => input.value === settings[name]) || inputs[0];
    current.checked = true;
    current.closest('.choices').style.setProperty('--at', inputs.indexOf(current));
  }
}

function parseLines(text) {
  const seen = new Set();
  const out = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const key = line.toLowerCase();
    if (!line || seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

function isExactRule(line) {
  return line.startsWith('@') || /^domain:/i.test(line);
}

async function unmute(handle) {
  const saved = await chrome.storage.local.get('model');
  const model = Xift.migrateModel(saved.model);
  if (!Xift.unmuteAuthor(model, handle)) return;
  await chrome.storage.local.set({ model, rulesUpdated: Date.now() });
  showRules(model);
}

chrome.storage.local.get(['settings', 'stats', 'model'], (saved) => {
  currentSettings = { ...DEFAULT_SETTINGS, ...saved.settings };
  currentStats = saved.stats || null;
  const model = saved.model ? Xift.migrateModel(saved.model) : null;

  const save = (change) => {
    currentSettings = { ...currentSettings, ...change };
    chrome.storage.local.set({ settings: currentSettings });
    showToday(currentSettings, currentStats);
  };

  showToday(currentSettings, currentStats);
  showTraining(model?.labels || 0);
  showRules(model);
  syncRadioControls(currentSettings);

  const enabled = document.getElementById('enabled');
  enabled.addEventListener('change', () => save({ enabled: enabled.checked }));

  for (const name of ['strictness', 'mode', 'scope']) {
    const inputs = [...document.querySelectorAll(`input[name="${name}"]`)];
    for (const input of inputs) {
      input.addEventListener('change', () => {
        input.closest('.choices').style.setProperty('--at', inputs.indexOf(input));
        save({ [name]: input.value });
      });
    }
  }
});

saveRulesBtn.addEventListener('click', async () => {
  saveRulesBtn.disabled = true;
  rulesStatus.textContent = 'Saving...';
  try {
    const entries = [
      ...parseLines(rulesHide.value).map((text) => ({ text, y: 1 })),
      ...parseLines(rulesKeep.value).map((text) => ({ text, y: 0 })),
    ];
    const nlIndices = [];
    const nlTexts = [];
    entries.forEach((entry, i) => {
      if (!isExactRule(entry.text)) {
        nlIndices.push(i);
        nlTexts.push(entry.text);
      }
    });
    if (nlTexts.length) {
      const reply = await chrome.runtime.sendMessage({ type: 'embed', texts: nlTexts });
      if (!reply?.vectors) throw new Error(reply?.error || 'Embedder unavailable');
      nlIndices.forEach((idx, k) => {
        const vec = reply.vectors[k];
        if (vec) entries[idx].v = Xift.packVector(vec);
      });
    }
    const saved = await chrome.storage.local.get('model');
    const model = Xift.migrateModel(saved.model);
    model.tasteRules = entries;
    await chrome.storage.local.set({ model, rulesUpdated: Date.now() });
    showRules(model);
    rulesStatus.textContent = entries.length ? `Saved ${entries.length}` : 'Cleared';
  } catch {
    rulesStatus.textContent = 'Could not embed rules';
  } finally {
    saveRulesBtn.disabled = false;
  }
});

exportBtn.addEventListener('click', async () => {
  const saved = await chrome.storage.local.get(['model', 'settings']);
  const model = Xift.migrateModel(saved.model);
  const payload = Xift.exportModel(model, { ...DEFAULT_SETTINGS, ...saved.settings });
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'xift-model.xift.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ioStatus.textContent = 'Exported';
});

importBtn.addEventListener('click', () => importFile.click());

importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0];
  importFile.value = '';
  if (!file) return;
  try {
    const { model, settings } = Xift.importModel(await file.text());
    currentSettings = settings;
    await chrome.storage.local.set({ model, settings, rulesUpdated: Date.now() });
    showToday(currentSettings, currentStats);
    showTraining(model.labels || 0);
    showRules(model);
    syncRadioControls(currentSettings);
    ioStatus.textContent = `Imported (${model.labels} clicks)`;
  } catch (error) {
    ioStatus.textContent = error.message || 'Invalid file';
  }
});

let confirming = false;
reset.addEventListener('click', () => {
  if (!confirming) {
    confirming = true;
    reset.textContent = 'Click again to forget';
    return;
  }
  confirming = false;
  reset.textContent = 'Forget training';
  chrome.storage.local.remove('model');
  chrome.storage.local.set({ reset: Date.now() });
  showTraining(0);
  showRules(null);
});
