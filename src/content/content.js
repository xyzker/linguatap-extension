/*
 * LinguaTap's page-side helper, adapted from the Android WebView's lookup.js and the
 * LookupPopup / WordCardParts UI for a desktop Chrome page.
 *
 * In Learn mode a click on ordinary text resolves the English word under the pointer and asks
 * the service worker for its Youdao dictionary entry. Selecting multiple words expands the
 * selection to whole words and looks the phrase up automatically. Links, buttons, form
 * fields and contenteditable text are never claimed, so a page keeps working normally while
 * Learn mode is on.
 *
 * The word card lives in a closed-off shadow root on a custom <linguatap-root> element, so the
 * page's CSS cannot reach it and its text can never be interpreted as page HTML. Words in the
 * vocabulary book are underlined on every page through the CSS Custom Highlight API; no page
 * node is wrapped, moved or given a class.
 */
(function () {
  'use strict';

  if (window.__linguatapExtensionInstalled) return;
  if (window.top !== window) return; // top document only: no iframe surprises
  window.__linguatapExtensionInstalled = true;

  var LT = globalThis.LinguaTap || {};
  var JA = LT.JA || {};
  var jaSegmentSpans = typeof JA.segmentSpans === 'function' ? JA.segmentSpans : null;
  var jaExpandWordBoundaries =
    typeof JA.expandWordBoundaries === 'function' ? JA.expandWordBoundaries : null;
  var jaCountWords = typeof JA.countWords === 'function' ? JA.countWords : null;
  var jaNormalizeWord = typeof JA.normalizeWord === 'function' ? JA.normalizeWord : null;
  var jaNormalizePhrase =
    typeof JA.normalizePhrase === 'function' ? JA.normalizePhrase : null;
  var jaKanaToRomaji = typeof JA.kanaToRomaji === 'function' ? JA.kanaToRomaji : null;
  var vocabularyId =
    typeof LT.vocabularyId === 'function'
      ? LT.vocabularyId
      : function (word, language) {
          var text = String(word == null ? '' : word).trim().replace(/\s+/g, ' ');
          var lang = language === 'ja' || language === 'en' ? language : null;
          if (!lang) {
            lang = /[\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(text)
              ? 'ja'
              : 'en';
          }
          return lang + ':' + text.toLowerCase();
        };
  var normalizeEntries =
    typeof LT.normalizeEntries === 'function'
      ? LT.normalizeEntries
      : function (raw) {
          return Array.isArray(raw)
            ? raw.filter(function (entry) {
                return entry && typeof entry.word === 'string' && entry.word.trim();
              })
            : [];
        };
  var STORAGE_KEYS =
    LT.STORAGE_KEYS || { SETTINGS: 'linguatap_settings', VOCABULARY: 'linguatap_vocabulary' };
  var normalizeSettings =
    typeof LT.normalizeSettings === 'function'
      ? LT.normalizeSettings
      : function (raw) {
          return {
            learnMode: !raw || raw.learnMode !== false,
            lookupLanguage:
              raw && (raw.lookupLanguage === 'en' || raw.lookupLanguage === 'ja')
                ? raw.lookupLanguage
                : 'auto'
          };
        };
  var isHttpUrl =
    typeof LT.isHttpUrl === 'function'
      ? LT.isHttpUrl
      : function (url) {
          return /^https?:\/\//i.test(String(url == null ? '' : url).trim());
        };
  var cleanPageTitle =
    typeof LT.cleanPageTitle === 'function'
      ? LT.cleanPageTitle
      : function (title) {
          if (title == null) return null;
          var text = String(title).replace(/\s+/g, ' ').trim().slice(0, 200);
          return text || null;
        };
  var cleanPageSentence =
    typeof LT.cleanPageSentence === 'function'
      ? LT.cleanPageSentence
      : function (raw) {
          if (raw == null) return null;
          var text = String(raw).replace(/\s+/g, ' ').trim().slice(0, 500);
          return text || null;
        };
  var cleanLookupText =
    typeof LT.cleanLookupText === 'function'
      ? LT.cleanLookupText
      : function (raw) {
          var collapsed = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
          var stripped = collapsed.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
          return stripped.slice(0, 80).trim();
        };
  var speakText = typeof LT.speakText === 'function' ? LT.speakText : null;
  var stopSpeaking = typeof LT.stopSpeaking === 'function' ? LT.stopSpeaking : null;
  var expandWordBoundaries =
    typeof LT.expandWordBoundaries === 'function'
      ? LT.expandWordBoundaries
      : function (text, start, end) {
          var source = String(text == null ? '' : text);
          var length = source.length;
          var from = start == null ? 0 : Math.max(0, Math.min(length, start));
          var to = end == null ? from : Math.max(0, Math.min(length, end));
          if (to < from) {
            var swap = from;
            from = to;
            to = swap;
          }
          if (from < length && WORD_CHAR.test(source.charAt(from))) {
            while (from > 0 && WORD_CHAR.test(source.charAt(from - 1))) from -= 1;
          }
          if (to > 0 && WORD_CHAR.test(source.charAt(to - 1))) {
            while (to < length && WORD_CHAR.test(source.charAt(to))) to += 1;
          }
          return { start: from, end: to };
        };

  // ---- Constants ----------------------------------------------------------

  var MAX_QUERY_CHARS = 80;
  var MAX_QUERY_WORDS = 10;
  var MAX_SAVED_RANGES = 4000;
  var SAVED_HIGHLIGHT = 'linguatap-saved-words';
  var LOOKUP_HIGHLIGHT = 'linguatap-lookup';

  // Latin letters plus the apostrophes and hyphens that belong inside words.
  var WORD_CHAR = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF'\u2019\u2011\-]/;
  var LETTER = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/;
  var KANA_CHAR = /[\u3040-\u30FF]/;
  var JA_CHAR = /[\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

  var WORD_TAP_SLOP = 5;
  var LOOKUP_CARD_MAX_HEIGHT = 420;
  var HIDE_DELAY_MS = 220;
  var SELECTION_LOOKUP_DELAY_MS = 30;

  // ---- State --------------------------------------------------------------

  var learnMode = true;
  var lookupLanguage = 'auto';
  var lookupState = null;
  var lookupToken = 0;
  var speechEpoch = 0;
  var toastTimer = 0;
  var host = null;
  var uiRoot = null;
  var cardEl = null;
  var saveButtonEl = null;
  var toastEl = null;

  var hideTimer = 0;
  var selectionTimer = 0;
  var pointerDown = false;
  var pointerStart = null;
  var suppressClickUntil = 0;

  var savedWordIds = Object.create(null);
  var savedWords = [];
  var savedRegex = null;
  var savedJapaneseWords = [];
  var savedJapaneseSet = Object.create(null);
  var savedJapanesePhrases = [];
  var savedObserver = null;
  var savedScanTimer = 0;
  var savedSupported = !!(window.CSS && CSS.highlights && typeof Highlight !== 'undefined');

  // ---- Word card styles (inside the shadow root) --------------------------

  var ICONS = {
    volume:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    bookmarkAdd:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2Z"/><path d="M12 7v6"/><path d="M9 10h6"/></svg>',
    bookmark:
      '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2Z"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    refresh:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>',
    cloudOff:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M8.5 5.6A6 6 0 0 1 18 10a4 4 0 0 1 2.5 6.4"/><path d="M17 17H7a4 4 0 0 1-.7-7.94"/></svg>'
  };

  var CARD_CSS = `
    .lt-root {
      --lt-card: #fffbf5;
      --lt-panel: #ffffff;
      --lt-ink: #162b2c;
      --lt-muted: #4a5c59;
      --lt-line: #cbd8d4;
      --lt-primary: #0f6d6a;
      --lt-on-primary: #ffffff;
      --lt-primary-container: #d5f1ec;
      --lt-on-primary-container: #06302e;
      --lt-secondary: #9a5b12;
      --lt-secondary-container: #ffe1b8;
      --lt-on-secondary-container: #301a00;
      --lt-variant: #e7efec;
      --lt-on-variant: #4a5c59;
      --lt-soft: #f4efe6;
      --lt-error-container: #f9dedc;
      --lt-on-error-container: #410e0b;
      --lt-shadow: rgba(22, 43, 44, 0.24);
      --lt-toast-bg: #162b2c;
      --lt-toast-fg: #fffbf5;
    }
    @media (prefers-color-scheme: dark) {
      .lt-root {
        --lt-card: #101d1f;
        --lt-panel: #112022;
        --lt-ink: #e6efec;
        --lt-muted: #b7c7c3;
        --lt-line: #2c3d3f;
        --lt-primary: #6fd8cc;
        --lt-on-primary: #003734;
        --lt-primary-container: #13504d;
        --lt-on-primary-container: #a7f2e8;
        --lt-secondary: #f2b45c;
        --lt-secondary-container: #5a3b0d;
        --lt-on-secondary-container: #ffddb3;
        --lt-variant: #1c2b2d;
        --lt-on-variant: #b7c7c3;
        --lt-soft: #162628;
        --lt-error-container: #8c1d18;
        --lt-on-error-container: #f9dedc;
        --lt-shadow: rgba(0, 0, 0, 0.55);
        --lt-toast-bg: #e6efec;
        --lt-toast-fg: #0a1416;
      }
    }
    .lt-root,
    .lt-root * {
      box-sizing: border-box;
    }
    .lt-root {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue",
        "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 14px;
      line-height: 1.45;
      color: var(--lt-ink);
      text-align: left;
      direction: ltr;
    }
    .lt-root button {
      font: inherit;
      margin: 0;
    }
    .lt-root button:focus-visible {
      outline: 2px solid var(--lt-primary);
      outline-offset: 2px;
    }
    .lt-card {
      position: fixed;
      width: 360px;
      max-width: calc(100vw - 20px);
      max-height: min(420px, 70vh);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      pointer-events: auto;
      background: var(--lt-card);
      color: var(--lt-ink);
      border: 1px solid var(--lt-line);
      border-radius: 18px;
      box-shadow: 0 16px 48px var(--lt-shadow), 0 2px 8px rgba(0, 0, 0, 0.10);
      animation: lt-card-in 120ms ease-out;
    }
    @keyframes lt-card-in {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .lt-head {
      position: relative;
      flex: 0 0 auto;
      padding: 12px 8px 2px 14px;
    }
    .lt-title {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding-right: 68px;
      padding-top: 3px;
    }
    .lt-word {
      font-size: 22px;
      line-height: 1.25;
      font-weight: 750;
      letter-spacing: -0.2px;
      color: var(--lt-ink);
      overflow-wrap: anywhere;
    }
    .lt-word.lt-word-long {
      font-size: 18px;
    }
    .lt-lemma {
      max-width: 100%;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--lt-variant);
      color: var(--lt-muted);
      font-size: 11.5px;
      font-weight: 600;
      line-height: 1.4;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .lt-actions {
      position: absolute;
      top: 6px;
      right: 2px;
      display: flex;
      align-items: center;
    }
    .lt-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      background: transparent;
      color: var(--lt-muted);
      cursor: pointer;
      transition: background-color 120ms ease, color 120ms ease;
    }
    .lt-icon-btn:hover {
      background: var(--lt-variant);
      color: var(--lt-ink);
    }
    .lt-icon-btn:disabled {
      cursor: default;
      opacity: 0.35;
    }
    .lt-icon-btn:disabled:hover {
      background: transparent;
      color: var(--lt-muted);
    }
    .lt-icon-btn.lt-save-done {
      color: var(--lt-primary);
    }
    .lt-icon-btn svg {
      width: 20px;
      height: 20px;
      display: block;
    }
    .lt-pron {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 100%;
      min-height: 26px;
      padding: 3px 9px 3px 7px;
      border: 1px solid color-mix(in srgb, var(--lt-primary) 35%, transparent);
      border-radius: 999px;
      background: var(--lt-variant);
      color: var(--lt-primary);
      font-size: 12px;
      font-weight: 600;
      line-height: 1.2;
      cursor: pointer;
    }
    .lt-pron:hover {
      background: var(--lt-primary-container);
    }
    .lt-pron svg {
      width: 14px;
      height: 14px;
      flex: 0 0 auto;
    }
    .lt-pron span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .lt-pron .lt-romaji {
      font-weight: 500;
      font-style: italic;
      opacity: 0.82;
    }
    .lt-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 4px 14px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      scrollbar-width: thin;
      scrollbar-color: var(--lt-line) transparent;
    }
    .lt-loading {
      display: flex;
      align-items: center;
      gap: 8px;
      padding-top: 4px;
    }
    .lt-spinner {
      width: 16px;
      height: 16px;
      flex: 0 0 auto;
      border-radius: 50%;
      border: 2px solid var(--lt-line);
      border-top-color: var(--lt-primary);
      animation: lt-spin 0.8s linear infinite;
    }
    @keyframes lt-spin {
      to { transform: rotate(360deg); }
    }
    .lt-loading-text {
      font-size: 12.5px;
      color: var(--lt-muted);
    }
    .lt-meaning {
      display: flex;
      align-items: flex-start;
      gap: 8px;
    }
    .lt-pos {
      flex: 0 0 auto;
      border-radius: 6px;
      padding: 2px 6px;
      background: var(--lt-primary-container);
      color: var(--lt-on-primary-container);
      font-size: 11px;
      font-weight: 700;
      line-height: 1.35;
      white-space: nowrap;
    }
    .lt-meanings-text {
      flex: 1 1 auto;
      min-width: 0;
      font-size: 14px;
      color: var(--lt-ink);
      overflow-wrap: anywhere;
    }
    .lt-divider {
      height: 1px;
      background: var(--lt-line);
      margin: 2px 0;
    }
    .lt-section-label {
      font-size: 12.5px;
      font-weight: 700;
      line-height: 1.3;
      color: var(--lt-primary);
    }
    .lt-soft-card {
      display: flex;
      align-items: flex-start;
      gap: 2px;
      width: 100%;
      background: var(--lt-soft);
      border: 1px solid var(--lt-line);
      border-radius: 12px;
      padding: 4px 10px 8px 2px;
    }
    .lt-soft-card .lt-icon-btn {
      flex: 0 0 auto;
      width: 30px;
      height: 30px;
      color: var(--lt-muted);
    }
    .lt-soft-card .lt-icon-btn svg {
      width: 17px;
      height: 17px;
    }
    .lt-soft-content {
      flex: 1 1 auto;
      min-width: 0;
      padding-top: 4px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .lt-context-sentence {
      font-size: 13px;
      color: var(--lt-ink);
      overflow-wrap: anywhere;
    }
    .lt-translation {
      font-size: 12px;
      color: var(--lt-muted);
    }
    .lt-example {
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 100%;
    }
    .lt-example-card {
      border-radius: 10px;
      padding: 4px 8px 6px 2px;
    }
    .lt-example-english {
      font-size: 13px;
      color: var(--lt-ink);
      overflow-wrap: anywhere;
    }
    .lt-example-chinese {
      font-size: 12px;
      color: var(--lt-muted);
      overflow-wrap: anywhere;
    }
    .lt-hl {
      color: var(--lt-primary);
      font-weight: 700;
    }
    .lt-problem {
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 100%;
      border-radius: 12px;
      padding: 12px;
      background: color-mix(in srgb, var(--lt-variant) 70%, transparent);
      color: var(--lt-ink);
      font-size: 12.5px;
    }
    .lt-problem.lt-problem-error {
      background: color-mix(in srgb, var(--lt-error-container) 55%, transparent);
    }
    .lt-problem-row {
      display: flex;
      align-items: center;
      gap: 7px;
      font-weight: 600;
    }
    .lt-problem-row svg {
      width: 17px;
      height: 17px;
      flex: 0 0 auto;
    }
    .lt-retry {
      align-self: flex-end;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      border: 0;
      background: transparent;
      color: var(--lt-primary);
      font-size: 12.5px;
      font-weight: 650;
      padding: 4px 6px;
      border-radius: 8px;
      cursor: pointer;
    }
    .lt-retry:hover {
      background: var(--lt-variant);
    }
    .lt-retry svg {
      width: 15px;
      height: 15px;
    }
    .lt-toast {
      position: fixed;
      left: 50%;
      bottom: 28px;
      transform: translateX(-50%) translateY(8px);
      max-width: calc(100vw - 32px);
      padding: 10px 16px;
      border-radius: 999px;
      background: var(--lt-toast-bg);
      color: var(--lt-toast-fg);
      font-size: 13px;
      font-weight: 500;
      box-shadow: 0 6px 22px rgba(0, 0, 0, 0.28);
      pointer-events: none;
      opacity: 0;
      transition: opacity 150ms ease, transform 150ms ease;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lt-toast.lt-show {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
    @media (prefers-reduced-motion: reduce) {
      .lt-card { animation: none; }
      .lt-toast { transition: none; }
    }
  `;

  // ---- Small DOM helpers --------------------------------------------------

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function iconElement(name) {
    var wrapper = document.createElement('span');
    wrapper.innerHTML = ICONS[name] || '';
    return wrapper.firstElementChild || wrapper;
  }

  function iconButton(className, title, iconName) {
    var button = el('button', className);
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.appendChild(iconElement(iconName));
    return button;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function ensureHost() {
    if (host && host.isConnected) return host;
    host = document.createElement('linguatap-root');
    host.setAttribute('data-linguatap-ui', '');
    host.style.cssText =
      'all: initial !important; position: fixed !important; inset: 0 !important; ' +
      'display: block !important; width: auto !important; height: auto !important; ' +
      'margin: 0 !important; padding: 0 !important; border: 0 !important; ' +
      'background: transparent !important; pointer-events: none !important; ' +
      'z-index: 2147483647 !important;';
    var shadow = host.attachShadow({ mode: 'open' });
    try {
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(CARD_CSS);
      shadow.adoptedStyleSheets = [sheet];
    } catch (_error) {
      var style = document.createElement('style');
      style.textContent = CARD_CSS;
      shadow.appendChild(style);
    }
    uiRoot = el('div', 'lt-root');
    shadow.appendChild(uiRoot);

    // Keep page-level bubble handlers from seeing events that belong to our UI.
    [
      'pointerdown',
      'mousedown',
      'mouseup',
      'click',
      'dblclick',
      'contextmenu',
      'keydown',
      'keyup',
      'wheel'
    ].forEach(function (type) {
      host.addEventListener(type, function (event) {
        event.stopPropagation();
      });
    });

    (document.documentElement || document.body).appendChild(host);
    return host;
  }

  function sendRuntimeMessage(message, callback) {
    try {
      if (
        typeof chrome === 'undefined' ||
        !chrome.runtime ||
        typeof chrome.runtime.sendMessage !== 'function'
      ) {
        callback(null);
        return;
      }
      chrome.runtime.sendMessage(message, function (response) {
        if (chrome.runtime.lastError) {
          callback(null);
          return;
        }
        callback(response || null);
      });
    } catch (_error) {
      callback(null);
    }
  }

  function toast(message) {
    ensureHost();
    if (!toastEl) {
      toastEl = el('div', 'lt-toast');
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      uiRoot.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add('lt-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastTimer = 0;
      if (toastEl) toastEl.classList.remove('lt-show');
    }, 2400);
  }

  // ---- Highlight API: looked-up word and saved words ----------------------

  function clearLookupHighlight() {
    if (!(window.CSS && CSS.highlights)) return;
    try {
      CSS.highlights.delete(LOOKUP_HIGHLIGHT);
    } catch (_error) {
      // noop
    }
  }

  function paintLookupHighlight(source) {
    if (!savedSupported) return;
    clearLookupHighlight();
    try {
      var range;
      if (source && typeof source.cloneRange === 'function') {
        range = source.cloneRange();
      } else if (source && source.node) {
        range = document.createRange();
        range.setStart(source.node, source.start);
        range.setEnd(source.node, source.end);
      } else {
        return;
      }
      var highlight = new Highlight(range);
      CSS.highlights.set(LOOKUP_HIGHLIGHT, highlight);
    } catch (_error) {
      // A page may have frozen the registry; the card still works without the highlight.
    }
  }

  function clearSavedHighlight() {
    if (!(window.CSS && CSS.highlights)) return;
    try {
      CSS.highlights.delete(SAVED_HIGHLIGHT);
    } catch (_error) {
      // noop
    }
  }

  function buildSavedRegex() {
    if (!savedWords.length) return null;
    var alternatives = [];
    for (var i = 0; i < savedWords.length; i += 1) {
      var escaped = savedWords[i]
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s+');
      alternatives.push(escaped);
    }
    var body = '(' + alternatives.join('|') + ')';
    var boundary = "[A-Za-z0-9'\\u2019\\u2011-]";
    try {
      return new RegExp('(?<!' + boundary + ')' + body + '(?!' + boundary + ')', 'gi');
    } catch (_error) {
      try {
        return new RegExp('\\b' + body + '\\b', 'gi');
      } catch (_error2) {
        return null;
      }
    }
  }

  function runSavedScan() {
    if (!savedSupported) return;
    if ((!savedRegex || !savedWords.length) && !hasJapaneseSaved()) {
      clearSavedHighlight();
      return;
    }
    var root = document.body || document.documentElement;
    if (!root) return;
    var highlight = new Highlight();
    var count = 0;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        var parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        var tag = parent.tagName;
        if (
          tag === 'SCRIPT' ||
          tag === 'STYLE' ||
          tag === 'NOSCRIPT' ||
          tag === 'TEXTAREA' ||
          tag === 'INPUT' ||
          tag === 'SELECT' ||
          tag === 'OPTION'
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        if (parent.isContentEditable) return NodeFilter.FILTER_REJECT;
        if (parent.closest && parent.closest('[data-linguatap-ui]')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (isIgnoredYoutubeUi(parent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var node;
    function addRange(node, start, end) {
      if (count >= MAX_SAVED_RANGES || end <= start) return;
      try {
        var range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, end);
        highlight.add(range);
        count += 1;
      } catch (_error) {
        // skip this match
      }
    }
    while ((node = walker.nextNode()) && count < MAX_SAVED_RANGES) {
      var text = node.nodeValue;
      if (savedRegex && savedWords.length) {
        savedRegex.lastIndex = 0;
        var match;
        while ((match = savedRegex.exec(text)) !== null && count < MAX_SAVED_RANGES) {
          var start = match.index;
          var end = start + match[0].length;
          addRange(node, start, end);
          if (savedRegex.lastIndex <= start) savedRegex.lastIndex = start + 1;
        }
      }
      if (
        jaSegmentSpans &&
        hasJapaneseSaved() &&
        JA_CHAR.test(text)
      ) {
        var spans = jaSegmentSpans(text).filter(function (span) {
          return span.word && span.end > span.start;
        });
        if (spans.length) {
          var tokens = spans.map(function (span) { return normalizeJa(span.text); });
          for (var ti = 0; ti < tokens.length && count < MAX_SAVED_RANGES; ti += 1) {
            if (tokens[ti] && savedJapaneseSet[tokens[ti]]) {
              addRange(node, spans[ti].start, spans[ti].end);
            }
          }
          for (var pi = 0; pi < savedJapanesePhrases.length; pi += 1) {
            var phrase = savedJapanesePhrases[pi];
            if (phrase.length < 2) continue;
            for (var ti2 = 0; ti2 + phrase.length <= tokens.length; ti2 += 1) {
              var matched = true;
              for (var k = 0; k < phrase.length; k += 1) {
                if (tokens[ti2 + k] !== phrase[k]) {
                  matched = false;
                  break;
                }
              }
              if (!matched) continue;
              addRange(
                node,
                spans[ti2].start,
                spans[ti2 + phrase.length - 1].end
              );
              ti2 += phrase.length - 1;
            }
          }
        }
      }
    }
    try {
      if (count > 0) CSS.highlights.set(SAVED_HIGHLIGHT, highlight);
      else CSS.highlights.delete(SAVED_HIGHLIGHT);
    } catch (_error) {
      // Leaving the old underline is harmless.
    }
  }

  function scheduleSavedScan(delay) {
    if (!savedSupported) return;
    if (savedScanTimer) clearTimeout(savedScanTimer);
    savedScanTimer = setTimeout(function () {
      savedScanTimer = 0;
      if (!document.body) {
        document.addEventListener('DOMContentLoaded', runSavedScan, { once: true });
        return;
      }
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(runSavedScan, { timeout: 800 });
      } else {
        runSavedScan();
      }
    }, delay || 250);
  }

  function observeSavedWords() {
    if (savedObserver || !document.body) return;
    savedObserver = new MutationObserver(function () {
      if (savedWords.length || hasJapaneseSaved()) scheduleSavedScan(350);
    });
    savedObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  function applyVocabulary(raw) {
    var entries = normalizeEntries(raw);
    savedWordIds = Object.create(null);
    var words = [];
    var seen = Object.create(null);
    var jaWords = [];
    var jaSet = Object.create(null);
    var jaPhrases = [];
    var jaPhraseSeen = Object.create(null);
    var collected = 0;
    for (var i = 0; i < entries.length; i += 1) {
      var entry = entries[i];
      savedWordIds[entry.id] = true;
      if (collected >= 500) continue;
      var word = collapseSpace(entry.word);
      if (!word) continue;
      if (hasJapaneseChar(word)) {
        collected += 1;
        var isPhraseWord =
          typeof LT.isPhrase === 'function' ? LT.isPhrase(word) : /\s+/.test(word);
        if (!isPhraseWord && jaCountWords && jaCountWords(word) > 1) isPhraseWord = true;
        if (isPhraseWord) {
          var parts = jaWordsOf(word);
          if (parts.length >= 2) {
            var phraseKey = parts.join('\u0001');
            if (!jaPhraseSeen[phraseKey]) {
              jaPhraseSeen[phraseKey] = true;
              jaPhrases.push(parts);
            }
          } else if (parts.length === 1 && !jaSet[parts[0]]) {
            jaSet[parts[0]] = true;
            jaWords.push(parts[0]);
          }
        } else {
          var normalized = normalizeJa(word);
          if (normalized && !jaSet[normalized]) {
            jaSet[normalized] = true;
            jaWords.push(normalized);
          }
        }
        continue;
      }
      if (!LETTER.test(word)) continue;
      collected += 1;
      var key = word.toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      words.push(word);
    }
    words.sort(function (a, b) {
      return b.length - a.length;
    });
    jaPhrases.sort(function (a, b) {
      return b.length - a.length;
    });
    savedWords = words;
    savedRegex = buildSavedRegex();
    savedJapaneseWords = jaWords;
    savedJapaneseSet = jaSet;
    savedJapanesePhrases = jaPhrases;
    if (savedSupported) {
      observeSavedWords();
      scheduleSavedScan(savedWords.length || hasJapaneseSaved() ? 0 : 10);
    }
    if (lookupState) {
      var isSaved = !!savedWordIds[lookupState.savedId];
      if (isSaved !== lookupState.saved) {
        lookupState.saved = isSaved;
        syncSaveButton();
      }
    }
  }

  // ---- Language detection (English vs Japanese) ----------------------------

  function hasKana(text) {
    return KANA_CHAR.test(String(text == null ? '' : text));
  }

  function hasJapaneseChar(text) {
    return JA_CHAR.test(String(text == null ? '' : text));
  }

  function hasJapaneseSaved() {
    return savedJapaneseWords.length > 0 || savedJapanesePhrases.length > 0;
  }

  function normalizeJa(text) {
    return jaNormalizeWord ? jaNormalizeWord(text) : collapseSpace(text);
  }

  function normalizeJaPhrase(text) {
    return jaNormalizePhrase ? jaNormalizePhrase(text) : collapseSpace(text);
  }

  function jaWordsOf(text) {
    if (!jaSegmentSpans) return [];
    return jaSegmentSpans(text)
      .filter(function (span) { return span.word; })
      .map(function (span) { return normalizeJa(span.text); })
      .filter(Boolean);
  }

  function nearestLangValue(node) {
    var element = node && node.nodeType === 3 ? node.parentElement : node;
    while (element && element.nodeType === 1) {
      try {
        var attr =
          (element.getAttribute &&
            (element.getAttribute('lang') || element.getAttribute('xml:lang'))) || '';
        if (attr) return String(attr).trim().toLowerCase();
      } catch (_error) {
        // noop
      }
      element = element.parentElement;
    }
    return '';
  }

  /**
   * Resolves which language a click or selection belongs to. A forced setting wins;
   * in auto mode kana always means Japanese, pure Latin text means English, and a
   * kanji-only word uses the surrounding kana or the nearest lang attribute.
   */
  function detectLanguageForNode(node, sampleText, contextText) {
    if (lookupLanguage === 'en' || lookupLanguage === 'ja') return lookupLanguage;
    var sample = String(sampleText == null ? '' : sampleText);
    if (hasKana(sample)) return 'ja';
    if (/[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/.test(sample) && !hasJapaneseChar(sample)) {
      return 'en';
    }
    if (!hasJapaneseChar(sample)) {
      if (hasKana(contextText)) return 'ja';
      var attr0 = nearestLangValue(node);
      return /^ja(?:$|[-_])/.test(attr0) ? 'ja' : 'en';
    }
    // Japanese characters without kana (pure kanji): surrounding kana or lang="ja" decides.
    if (hasKana(contextText)) return 'ja';
    var attr = nearestLangValue(node);
    return /^ja(?:$|[-_])/.test(attr) ? 'ja' : 'en';
  }

  function hasJapaneseLookupChars(text) {
    return typeof JA.hasJapaneseChar === 'function'
      ? JA.hasJapaneseChar(text)
      : hasJapaneseChar(text);
  }

  // ---- The caret under a point (ported from lookup.js) ---------------------

  function textFromNode(node, offset) {
    if (!node) return null;
    if (node.nodeType === 3) return { node: node, offset: offset || 0 };
    if (node.nodeType !== 1) return null;
    var child = node.childNodes && node.childNodes[offset];
    if (child) {
      if (child.nodeType === 3) return { node: child, offset: 0 };
      var first = firstText(child);
      if (first) return { node: first, offset: 0 };
    }
    var previous = node.childNodes && node.childNodes[Math.max(0, offset - 1)];
    if (previous) {
      if (previous.nodeType === 3) {
        return { node: previous, offset: (previous.nodeValue || '').length };
      }
      var last = lastText(previous);
      if (last) return { node: last, offset: (last.nodeValue || '').length };
    }
    return null;
  }

  function firstText(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.length) return node;
    }
    return null;
  }

  function lastText(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var found = null;
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.length) found = node;
    }
    return found;
  }

  function caretAt(x, y) {
    var position = null;
    if (document.caretPositionFromPoint) {
      try {
        position = document.caretPositionFromPoint(x, y);
      } catch (_error) {
        position = null;
      }
      if (position) {
        var resolved = textFromNode(position.offsetNode, position.offset);
        if (resolved) return resolved;
      }
    }
    if (document.caretRangeFromPoint) {
      try {
        position = document.caretRangeFromPoint(x, y);
      } catch (_error) {
        position = null;
      }
      if (position) {
        var fromRange = textFromNode(position.startContainer, position.startOffset);
        if (fromRange) return fromRange;
      }
    }
    return fromPoint(x, y);
  }

  function fromPoint(x, y) {
    if (!document.elementsFromPoint) return null;
    var elements = document.elementsFromPoint(x, y) || [];
    var limit = Math.min(elements.length, 8);
    for (var i = 0; i < limit; i += 1) {
      var element = elements[i];
      if (!element || !element.childNodes || isPageChrome(element)) continue;
      var best = null;
      var bestDistance = 1e9;
      for (var j = 0; j < element.childNodes.length; j += 1) {
        var child = element.childNodes[j];
        if (child.nodeType !== 3 || !child.nodeValue || !child.nodeValue.trim()) continue;
        var offset = textOffsetAtPoint(child, x, y);
        if (offset < 0) continue;
        var rect = characterRect(child, offset);
        if (!rect) continue;
        var dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
        var dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
        var distance = dx * dx + dy * dy;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { node: child, offset: offset };
        }
      }
      if (best) return best;
    }
    return null;
  }

  function characterRect(node, offset) {
    try {
      var range = document.createRange();
      range.setStart(node, Math.max(0, Math.min(offset, node.nodeValue.length)));
      range.setEnd(node, Math.max(0, Math.min(offset + 1, node.nodeValue.length)));
      var rect = range.getBoundingClientRect();
      return rect && (rect.width || rect.height) ? rect : null;
    } catch (_error) {
      return null;
    }
  }

  function textOffsetAtPoint(node, x, y) {
    var length = node.nodeValue.length;
    if (!length) return -1;
    var low = 0;
    var high = length;
    var guard = 0;
    try {
      var range = document.createRange();
      while (high - low > 1 && guard++ < 40) {
        var mid = (low + high) >> 1;
        range.setStart(node, mid);
        range.setEnd(node, mid);
        var rect = range.getBoundingClientRect();
        if (rect.bottom < y) low = mid;
        else if (rect.top > y) high = mid;
        else if (rect.right < x) low = mid;
        else if (rect.left > x) high = mid;
        else {
          low = mid;
          break;
        }
      }
      var charRect = characterRect(node, low);
      if (!charRect) return -1;
      var marginX = 14;
      var marginY = 18;
      if (x < charRect.left - marginX || x > charRect.right + marginX) return -1;
      if (y < charRect.top - marginY || y > charRect.bottom + marginY) return -1;
      return low;
    } catch (_error) {
      return -1;
    }
  }

  // ---- The word around a caret --------------------------------------------

  function wordAt(node, offset) {
    var text = node && node.nodeValue ? node.nodeValue : '';
    if (!text) return null;
    var length = text.length;
    if (offset < 0) offset = 0;
    if (offset > length) offset = length;

    var probe = offset;
    if (!(probe < length && WORD_CHAR.test(text.charAt(probe)))) probe = offset - 1;
    if (!(probe >= 0 && probe < length && WORD_CHAR.test(text.charAt(probe)))) {
      // Clicking a punctuation mark: try the whitespace-adjacent character.
      var nearby = [offset - 2, offset + 1, offset - 3, offset + 2];
      for (var k = 0; k < nearby.length; k += 1) {
        var candidate = nearby[k];
        if (candidate >= 0 && candidate < length && WORD_CHAR.test(text.charAt(candidate))) {
          probe = candidate;
          break;
        }
      }
    }
    if (!(probe >= 0 && probe < length && WORD_CHAR.test(text.charAt(probe)))) return null;

    var start = probe;
    var end = probe + 1;
    while (start > 0 && WORD_CHAR.test(text.charAt(start - 1))) start -= 1;
    while (end < length && WORD_CHAR.test(text.charAt(end))) end += 1;

    // Hyphens and apostrophes at the edges belong to punctuation, not the word.
    while (start < end && /['\u2019\u2011\-]/.test(text.charAt(start))) start += 1;
    while (end > start && /['\u2019\u2011\-]/.test(text.charAt(end - 1))) end -= 1;
    if (end <= start) return null;

    var word = text.slice(start, end);
    if (word.length > 60 || !LETTER.test(word)) return null;
    return { node: node, start: start, end: end, word: word };
  }

  /**
   * The Japanese word around a caret. ICU segmentation runs on the whole block so words
   * split across inline elements still resolve, and conjugated kana tails are re-joined
   * by JA.segmentSpans (食べました stays one word).
   */
  function jaWordAt(node, offset) {
    if (!jaSegmentSpans) return null;
    var text = node && node.nodeValue ? node.nodeValue : '';
    if (!text) return null;
    var block = blockContainer(node);
    if (!block) return null;
    var model = blockTextModel(block);
    var offsetInBlock = blockOffsetAt(model, node, offset);
    if (offsetInBlock < 0) return null;
    var spans = jaSegmentSpans(model.joined).filter(function (span) {
      return span.word && span.end > span.start;
    });
    if (!spans.length) return null;

    function spanAt(position) {
      for (var i = 0; i < spans.length; i += 1) {
        if (position >= spans[i].start && position < spans[i].end) return spans[i];
      }
      return null;
    }

    var probe = offsetInBlock;
    var span = spanAt(probe);
    if (!span) span = spanAt(probe - 1);
    if (!span) {
      var nearby = [probe - 2, probe + 1, probe - 3, probe + 2];
      for (var i = 0; i < nearby.length; i += 1) {
        span = spanAt(nearby[i]);
        if (span) break;
      }
    }
    if (!span) return null;
    var word = normalizeJa(span.text);
    if (!word || word.length > MAX_QUERY_CHARS || !hasJapaneseLookupChars(word)) return null;
    var startPos = blockPositionAt(model, span.start);
    var endPos = blockPositionAt(model, span.end);
    if (!startPos || !endPos) return null;
    try {
      var range = document.createRange();
      range.setStart(startPos.node, startPos.offset);
      range.setEnd(endPos.node, endPos.offset);
      return {
        node: startPos.node,
        start: startPos.offset,
        end: endPos.offset,
        word: word,
        displayWord: span.text,
        spanStart: span.start,
        spanEnd: span.end,
        range: range,
        model: model
      };
    } catch (_error) {
      return null;
    }
  }

  /** Every box the word is painted in; a word that wraps has more than one. */
  function wordClientRects(info) {
    var out = [];
    try {
      var range;
      if (info && info.range) {
        range = info.range;
      } else {
        range = document.createRange();
        range.setStart(info.node, info.start);
        range.setEnd(info.node, Math.min(info.end, (info.node.nodeValue || '').length));
      }
      var rects = range.getClientRects();
      for (var i = 0; i < rects.length; i += 1) {
        if (rects[i].width || rects[i].height) out.push(rects[i]);
      }
    } catch (_error) {
      // no rects
    }
    return out;
  }

  /*
   * A click on blank space belongs to the page, not to Learn mode. A line box spans the whole
   * text column, so the caret API snaps a click far to the right of a short line's last glyph
   * onto that line's final word. A lookup therefore only happens when the pointer is really on
   * the word's own box.
   */
  function isOnWord(info, x, y) {
    var rects = wordClientRects(info);
    for (var i = 0; i < rects.length; i += 1) {
      var rect = rects[i];
      if (
        x >= rect.left - WORD_TAP_SLOP &&
        x <= rect.right + WORD_TAP_SLOP &&
        y >= rect.top - WORD_TAP_SLOP &&
        y <= rect.bottom + WORD_TAP_SLOP
      ) {
        return true;
      }
    }
    return false;
  }

  // ---- Page chrome and editable regions -----------------------------------

  function isEditable(element) {
    if (!element) return false;
    var tag = element.tagName ? element.tagName.toLowerCase() : '';
    return (
      tag === 'input' ||
      tag === 'textarea' ||
      tag === 'select' ||
      tag === 'option' ||
      element.isContentEditable === true
    );
  }

  /*
   * YouTube Language Reactor renders its own subtitle overlay, transcript
   * sidebar and dictionary card with `ytlr-*` classes in the page. Those
   * widgets already handle word clicks, phrase selections and saved-word
   * marks, so LinguaTap stays out of them while continuing to work on the rest
   * of YouTube (comments, description, titles and other page text).
   */
  var YTLR_UI_SELECTOR =
    '.ytlr-overlay,.ytlr-sidebar,.ytlr-tooltip,' +
    '.ytlr-sub-en,.ytlr-sub-cn,.ytlr-cue-en,.ytlr-cue-cn,.ytlr-word';

  function isYoutubeLanguageReactorUi(node) {
    if (!node) return false;
    var element = node.nodeType === 3 ? node.parentElement : node;
    if (!element || !element.closest) return false;
    return !!element.closest(YTLR_UI_SELECTOR);
  }

  /*
   * YouTube's own menus and transient player chrome (the settings menu,
   * context menu, panel lists, tooltips, control bars, popup containers and
   * dialogs) are not page text. Clicking an item there must never start a
   * lookup, underline saved words, or leave the word card floating over an
   * open menu, so those widgets are skipped the same way Language Reactor's
   * UI is.
   */
  var YOUTUBE_MENU_SELECTOR = [
    '.ytp-popup',
    '.ytp-settings-menu',
    '.ytp-contextmenu',
    '.ytp-panel',
    '.ytp-panel-menu',
    '.ytp-menuitem',
    '.ytp-tooltip',
    '.ytp-chrome-top',
    '.ytp-chrome-bottom',
    '.ytp-chrome-controls',
    'tp-yt-paper-dialog',
    'tp-yt-paper-listbox',
    'ytd-menu-popup-renderer',
    'ytd-multi-page-menu-renderer',
    'ytd-popup-container'
  ].join(',');

  function isYoutubeMenuUi(node) {
    if (!node) return false;
    var element = node.nodeType === 3 ? node.parentElement : node;
    if (!element || !element.closest) return false;
    return !!element.closest(YOUTUBE_MENU_SELECTOR);
  }

  function isIgnoredYoutubeUi(node) {
    return isYoutubeLanguageReactorUi(node) || isYoutubeMenuUi(node);
  }

  function isYoutubePlayerUi(node) {
    if (!node) return false;
    var element = node.nodeType === 3 ? node.parentElement : node;
    if (!element || !element.closest) return false;
    return !!element.closest('.html5-video-player');
  }

  function isPageChrome(element) {
    if (isIgnoredYoutubeUi(element)) return true;
    if (!element || !element.closest) return false;
    return !!element.closest(
      'a,button,input,textarea,select,option,label,summary,' +
        '[role="button"],[role="link"],[role="checkbox"],[role="tab"],' +
        '[contenteditable="true"],[data-linguatap-ui]'
    );
  }

  function eventOnPluginUi(event) {
    try {
      if (event.composedPath) {
        var path = event.composedPath();
        for (var i = 0; i < path.length; i += 1) {
          var node = path[i];
          if (
            node &&
            node.nodeType === 1 &&
            node.hasAttribute &&
            node.hasAttribute('data-linguatap-ui')
          ) {
            return true;
          }
        }
      }
    } catch (_error) {
      // fall through to target check
    }
    var target = event.target;
    return !!(
      target &&
      target.nodeType === 1 &&
      target.closest &&
      target.closest('[data-linguatap-ui]')
    );
  }

  function isUiNode(node) {
    if (!node) return false;
    var element = node.nodeType === 3 ? node.parentElement : node;
    if (!element) return false;
    if (element.closest && element.closest('[data-linguatap-ui]')) return true;
    try {
      var root = element.getRootNode && element.getRootNode();
      if (root && root.host && root.host.closest && root.host.closest('[data-linguatap-ui]')) {
        return true;
      }
    } catch (_error) {
      // noop
    }
    return false;
  }

  // ---- Query clipping -----------------------------------------------------

  function collapseSpace(text) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  }

  function clipQuery(text, lang) {
    var clean = collapseSpace(text);
    if (!clean) return '';
    if (lang === 'ja') {
      clean = normalizeJaPhrase(clean);
      if (!clean) return '';
      if (jaSegmentSpans && jaCountWords && jaCountWords(clean) > MAX_QUERY_WORDS) {
        var spans = jaSegmentSpans(clean).filter(function (span) {
          return span.word;
        });
        if (spans.length >= MAX_QUERY_WORDS) {
          clean = normalizeJaPhrase(clean.slice(0, spans[MAX_QUERY_WORDS - 1].end));
        }
      }
      if (clean.length > MAX_QUERY_CHARS) clean = normalizeJaPhrase(clean.slice(0, MAX_QUERY_CHARS));
      return clean;
    }
    // Selection handles often include the punctuation around a phrase.
    clean = clean.replace(/^[^A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]+/, '');
    clean = clean.replace(/[^A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]+$/, '');
    if (!clean) return '';
    var words = clean.split(' ');
    if (words.length > MAX_QUERY_WORDS) words = words.slice(0, MAX_QUERY_WORDS);
    clean = words.join(' ');
    if (clean.length > MAX_QUERY_CHARS) clean = clean.slice(0, MAX_QUERY_CHARS);
    return clean;
  }

  // ---- The sentence around the word or selection --------------------------

  var BLOCK_TAGS = /^(P|LI|TD|TH|DD|DT|BLOCKQUOTE|FIGCAPTION|ARTICLE|SECTION|DIV|H1|H2|H3|H4|H5|H6|PRE|MAIN|ASIDE|HEADER|FOOTER|ADDRESS)$/;
  var TERMINATOR = /[.!?\u3002\uFF01\uFF1F]+["'\u201D\u2019\u0029\u005D]*(?=\s|$)/g;
  var ABBREVIATIONS = /(?:^|[\s(\[])(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|e\.g|i\.e|U\.S|U\.K|a\.m|p\.m)\.$/i;

  function blockContainer(node) {
    var element = node && node.parentElement;
    while (element && element !== document.body && element !== document.documentElement) {
      if (BLOCK_TAGS.test(element.tagName)) return element;
      element = element.parentElement;
    }
    return document.body || document.documentElement;
  }

  /** Decimals, "e.g." and the common titles do not end a sentence. */
  function isFalseBoundary(text, match) {
    if (match[0].charAt(0) !== '.') return false;
    var before = text.charAt(match.index - 1);
    var after = text.charAt(match.index + 1);
    if (/[0-9]/.test(before) && /[0-9]/.test(after)) return true; // 3.14
    if (/^\.[A-Za-z]\.$/.test(text.slice(match.index, match.index + 3))) return true; // e.g. / U.S.
    return ABBREVIATIONS.test(text.slice(Math.max(0, match.index - 12), match.index + 1));
  }

  var JA_TERMINATOR = /[。．！？!?]+[」』”’）\]】]*/g;

  function sentenceFromJoined(joined, start, end, lang) {
    if (!joined) return '';
    var sentenceStart = 0;
    var sentenceEnd = joined.length;
    var match;
    if (lang === 'ja') {
      // Japanese sentences end at 。！？ even without a following space.
      JA_TERMINATOR.lastIndex = 0;
      while ((match = JA_TERMINATOR.exec(joined)) !== null) {
        var jaTerminator = match.index + match[0].length;
        if (jaTerminator >= start) break;
        sentenceStart = jaTerminator;
      }
      JA_TERMINATOR.lastIndex = 0;
      while ((match = JA_TERMINATOR.exec(joined)) !== null) {
        var jaAfter = match.index + match[0].length;
        if (jaAfter <= end) continue;
        sentenceEnd = jaAfter;
        break;
      }
    } else {
      TERMINATOR.lastIndex = 0;
      while ((match = TERMINATOR.exec(joined)) !== null) {
        var terminator = match.index + match[0].length;
        if (terminator >= start) break;
        if (isFalseBoundary(joined, match)) continue;
        sentenceStart = terminator;
      }
      TERMINATOR.lastIndex = 0;
      while ((match = TERMINATOR.exec(joined)) !== null) {
        var after = match.index + match[0].length;
        if (after <= end) continue;
        if (isFalseBoundary(joined, match)) continue;
        sentenceEnd = after;
        break;
      }
    }

    var sentence = collapseSpace(joined.slice(sentenceStart, sentenceEnd));
    if (!sentence || sentence.length < 2) return '';
    if (sentence.length > 320) {
      // Keep a readable window around the word rather than a whole paragraph.
      var localStart = Math.max(0, start - sentenceStart - 120);
      var localEnd = Math.min(joined.length, end - sentenceStart + 120);
      sentence = collapseSpace(
        joined.slice(sentenceStart + localStart, sentenceStart + localEnd)
      );
      if (sentence.length > 320) sentence = sentence.slice(0, 317) + '\u2026';
    }
    return sentence;
  }

  function sentenceAround(info, lang) {
    if (!info || !info.node) return '';
    var container = blockContainer(info.node);
    if (!container) return '';
    var walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
    var pieces = [];
    var total = 0;
    var start = -1;
    var end = -1;
    var node;
    while ((node = walker.nextNode())) {
      var text = node.nodeValue || '';
      if (!text) continue;
      if (node === info.node) {
        start = total + info.start;
        end = total + info.end;
      }
      pieces.push(text);
      total += text.length;
    }
    if (start < 0) return '';
    return sentenceFromJoined(pieces.join(''), start, end, lang);
  }

  function sentenceAroundRange(range, lang) {
    try {
      var block = blockContainer(range.startContainer);
      if (!block) return '';
      var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
      var pieces = [];
      var node;
      var joinedLength = 0;
      while ((node = walker.nextNode())) {
        if (node.nodeValue) {
          pieces.push(node.nodeValue);
          joinedLength += node.nodeValue.length;
        }
      }
      var joined = pieces.join('');
      if (!joined) return '';

      var beforeStart = document.createRange();
      beforeStart.setStart(block, 0);
      beforeStart.setEnd(range.startContainer, range.startOffset);
      var start = Math.min(beforeStart.toString().length, joinedLength);

      var end;
      if (block.contains(range.endContainer)) {
        var beforeEnd = document.createRange();
        beforeEnd.setStart(block, 0);
        beforeEnd.setEnd(range.endContainer, range.endOffset);
        end = Math.min(beforeEnd.toString().length, joinedLength);
      } else {
        end = Math.min(joinedLength, start + range.toString().length);
      }
      if (end < start) end = start;
      return sentenceFromJoined(joined, start, end, lang);
    } catch (_error) {
      return '';
    }
  }

  // ---- Rectangles and anchors ---------------------------------------------

  function rectOfRange(range) {
    try {
      var rects = range.getClientRects();
      if (rects && rects.length) {
        var first = rects[0];
        if (first && (first.width || first.height)) {
          return { left: first.left, top: first.top, right: first.right, bottom: first.bottom };
        }
      }
      var box = range.getBoundingClientRect();
      if (box && (box.width || box.height)) {
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
      }
    } catch (_error) {
      // no rect
    }
    return null;
  }

  function rectOfWord(info) {
    try {
      if (info && info.range) return rectOfRange(info.range);
      var range = document.createRange();
      range.setStart(info.node, info.start);
      range.setEnd(info.node, Math.min(info.end, (info.node.nodeValue || '').length));
      return rectOfRange(range);
    } catch (_error) {
      return null;
    }
  }

  function buildAnchor(rect) {
    if (!rect) return null;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var left = Number(rect.left);
    var top = Number(rect.top);
    var right = Number(rect.right);
    var bottom = Number(rect.bottom);
    if (
      !Number.isFinite(left) ||
      !Number.isFinite(top) ||
      !Number.isFinite(right) ||
      !Number.isFinite(bottom) ||
      vw <= 1 ||
      vh <= 1
    ) {
      return null;
    }
    left = clamp(left, 0, vw);
    right = clamp(right, left, vw);
    top = clamp(top, 0, vh);
    bottom = clamp(bottom, top, vh);
    return {
      left: left,
      top: top,
      right: Math.max(right, Math.min(vw, left + 1)),
      bottom: Math.max(bottom, Math.min(vh, top + 1))
    };
  }

  // ---- Card rendering -----------------------------------------------------

  function buildHighlightedText(text, highlight, className) {
    var line = el('div', className);
    var target = typeof highlight === 'string' ? highlight.trim() : '';
    if (!target) {
      line.textContent = text;
      return line;
    }
    var start = text.toLowerCase().indexOf(target.toLowerCase());
    if (start < 0) {
      line.textContent = text;
      return line;
    }
    var end = start + target.length;
    if (start > 0) line.appendChild(document.createTextNode(text.slice(0, start)));
    line.appendChild(el('strong', 'lt-hl', text.slice(start, end)));
    if (end < text.length) line.appendChild(document.createTextNode(text.slice(end)));
    return line;
  }

  function buildContextCard(sentence, translation, onSpeak) {
    var card = el('div', 'lt-soft-card');
    var speakButton = iconButton('lt-icon-btn', 'Read this sentence aloud', 'volume');
    speakButton.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      onSpeak();
    });
    card.appendChild(speakButton);
    var content = el('div', 'lt-soft-content');
    content.appendChild(el('div', 'lt-section-label', 'From this page'));
    content.appendChild(el('div', 'lt-context-sentence', sentence));
    if (translation) content.appendChild(el('div', 'lt-translation', translation));
    card.appendChild(content);
    return card;
  }

  function appendMeanings(body, meanings) {
    if (!meanings.length) {
      body.appendChild(
        el('div', 'lt-loading-text', 'No dictionary entry was found. You can still save this word.')
      );
      return;
    }
    var appended = 0;
    meanings.forEach(function (group) {
      if (!group) return;
      if (appended > 0) body.appendChild(el('div', 'lt-divider'));
      appended += 1;
      var row = el('div', 'lt-meaning');
      if (group.partOfSpeech && String(group.partOfSpeech).trim()) {
        row.appendChild(el('span', 'lt-pos', String(group.partOfSpeech).trim()));
      }
      var list = Array.isArray(group.meanings) ? group.meanings : [];
      row.appendChild(el('div', 'lt-meanings-text', list.join('；')));
      body.appendChild(row);
    });
  }

  function appendProblem(body, problem) {
    var isConnection =
      problem === 'OFFLINE' || problem === 'NETWORK' || problem === 'PERMISSION';
    var box = el('div', 'lt-problem' + (isConnection ? ' lt-problem-error' : ''));
    var row = el('div', 'lt-problem-row');
    if (isConnection) row.appendChild(iconElement('cloudOff'));
    var message =
      problem === 'PERMISSION'
        ? 'Dictionary access is off. Open the LinguaTap toolbar popup and click Allow access, or set Site access to On all sites in chrome://extensions.'
        : problem === 'OFFLINE'
          ? 'You are offline. Connect to look up new words.'
          : problem === 'NETWORK'
            ? 'The dictionary could not be reached. Check your connection and try again.'
            : 'No dictionary entry was found. You can still save this word.';
    row.appendChild(el('span', null, message));
    box.appendChild(row);
    if (isConnection) {
      var retry = el('button', 'lt-retry');
      retry.type = 'button';
      retry.appendChild(iconElement('refresh'));
      retry.appendChild(el('span', null, 'Retry'));
      retry.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        retryLookup();
      });
      box.appendChild(retry);
    }
    body.appendChild(box);
  }

  function appendExamples(body, examples, lang) {
    if (!examples || !examples.length) return;
    var wrap = el('div', 'lt-example');
    wrap.appendChild(el('div', 'lt-section-label', 'Examples'));
    examples.forEach(function (example) {
      if (!example) return;
      var card = el('div', 'lt-soft-card lt-example-card');
      var speakButton = iconButton('lt-icon-btn', 'Read this example aloud', 'volume');
      speakButton.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        speakInLookup(example.english, true, lang);
      });
      card.appendChild(speakButton);
      var content = el('div', 'lt-soft-content');
      content.appendChild(buildHighlightedText(example.english || '', example.highlight, 'lt-example-english'));
      content.appendChild(el('div', 'lt-example-chinese', example.chinese || ''));
      card.appendChild(content);
      wrap.appendChild(card);
    });
    body.appendChild(wrap);
  }

  function placeCard(card, state) {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var margin = 10;
    var gap = 8;
    var rect = card.getBoundingClientRect();
    var width = rect.width || Math.min(360, Math.max(240, vw - 20));
    var placementHeight = Math.min(LOOKUP_CARD_MAX_HEIGHT, vh * 0.7);
    var anchor = state.anchor;

    if (!state.position) {
      var centerX = vw / 2;
      if (anchor && Number.isFinite(anchor.left) && Number.isFinite(anchor.right)) {
        centerX = (anchor.left + anchor.right) / 2;
      }
      var maxX = Math.max(margin, vw - width - margin);
      var x = clamp(centerX - width / 2, margin, maxX);

      var maxY = Math.max(margin, vh - placementHeight - margin);
      var y;
      if (anchor && Number.isFinite(anchor.top) && Number.isFinite(anchor.bottom)) {
        y = anchor.top - gap - placementHeight;
        if (y < margin) y = anchor.bottom + gap;
      } else {
        y = Math.max(margin, vh * 0.3 - placementHeight / 2);
      }
      y = clamp(y, margin, maxY);
      state.position = { x: Math.round(x), y: Math.round(y) };
    }
    card.style.left = state.position.x + 'px';
    card.style.top = state.position.y + 'px';
  }

  // Updates the bookmark button in place so saving or removing a word never rebuilds (and
  // visibly refreshes) the whole card.
  function syncSaveButton() {
    var state = lookupState;
    if (!state || !saveButtonEl) return;
    var saved = !!state.saved;
    saveButtonEl.disabled = !!(state.saving || state.removing || (!saved && state.loading));
    saveButtonEl.className = 'lt-icon-btn' + (saved ? ' lt-save-done' : '');
    var label = saved ? 'Remove from vocabulary' : 'Add to vocabulary';
    saveButtonEl.title = label;
    saveButtonEl.setAttribute('aria-label', label);
    saveButtonEl.innerHTML = '';
    saveButtonEl.appendChild(iconElement(saved ? 'bookmark' : 'bookmarkAdd'));
  }

  function renderCard() {
    if (!lookupState) return;
    ensureHost();
    var previousScroll = 0;
    if (cardEl) {
      var oldBody = cardEl.querySelector('.lt-body');
      if (oldBody) previousScroll = oldBody.scrollTop;
      if (cardEl.parentNode) cardEl.parentNode.removeChild(cardEl);
      cardEl = null;
      saveButtonEl = null;
    }

    var state = lookupState;
    var word = state.displayWord || state.query || '';
    var card = el('section', 'lt-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Word details');

    var header = el('div', 'lt-head');
    var title = el('div', 'lt-title');
    title.appendChild(
      el('span', word.length > 30 ? 'lt-word lt-word-long' : 'lt-word', word)
    );
    if (state.entry && state.entry.lemma) {
      title.appendChild(el('span', 'lt-lemma', 'Base form: ' + state.entry.lemma));
    }

    var pronounce = el('button', 'lt-pron');
    pronounce.type = 'button';
    pronounce.title = state.lang === 'ja' ? 'Pronounce reading' : 'Pronounce';
    pronounce.setAttribute('aria-label', pronounce.title);
    pronounce.appendChild(iconElement('volume'));
    var japaneseReading =
      state.lang === 'ja' && state.entry ? state.entry.reading || state.entry.ipa || '' : '';
    if (japaneseReading) {
      pronounce.appendChild(el('span', 'lt-reading', japaneseReading));
      var romaji = jaKanaToRomaji ? jaKanaToRomaji(japaneseReading) : '';
      if (romaji) pronounce.appendChild(el('span', 'lt-romaji', '· ' + romaji));
    } else {
      pronounce.appendChild(
        el('span', null, state.entry && state.entry.ipa ? state.entry.ipa : 'Listen')
      );
    }
    pronounce.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      var spoken = word;
      if (state.lang === 'ja' && state.entry) {
        spoken = state.entry.reading || state.entry.ipa || word;
      }
      speakInLookup(spoken, true, state.lang);
    });
    title.appendChild(pronounce);
    header.appendChild(title);

    var actions = el('div', 'lt-actions');
    var saveButton = iconButton(
      'lt-icon-btn' + (state.saved ? ' lt-save-done' : ''),
      state.saved ? 'Remove from vocabulary' : 'Add to vocabulary',
      state.saved ? 'bookmark' : 'bookmarkAdd'
    );
    saveButton.disabled =
      state.saving || state.removing || (!state.saved && state.loading);
    saveButton.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (lookupState && lookupState.saved) removeLookup();
      else saveLookup();
    });
    saveButtonEl = saveButton;
    var closeButton = iconButton('lt-icon-btn', 'Close', 'close');
    closeButton.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      closeLookup();
    });
    actions.appendChild(saveButton);
    actions.appendChild(closeButton);
    header.appendChild(actions);
    card.appendChild(header);

    var body = el('div', 'lt-body');
    if (state.loading) {
      var loading = el('div', 'lt-loading');
      loading.appendChild(el('span', 'lt-spinner'));
      loading.appendChild(el('span', 'lt-loading-text', 'Looking up “' + state.query + '”…'));
      body.appendChild(loading);
    } else {
      if (state.entry) {
        appendMeanings(body, Array.isArray(state.entry.meanings) ? state.entry.meanings : []);
      } else {
        appendProblem(body, state.problem);
      }
      if (state.sentence) {
        body.appendChild(
          buildContextCard(state.sentence, null, function () {
            speakInLookup(state.sentence, true, state.lang);
          })
        );
      }
      if (state.entry && Array.isArray(state.entry.examples) && state.entry.examples.length) {
        appendExamples(body, state.entry.examples, state.lang);
      }
    }
    card.appendChild(body);
    uiRoot.appendChild(card);
    cardEl = card;
    placeCard(card, state);
    if (previousScroll > 0) {
      var newBody = card.querySelector('.lt-body');
      if (newBody) newBody.scrollTop = previousScroll;
    }
  }

  // ---- Lookup state -------------------------------------------------------

  function speakInLookup(text, reportFailure, lang) {
    var state = lookupState;
    var token = state ? state.token : 0;
    var speechLang = lang === 'ja' ? 'ja' : lang === 'en' ? 'en' : state && state.lang === 'ja' ? 'ja' : 'en';
    var epoch = (speechEpoch += 1);
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (_error) {
      // noop
    }
    var promise =
      typeof speakText === 'function'
        ? speakText(text, {
            lang: speechLang,
            isCancelled: function () {
              return speechEpoch !== epoch || !lookupState || lookupState.token !== token;
            }
          })
        : Promise.resolve(false);
    promise.then(function (ok) {
      if (!ok && reportFailure && lookupState && lookupState.token === token) {
        toast('Text-to-speech is not available in this browser.');
      }
    });
  }

  function sendLookup(token, query) {
    var lang = lookupState && lookupState.lang === 'ja' ? 'ja' : 'en';
    sendRuntimeMessage({ type: 'LINGUATAP_LOOKUP', word: query, lang: lang }, function (response) {
      if (!lookupState || lookupState.token !== token || lookupState.query !== query) return;
      var entry = response && response.entry ? response.entry : null;
      var problem = entry ? null : response && response.problem ? response.problem : 'NETWORK';
      if (
        !entry &&
        problem === 'NETWORK' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine === false
      ) {
        problem = 'OFFLINE';
      }
      lookupState.loading = false;
      lookupState.entry = entry;
      lookupState.problem = problem;
      // Keep the word from the page: Youdao's headword can differ (dive-bombers ->
      // dive bomber), which would save a word the saved-word underline can never match.
      lookupState.displayWord = query;
      lookupState.savedId = vocabularyId(query, lookupState.lang);
      lookupState.saved = !!savedWordIds[lookupState.savedId];
      var shouldSave = !!lookupState.pendingSave;
      lookupState.pendingSave = false;
      renderCard();
      // R pressed while the dictionary request was still loading: save once the entry arrives.
      if (shouldSave && lookupState && !lookupState.saved && !lookupState.saving) {
        saveLookup();
      }
    });
  }

  function openLookup(payload) {
    var lang = payload.lang === 'ja' ? 'ja' : 'en';
    var isJa = lang === 'ja';
    var word = clipQuery(payload.word, lang);
    if (!word || (isJa ? !hasJapaneseLookupChars(word) : !LETTER.test(word))) {
      toast(
        isJa
          ? 'Click a Japanese word or select a Japanese phrase.'
          : 'Click an English word or select an English phrase.'
      );
      return;
    }
    var cleaned = cleanLookupText(word);
    if (!cleaned || (isJa ? !hasJapaneseLookupChars(cleaned) : !LETTER.test(cleaned))) {
      toast(
        isJa
          ? 'Click a Japanese word or select a Japanese phrase.'
          : 'Click an English word or select an English phrase.'
      );
      return;
    }
    var wordCount = isJa
      ? jaCountWords
        ? jaCountWords(cleaned)
        : cleaned.length
      : cleaned.split(/\s+/).length;
    if (cleaned.length > MAX_QUERY_CHARS || wordCount > MAX_QUERY_WORDS) {
      toast('Select a word or a short phrase to look up.');
      return;
    }
    var sourceUrl = isHttpUrl(payload.url) ? String(payload.url).slice(0, 2048) : null;
    var sourceTitle = cleanPageTitle(payload.title);
    var sentence = cleanPageSentence(payload.sentence);
    lookupToken += 1;
    var token = lookupToken;
    var savedId = vocabularyId(cleaned, lang);
    clearHideTimer();
    cancelSelectionTimer();
    lookupState = {
      token: token,
      query: cleaned,
      displayWord: cleaned,
      loading: true,
      entry: null,
      problem: null,
      sentence: sentence,
      sourceUrl: sourceUrl,
      sourceTitle: sourceTitle,
      savedId: savedId,
      saved: !!savedWordIds[savedId],
      lang: lang,
      saving: false,
      removing: false,
      pendingSave: false,
      mode: payload.mode === 'phrase' ? 'phrase' : 'word',
      pinned: !!payload.pinned,
      selectionText: payload.selectionText || '',
      range:
        payload.highlightRange && typeof payload.highlightRange.cloneRange === 'function'
          ? payload.highlightRange.cloneRange()
          : null,
      anchor: payload.anchor || null,
      position: null
    };
    ensureHost();
    clearLookupHighlight();
    if (payload.highlightInfo) paintLookupHighlight(payload.highlightInfo);
    else if (payload.highlightRange) paintLookupHighlight(payload.highlightRange);
    renderCard();
    speakInLookup(cleaned, false, lang);
    sendLookup(token, cleaned);
  }

  function retryLookup() {
    if (!lookupState || lookupState.loading) return;
    lookupState.loading = true;
    lookupState.entry = null;
    lookupState.problem = null;
    lookupState.displayWord = lookupState.query;
    lookupState.savedId = vocabularyId(lookupState.query, lookupState.lang);
    lookupState.saved = !!savedWordIds[lookupState.savedId];
    renderCard();
    sendLookup(lookupState.token, lookupState.query);
  }

  function saveLookup() {
    var state = lookupState;
    if (!state || state.loading || state.saved || state.saving || state.removing) return;
    var word = (state.query || state.displayWord || '').trim();
    if (!word) return;
    var entry = {
      word: word,
      language: state.lang === 'ja' ? 'ja' : 'en',
      lemma: state.entry && state.entry.lemma ? state.entry.lemma : null,
      ipa: state.entry && state.entry.ipa ? state.entry.ipa : null,
      meanings: state.entry && Array.isArray(state.entry.meanings) ? state.entry.meanings : [],
      examples: state.entry && Array.isArray(state.entry.examples) ? state.entry.examples : [],
      sentence: state.sentence || null,
      sourceUrl: state.sourceUrl || null,
      sourceTitle: state.sourceTitle || null
    };
    state.saving = true;
    syncSaveButton();
    sendRuntimeMessage({ type: 'LINGUATAP_SAVE_ENTRY', entry: entry }, function (response) {
      if (!lookupState || lookupState.token !== state.token) {
        state.saving = false;
        return;
      }
      lookupState.saving = false;
      if (!response || !response.ok || !response.entry) {
        syncSaveButton();
        toast('The word could not be saved.');
        return;
      }
      applyVocabulary(response.list);
      if (lookupState && lookupState.token === state.token) {
        lookupState.displayWord = response.entry.word;
        lookupState.savedId = response.entry.id;
        lookupState.saved = true;
        syncSaveButton();
      }
      toast('Added to vocabulary');
    });
  }

  function removeLookup() {
    var state = lookupState;
    if (!state || !state.saved || state.saving || state.removing) return;
    var id = state.savedId;
    if (!id) return;
    state.removing = true;
    state.pendingSave = false;
    syncSaveButton();
    sendRuntimeMessage({ type: 'LINGUATAP_DELETE_ENTRY', id: id }, function (response) {
      state.removing = false;
      if (!response || !response.ok) {
        if (lookupState && lookupState.token === state.token) {
          syncSaveButton();
          toast('The word could not be removed.');
        }
        return;
      }
      if (Array.isArray(response.list)) applyVocabulary(response.list);
      if (!lookupState || lookupState.token !== state.token) return;
      lookupState.saved = false;
      syncSaveButton();
      toast('Removed from vocabulary');
    });
  }

  function closeLookup() {
    clearHideTimer();
    cancelSelectionTimer();
    var state = lookupState;
    if (!state && !cardEl) {
      clearLookupHighlight();
      return;
    }
    if (state) clearPhraseSelection(state);
    lookupState = null;
    lookupToken += 1;
    speechEpoch += 1;
    if (typeof stopSpeaking === 'function') stopSpeaking();
    clearLookupHighlight();
    if (cardEl && cardEl.parentNode) cardEl.parentNode.removeChild(cardEl);
    cardEl = null;
    saveButtonEl = null;
  }

  // ---- Phrase selection lookup --------------------------------------------

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = 0;
    }
  }

  function cancelSelectionTimer() {
    if (selectionTimer) {
      clearTimeout(selectionTimer);
      selectionTimer = 0;
    }
  }

  function scheduleHideLookup(delay) {
    if (!lookupState) return;
    // Never postpone an already scheduled close: roaming across a page must not keep the
    // card alive forever.
    if (hideTimer) return;
    hideTimer = setTimeout(function () {
      hideTimer = 0;
      if (lookupState) closeLookup();
    }, delay == null ? HIDE_DELAY_MS : delay);
  }

  // ---- Selection snapping to whole words ----------------------------------

  function blockTextModel(block) {
    var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    var pieces = [];
    var node;
    while ((node = walker.nextNode())) {
      var text = node.nodeValue || '';
      if (!text) continue;
      nodes.push(node);
      pieces.push(text);
    }
    return { block: block, nodes: nodes, joined: pieces.join('') };
  }

  function blockOffsetAt(model, container, offset) {
    try {
      var range = document.createRange();
      range.setStart(model.block, 0);
      range.setEnd(container, offset);
      return Math.min(model.joined.length, range.toString().length);
    } catch (_error) {
      return -1;
    }
  }

  function blockPositionAt(model, offset) {
    var nodes = model.nodes;
    if (!nodes.length) return null;
    if (offset <= 0) return { node: nodes[0], offset: 0 };
    var total = 0;
    for (var i = 0; i < nodes.length; i += 1) {
      var length = (nodes[i].nodeValue || '').length;
      if (offset <= total + length) return { node: nodes[i], offset: offset - total };
      total += length;
    }
    var last = nodes[nodes.length - 1];
    return { node: last, offset: (last.nodeValue || '').length };
  }

  function expandSelectionBoundaries(text, start, end, lang) {
    if (lang === 'ja' && jaExpandWordBoundaries) {
      return jaExpandWordBoundaries(text, start, end);
    }
    return expandWordBoundaries(text, start, end);
  }

  /** Pulls selection edges that fall inside a word out to the whole word. */
  function snapRangeToWords(range, lang) {
    var before;
    try {
      before = range.toString();
    } catch (_error) {
      return false;
    }
    var startBlock = blockContainer(range.startContainer);
    var endBlock = blockContainer(range.endContainer);
    if (!startBlock && !endBlock) return false;
    var changed = false;
    try {
      var startModel = startBlock ? blockTextModel(startBlock) : null;
      var endModel = endBlock
        ? endBlock === startBlock
          ? startModel
          : blockTextModel(endBlock)
        : null;
      var startOffset = startModel
        ? blockOffsetAt(startModel, range.startContainer, range.startOffset)
        : -1;
      var endOffset = endModel
        ? blockOffsetAt(endModel, range.endContainer, range.endOffset)
        : -1;
      if (startModel && endModel && startModel === endModel && startOffset >= 0 && endOffset >= 0) {
        var bounds = expandSelectionBoundaries(
          startModel.joined,
          startOffset,
          endOffset,
          lang
        );
        if (bounds.start !== startOffset) {
          var startPos = blockPositionAt(startModel, bounds.start);
          if (startPos) {
            range.setStart(startPos.node, startPos.offset);
            changed = true;
          }
        }
        if (bounds.end !== endOffset) {
          var endPos = blockPositionAt(startModel, bounds.end);
          if (endPos) {
            range.setEnd(endPos.node, endPos.offset);
            changed = true;
          }
        }
      } else {
        if (startModel && startOffset >= 0) {
          var startBounds = expandSelectionBoundaries(
            startModel.joined,
            startOffset,
            startOffset,
            lang
          );
          if (startBounds.start !== startOffset) {
            var startOnly = blockPositionAt(startModel, startBounds.start);
            if (startOnly) {
              range.setStart(startOnly.node, startOnly.offset);
              changed = true;
            }
          }
        }
        if (endModel && endOffset >= 0) {
          var endBounds = expandSelectionBoundaries(
            endModel.joined,
            endOffset,
            endOffset,
            lang
          );
          if (endBounds.end !== endOffset) {
            var endOnly = blockPositionAt(endModel, endBounds.end);
            if (endOnly) {
              range.setEnd(endOnly.node, endOnly.offset);
              changed = true;
            }
          }
        }
      }
    } catch (_error) {
      return false;
    }
    if (!changed) return false;
    try {
      return range.toString() !== before;
    } catch (_error) {
      return false;
    }
  }

  function rangesEqual(a, b) {
    if (!a || !b) return false;
    try {
      return (
        a.compareBoundaryPoints(Range.START_TO_START, b) === 0 &&
        a.compareBoundaryPoints(Range.END_TO_END, b) === 0
      );
    } catch (_error) {
      return false;
    }
  }

  function clearPhraseSelection(state) {
    if (!state || state.mode !== 'phrase' || !state.selectionText) return;
    try {
      var selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
      if (collapseSpace(selection.toString()) !== collapseSpace(state.selectionText)) return;
      selection.removeAllRanges();
    } catch (_error) {
      // noop
    }
  }

  function selectionInfo() {
    if (!learnMode) return null;
    var selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    var range = selection.getRangeAt(0);
    if (isUiNode(selection.anchorNode) || isUiNode(selection.focusNode)) return null;
    var anchorEl =
      selection.anchorNode && selection.anchorNode.nodeType === 3
        ? selection.anchorNode.parentElement
        : selection.anchorNode;
    if (isEditable(anchorEl) || isPageChrome(anchorEl)) return null;
    if (isIgnoredYoutubeUi(selection.focusNode)) return null;

    var beforeText = '';
    try {
      beforeText = range.toString();
    } catch (_error) {
      beforeText = '';
    }
    var startBlock = blockContainer(range.startContainer);
    var contextText = '';
    if (startBlock) {
      try {
        contextText = blockTextModel(startBlock).joined;
      } catch (_error) {
        contextText = '';
      }
    }
    var lang = detectLanguageForNode(range.startContainer, beforeText, contextText);

    // Partial-word drags become whole-word selections (visual selection included).
    if (snapRangeToWords(range, lang)) {
      try {
        selection.removeAllRanges();
        selection.addRange(range);
      } catch (_error) {
        // The snapped range still describes the same phrase.
      }
    }

    var rawText = '';
    try {
      rawText = range.toString();
    } catch (_error) {
      rawText = '';
    }
    var text = clipQuery(rawText, lang);
    if (!text) return null;
    if (lang === 'ja') {
      if (!hasJapaneseLookupChars(text)) return null;
    } else if (!LETTER.test(text)) {
      return null;
    }
    return { text: text, rawText: rawText, range: range, lang: lang };
  }

  function isSelectionLookupOpen(info) {
    if (!lookupState || lookupState.mode !== 'phrase') return false;
    if (lookupState.query !== info.text) return false;
    if (!lookupState.range) return false;
    return rangesEqual(lookupState.range, info.range);
  }

  function scheduleSelectionLookup(delay) {
    if (!learnMode) return;
    cancelSelectionTimer();
    selectionTimer = setTimeout(function () {
      selectionTimer = 0;
      if (!learnMode || pointerDown) return;
      var info = selectionInfo();
      if (!info) return;
      if (isSelectionLookupOpen(info)) return;
      // Single words stay click-triggered; selecting several words opens the phrase card.
      var wordCount =
        info.lang === 'ja'
          ? jaCountWords
            ? jaCountWords(info.text)
            : info.text.replace(/\s+/g, '').length > 1
              ? 2
              : 1
          : collapseSpace(info.text).split(' ').length;
      if (wordCount < 2) return;
      var rect = rectOfRange(info.range);
      if (!rect) return;
      var cloneRange = null;
      try {
        cloneRange = info.range.cloneRange();
      } catch (_error) {
        cloneRange = null;
      }
      var sentence = sentenceAroundRange(info.range, info.lang);
      clearHideTimer();
      openLookup({
        word: info.text,
        sentence: sentence,
        url: location.href,
        title: document.title,
        anchor: buildAnchor(rect),
        highlightRange: cloneRange,
        mode: 'phrase',
        pinned: false,
        selectionText: info.rawText,
        lang: info.lang
      });
    }, delay == null ? SELECTION_LOOKUP_DELAY_MS : delay);
  }

  // ---- Pointer geometry for phrase cards -----------------------------------

  function pointInRect(rect, x, y, padding) {
    if (!rect) return false;
    var left = Number(rect.left);
    var top = Number(rect.top);
    var right = rect.right != null ? Number(rect.right) : left + Number(rect.width || 0);
    var bottom = rect.bottom != null ? Number(rect.bottom) : top + Number(rect.height || 0);
    var pad = padding || 0;
    return x >= left - pad && x <= right + pad && y >= top - pad && y <= bottom + pad;
  }

  function isPointInLookupTarget(x, y, padding) {
    var pad = padding == null ? 6 : padding;
    if (cardEl && cardEl.isConnected) {
      try {
        if (pointInRect(cardEl.getBoundingClientRect(), x, y, pad)) return true;
      } catch (_error) {
        // noop
      }
    }
    if (!lookupState) return false;
    if (lookupState.range && typeof lookupState.range.getClientRects === 'function') {
      try {
        var rects = lookupState.range.getClientRects();
        for (var i = 0; i < rects.length; i += 1) {
          if (pointInRect(rects[i], x, y, pad)) return true;
        }
      } catch (_error) {
        // noop
      }
    }
    return pointInRect(lookupState.anchor, x, y, pad);
  }

  function onPointerMove(event) {
    if (!learnMode) return;
    if (eventOnPluginUi(event)) {
      if (lookupState) clearHideTimer();
      return;
    }
    if (!lookupState) return;
    if (isPointInLookupTarget(event.clientX, event.clientY, 8)) clearHideTimer();
    else scheduleHideLookup(HIDE_DELAY_MS);
  }

  // ---- Taps / clicks / selection --------------------------------------------

  function onPointerDown(event) {
    if (eventOnPluginUi(event)) return;
    if (isIgnoredYoutubeUi(event.target)) {
      // Interacting with Language Reactor's subtitles or YouTube's own menus
      // dismisses our card and never becomes a LinguaTap pointer press or
      // selection lookup.
      cancelSelectionTimer();
      if (lookupState) closeLookup();
      return;
    }
    if (event.button !== undefined && event.button !== 0) return;
    pointerDown = true;
    pointerStart = { x: event.clientX, y: event.clientY };
    cancelSelectionTimer();
  }

  function onPointerUp(event) {
    var wasDown = pointerDown;
    pointerDown = false;
    if (pointerStart) {
      var dx = event.clientX - pointerStart.x;
      var dy = event.clientY - pointerStart.y;
      if (dx * dx + dy * dy > 16) suppressClickUntil = Date.now() + 350;
    }
    pointerStart = null;
    if (event.button !== undefined && event.button !== 0) return;
    if (!wasDown) return;
    scheduleSelectionLookup(SELECTION_LOOKUP_DELAY_MS);
  }

  function onPointerCancel() {
    pointerDown = false;
    pointerStart = null;
  }

  function onDocumentClick(event) {
    if (eventOnPluginUi(event)) return;
    if (Date.now() < suppressClickUntil) return;
    // A click that follows a drag-select must not close the phrase card before it opens.
    try {
      var selection = window.getSelection();
      if (selection && !selection.isCollapsed) return;
    } catch (_error) {
      // noop
    }
    if (lookupState) closeLookup();
    if (!learnMode) return;
    if (event.defaultPrevented) return;
    if (event.button !== undefined && event.button !== 0) return;
    var target = event.target;
    if (!target || target.nodeType !== 1) return;
    if (isEditable(target) || isPageChrome(target)) return;

    var caret = caretAt(event.clientX, event.clientY);
    if (!caret) return;
    var nodeText = caret.node && caret.node.nodeValue ? caret.node.nodeValue : '';
    var sampleStart = Math.max(0, caret.offset - 1);
    var sampleEnd = Math.min(nodeText.length, caret.offset + 1);
    var sample = nodeText.slice(sampleStart, sampleEnd);
    if (!sample) sample = nodeText.charAt(Math.max(0, caret.offset - 1)) || '';
    var block = blockContainer(caret.node);
    var contextText = '';
    if (block) {
      try {
        contextText = blockTextModel(block).joined;
      } catch (_error) {
        contextText = '';
      }
    }
    if (!contextText) contextText = nodeText;
    var lang = detectLanguageForNode(caret.node, sample, contextText);
    var info = lang === 'ja' ? jaWordAt(caret.node, caret.offset) : wordAt(caret.node, caret.offset);
    if (!info) return;
    // Blank space around the text keeps the page's behavior: open the post, follow the row.
    if (!isOnWord(info, event.clientX, event.clientY)) return;

    event.preventDefault();
    event.stopPropagation();
    clearHideTimer();
    cancelSelectionTimer();
    var rect = rectOfWord(info);
    var sentence =
      lang === 'ja'
        ? info.model
          ? sentenceFromJoined(info.model.joined, info.spanStart, info.spanEnd, 'ja')
          : ''
        : sentenceAround(info);
    openLookup({
      word: info.word,
      sentence: sentence,
      url: location.href,
      title: document.title,
      anchor: buildAnchor(rect),
      highlightInfo:
        lang === 'ja' ? null : { node: info.node, start: info.start, end: info.end },
      highlightRange: lang === 'ja' && info.range ? info.range.cloneRange() : null,
      lang: lang,
      mode: 'word',
      pinned: true
    });
  }

  function onDocumentContextMenu(event) {
    // Right-clicking the YouTube player opens its own context menu; close our
    // card so it never covers that menu.
    if (lookupState && isYoutubePlayerUi(event.target)) closeLookup();
  }

  function onSelectionChange() {
    if (!learnMode || pointerDown) return;
    if (selectionTimer) return;
    scheduleSelectionLookup(160);
  }

  function onViewportChange() {
    if (lookupState && !lookupState.pinned) closeLookup();
  }

  function keyTargetIsEditable(event) {
    var candidates = [document.activeElement, event.target];
    if (typeof event.composedPath === 'function') {
      var path = event.composedPath();
      for (var i = 0; i < path.length && i < 8; i += 1) candidates.push(path[i]);
    }
    for (var j = 0; j < candidates.length; j += 1) {
      var target = candidates[j];
      if (target && target.nodeType === 3) target = target.parentElement;
      if (isEditable(target)) return true;
    }
    return false;
  }

  function onKeyDown(event) {
    if (event.isComposing) return;
    if (event.key === 'Escape' || event.key === 'Esc') {
      if (lookupState) {
        closeLookup();
        event.preventDefault();
        event.stopPropagation();
        if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      }
      return;
    }
    if (!lookupState) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== 'r' && event.key !== 'R') return;
    if (event.repeat) return;
    if (keyTargetIsEditable(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    if (lookupState.saving || lookupState.removing) return;
    if (lookupState.saved) {
      removeLookup();
      return;
    }
    if (lookupState.loading) {
      lookupState.pendingSave = true;
      return;
    }
    saveLookup();
  }

  // ---- Wiring -------------------------------------------------------------

  function init() {
    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('contextmenu', onDocumentContextMenu, true);
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerCancel, true);
    document.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
    document.addEventListener('keydown', onKeyDown, true);
    document.documentElement.addEventListener('mouseleave', function () {
      if (lookupState) scheduleHideLookup(HIDE_DELAY_MS);
    });
    window.addEventListener('blur', onPointerCancel);
    window.addEventListener('scroll', onViewportChange, { passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('pagehide', function () {
      closeLookup();
      clearLookupHighlight();
      clearSavedHighlight();
    });

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local
          .get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.VOCABULARY])
          .then(function (data) {
            var settings = normalizeSettings(
              data ? data[STORAGE_KEYS.SETTINGS] : undefined
            );
            learnMode = settings.learnMode;
            lookupLanguage = settings.lookupLanguage;
            if (!learnMode) closeLookup();
            applyVocabulary(data ? data[STORAGE_KEYS.VOCABULARY] : undefined);
          })
          .catch(function () {
            applyVocabulary(undefined);
          });
        chrome.storage.onChanged.addListener(function (changes, areaName) {
          if (areaName !== 'local' || !changes) return;
          if (changes[STORAGE_KEYS.SETTINGS]) {
            var settings = normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
            learnMode = settings.learnMode;
            lookupLanguage = settings.lookupLanguage;
            if (!learnMode) closeLookup();
          }
          if (changes[STORAGE_KEYS.VOCABULARY]) {
            applyVocabulary(changes[STORAGE_KEYS.VOCABULARY].newValue);
          }
        });
      } catch (_error) {
        applyVocabulary(undefined);
      }
    } else {
      applyVocabulary(undefined);
    }
  }

  init();
})();
