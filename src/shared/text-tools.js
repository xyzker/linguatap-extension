/*
 * Small text helpers shared by the service worker, content script and extension pages.
 *
 * Loaded as a classic script in the browser (attaching to globalThis.LinguaTap) and as a
 * CommonJS module in the Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LinguaTap = Object.assign(root.LinguaTap || {}, factory());
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_LOOKUP_CHARS = 80;
  var MAX_LOOKUP_WORDS = 10;
  var MAX_SPEECH_CHARS = 300;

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

  /** The key that makes a saved word unique regardless of case and spacing. */
  function vocabularyId(word) {
    return 'en:' + String(word == null ? '' : word).trim().replace(/\s+/g, ' ').toLowerCase();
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
    return /\s+/.test(String(word == null ? '' : word).trim());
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
    cleanPageTitle: cleanPageTitle,
    cleanPageSentence: cleanPageSentence,
    isPhrase: isPhrase,
    hostOf: hostOf,
    isHttpUrl: isHttpUrl
  };
});
