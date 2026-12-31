'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const settings = require('../src/shared/settings-store.js');

test('settings default to Learn mode on and reject bad values', () => {
  assert.deepEqual(settings.normalizeSettings(undefined), {
    learnMode: true,
    lookupLanguage: 'auto'
  });
  assert.deepEqual(settings.normalizeSettings({}), {
    learnMode: true,
    lookupLanguage: 'auto'
  });
  assert.deepEqual(settings.normalizeSettings({ learnMode: false }), {
    learnMode: false,
    lookupLanguage: 'auto'
  });
  assert.deepEqual(settings.normalizeSettings({ learnMode: 'no' }), {
    learnMode: true,
    lookupLanguage: 'auto'
  });
  assert.equal(settings.normalizeSettings({ lookupLanguage: 'ja' }).lookupLanguage, 'ja');
  assert.equal(settings.normalizeSettings({ lookupLanguage: 'en' }).lookupLanguage, 'en');
  assert.equal(settings.normalizeSettings({ lookupLanguage: 'fr' }).lookupLanguage, 'auto');
  assert.equal(settings.STORAGE_KEYS.SETTINGS, 'linguatap_settings');
  assert.equal(settings.STORAGE_KEYS.VOCABULARY, 'linguatap_vocabulary');
});

test('load and save settings through chrome.storage.local', async () => {
  const store = {};
  global.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: store[key] }),
        set: async (payload) => {
          Object.assign(store, payload);
        }
      }
    }
  };
  try {
    assert.deepEqual(await settings.loadSettings(), {
      learnMode: true,
      lookupLanguage: 'auto'
    });
    assert.deepEqual(await settings.saveSettings({ learnMode: false }), {
      learnMode: false,
      lookupLanguage: 'auto'
    });
    assert.deepEqual(store[settings.STORAGE_KEYS.SETTINGS], {
      learnMode: false,
      lookupLanguage: 'auto'
    });
    assert.deepEqual(await settings.loadSettings(), {
      learnMode: false,
      lookupLanguage: 'auto'
    });
    assert.deepEqual(await settings.saveSettings({ lookupLanguage: 'ja' }), {
      learnMode: false,
      lookupLanguage: 'ja'
    });
    assert.deepEqual(await settings.saveSettings({ learnMode: true }), {
      learnMode: true,
      lookupLanguage: 'ja'
    });
    assert.deepEqual(await settings.loadSettings(), {
      learnMode: true,
      lookupLanguage: 'ja'
    });
  } finally {
    delete global.chrome;
  }
});
