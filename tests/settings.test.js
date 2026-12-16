'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const settings = require('../src/shared/settings-store.js');

test('settings default to Learn mode on and reject bad values', () => {
  assert.deepEqual(settings.normalizeSettings(undefined), { learnMode: true });
  assert.deepEqual(settings.normalizeSettings({}), { learnMode: true });
  assert.deepEqual(settings.normalizeSettings({ learnMode: false }), { learnMode: false });
  assert.deepEqual(settings.normalizeSettings({ learnMode: 'no' }), { learnMode: true });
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
    assert.deepEqual(await settings.loadSettings(), { learnMode: true });
    assert.deepEqual(await settings.saveSettings({ learnMode: false }), { learnMode: false });
    assert.deepEqual(store[settings.STORAGE_KEYS.SETTINGS], { learnMode: false });
    assert.deepEqual(await settings.loadSettings(), { learnMode: false });
    assert.deepEqual(await settings.saveSettings({ learnMode: true }), { learnMode: true });
    assert.deepEqual(await settings.loadSettings(), { learnMode: true });
  } finally {
    delete global.chrome;
  }
});
