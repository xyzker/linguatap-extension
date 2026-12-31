'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ja = require('../src/shared/ja-lang.js');

test('Japanese conjugation tails are re-joined and de-inflected', () => {
  const spans = ja.segmentSpans('食べました');
  assert.deepEqual(spans, [{ text: '食べました', word: true, start: 0, end: 5 }]);
  assert.ok(ja.deinflect('食べました').includes('食べる'));
  assert.ok(ja.deinflect('食べます').includes('食べる'));
  assert.ok(ja.deinflect('行って').includes('行く'));
  assert.ok(ja.deinflect('使っています').includes('使う'));
  assert.ok(ja.deinflect('帰らなければ').includes('帰る'));
});

test('nouns do not swallow the particle or copula that follows them', () => {
  const spans = ja.segmentSpans('学校で');
  assert.deepEqual(
    spans.filter((span) => span.word).map((span) => span.text),
    ['学校', 'で']
  );
  const parts = ja.segmentSpans('私は学生です')
    .filter((span) => span.word)
    .map((span) => span.text);
  assert.deepEqual(parts, ['私', 'は', '学生', 'です']);
  assert.equal(ja.countWords('本を読む'), 3);
  assert.equal(ja.countWords('食べました'), 1);
  assert.deepEqual(ja.splitWords('本を読む'), ['本', 'を', '読む']);
});

test('Japanese boundary snapping expands partial selections to whole words', () => {
  assert.deepEqual(ja.expandWordBoundaries('私は学生です', 2, 3), { start: 2, end: 4 });
  assert.deepEqual(ja.expandWordBoundaries('本を読む', 1, 2), { start: 1, end: 2 });
  assert.deepEqual(ja.expandWordBoundaries('食べました', 1, 3), { start: 0, end: 5 });
});

test('lookup normalization strips edge punctuation and normalizes width', () => {
  assert.equal(ja.normalizeWord('「食べる」'), '食べる');
  assert.equal(ja.normalizeWord('  食べる。 '), '食べる');
  assert.equal(ja.normalizePhrase('「本を読む」'), '本を読む');
  assert.equal(ja.isJapaneseText('食べる'), true);
  assert.equal(ja.isJapaneseText('hello'), false);
  assert.equal(ja.hasKana('たべる'), true);
  assert.equal(ja.hasKana('学校'), false);
  assert.equal(ja.hasJapaneseChar('学校'), true);
});

test('kana function words come from the built-in grammar glossary', () => {
  const wa = ja.lookupGlossary('は');
  assert.ok(wa);
  assert.equal(wa.pos, '助词');
  assert.ok(wa.meanings[0].includes('提示主题'));
  assert.equal(ja.lookupGlossary('食べる'), null);
});

test('kana readings are converted to romaji for display', () => {
  assert.equal(ja.kanaToRomaji('たべる'), 'taberu');
  assert.equal(ja.kanaToRomaji('がっこう'), 'gakkou');
  assert.equal(ja.kanaToRomaji('まっちゃ'), 'matcha');
  assert.equal(ja.kanaToRomaji('しんぶん'), 'shinbun');
  assert.equal(ja.kanaToRomaji("しんいち"), "shin'ichi");
  assert.equal(ja.kanaToRomaji('きょう'), 'kyou');
  assert.equal(ja.kanaToRomaji('コーヒー'), 'koohii');
  assert.equal(ja.kanaToRomaji('ラーメン'), 'raamen');
  assert.equal(ja.kanaToRomaji('チェック'), 'chekku');
  assert.equal(ja.kanaToRomaji('ファイル'), 'fairu');
  assert.equal(ja.kanaToRomaji('ヴァイオリン'), 'vaiorin');
  assert.equal(ja.kanaToRomaji(''), '');
});
