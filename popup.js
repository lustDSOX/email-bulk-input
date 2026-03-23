// ─── Настройки: сохранение и загрузка ────────────────────────────────────────
const SETTINGS_DEFAULTS = {
  suggestionTimeout: 3000,
  delayBetween: 600,
};

function loadSettings() {
  chrome.storage.local.get(SETTINGS_DEFAULTS, (saved) => {
    document.getElementById('suggestionTimeout').value = saved.suggestionTimeout;
    document.getElementById('delayBetween').value = saved.delayBetween;
  });
}

function saveSettings() {
  chrome.storage.local.set({
    suggestionTimeout: parseInt(document.getElementById('suggestionTimeout').value) || SETTINGS_DEFAULTS.suggestionTimeout,
    delayBetween:      parseInt(document.getElementById('delayBetween').value)      || SETTINGS_DEFAULTS.delayBetween,
  });
}

// Вызываем при открытии popup
loadSettings();

// Автосохранение при любом изменении
document.getElementById('suggestionTimeout').addEventListener('change', saveSettings);
document.getElementById('delayBetween').addEventListener('change', saveSettings);


const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

function extractEmails(text) {
  const found = text.match(EMAIL_RE) || [];
  return [...new Set(found)]; // дедупликация
}

function setStatus(text, type = 'inf') {
  const el = document.getElementById('status');
  el.textContent = text;
  el.className = type;
}

function renderPreview(emails) {
  const preview = document.getElementById('emailsPreview');
  const list    = document.getElementById('emailsList');
  const count   = document.getElementById('emailCount');
  const startBtn = document.getElementById('startBtn');

  if (!emails.length) {
    preview.style.display = 'none';
    startBtn.disabled = true;
    return;
  }

  count.textContent = emails.length;
  list.innerHTML = emails
    .map(e => `<span class="email-tag">${e}</span>`)
    .join('');
  preview.style.display = 'block';
  startBtn.disabled = false;
}

// Автопарсинг при ручном вводе в textarea
document.getElementById('clipboardText').addEventListener('input', e => {
  renderPreview(extractEmails(e.target.value));
});

// Кнопка «Из буфера»
document.getElementById('readClipboardBtn').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    document.getElementById('clipboardText').value = text;
    const emails = extractEmails(text);
    renderPreview(emails);
    setStatus(
      emails.length ? `Найдено ${emails.length} емейлов` : 'Емейлы не найдены',
      emails.length ? 'ok' : 'err'
    );
  } catch (e) {
    setStatus('Ошибка доступа к буферу: ' + e.message, 'err');
  }
});

// Кнопка «Запустить»
document.getElementById('startBtn').addEventListener('click', async () => {
  const text   = document.getElementById('clipboardText').value;
  const emails = extractEmails(text);

  if (!emails.length) {
    setStatus('Нет емейлов для ввода', 'err');
    return;
  }

  const options = {
    suggestionTimeout: parseInt(document.getElementById('suggestionTimeout').value) || 3000,
    delayBetweenEmails: parseInt(document.getElementById('delayBetween').value) || 600,
  };

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  document.getElementById('startBtn').disabled = true;
  document.getElementById('progress').style.display = 'block';
  setStatus('Идёт ввод...', 'inf');

  // Слушаем прогресс от content script
  const progressListener = (msg) => {
    if (msg.type !== 'PROGRESS') return;
    const pct = Math.round((msg.current / msg.total) * 100);
    document.getElementById('progressBar').style.width = pct + '%';
    document.getElementById('progressText').textContent =
      `${msg.current} / ${msg.total} — ${msg.email}`;
  };
  chrome.runtime.onMessage.addListener(progressListener);

  try {
    const result = await chrome.tabs.sendMessage(tab.id, {
      type: 'START_PROCESSING',
      emails,
      options
    });

    if (result?.success) {
      const notFound = result.results.filter(r => !r.suggestionFound).length;
      document.getElementById('progressBar').style.width = '100%';
      setStatus(
        notFound === 0
          ? `✅ Готово! Введено ${emails.length} емейлов`
          : `✅ Готово (${notFound} без подсказки — Enter по таймауту)`,
        'ok'
      );
    } else {
      setStatus('❌ ' + (result?.error || 'Неизвестная ошибка'), 'err');
    }
  } catch (e) {
    setStatus('❌ ' + e.message + '. Перезагрузите страницу.', 'err');
  } finally {
    chrome.runtime.onMessage.removeListener(progressListener);
    document.getElementById('startBtn').disabled = false;
  }
});
