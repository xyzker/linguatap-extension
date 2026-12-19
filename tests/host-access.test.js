'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const hostAccess = require('../src/shared/host-access.js');

test('host-access prefers a real answer when the permissions API is unavailable', async () => {
  const original = global.chrome;
  try {
    delete global.chrome;
    assert.equal(await hostAccess.hasYoudaoHostAccess(), true);
    assert.equal(await hostAccess.requestYoudaoHostAccess(), false);

    delete global.chrome;
    assert.equal(await hostAccess.hasYoudaoHostAccess(), true);
  } finally {
    if (original === undefined) delete global.chrome;
    else global.chrome = original;
  }
});

test('host-access checks and requests the exact Youdao host permission', async () => {
  const original = global.chrome;
  const calls = [];
  try {
    let granted = false;
    global.chrome = {
      permissions: {
        contains: async (query) => {
          calls.push(['contains', query]);
          return granted;
        },
        request: async (query) => {
          calls.push(['request', query]);
          granted = true;
          return true;
        }
      }
    };

    assert.equal(await hostAccess.hasYoudaoHostAccess(), false);
    assert.deepEqual(calls[0], [
      'contains',
      { origins: ['https://dict.youdao.com/*'] }
    ]);

    assert.equal(await hostAccess.requestYoudaoHostAccess(), true);
    assert.deepEqual(calls[1], [
      'request',
      { origins: ['https://dict.youdao.com/*'] }
    ]);
    assert.equal(await hostAccess.hasYoudaoHostAccess(), true);
  } finally {
    if (original === undefined) delete global.chrome;
    else global.chrome = original;
  }
});

test('host-access treats a failing permission API as allowed for fetches', async () => {
  const original = global.chrome;
  try {
    global.chrome = {
      permissions: {
        contains: async () => {
          throw new Error('permissions unavailable');
        },
        request: async () => {
          throw new Error('permissions unavailable');
        }
      }
    };
    assert.equal(await hostAccess.hasYoudaoHostAccess(), true);
    assert.equal(await hostAccess.requestYoudaoHostAccess(), false);
  } finally {
    if (original === undefined) delete global.chrome;
    else global.chrome = original;
  }
});
