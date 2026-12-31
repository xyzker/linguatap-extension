'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vocabulary = require('../src/shared/vocabulary-data.js');

const localDate = new Date(2026, 0, 2, 3, 4, 0);

const sampleEntry = {
  word: 'word, "quoted"',
  ipa: '/wɜːrd/',
  meanings: [{ partOfSpeech: 'n.', meanings: ['单词', '话语'] }],
  examples: [{ english: 'A word is enough.', highlight: 'word', chinese: '一个词就够了。' }],
  sentence: 'Tap a word.',
  sentenceTranslation: '点击一个词。',
  sourceUrl: 'https://www.example.com/article',
  sourceTitle: 'Example',
  savedAt: localDate.getTime()
};

test('CSV is quoted, has a BOM and keeps the LinguaTap columns', () => {
  assert.equal(vocabulary.csvCell('a,b'), '"a,b"');
  assert.equal(vocabulary.csvCell('a"b'), '"a""b"');
  assert.equal(vocabulary.csvCell('plain'), 'plain');
  assert.equal(vocabulary.csvCell('a\r\nb'), '"a\nb"');
  assert.equal(vocabulary.csvCell(null), '');

  const csv = vocabulary.vocabularyCsv([sampleEntry]);
  assert.ok(csv.startsWith('\uFEFFWord,IPA,Part of speech,Meaning,Examples,Source sentence,Source translation,Source title,Source URL,Saved at\r\n'));
  assert.ok(csv.includes('"word, ""quoted"""'));
  assert.ok(csv.includes('2026-01-02 03:04'));
  assert.ok(csv.includes('A word is enough.'));
  assert.ok(csv.endsWith('\r\n'));
  assert.ok(csv.includes('/wɜːrd/'));
  assert.ok(csv.includes('单词; 话语'));
});

test('CSV falls back to translation when there are no meanings', () => {
  const csv = vocabulary.vocabularyCsv([
    { word: 'phrase', translation: '短语', meanings: [], examples: [], savedAt: 0 }
  ]);
  const lines = csv.split('\r\n');
  assert.ok(lines[1].startsWith('phrase,,,短语,'));
});

test('normalizeEntry cleans, bounds and recomputes the id', () => {
  const entry = vocabulary.normalizeEntry({
    id: 'wrong',
    word: '  Give   Up ',
    ipa: ' /ɡɪv ʌp/ ',
    meanings: [
      { partOfSpeech: 'v.', meanings: ['放弃', '放弃', ' 认输 '] },
      { partOfSpeech: '', meanings: [] },
      null
    ],
    examples: [
      { english: 'Give up.', highlight: null, chinese: '放弃。' },
      { english: '', chinese: '没有英文' }
    ],
    translation: null,
    sentence: '  Never   give up. ',
    sentenceTranslation: '永不放弃。',
    sourceUrl: 'javascript:alert(1)',
    sourceTitle: ' A title ',
    savedAt: 1234.9
  });
  assert.ok(entry);
  assert.equal(entry.id, 'en:give up');
  assert.equal(entry.word, 'Give   Up');
  assert.equal(entry.ipa, '/ɡɪv ʌp/');
  assert.deepEqual(entry.meanings, [{ partOfSpeech: 'v.', meanings: ['放弃', '认输'] }]);
  assert.deepEqual(entry.examples, [{ english: 'Give up.', highlight: null, chinese: '放弃。' }]);
  assert.equal(entry.sentence, 'Never   give up.');
  assert.equal(entry.sourceUrl, null);
  assert.equal(entry.savedAt, 1234);
  assert.equal(vocabulary.normalizeEntry({ word: '   ' }), null);
  assert.equal(vocabulary.normalizeEntry(null), null);
});

test('Japanese entries keep their language, reading and base form', () => {
  const entry = vocabulary.normalizeEntry({
    word: '食べました',
    language: 'ja',
    lemma: '食べる',
    ipa: 'たべる',
    meanings: [{ partOfSpeech: '他下一', meanings: ['吃'] }],
    examples: [{ english: 'わたしは食べました。', highlight: '食べました', chinese: '我吃了。' }],
    savedAt: 2
  });
  assert.ok(entry);
  assert.equal(entry.id, 'ja:食べました');
  assert.equal(entry.language, 'ja');
  assert.equal(entry.lemma, '食べる');
  assert.equal(entry.ipa, 'たべる');
  assert.equal(vocabulary.matchesQuery(entry, '食べる'), true);
  assert.equal(vocabulary.matchesQuery(entry, 'たべる'), true);
  // Even stored entries without a language field are recognised as Japanese by script.
  const old = vocabulary.normalizeEntry({ word: '学校', ipa: 'がっこう' });
  assert.equal(old.id, 'ja:学校');
  assert.equal(old.language, 'ja');
  assert.equal(vocabulary.filterVocabulary([entry], '', 'WORDS').length, 1);
});

test('normalizeEntries keeps one copy of each id and drops broken rows', () => {
  const entries = vocabulary.normalizeEntries([
    { word: 'word', meanings: [{ partOfSpeech: 'n.', meanings: ['单词'] }] },
    { word: 'WORD', meanings: [{ partOfSpeech: 'n.', meanings: ['重复'] }] },
    null,
    { word: 'give up' }
  ]);
  assert.deepEqual(entries.map((entry) => entry.id), ['en:word', 'en:give up']);
  assert.equal(entries[0].meanings[0].meanings[0], '单词');
  assert.deepEqual(vocabulary.normalizeEntries('broken'), []);
  assert.deepEqual(vocabulary.normalizeEntries(null), []);
});

test('meaning summary groups parts of speech or falls back to translation', () => {
  const entry = vocabulary.normalizeEntry(sampleEntry);
  assert.equal(vocabulary.meaningSummary(entry), 'n. 单词；话语');
  assert.equal(
    vocabulary.meaningSummary({ meanings: [], translation: '翻译' }),
    '翻译'
  );
  assert.equal(
    vocabulary.meaningSummary({
      meanings: [
        { partOfSpeech: 'n.', meanings: ['A', 'B'] },
        { partOfSpeech: '', meanings: ['C'] }
      ]
    }),
    'n. A；B\nC'
  );
});

test('search and kind filters work', () => {
  const phrase = vocabulary.normalizeEntry({
    word: 'give up',
    meanings: [{ partOfSpeech: 'v.', meanings: ['放弃'] }],
    savedAt: 2
  });
  const plainWord = {
    ...vocabulary.normalizeEntry(sampleEntry),
    word: 'word',
    id: 'en:word'
  };
  const entries = [plainWord, phrase];
  assert.equal(vocabulary.filterVocabulary(entries, '', 'ALL').length, 2);
  assert.equal(vocabulary.filterVocabulary(entries, '', 'WORDS').length, 1);
  assert.equal(vocabulary.filterVocabulary(entries, '', 'PHRASES').length, 1);
  assert.deepEqual(vocabulary.filterVocabulary(entries, '放弃', 'ALL'), [phrase]);
  assert.equal(vocabulary.matchesQuery(vocabulary.normalizeEntry(sampleEntry), 'quoted'), true);
  assert.equal(vocabulary.matchesQuery(plainWord, '一个词'), true);
  assert.equal(vocabulary.matchesQuery(plainWord, 'example.com'), true);
  assert.equal(vocabulary.matchesQuery(plainWord, 'missing'), false);
  assert.equal(vocabulary.matchesQuery(plainWord, '  '), true);
});

test('saved dates format for the interface', () => {
  assert.ok(vocabulary.formatSavedDate(localDate.getTime()).length > 0);
  assert.equal(vocabulary.formatSavedDate(0), '');
  assert.equal(vocabulary.formatSavedDate('not a date'), '');
  assert.equal(vocabulary.formatSavedDate(undefined), '');
});
