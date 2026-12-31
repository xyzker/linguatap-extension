'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const service = require('../src/shared/lookup-service.js');
const { JapaneseDictionary } = require('../src/shared/ja-dictionary.js');
const youdao = require('../src/shared/youdao.js');

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function jcResponse(word, options = {}) {
  const reading = options.reading || 'たべる';
  const pos = options.pos || '他下一';
  const meanings = options.meanings || ['吃'];
  return {
    input: word,
    jc: {
      word: [
        {
          origin: word,
          speech: encodeURIComponent(reading) + '&le=jap',
          'return-phrase': { l: { i: reading } },
          trs: [
            {
              pos: pos,
              tr: meanings.map((meaning) => ({ l: { i: [meaning] } }))
            }
          ]
        }
      ]
    },
    blng_sents_part: {
      'sentence-pair': [
        {
          sentence: `わたしは<b>${word}</b>。`,
          'sentence-eng': `わたしは<b>${word}</b>。`,
          'sentence-translation': `我${meanings[0]}。`
        }
      ]
    }
  };
}

test('particles answer from the grammar glossary without a network request', async () => {
  let calls = 0;
  const dictionary = new JapaneseDictionary({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({});
    }
  });
  const result = await dictionary.lookup('は');
  assert.equal(calls, 0);
  assert.equal(result.status, 'found');
  assert.equal(result.entry.word, 'は');
  assert.equal(result.entry.language, 'ja');
  assert.equal(result.entry.meanings[0].partOfSpeech, '助词');
  assert.equal(result.entry.ipa, '');
});

test('日汉 dictionary entries give reading, meanings and examples', async () => {
  const calls = [];
  const dictionary = new JapaneseDictionary({
    fetchImpl: async (url) => {
      calls.push(String(url));
      const parsed = new URL(String(url));
      assert.equal(parsed.searchParams.get('le'), 'jap');
      assert.equal(parsed.searchParams.get('q'), '食べる');
      return jsonResponse(jcResponse('食べる', { meanings: ['吃', '生活'] }));
    }
  });
  const result = await dictionary.lookup('食べる');
  assert.equal(result.status, 'found');
  assert.equal(calls.length, 1);
  assert.equal(result.entry.word, '食べる');
  assert.equal(result.entry.ipa, 'たべる');
  assert.equal(result.entry.lemma, '');
  assert.deepEqual(result.entry.meanings, [
    { partOfSpeech: '他下一', meanings: ['吃', '生活'] }
  ]);
  assert.equal(result.entry.examples.length, 1);
  assert.equal(result.entry.examples[0].english, 'わたしは食べる。');
  assert.equal(result.entry.examples[0].highlight, '食べる');
  assert.equal(result.entry.examples[0].chinese, '我吃。');
});

test('inflected words are looked up by their dictionary form and keep the base form', async () => {
  const seen = [];
  const dictionary = new JapaneseDictionary({
    fetchImpl: async (url) => {
      const text = String(url);
      const parsed = new URL(text);
      const q = parsed.searchParams.get('q');
      seen.push(q);
      if (parsed.pathname.startsWith('/suggest')) return jsonResponse({ data: { entries: [] } });
      if (q === '食べる') return jsonResponse(jcResponse('食べる'));
      return jsonResponse({ input: q });
    }
  });
  const result = await dictionary.lookup('食べました');
  assert.equal(result.status, 'found');
  assert.equal(result.entry.word, '食べました');
  assert.equal(result.entry.lemma, '食べる');
  assert.equal(result.entry.ipa, 'たべる');
  assert.equal(result.entry.meanings[0].meanings[0], '吃');
  assert.ok(seen.includes('食べました'));
  assert.ok(seen.includes('食べる'));
});

test('suggest covers headwords missing from the 日汉 dictionary and adds a reading', async () => {
  const dictionary = new JapaneseDictionary({
    fetchImpl: async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/jsonapi') return jsonResponse({ input: parsed.searchParams.get('q') });
      if (parsed.pathname === '/suggest') {
        return jsonResponse({
          data: {
            entries: [
              {
                entry: '行く',
                show: '行く | いく ⓪',
                explain: '【自动词・五段/一类】行进，去。到，往，前往。进展，进行。'
              }
            ]
          }
        });
      }
      return jsonResponse({});
    }
  });
  const result = await dictionary.lookup('行く');
  assert.equal(result.status, 'found');
  assert.equal(result.entry.word, '行く');
  assert.equal(result.entry.ipa, 'いく');
  assert.equal(result.entry.meanings[0].partOfSpeech, '自动词・五段/一类');
  assert.deepEqual(result.entry.meanings[0].meanings, [
    '行进，去',
    '到，往，前往',
    '进展，进行'
  ]);
});

test('Google and MyMemory are used when Youdao has no entry', async () => {
  const hosts = [];
  const dictionary = new JapaneseDictionary({
    fetchImpl: async (url) => {
      const text = String(url);
      const parsed = new URL(text);
      hosts.push(parsed.hostname);
      if (parsed.hostname === 'dict.youdao.com') return jsonResponse({ input: '謎' });
      if (parsed.hostname === 'translate.googleapis.com') {
        assert.equal(parsed.searchParams.get('sl'), 'ja');
        assert.equal(parsed.searchParams.get('tl'), 'zh-CN');
        return jsonResponse({ sentences: [{ trans: '谜' }] });
      }
      return jsonResponse({ responseData: { translatedText: '' } });
    }
  });
  const result = await dictionary.lookup('謎');
  assert.equal(result.status, 'found');
  assert.deepEqual(result.entry.meanings, [
    { partOfSpeech: '释义', meanings: ['谜'] }
  ]);
  assert.ok(hosts.includes('translate.googleapis.com'));
});

test('Japanese phrases use machine translation plus a dictionary entry when available', async () => {
  const dictionary = new JapaneseDictionary({
    fetchImpl: async (url) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'dict.youdao.com') return jsonResponse({ input: parsed.searchParams.get('q') });
      if (parsed.hostname === 'translate.googleapis.com') {
        assert.equal(parsed.searchParams.get('dt'), 't');
        return jsonResponse([[['读书', '本を読む']]]);
      }
      return jsonResponse({ responseData: { translatedText: '' } });
    }
  });
  const result = await dictionary.lookup('本を読む');
  assert.equal(result.status, 'found');
  assert.equal(result.entry.word, '本を読む');
  assert.deepEqual(result.entry.meanings, [
    { partOfSpeech: '释义', meanings: ['读书'] }
  ]);
});

test('network failures are reported as unavailable and results are cached', async () => {
  const offline = new JapaneseDictionary({
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  assert.equal((await offline.lookup('学校')).status, 'unavailable');

  let calls = 0;
  const dictionary = new JapaneseDictionary({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(jcResponse('学校', { reading: 'がっこう', pos: '名', meanings: ['学校'] }));
    }
  });
  const first = await dictionary.lookup('学校');
  const second = await dictionary.lookup('学校');
  assert.equal(first.status, 'found');
  assert.equal(second.status, 'found');
  assert.equal(calls, 1);
  assert.equal(first.entry.ipa, 'がっこう');
});

test('LookupRepository routes Japanese requests to the Japanese dictionary', async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    const parsed = new URL(String(url));
    if (parsed.hostname === 'dict.youdao.com') {
      return jsonResponse(jcResponse('学校', { reading: 'がっこう', pos: '名', meanings: ['学校'] }));
    }
    return jsonResponse({});
  };
  try {
    const repository = new service.LookupRepository();
    const outcome = await repository.lookup('学校', 'ja');
    assert.equal(outcome.problem, null);
    assert.equal(outcome.entry.language, 'ja');
    assert.equal(outcome.entry.ipa, 'がっこう');
    assert.ok(calls.some((url) => url.includes('/jsonapi') && url.includes('le=jap')));
  } finally {
    global.fetch = originalFetch;
  }
});

test('Japanese URLs carry the language parameters', () => {
  const wordUrl = youdao.youdaoJaWordUrl('食べる');
  assert.equal(wordUrl.searchParams.get('le'), 'jap');
  assert.equal(wordUrl.searchParams.get('dicts'), youdao.YOUDAO_JA_DICTS);
  const suggestUrl = youdao.youdaoJaSuggestUrl('行く');
  assert.equal(suggestUrl.searchParams.get('le'), 'jap');
  assert.equal(suggestUrl.searchParams.get('q'), '行く');
  const voice = youdao.youdaoVoiceUrl('たべる', 'ja');
  assert.equal(voice.searchParams.get('audio'), 'たべる');
  assert.equal(voice.searchParams.get('le'), 'jap');
  assert.equal(voice.searchParams.get('type'), null);
});

test('suggest parser requires an exact headword match', () => {
  const raw = {
    data: {
      entries: [
        { entry: '行くか', show: '行くか | いくか', explain: '去吗？' },
        { entry: '行く', show: '行く | いく ⓪', explain: '【自动词・五段/一类】行进，去。到，往。' }
      ]
    }
  };
  const hit = youdao.parseYoudaoSuggestEntry(raw, '行く');
  assert.ok(hit);
  assert.equal(hit.reading, 'いく');
  assert.equal(hit.meanings[0].partOfSpeech, '自动词・五段/一类');
  assert.equal(youdao.parseYoudaoSuggestEntry(raw, 'ない'), null);
});
