/*
 * Small, readable preferences. The vocabulary book deliberately lives under its own key.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LinguaTap = Object.assign(root.LinguaTap || {}, factory());
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STORAGE_KEYS = Object.freeze({
    SETTINGS: 'linguatap_settings',
    VOCABULARY: 'linguatap_vocabulary'
  });

  var DEFAULT_SETTINGS = Object.freeze({
    learnMode: true,
    // 'auto' detects English vs. Japanese from the clicked text and page context;
    // 'en' and 'ja' force one language.
    lookupLanguage: 'auto'
  });

  function normalizeLookupLanguage(value) {
    if (value === 'en' || value === 'ja') return value;
    return 'auto';
  }

  function normalizeSettings(raw) {
    return {
      learnMode:
        raw && typeof raw.learnMode === 'boolean' ? raw.learnMode : DEFAULT_SETTINGS.learnMode,
      lookupLanguage: normalizeLookupLanguage(raw ? raw.lookupLanguage : undefined)
    };
  }

  async function loadSettings() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        var data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
        return normalizeSettings(data ? data[STORAGE_KEYS.SETTINGS] : undefined);
      }
    } catch (_error) {
      // Fall through to defaults when storage is unavailable.
    }
    return normalizeSettings();
  }

  async function saveSettings(partial) {
    var current = await loadSettings();
    var next = normalizeSettings(Object.assign({}, current, partial || {}));
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      var payload = {};
      payload[STORAGE_KEYS.SETTINGS] = next;
      await chrome.storage.local.set(payload);
    }
    return next;
  }

  return {
    STORAGE_KEYS: STORAGE_KEYS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    normalizeLookupLanguage: normalizeLookupLanguage,
    normalizeSettings: normalizeSettings,
    loadSettings: loadSettings,
    saveSettings: saveSettings
  };
});
