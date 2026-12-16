/*
 * Pronunciation for extension pages and the content script. The service worker plays Youdao's
 * recorded US voice through the offscreen document; when that is unavailable (offline, blocked
 * voice, no offscreen support) the browser's own speechSynthesis takes over.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./text-tools.js'));
  } else {
    root.LinguaTap = Object.assign(root.LinguaTap || {}, factory(root.LinguaTap || {}));
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (tools) {
  'use strict';

  function cleanSpeech(text) {
    if (tools && typeof tools.cleanSpeechText === 'function') return tools.cleanSpeechText(text);
    return String(text == null ? '' : text).trim().replace(/\s+/g, ' ').slice(0, 300);
  }

  function speakWithTts(text) {
    return new Promise(function (resolve) {
      try {
        if (
          typeof window === 'undefined' ||
          !('speechSynthesis' in window) ||
          typeof SpeechSynthesisUtterance === 'undefined'
        ) {
          resolve(false);
          return;
        }
        window.speechSynthesis.cancel();
        var utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'en-US';
        utterance.rate = 0.93;
        utterance.pitch = 1;
        try {
          var voices = window.speechSynthesis.getVoices() || [];
          var voice =
            voices.find(function (item) { return item.lang === 'en-US'; }) ||
            voices.find(function (item) { return /^en\b/i.test(item.lang || ''); });
          if (voice) utterance.voice = voice;
        } catch (_error) {
          // Let the browser choose its default voice.
        }
        window.speechSynthesis.speak(utterance);
        resolve(true);
      } catch (_error) {
        resolve(false);
      }
    });
  }

  /**
   * Speaks [text] with Youdao's recording first and speechSynthesis as the fallback.
   * [options.isCancelled] lets a closing card cancel a delayed TTS fallback.
   * Resolves true when some voice accepted the request, false when no voice is available.
   */
  function speakText(text, options) {
    var clean = cleanSpeech(text);
    if (!clean) return Promise.resolve(false);
    var isCancelled =
      options && typeof options.isCancelled === 'function'
        ? options.isCancelled
        : function () { return false; };

    return new Promise(function (resolve) {
      var settled = false;
      function finish(ok) {
        if (settled) return;
        settled = true;
        resolve(ok);
      }
      function fallback() {
        if (settled) return;
        if (isCancelled()) {
          finish(false);
          return;
        }
        speakWithTts(clean).then(finish);
      }

      try {
        if (
          typeof chrome === 'undefined' ||
          !chrome.runtime ||
          typeof chrome.runtime.sendMessage !== 'function'
        ) {
          fallback();
          return;
        }
        chrome.runtime.sendMessage(
          { type: 'LINGUATAP_SPEAK', text: clean },
          function (response) {
            if (chrome.runtime.lastError) {
              fallback();
              return;
            }
            if (response && response.ok) {
              if (isCancelled()) {
                finish(false);
                return;
              }
              finish(true);
              return;
            }
            fallback();
          }
        );
      } catch (_error) {
        fallback();
      }
    });
  }

  /** Stops recorded audio and local speech; used when the word card closes. */
  function stopSpeaking() {
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (_error) {
      // noop
    }
    try {
      if (
        typeof chrome !== 'undefined' &&
        chrome.runtime &&
        typeof chrome.runtime.sendMessage === 'function'
      ) {
        chrome.runtime.sendMessage({ type: 'LINGUATAP_STOP_SPEAK' }, function () {
          // Reading lastError keeps Chrome from logging an unchecked error callback.
          void chrome.runtime.lastError;
        });
      }
    } catch (_error) {
      // The extension context can be gone after a reload; nothing to stop then.
    }
  }

  return {
    speakWithTts: speakWithTts,
    speakText: speakText,
    stopSpeaking: stopSpeaking
  };
});
