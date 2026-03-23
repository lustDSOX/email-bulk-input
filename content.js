
function setInputValue(input, value) {
  input.focus();
  // Сначала очищаем поле
  input.select();

  // Метод execCommand — корректно триггерит React/Vue/Angular
  const succeeded = document.execCommand('insertText', false, value);

  if (!succeeded) {
    // Fallback: native value setter для React
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, 'value'
    ).set;
    nativeSetter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/**
 * Симулирует нажатие Enter на элементе.
 * Отправляем все три события: keydown, keypress, keyup.
 */
function pressEnter(element) {
  const opts = {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true
  };
  element.dispatchEvent(new KeyboardEvent('keydown', opts));
  element.dispatchEvent(new KeyboardEvent('keypress', opts));
  element.dispatchEvent(new KeyboardEvent('keyup', opts));
}

function waitForSuggestion(timeout) {
  return new Promise(resolve => {
    let resolved = false;

    const SKIP_TAGS = new Set([
      'SCRIPT','STYLE','LINK','META','NOSCRIPT',
      'BR','HR','INPUT','TEXTAREA','HEAD'
    ]);

    const isLargeVisible = (el) => {
      if (!(el instanceof Element)) return false;
      if (SKIP_TAGS.has(el.tagName)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 20;
    };

    // Снапшот ВСЕХ видимых крупных элементов прямо сейчас.
    const snapshot = new Set(
      Array.from(document.querySelectorAll('*')).filter(isLargeVisible)
    );

    const done = (found) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(fallbackTimer);
      observer.disconnect();
      resolve(found);
    };

    const checkNode = (node) => {
      // Проверяем сам узел
      if (isLargeVisible(node) && !snapshot.has(node)) return true;
      // Проверяем всех потомков (на случай если добавился контейнер с содержимым)
      if (node instanceof Element) {
        for (const child of node.querySelectorAll('*')) {
          if (isLargeVisible(child) && !snapshot.has(child)) return true;
        }
      }
      return false;
    };

    const observer = new MutationObserver((mutations) => {
      for (const mut of mutations) {

        // Новый элемент добавлен в DOM
        // (React/Vue/vanilla createElement + append, Portal в body и т.д.)
        if (mut.type === 'childList') {
          for (const node of mut.addedNodes) {
            if (checkNode(node)) { done(true); return; }
          }
        }

        // Существующий элемент стал видимым через изменение атрибутов
        // (display:none → block через class/style, убрали hidden, aria-expanded и т.д.)
        if (mut.type === 'attributes') {
          if (isLargeVisible(mut.target) && !snapshot.has(mut.target)) {
            done(true); return;
          }
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'aria-hidden', 'aria-expanded']
    });

    const fallbackTimer = setTimeout(() => done(false), timeout);
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Главная функция: вводит список емейлов один за другим.
 */
async function processEmails(emails, options) {
  const {
    suggestionTimeout = 3000,
    delayBetweenEmails = 600,
  } = options;

  const input = document.activeElement;

  if (!input || !['INPUT', 'TEXTAREA'].includes(input.tagName)) {
    return {
      success: false,
      error: 'Нет активного поля ввода. Сначала кликните на поле для емейлов на странице, затем откройте расширение.'
    };
  }

  const results = [];

  for (let i = 0; i < emails.length; i++) {
    const email = emails[i];

    // Сообщаем в popup о прогрессе
    try {
      chrome.runtime.sendMessage({ type: 'PROGRESS', current: i + 1, total: emails.length, email });
    } catch (_) { /* popup может быть закрыт */ }

    // Вводим емейл
    setInputValue(input, email);

    // Ждём появления подсказки с пользователем
    const found = await waitForSuggestion(suggestionTimeout);

    // Небольшая пауза перед Enter, чтобы UI успел отрендерить
    await sleep(150);

    // Нажимаем Enter для выбора пользователя из подсказки
    pressEnter(input);
    results.push({ email, suggestionFound: found });

    // Пауза между вводами
    if (i < emails.length - 1) {
      await sleep(delayBetweenEmails);
    }
  }

  return { success: true, results };
}

// Слушаем сообщения от popup
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'START_PROCESSING') {
    processEmails(message.emails, message.options)
      .then(sendResponse)
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true; // держим канал открытым для async ответа
  }
});
