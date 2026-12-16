'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const youdao = require('../src/shared/youdao.js');
const service = require('../src/shared/lookup-service.js');

const entry = {
  word: 'word',
  ipa: '/wɜːrd/',
  meanings: [{ partOfSpeech: 'n.', meanings: ['单词'] }],
  examples: []
};

class FakeDictionary {
  constructor(result) {
    this.result = result;
  }

  async lookup() {
    return this.result;
  }
}

test('repository maps dictionary results to card outcomes', async () => {
  const found = await new service.LookupRepository(
    new FakeDictionary({ status: 'found', entry })
  ).lookup('word');
  assert.deepEqual(found, { entry, problem: null });

  const missing = await new service.LookupRepository(
    new FakeDictionary({ status: 'not_found' })
  ).lookup('word');
  assert.deepEqual(missing, { entry: null, problem: 'NOT_FOUND' });

  const unreachable = await new service.LookupRepository(
    new FakeDictionary({ status: 'unavailable' })
  ).lookup('word');
  assert.deepEqual(unreachable, { entry: null, problem: 'NETWORK' });
});

test('repository defaults to the Youdao dictionary', async () => {
  const responseBody = JSON.stringify({
    input: 'serendipity',
    ec: {
      word: [
        {
          usphone: 'ˌserənˈdɪpəti',
          'return-phrase': { l: { i: 'serendipity' } },
          trs: [{ tr: [{ l: { i: ['n. 意外发现美好事物的运气'] } }] }]
        }
      ]
    }
  });
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(responseBody, { status: 200 });
  };
  try {
    const outcome = await new service.LookupRepository().lookup('serendipity');
    assert.equal(outcome.problem, null);
    assert.equal(outcome.entry.word, 'serendipity');
    assert.equal(calls.length, 1);
    assert.equal(new URL(calls[0].url).searchParams.get('q'), 'serendipity');
  } finally {
    global.fetch = originalFetch;
  }
});

test('YoudaoDictionary fetches, parses and caches entries', async () => {
  let calls = 0;
  const dictionary = new service.YoudaoDictionary({
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(new URL(url).searchParams.get('q'), 'Serendipity');
      assert.equal(init.method, 'GET');
      assert.equal(init.headers.Accept, 'application/json');
      return new Response(
        JSON.stringify({
          input: 'serendipity',
          ec: {
            word: [
              {
                usphone: 'ˌserənˈdɪpəti',
                'return-phrase': { l: { i: 'serendipity' } },
                trs: [{ tr: [{ l: { i: ['n. 意外发现美好事物的运气'] } }] }]
              }
            ]
          }
        }),
        { status: 200 }
      );
    }
  });

  const first = await dictionary.lookup('Serendipity');
  assert.equal(first.status, 'found');
  assert.equal(first.entry.ipa, '/ˌserənˈdɪpəti/');
  const second = await dictionary.lookup('serendipity');
  assert.equal(second.status, 'found');
  assert.equal(calls, 1, 'second lookup comes from the memory cache');
  assert.equal((await dictionary.lookup('   ')).status, 'not_found');
  assert.equal(calls, 1);
});

test('YoudaoDictionary reports missing and unreachable answers separately', async () => {
  const notFound = new service.YoudaoDictionary({
    fetchImpl: async () => new Response('{}', { status: 404 })
  });
  assert.equal((await notFound.lookup('zzzz')).status, 'not_found');

  const malformed = new service.YoudaoDictionary({
    fetchImpl: async () => new Response('not json', { status: 200 })
  });
  assert.equal((await malformed.lookup('zzzz')).status, 'not_found');

  const serverError = new service.YoudaoDictionary({
    fetchImpl: async () => new Response('nope', { status: 500 })
  });
  assert.equal((await serverError.lookup('word')).status, 'unavailable');

  const offline = new service.YoudaoDictionary({
    fetchImpl: async () => {
      throw new Error('network down');
    }
  });
  assert.equal((await offline.lookup('word')).status, 'unavailable');

  const oversized = new service.YoudaoDictionary({
    fetchImpl: async () =>
      new Response('{}', { status: 200, headers: { 'content-length': String(1024 * 1024) } })
  });
  assert.equal((await oversized.lookup('word')).status, 'unavailable');
});

test('YoudaoDictionary keeps a bounded LRU cache', async () => {
  let calls = 0;
  const dictionary = new service.YoudaoDictionary({
    maxEntries: 2,
    fetchImpl: async (url) => {
      calls += 1;
      const q = new URL(url).searchParams.get('q');
      return new Response(
        JSON.stringify({
          input: q,
          web_trans: { 'web-translation': [{ key: q, trans: [{ value: '释义' }] }] }
        }),
        { status: 200 }
      );
    }
  });
  await dictionary.lookup('one');
  await dictionary.lookup('two');
  await dictionary.lookup('three');
  await dictionary.lookup('one');
  assert.equal(calls, 4, 'one was evicted after two newer entries');
  await dictionary.lookup('three');
  assert.equal(calls, 4, 'three is still cached');
});

test('parser functions are exposed through the shared module', () => {
  assert.equal(youdao.youdaoWordUrl('x').searchParams.get('q'), 'x');
});
