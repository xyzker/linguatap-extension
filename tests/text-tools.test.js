'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../src/shared/text-tools.js');

test('lookup text is clean and bounded', () => {
  assert.equal(tools.cleanLookupText('  “Serendipity,”  '), 'Serendipity');
  assert.equal(tools.cleanLookupText('give   up'), 'give up');
  assert.equal(tools.cleanLookupText('x'.repeat(200)).length, tools.MAX_LOOKUP_CHARS);
  assert.equal(tools.cleanLookupText('   ...'), '');
  assert.equal(tools.cleanLookupText(null), '');
});

test('speech text is one line and capped at 300 characters', () => {
  assert.equal(tools.cleanSpeechText('  hello\n\nworld  '), 'hello world');
  assert.equal(tools.cleanSpeechText('a'.repeat(500)).length, tools.MAX_SPEECH_CHARS);
  assert.equal(tools.cleanSpeechText(undefined), '');
});

test('vocabulary id ignores case and spacing', () => {
  assert.equal(tools.vocabularyId('  Give   Up '), 'en:give up');
  assert.equal(tools.vocabularyId('SERENDIPITY'), 'en:serendipity');
  assert.equal(tools.vocabularyId('食べました'), 'ja:食べました');
  assert.equal(tools.vocabularyId('学校', 'ja'), 'ja:学校');
  assert.equal(tools.vocabularyId('Give Up', 'en'), 'en:give up');
  assert.equal(tools.isPhrase('give up'), true);
  assert.equal(tools.isPhrase('word'), false);
  assert.equal(tools.isPhrase('食べました'), false);
  assert.equal(tools.isPhrase('本を読む'), true);
  assert.equal(tools.isJapaneseText('食べる'), true);
  assert.equal(tools.isJapaneseText('word'), false);
});

test('partial selections expand to whole words', () => {
  assert.deepEqual(tools.expandWordBoundaries('hello world', 2, 4), { start: 0, end: 5 });
  assert.deepEqual(tools.expandWordBoundaries('hello world', 3, 10), { start: 0, end: 11 });
  assert.deepEqual(tools.expandWordBoundaries('hello world', 7, 9), { start: 6, end: 11 });
  assert.deepEqual(tools.expandWordBoundaries('hello world', 5, 8), { start: 5, end: 11 });
  assert.deepEqual(tools.expandWordBoundaries("don't stop", 1, 3), { start: 0, end: 5 });
  assert.deepEqual(tools.expandWordBoundaries('hello world', 0, 5), { start: 0, end: 5 });
  assert.deepEqual(tools.expandWordBoundaries('... hello ...', 4, 6), { start: 4, end: 9 });
  assert.deepEqual(tools.expandWordBoundaries('', 0, 0), { start: 0, end: 0 });
});

test('page fields are sanitised', () => {
  assert.equal(tools.cleanPageTitle('  A\n\ntitle  '), 'A title');
  assert.equal(tools.cleanPageSentence(' A   sentence\nhere. '), 'A sentence here.');
  assert.equal(tools.cleanPageTitle('   '), null);
  assert.equal(tools.cleanPageSentence(null), null);
  assert.equal(tools.cleanPageTitle('x'.repeat(500)).length, 200);
  assert.equal(tools.cleanPageSentence('x'.repeat(800)).length, 500);
});

test('hosts and web URLs', () => {
  assert.equal(tools.hostOf('https://www.example.com/a'), 'example.com');
  assert.equal(tools.hostOf('https://news.ycombinator.com/'), 'news.ycombinator.com');
  assert.equal(tools.hostOf('not a url'), null);
  assert.equal(tools.hostOf(null), null);
  assert.equal(tools.isHttpUrl('https://example.com'), true);
  assert.equal(tools.isHttpUrl('http://example.com'), true);
  assert.equal(tools.isHttpUrl('HTTPS://EXAMPLE.COM'), true);
  assert.equal(tools.isHttpUrl('javascript:alert(1)'), false);
  assert.equal(tools.isHttpUrl('chrome-extension://abc/page.html'), false);
  assert.equal(tools.isHttpUrl(''), false);
});
