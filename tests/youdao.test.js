'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const youdao = require('../src/shared/youdao.js');

const serendipity = `
{
  "input": "serendipity",
  "ec": {
    "word": [{
      "usphone": "ˌserənˈdɪpəti",
      "return-phrase": {"l": {"i": "serendipity"}},
      "trs": [{"tr": [{"l": {"i": ["n. 意外发现美好事物的运气，机缘巧合"]}}]}]
    }]
  },
  "simple": {"word": [{"usphone": "ˌserənˈdɪpəti", "return-phrase": "serendipity"}]},
  "blng_sents_part": {
    "sentence-pair": [
      {
        "sentence": "It was pure serendipity that we met.",
        "sentence-eng": "It was pure <b>serendipity</b> that we met.",
        "sentence-translation": "我们相遇纯属偶然。"
      },
      {
        "sentence": "The word serendipity was coined by Horace Walpole.",
        "sentence-eng": "The word <b>serendipity</b> was coined by Horace Walpole.",
        "sentence-translation": "serendipity 这个词是霍勒斯·沃波尔创造的。"
      },
      {
        "sentence": "A third example is not kept.",
        "sentence-eng": "A third <b>example</b> is not kept.",
        "sentence-translation": "第三个例子不会被保留。"
      }
    ]
  }
}`;

test('parses meaning, IPA and two examples', () => {
  const entry = youdao.parseYoudaoEntry(serendipity);
  assert.ok(entry);
  assert.equal(entry.word, 'serendipity');
  assert.equal(entry.ipa, '/ˌserənˈdɪpəti/');
  assert.equal(entry.meanings.length, 1);
  assert.equal(entry.meanings[0].partOfSpeech, 'n.');
  assert.ok(entry.meanings[0].meanings[0].includes('意外发现'));
  assert.equal(entry.examples.length, 2);
  assert.equal(entry.examples[0].highlight, 'serendipity');
  assert.equal(entry.examples[0].chinese, '我们相遇纯属偶然。');
});

test('phrase falls back to web translations', () => {
  const raw = `
  {
    "input": "a piece of cake",
    "simple": {"word": [{"return-phrase": "a piece of cake"}]},
    "web_trans": {"web-translation": [
      {"key": "a piece of cake", "trans": [{"value": "小菜一碟"}, {"value": "轻松的事"}]},
      {"key": "other", "trans": [{"value": "其他"}]}
    ]}
  }`;
  const entry = youdao.parseYoudaoEntry(raw);
  assert.ok(entry);
  assert.equal(entry.word, 'a piece of cake');
  assert.deepEqual(entry.meanings, [
    { partOfSpeech: '', meanings: ['小菜一碟', '轻松的事'] }
  ]);
  assert.equal(entry.ipa, null);
});

test('web translations fall back to the first group when no key matches', () => {
  const raw = `{
    "input": "give up",
    "web_trans": {"web-translation": [
      {"key": "other", "trans": [{"value": "放弃"}, {"value": "认输"}]}
    ]}
  }`;
  const entry = youdao.parseYoudaoEntry(raw);
  assert.ok(entry);
  assert.equal(entry.word, 'give up');
  assert.deepEqual(entry.meanings[0].meanings, ['放弃', '认输']);
});

test('unknown input has no entry', () => {
  assert.equal(youdao.parseYoudaoEntry('{"input":"blah","meta":{}}'), null);
  assert.equal(youdao.parseYoudaoEntry('not json'), null);
  assert.equal(youdao.parseYoudaoEntry('{}'), null);
  assert.equal(youdao.parseYoudaoEntry(null), null);
});

test('meaning lines and brackets are split carefully', () => {
  assert.deepEqual(youdao.parseDictionaryMeaningLine('adj. 最终的，最后的；极限的'), {
    partOfSpeech: 'adj.',
    meanings: ['最终的，最后的', '极限的']
  });
  assert.deepEqual(youdao.parseDictionaryMeaningLine('无意；发现'), {
    partOfSpeech: '',
    meanings: ['无意', '发现']
  });
  assert.equal(youdao.parseDictionaryMeaningLine('   '), null);
  assert.deepEqual(youdao.splitDictionaryMeanings('a；b(c；d)；e'), ['a', 'b(c；d)', 'e']);
  assert.deepEqual(youdao.splitDictionaryMeanings('a；a；b'), ['a', 'b']);
  assert.equal(youdao.dictionaryPlainText('<b>foo</b> &amp; &lt;bar&gt;'), 'foo & <bar>');
  assert.equal(youdao.formatIpa('word'), '/word/');
  assert.equal(youdao.formatIpa('/word/'), '/word/');
  assert.equal(youdao.formatIpa('[word]'), '[word]');
  assert.equal(youdao.formatIpa('  '), null);
});

test('multiple parts of speech and array meaning values are merged', () => {
  const raw = `{
    "input": "last",
    "ec": {"word": [{
      "return-phrase": {"l": {"i": "last"}},
      "trs": [
        {"tr": [{"l": {"i": ["adj. 最后的；最近的"]}}]},
        {"tr": [{"l": {"i": ["adj. 最后的", "adv. 最后；最近"]}}]}
      ]
    }]}
  }`;
  const entry = youdao.parseYoudaoEntry(raw);
  assert.ok(entry);
  assert.deepEqual(entry.meanings, [
    { partOfSpeech: 'adj.', meanings: ['最后的', '最近的'] },
    { partOfSpeech: 'adv.', meanings: ['最后', '最近'] }
  ]);
});

test('voice URL uses the US recording', () => {
  const url = youdao.youdaoVoiceUrl('give up');
  assert.ok(url.toString().startsWith('https://dict.youdao.com/dictvoice'));
  assert.equal(url.searchParams.get('audio'), 'give up');
  assert.equal(url.searchParams.get('type'), '2');
});

test('dictionary URL carries the query and selected dictionaries', () => {
  const url = youdao.youdaoWordUrl(' serendipity ');
  assert.equal(url.origin + url.pathname, 'https://dict.youdao.com/jsonapi');
  assert.equal(url.searchParams.get('q'), 'serendipity');
  assert.equal(url.searchParams.get('jsonversion'), '2');
  assert.equal(url.searchParams.get('client'), 'mobile');
  assert.equal(url.searchParams.get('dicts'), youdao.YOUDAO_DICTS);
});

test('only audio looks like audio', () => {
  assert.equal(youdao.looksLikeMp3(new Uint8Array([0x49, 0x44, 0x33, 0x04])), true);
  assert.equal(youdao.looksLikeMp3(new Uint8Array([0xff, 0xfb, 0x90])), true);
  assert.equal(youdao.looksLikeMp3(new TextEncoder().encode('<html>')), false);
  assert.equal(youdao.looksLikeMp3(new Uint8Array()), false);
  assert.equal(youdao.looksLikeMp3(null), false);
});

test('limited response reader caps the body', async () => {
  const ok = await youdao.readResponseBytesLimited(new Response('hello'), 16);
  assert.equal(new TextDecoder().decode(ok), 'hello');
  const tooBigByHeader = await youdao.readResponseBytesLimited(
    new Response('hello', { headers: { 'content-length': '100' } }),
    16
  );
  assert.equal(tooBigByHeader, null);
  const tooBigByBody = await youdao.readResponseBytesLimited(new Response('x'.repeat(64)), 16);
  assert.equal(tooBigByBody, null);
  assert.equal(await youdao.readResponseBytesLimited(null, 16), null);
});
