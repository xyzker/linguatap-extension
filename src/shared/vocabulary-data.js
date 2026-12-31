/*
 * Saved entries and the vocabulary book's pure logic: validation, search, filtering and CSV
 * export. Ported from LinguaTap's SavedEntry, VocabularyFiltering and VocabularyCsv.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./text-tools.js'));
  } else {
    root.LinguaTap = Object.assign(root.LinguaTap || {}, factory(root.LinguaTap || {}));
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (tools) {
  'use strict';

  var MAX_SAVED_ENTRIES = 2000;

  var VocabularyKind = Object.freeze({
    ALL: 'ALL',
    WORDS: 'WORDS',
    PHRASES: 'PHRASES'
  });

  function nullableString(value, maxLength) {
    if (value == null) return null;
    var text = String(value).trim();
    if (!text) return null;
    return text.slice(0, maxLength);
  }

  function uniqueStrings(values) {
    var result = [];
    for (var i = 0; i < values.length; i += 1) {
      var value = values[i];
      if (value && result.indexOf(value) < 0) result.push(value);
    }
    return result;
  }

  /**
   * A saved word or phrase from an untrusted object (page payload or storage). Bounds every
   * field and recomputes the id, so a malformed entry can never reach the vocabulary book.
   */
  function normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var word = typeof raw.word === 'string' ? raw.word.trim().slice(0, 200) : '';
    if (!word) return null;

    var meanings = [];
    if (Array.isArray(raw.meanings)) {
      for (var i = 0; i < raw.meanings.length && meanings.length < 30; i += 1) {
        var group = raw.meanings[i];
        if (!group || typeof group !== 'object') continue;
        var partOfSpeech =
          typeof group.partOfSpeech === 'string' ? group.partOfSpeech.trim().slice(0, 40) : '';
        var values = [];
        if (Array.isArray(group.meanings)) {
          for (var j = 0; j < group.meanings.length && values.length < 50; j += 1) {
            var meaning =
              typeof group.meanings[j] === 'string'
                ? group.meanings[j].trim().slice(0, 500)
                : '';
            if (meaning && values.indexOf(meaning) < 0) values.push(meaning);
          }
        }
        if (values.length) meanings.push({ partOfSpeech: partOfSpeech, meanings: values });
      }
    }

    var examples = [];
    if (Array.isArray(raw.examples)) {
      for (var k = 0; k < raw.examples.length && examples.length < 10; k += 1) {
        var example = raw.examples[k];
        if (!example || typeof example !== 'object') continue;
        var english = typeof example.english === 'string' ? example.english.trim().slice(0, 1000) : '';
        var chinese = typeof example.chinese === 'string' ? example.chinese.trim().slice(0, 1000) : '';
        if (!english || !chinese) continue;
        examples.push({
          english: english,
          highlight: nullableString(example.highlight, 200),
          chinese: chinese
        });
      }
    }

    var sourceUrl = nullableString(raw.sourceUrl, 2048);
    if (sourceUrl && !tools.isHttpUrl(sourceUrl)) sourceUrl = null;
    var savedAt =
      Number.isFinite(raw.savedAt) && raw.savedAt > 0 ? Math.floor(raw.savedAt) : 0;
    var requestedLanguage = raw.language === 'ja' || raw.language === 'en' ? raw.language : null;
    var id = tools.vocabularyId(word, requestedLanguage);
    var language = id.indexOf('ja:') === 0 ? 'ja' : 'en';

    return {
      id: id,
      word: word,
      language: language,
      lemma: nullableString(raw.lemma, 200),
      ipa: nullableString(raw.ipa, 120),
      meanings: meanings,
      examples: examples,
      translation: nullableString(raw.translation, 2000),
      sentence: nullableString(raw.sentence, 1000),
      sentenceTranslation: nullableString(raw.sentenceTranslation, 2000),
      sourceUrl: sourceUrl,
      sourceTitle: nullableString(raw.sourceTitle, 300),
      savedAt: savedAt
    };
  }

  /** The stored list, cleaned and deduplicated by id, keeping the first (newest) copy. */
  function normalizeEntries(raw) {
    if (!Array.isArray(raw)) return [];
    var seen = Object.create(null);
    var result = [];
    for (var i = 0; i < raw.length && result.length < MAX_SAVED_ENTRIES; i += 1) {
      var entry = normalizeEntry(raw[i]);
      if (!entry || seen[entry.id]) continue;
      seen[entry.id] = true;
      result.push(entry);
    }
    return result;
  }

  /** All meanings, grouped by part of speech, or the translation fallback. */
  function meaningSummary(entry) {
    if (!entry) return '';
    var groups = [];
    var meanings = Array.isArray(entry.meanings) ? entry.meanings : [];
    for (var i = 0; i < meanings.length; i += 1) {
      var group = meanings[i];
      if (!group) continue;
      var list = Array.isArray(group.meanings) ? group.meanings : [];
      var text = list.join('；').trim();
      if (!text) continue;
      var part = typeof group.partOfSpeech === 'string' ? group.partOfSpeech.trim() : '';
      groups.push(part ? part + ' ' + text : text);
    }
    var result = groups.join('\n');
    if (!result.trim()) result = entry.translation || '';
    return result.trim();
  }

  function matchesQuery(entry, query) {
    if (!entry) return false;
    var needle = String(query == null ? '' : query).trim().toLowerCase();
    if (!needle) return true;
    var fields = [
      entry.word,
      entry.lemma,
      entry.ipa,
      meaningSummary(entry),
      entry.translation,
      entry.sentence,
      entry.sentenceTranslation,
      entry.sourceTitle,
      entry.sourceUrl
    ];
    for (var i = 0; i < fields.length; i += 1) {
      var field = fields[i];
      if (field != null && String(field).toLowerCase().indexOf(needle) >= 0) return true;
    }
    var examples = Array.isArray(entry.examples) ? entry.examples : [];
    for (var j = 0; j < examples.length; j += 1) {
      var example = examples[j];
      if (!example) continue;
      if (String(example.english || '').toLowerCase().indexOf(needle) >= 0) return true;
      if (String(example.chinese || '').toLowerCase().indexOf(needle) >= 0) return true;
    }
    return false;
  }

  /** Search across the word, its meanings, examples and saved sentence, then apply the kind filter. */
  function filterVocabulary(entries, query, kind) {
    var list = Array.isArray(entries) ? entries : [];
    return list.filter(function (entry) {
      if (!entry) return false;
      var phrase = tools.isPhrase(entry.word);
      var kindMatches =
        kind === VocabularyKind.WORDS
          ? !phrase
          : kind === VocabularyKind.PHRASES
            ? phrase
            : true;
      return kindMatches && matchesQuery(entry, query);
    });
  }

  /** A CSV cell: quoted only when it contains a comma, quote or line break. */
  function csvCell(value) {
    var text = (value == null ? '' : String(value)).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!/[,"\n]/.test(text)) return text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function pad2(number) {
    return number < 10 ? '0' + number : String(number);
  }

  /** "yyyy-MM-dd HH:mm" in the computer's local time zone. */
  function formatSavedAtCsv(epochMs) {
    var date = new Date(Number(epochMs));
    if (!Number.isFinite(date.getTime())) return '';
    return (
      date.getFullYear() +
      '-' +
      pad2(date.getMonth() + 1) +
      '-' +
      pad2(date.getDate()) +
      ' ' +
      pad2(date.getHours()) +
      ':' +
      pad2(date.getMinutes())
    );
  }

  /**
   * The whole vocabulary book as CSV, with a UTF-8 BOM so Excel opens Chinese text correctly.
   * Examples and meanings keep their line breaks inside quoted cells.
   */
  function vocabularyCsv(entries) {
    var header = [
      'Word',
      'IPA',
      'Part of speech',
      'Meaning',
      'Examples',
      'Source sentence',
      'Source translation',
      'Source title',
      'Source URL',
      'Saved at'
    ];
    var rows = [header.map(csvCell).join(',')];
    var list = Array.isArray(entries) ? entries : [];
    for (var i = 0; i < list.length; i += 1) {
      var entry = list[i] || {};
      var groups = Array.isArray(entry.meanings) ? entry.meanings : [];
      var partsOfSpeech = uniqueStrings(
        groups.map(function (group) {
          return group && typeof group.partOfSpeech === 'string' && group.partOfSpeech.trim()
            ? group.partOfSpeech
            : '';
        })
      ).join('; ');
      var allMeanings = uniqueStrings(
        groups.flatMap(function (group) {
          return group && Array.isArray(group.meanings) ? group.meanings : [];
        })
      ).join('; ');
      var meaningText = allMeanings || entry.translation || '';
      var examples = (Array.isArray(entry.examples) ? entry.examples : [])
        .map(function (example) {
          return (example.english || '') + '\n' + (example.chinese || '');
        })
        .join('\n');
      var row = [
        entry.word,
        entry.ipa,
        partsOfSpeech,
        meaningText,
        examples,
        entry.sentence,
        entry.sentenceTranslation,
        entry.sourceTitle,
        entry.sourceUrl,
        formatSavedAtCsv(entry.savedAt)
      ];
      rows.push(row.map(csvCell).join(','));
    }
    return '\uFEFF' + rows.join('\r\n') + '\r\n';
  }

  /** A saved date for the vocabulary interface, using the computer's locale and zone. */
  function formatSavedDate(epochMs) {
    try {
      var millis = Number(epochMs);
      if (!Number.isFinite(millis) || millis <= 0) return '';
      var date = new Date(millis);
      if (!Number.isFinite(date.getTime())) return '';
      return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
    } catch (_error) {
      return '';
    }
  }

  return {
    MAX_SAVED_ENTRIES: MAX_SAVED_ENTRIES,
    VocabularyKind: VocabularyKind,
    normalizeEntry: normalizeEntry,
    normalizeEntries: normalizeEntries,
    meaningSummary: meaningSummary,
    matchesQuery: matchesQuery,
    filterVocabulary: filterVocabulary,
    csvCell: csvCell,
    vocabularyCsv: vocabularyCsv,
    formatSavedAtCsv: formatSavedAtCsv,
    formatSavedDate: formatSavedDate
  };
});
