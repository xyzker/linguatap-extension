/*
 * Small text helpers shared by the service worker, content script and extension pages.
 *
 * Loaded as a classic script in the browser (attaching to globalThis.LinguaTap) and as a
 * CommonJS module in the Node tests. ja-lang.js must be loaded first so Japanese text can
 * be told apart from English for vocabulary ids and phrase detection.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./ja-lang.js'));
  } else {
    root.LinguaTap = Object.assign(
      root.LinguaTap || {},
      factory((root.LinguaTap && root.LinguaTap.JA) || null)
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ja) {
  'use strict';

  var MAX_LOOKUP_CHARS = 80;
  var MAX_LOOKUP_WORDS = 10;
  var MAX_SPEECH_CHARS = 300;
  var WORD_CHAR = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF'\u2019\u2011\-]/;
  var JA_CHAR = /[\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

  function isJapaneseText(text) {
    var s = String(text == null ? '' : text).trim();
    if (!s) return false;
    if (ja && typeof ja.isJapaneseText === 'function') return ja.isJapaneseText(s);
    return JA_CHAR.test(s);
  }

  /** A word or phrase as the app looks it up: one line, no edge punctuation, at most 80 characters. */
  function cleanLookupText(raw) {
    var collapsed = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
    var stripped = collapsed.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    return stripped.slice(0, MAX_LOOKUP_CHARS).trim();
  }

  /** The text sent to a speech voice: one line and short enough for Youdao to read. */
  function cleanSpeechText(raw) {
    return String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ').slice(0, MAX_SPEECH_CHARS);
  }

  /**
   * The key that makes a saved word unique regardless of case and spacing. Japanese words
   * get a ja: prefix so their saved underlines and dictionary lookups stay separate from
   * English ones.
   */
  function vocabularyId(word, language) {
    var text = String(word == null ? '' : word).trim().replace(/\s+/g, ' ');
    var lang = language === 'ja' || language === 'en' ? language : null;
    if (!lang) lang = isJapaneseText(text) ? 'ja' : 'en';
    try {
      text = text.normalize('NFKC');
    } catch (_error) {
      // Older engines without String.prototype.normalize keep the text as-is.
    }
    return lang + ':' + text.toLowerCase();
  }

  /**
   * Expands a [start, end) slice of text to whole words when either edge falls inside a word.
   * Used to snap a drag selection before it is looked up.
   */
  function expandWordBoundaries(text, start, end) {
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
  }

  /** A page title on one line, cut to 200 characters. */
  function cleanPageTitle(title) {
    if (title == null) return null;
    var text = String(title).replace(/\s+/g, ' ').trim().slice(0, 200);
    return text || null;
  }

  /** A sentence from a page: one line and short enough to keep beside a saved word. */
  function cleanPageSentence(raw) {
    if (raw == null) return null;
    var text = String(raw).replace(/\s+/g, ' ').trim().slice(0, 500);
    return text || null;
  }

  function isPhrase(word) {
    var text = String(word == null ? '' : word).trim();
    if (/\s+/.test(text)) return true;
    // Japanese has no spaces: a selection is a phrase when it holds more than one word.
    if (ja && typeof ja.countWords === 'function' && isJapaneseText(text)) {
      return ja.countWords(text) > 1;
    }
    return false;
  }

  /** The display host of a saved source URL, without a leading www. */
  function hostOf(url) {
    var raw = typeof url === 'string' ? url.trim() : '';
    if (!raw) return null;
    try {
      var host = new URL(raw).hostname || '';
      host = host.replace(/^www\./, '');
      return host || null;
    } catch (_error) {
      return null;
    }
  }

  function isHttpUrl(url) {
    var raw = typeof url === 'string' ? url.trim() : '';
    return /^https?:\/\//i.test(raw);
  }

  return {
    MAX_LOOKUP_CHARS: MAX_LOOKUP_CHARS,
    MAX_LOOKUP_WORDS: MAX_LOOKUP_WORDS,
    MAX_SPEECH_CHARS: MAX_SPEECH_CHARS,
    cleanLookupText: cleanLookupText,
    cleanSpeechText: cleanSpeechText,
    vocabularyId: vocabularyId,
    isJapaneseText: isJapaneseText,
    cleanPageTitle: cleanPageTitle,
    cleanPageSentence: cleanPageSentence,
    expandWordBoundaries: expandWordBoundaries,
    isPhrase: isPhrase,
    hostOf: hostOf,
    isHttpUrl: isHttpUrl
  };
});
