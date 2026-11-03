const DEFAULT_SETTINGS = { enabled: true, strictness: 'balanced', mode: 'collapse' };

const today = document.getElementById('today');
const labels = document.getElementById('labels');
const reset = document.getElementById('reset');
const removeHint = document.getElementById('remove-hint');

function showToday(settings, stats) {
  document.body.classList.toggle('off', !settings.enabled);
  document.getElementById('state').textContent = settings.enabled ? 'On' : 'Off';
  removeHint.hidden = settings.mode !== 'remove';
  if (!settings.enabled) {
    today.textContent = "Off. Your feed isn't being filtered.";
  } else if (stats?.day === new Date().toLocaleDateString('en-CA') && stats.seen) {
    today.textContent = `Hid ${stats.hidden} of ${stats.seen} posts today.`;
  } else {
    today.textContent = 'No posts checked yet today. Xift runs on your x.com home feed.';
  }
}

function showTraining(count) {
  labels.textContent = count
    ? `Learned from ${count} ${count === 1 ? 'click' : 'clicks'}`
    : 'Click Slop or Not slop to teach it.';
  reset.hidden = !count;
}

chrome.storage.local.get(['settings', 'stats', 'model'], (saved) => {
  let settings = { ...DEFAULT_SETTINGS, ...saved.settings };
  const save = (change) => {
    settings = { ...settings, ...change };
    chrome.storage.local.set({ settings });
    showToday(settings, saved.stats);
  };

  showToday(settings, saved.stats);
  showTraining(saved.model?.labels || 0);

  const enabled = document.getElementById('enabled');
  enabled.checked = settings.enabled;
  enabled.addEventListener('change', () => save({ enabled: enabled.checked }));

  for (const name of ['strictness', 'mode']) {
    const inputs = [...document.querySelectorAll(`input[name="${name}"]`)];
    const moveThumb = (input) => input.closest('.choices').style.setProperty('--at', inputs.indexOf(input));
    const current = inputs.find((input) => input.value === settings[name]);
    current.checked = true;
    moveThumb(current);
    for (const input of inputs) {
      input.addEventListener('change', () => {
        moveThumb(input);
        save({ [name]: input.value });
      });
    }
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
});
