(function () {
  'use strict';

  var LT = globalThis.LinguaTap || {};
  var STORAGE_KEYS = LT.STORAGE_KEYS || {
    SETTINGS: 'linguatap_settings',
    VOCABULARY: 'linguatap_vocabulary'
  };
  var normalizeSettings =
    typeof LT.normalizeSettings === 'function'
      ? LT.normalizeSettings
      : function (raw) {
          return { learnMode: !raw || raw.learnMode !== false };
        };
  var normalizeEntries =
    typeof LT.normalizeEntries === 'function'
      ? LT.normalizeEntries
      : function (raw) {
          return Array.isArray(raw) ? raw : [];
        };
  var loadSettings = LT.loadSettings;
  var saveSettings = LT.saveSettings;

  var toggle = document.getElementById('learn-toggle');
  var desc = document.getElementById('learn-desc');
  var dot = document.getElementById('status-dot');
  var countEl = document.getElementById('vocab-count');
  var openVocab = document.getElementById('open-vocab');
  var openDemo = document.getElementById('open-demo');

  var settings = normalizeSettings();
  var entries = [];

  function render() {
    var on = settings.learnMode;
    toggle.checked = on;
    dot.classList.toggle('on', on);
    desc.textContent = on
      ? 'On: click any English word, or drag to select a phrase.'
      : 'Off: pages work normally.';
    countEl.textContent = entries.length + ' saved';
  }

  function loadVocabulary() {
    if (
      typeof chrome === 'undefined' ||
      !chrome.storage ||
      !chrome.storage.local ||
      typeof chrome.storage.local.get !== 'function'
    ) {
      return Promise.resolve([]);
    }
    return chrome.storage.local
      .get(STORAGE_KEYS.VOCABULARY)
      .then(function (data) {
        return normalizeEntries(data ? data[STORAGE_KEYS.VOCABULARY] : undefined);
      })
      .catch(function () {
        return [];
      });
  }

  toggle.addEventListener('change', function () {
    settings = { learnMode: toggle.checked };
    render();
    if (typeof saveSettings === 'function') {
      saveSettings({ learnMode: toggle.checked }).catch(function () {
        // If storage refused the write, put the switch back to what is stored.
        if (typeof loadSettings === 'function') {
          loadSettings().then(function (stored) {
            settings = stored;
            render();
          });
        }
      });
    }
  });

  openVocab.addEventListener('click', function () {
    openExtensionPage('src/vocabulary/vocabulary.html');
  });

  openDemo.addEventListener('click', function () {
    openExtensionPage('src/demo/demo.html');
  });

  function openExtensionPage(path) {
    try {
      var created = chrome.tabs.create({ url: chrome.runtime.getURL(path) });
      if (created && typeof created.then === 'function') {
        created.then(function () { window.close(); }, function () {});
      } else {
        window.close();
      }
    } catch (_error) {
      window.close();
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName !== 'local' || !changes) return;
      if (changes[STORAGE_KEYS.SETTINGS]) {
        settings = normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
        render();
      }
      if (changes[STORAGE_KEYS.VOCABULARY]) {
        entries = normalizeEntries(changes[STORAGE_KEYS.VOCABULARY].newValue);
        render();
      }
    });
  }

  Promise.all([
    typeof loadSettings === 'function' ? loadSettings() : Promise.resolve(normalizeSettings()),
    loadVocabulary()
  ]).then(function (results) {
    settings = results[0] || normalizeSettings();
    entries = results[1] || [];
    render();
  });

  render();
})();
