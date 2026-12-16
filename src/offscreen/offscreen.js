/*
 * Plays Youdao's recorded pronunciation in an offscreen document, where page CSP cannot block
 * the media and the service worker can keep sleeping. The audio is fetched with the extension's
 * host permission, checked to really be MP3 bytes, and played from a blob URL.
 */
(function () {
  'use strict';

  var LT = globalThis.LinguaTap || {};
  var MAX_BYTES = LT.MAX_YOUDAO_SPEECH_BYTES || 512 * 1024;
  var activePlayId = 0;
  var currentAudio = null;
  var currentBlobUrl = null;
  var currentController = null;

  function cleanupAudio() {
    if (currentAudio) {
      var audio = currentAudio;
      currentAudio = null;
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch (_error) {
        // noop
      }
    }
    if (currentBlobUrl) {
      var url = currentBlobUrl;
      currentBlobUrl = null;
      try {
        URL.revokeObjectURL(url);
      } catch (_error) {
        // noop
      }
    }
  }

  function stopCurrent() {
    activePlayId += 1;
    if (currentController) {
      try {
        currentController.abort();
      } catch (_error) {
        // noop
      }
      currentController = null;
    }
    cleanupAudio();
  }

  async function fetchAndPlay(url, playId) {
    if (!url || playId !== activePlayId) return false;
    var controller = new AbortController();
    currentController = controller;
    var networkTimer = setTimeout(function () {
      try {
        controller.abort();
      } catch (_error) {
        // noop
      }
    }, 6000);

    try {
      var response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'audio/mpeg' },
        redirect: 'error',
        signal: controller.signal
      });
      if (!response || !response.ok) return false;
      var bytes = await LT.readResponseBytesLimited(response, MAX_BYTES);
      if (!bytes || !LT.looksLikeMp3(bytes)) return false;
      if (playId !== activePlayId) return false;

      var blob = new Blob([bytes], { type: 'audio/mpeg' });
      currentBlobUrl = URL.createObjectURL(blob);
      var audio = new Audio();
      currentAudio = audio;

      var started = await new Promise(function (resolve) {
        var settled = false;
        var audioTimer = setTimeout(function () {
          finish(false);
        }, 5000);

        function finish(ok) {
          if (settled) return;
          settled = true;
          clearTimeout(audioTimer);
          resolve(ok);
        }

        audio.addEventListener(
          'error',
          function () {
            finish(false);
          },
          { once: true }
        );
        audio.addEventListener(
          'ended',
          function () {
            if (currentAudio === audio) cleanupAudio();
          },
          { once: true }
        );
        audio.src = currentBlobUrl;
        try {
          var playPromise = audio.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise.then(
              function () {
                finish(true);
              },
              function () {
                finish(false);
              }
            );
          } else {
            finish(true);
          }
        } catch (_error) {
          finish(false);
        }
      });

      if (!started || playId !== activePlayId) {
        // Only clean up when this request still owns the player; a newer request may already
        // be playing and must not be stopped by a late rejection from an older one.
        if (playId === activePlayId) cleanupAudio();
        return false;
      }
      return true;
    } catch (_error) {
      return false;
    } finally {
      clearTimeout(networkTimer);
      if (currentController === controller) currentController = null;
    }
  }

  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    if (!message || message.target !== 'offscreen') return false;

    if (message.type === 'PLAY_AUDIO') {
      activePlayId += 1;
      var playId = activePlayId;
      if (currentController) {
        try {
          currentController.abort();
        } catch (_error) {
          // noop
        }
        currentController = null;
      }
      cleanupAudio();
      fetchAndPlay(String(message.url || ''), playId)
        .then(function (ok) {
          sendResponse({ ok: Boolean(ok) });
        })
        .catch(function () {
          sendResponse({ ok: false });
        });
      return true;
    }

    if (message.type === 'STOP_AUDIO') {
      stopCurrent();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
})();
