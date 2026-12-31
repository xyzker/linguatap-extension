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
          return {
            learnMode: !raw || raw.learnMode !== false,
            lookupLanguage:
              raw && (raw.lookupLanguage === 'en' || raw.lookupLanguage === 'ja')
                ? raw.lookupLanguage
                : 'auto'
          };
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
  var languageSelect = document.getElementById('lookup-language');
  var languageDesc = document.getElementById('language-desc');
  var dot = document.getElementById('status-dot');
  var countEl = document.getElementById('vocab-count');
  var openVocab = document.getElementById('open-vocab');
  var openDemo = document.getElementById('open-demo');
  var accessCard = document.getElementById('access-card');
  var accessDesc = document.getElementById('access-desc');
  var grantAccess = document.getElementById('grant-access');
  var openSiteAccess = document.getElementById('open-site-access');
  var hasHostAccess =
    typeof LT.hasYoudaoHostAccess === 'function' ? LT.hasYoudaoHostAccess : null;
  var requestHostAccess =
    typeof LT.requestYoudaoHostAccess === 'function' ? LT.requestYoudaoHostAccess : null;
  var ACCESS_DESC =
    'Chrome is blocking LinguaTap from reaching dict.youdao.com, so lookups cannot load.';

  var settings = normalizeSettings();
  var entries = [];
  var hostAccess = true;
  var accessBusy = false;
  var accessNote = '';

  var LANGUAGE_DESCRIPTIONS = {
    auto: 'Auto: English or 日本語 detected from what you click.',
    en: 'English words and phrases.',
    ja: '日本語 (Japanese) words and phrases.'
  };

  function render() {
    var on = settings.learnMode;
    toggle.checked = on;
    dot.classList.toggle('on', on);
    desc.textContent = on
      ? 'On: click any word, or drag to select a phrase.'
      : 'Off: pages work normally.';
    if (languageSelect) languageSelect.value = settings.lookupLanguage;
    if (languageDesc) {
      languageDesc.textContent =
        LANGUAGE_DESCRIPTIONS[settings.lookupLanguage] || LANGUAGE_DESCRIPTIONS.auto;
    }
    countEl.textContent = entries.length + ' saved';
  }

  function renderAccess() {
    if (accessCard) accessCard.hidden = hostAccess;
    if (grantAccess) grantAccess.disabled = accessBusy;
    if (accessDesc) accessDesc.textContent = accessNote || ACCESS_DESC;
  }

  function refreshHostAccess() {
    if (!hasHostAccess) {
      hostAccess = true;
      renderAccess();
      return Promise.resolve(true);
    }
    return Promise.resolve()
      .then(function () {
        return hasHostAccess();
      })
      .then(function (granted) {
        hostAccess = granted !== false;
        renderAccess();
        return hostAccess;
      })
      .catch(function () {
        hostAccess = true;
        renderAccess();
        return true;
      });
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
    settings = normalizeSettings(
      Object.assign({}, settings, { learnMode: toggle.checked })
    );
    render();
    if (typeof saveSettings === 'function') {
      saveSettings({ learnMode: toggle.checked }).catch(function () {
        // If storage refused the write, put the switch back to what is stored.
        if (typeof loadSettings === 'function') {
          loadSettings().then(function (stored) {
            settings = normalizeSettings(stored);
            render();
          });
        }
      });
    }
  });

  if (languageSelect) {
    languageSelect.addEventListener('change', function () {
      settings = normalizeSettings(
        Object.assign({}, settings, { lookupLanguage: languageSelect.value })
      );
      render();
      if (typeof saveSettings === 'function') {
        saveSettings({ lookupLanguage: languageSelect.value }).catch(function () {
          if (typeof loadSettings === 'function') {
            loadSettings().then(function (stored) {
              settings = normalizeSettings(stored);
              render();
            });
          }
        });
      }
    });
  }

  openVocab.addEventListener('click', function () {
    openExtensionPage('src/vocabulary/vocabulary.html');
  });

  openDemo.addEventListener('click', function () {
    openExtensionPage('src/demo/demo.html');
  });

  if (grantAccess) {
    grantAccess.addEventListener('click', function () {
      if (!requestHostAccess || accessBusy) return;
      accessBusy = true;
      accessNote = '';
      renderAccess();
      Promise.resolve()
        .then(function () {
          return requestHostAccess();
        })
        .then(function (granted) {
          accessBusy = false;
          hostAccess = Boolean(granted);
          accessNote = hostAccess
            ? ''
            : 'Access was not granted. Open Site access settings and choose On all sites.';
          renderAccess();
        })
        .catch(function () {
          accessBusy = false;
          accessNote = 'Access was not granted. Open Site access settings and choose On all sites.';
          renderAccess();
        });
    });
  }

  if (openSiteAccess) {
    openSiteAccess.addEventListener('click', function () {
      try {
        var created = chrome.tabs.create({
          url: 'chrome://extensions/?id=' + chrome.runtime.id
        });
        if (created && typeof created.then === 'function') {
          created.then(function () { window.close(); }, function () {});
        } else {
          window.close();
        }
      } catch (_error) {
        // The settings link is only a convenience; the card text keeps the manual path.
      }
    });
  }

  if (typeof chrome !== 'undefined' && chrome.permissions) {
    if (chrome.permissions.onAdded) {
      chrome.permissions.onAdded.addListener(function () {
        accessNote = '';
        refreshHostAccess();
      });
    }
    if (chrome.permissions.onRemoved) {
      chrome.permissions.onRemoved.addListener(function () {
        accessNote = '';
        refreshHostAccess();
      });
    }
  }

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
    loadVocabulary(),
    refreshHostAccess()
  ]).then(function (results) {
    settings = normalizeSettings(results[0]);
    entries = results[1] || [];
    render();
  });

  render();
  renderAccess();
})();
