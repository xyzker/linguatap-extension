/*
 * Japanese -> Simplified Chinese lookups, ported from youtube-language-reactor's
 * dictionary-service.js. Lookup order:
 *
 *   1. Built-in grammar glossary for particles and polite/auxiliary forms (は, です, した…),
 *      because a real dictionary only has unrelated homographs for them (は -> 刃).
 *   2. Youdao 日汉 dictionary (jc, with readings and bilingual examples).
 *   3. Youdao suggest headwords for dictionary gaps (行く, 寝る, 座る…) and de-inflected
 *      dictionary-form candidates (食べました -> 食べる).
 *   4. Google ja->zh-CN and MyMemory as machine-translation fallbacks.
 *
 * Results stay in an in-memory LRU cache for the service worker's lifetime. Loaded as a
 * classic script in the browser and as a CommonJS module in the Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./youdao.js'), require('./ja-lang.js'));
  } else {
    root.LinguaTap = Object.assign(
      root.LinguaTap || {},
      factory(root.LinguaTap || {}, (root.LinguaTap && root.LinguaTap.JA) || {})
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (youdao, ja) {
  'use strict';

  var MAX_JA_ENTRIES = 200;
  var MAX_RESPONSE_BYTES = youdao.MAX_YOUDAO_RESPONSE_BYTES || 512 * 1024;
  var MAX_DEINFLECT_CANDIDATES = 3;
  var MAX_EXAMPLES = 2;
  var GOOGLE_TRANSLATE_API = 'https://translate.googleapis.com/translate_a/single';
  var MYMEMORY_API = 'https://api.mymemory.translated.net/get';

  function defaultFetch(url, init) {
    return fetch(url, init);
  }

  function normalizePosAbbrev(pos) {
    var p = String(pos == null ? '' : pos).toLowerCase();
    var map = {
      noun: 'n.',
      verb: 'v.',
      adjective: 'adj.',
      adverb: 'adv.',
      preposition: 'prep.',
      conjunction: 'conj.',
      pronoun: 'pron.',
      interjection: 'int.',
      article: 'art.',
      abbreviation: 'abbr.',
      auxiliary: 'aux.'
    };
    return map[p] || (p ? p + '.' : '');
  }

  function mergeGroups(groups) {
    var merged = [];
    var byPos = new Map();
    for (var i = 0; i < groups.length; i += 1) {
      var group = groups[i];
      if (!group || !Array.isArray(group.meanings) || !group.meanings.length) continue;
      var pos = String(group.partOfSpeech == null ? '' : group.partOfSpeech).trim();
      var key = pos.toLowerCase();
      if (!byPos.has(key)) {
        var entry = { partOfSpeech: pos, meanings: [] };
        byPos.set(key, entry);
        merged.push(entry);
      }
      var target = byPos.get(key);
      for (var j = 0; j < group.meanings.length; j += 1) {
        var meaning = group.meanings[j];
        if (meaning && target.meanings.indexOf(meaning) < 0) target.meanings.push(meaning);
      }
    }
    return merged;
  }

  function cleanExamples(examples) {
    var out = [];
    var list = Array.isArray(examples) ? examples : [];
    for (var i = 0; i < list.length && out.length < MAX_EXAMPLES; i += 1) {
      var example = list[i];
      if (!example || typeof example !== 'object') continue;
      var english = String(example.english == null ? '' : example.english).trim();
      var chinese = String(example.chinese == null ? '' : example.chinese).trim();
      if (!english || !chinese) continue;
      out.push({
        english: english,
        highlight: example.highlight ? String(example.highlight).trim() : null,
        chinese: chinese
      });
    }
    return out;
  }

  function makeEntry(word, parts) {
    var reading = parts && parts.reading ? String(parts.reading).trim() : '';
    return {
      word: word,
      language: 'ja',
      lemma: parts && parts.lemma && parts.lemma !== word ? String(parts.lemma).trim() : '',
      reading: reading,
      // The card and vocabulary book show the reading where English shows IPA.
      ipa: reading,
      meanings: mergeGroups((parts && parts.meanings) || []),
      examples: cleanExamples(parts && parts.examples)
    };
  }

  /**
   * Looks up Japanese words and phrases in Youdao and its fallbacks, with an in-memory LRU
   * cache. Returns { status: 'found', entry }, { status: 'not_found' } or
   * { status: 'unavailable' }.
   */
  class JapaneseDictionary {
    constructor(options) {
      options = options || {};
      this.client = options.fetchImpl || defaultFetch;
      this.maxEntries = options.maxEntries || MAX_JA_ENTRIES;
      this.timeoutMs = options.timeoutMs || 8000;
      this.cache = new Map();
    }

    remember(key, entry) {
      if (this.cache.has(key)) this.cache.delete(key);
      this.cache.set(key, entry);
      while (this.cache.size > this.maxEntries) {
        var oldest = this.cache.keys().next();
        if (oldest.done) break;
        this.cache.delete(oldest.value);
      }
    }

    /** One JSON request. Any failure (network, HTTP or parse) counts as unreachable. */
    async requestJson(url, sameOriginRedirect) {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller
        ? setTimeout(function () { controller.abort(); }, this.timeoutMs)
        : null;
      try {
        var init = {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller ? controller.signal : undefined
        };
        if (sameOriginRedirect) init.redirect = 'error';
        var response = await this.client(String(url), init);
        if (!response || !response.ok) return null;
        var bytes = await youdao.readResponseBytesLimited(response, MAX_RESPONSE_BYTES);
        if (!bytes) return null;
        var text = new TextDecoder().decode(bytes);
        return JSON.parse(text);
      } catch (_error) {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    async fetchYoudaoJa(word) {
      if (!word) return null;
      var json = await this.requestJson(youdao.youdaoJaWordUrl(word), true);
      if (!json) return null;
      return youdao.parseYoudaoJaEntry(json, word);
    }

    async fetchYoudaoSuggest(word) {
      if (!word) return null;
      var json = await this.requestJson(youdao.youdaoJaSuggestUrl(word), true);
      if (!json) return null;
      return youdao.parseYoudaoSuggestEntry(json, word);
    }

    async fetchGoogle(text, isSingleWord) {
      if (!text) return null;
      var params = 'client=gtx&sl=ja&tl=zh-CN&dt=t';
      if (isSingleWord) params += '&dt=bd&dt=ex&dj=1';
      var url = GOOGLE_TRANSLATE_API + '?' + params + '&q=' + encodeURIComponent(text);
      var json = await this.requestJson(url, false);
      if (!json) return null;

      var translation = '';
      if (!isSingleWord) {
        if (Array.isArray(json[0])) {
          translation = json[0]
            .map(function (part) {
              return Array.isArray(part) && typeof part[0] === 'string' ? part[0] : '';
            })
            .join('')
            .trim();
        }
        return translation ? { translation: translation, meanings: [], examples: [] } : null;
      }

      translation = Array.isArray(json.sentences)
        ? json.sentences
            .map(function (part) { return typeof part.trans === 'string' ? part.trans : ''; })
            .join('')
            .trim()
        : '';
      var meanings = [];
      if (Array.isArray(json.dict)) {
        for (var i = 0; i < json.dict.length; i += 1) {
          var group = json.dict[i];
          if (!group || !Array.isArray(group.terms)) continue;
          var terms = group.terms
            .filter(function (term) { return typeof term === 'string' && term.trim(); })
            .map(function (term) { return term.trim(); });
          if (terms.length) {
            meanings.push({
              partOfSpeech: normalizePosAbbrev(group.pos),
              meanings: terms
            });
          }
        }
      }
      if (!translation && meanings.length === 0) return null;
      return { translation: translation, meanings: mergeGroups(meanings), examples: [] };
    }

    async fetchMyMemory(text) {
      if (!text) return '';
      var url =
        MYMEMORY_API + '?q=' + encodeURIComponent(text) + '&langpair=' + encodeURIComponent('ja|zh-CN');
      var json = await this.requestJson(url, false);
      var translated = json && json.responseData ? json.responseData.translatedText : '';
      if (!translated || typeof translated !== 'string') return '';
      // MyMemory reports quota exhaustion inside the payload with a 200 status.
      if (/MYMEMORY WARNING/i.test(translated)) return '';
      if (translated.toLowerCase() === text.toLowerCase()) return '';
      return translated.trim();
    }

    async lookupWord(text) {
      var glossary = ja.lookupGlossary ? ja.lookupGlossary(text) : null;
      if (glossary) {
        return {
          status: 'found',
          entry: makeEntry(text, {
            reading: '',
            lemma: '',
            meanings: [{ partOfSpeech: glossary.pos, meanings: glossary.meanings }],
            examples: []
          })
        };
      }

      var primary = await this.fetchYoudaoJa(text);
      var reachable = primary !== null;
      var meanings = primary && Array.isArray(primary.meanings) ? primary.meanings.slice() : [];
      if (primary && primary.originMatched === false) {
        // Kana-only query that only matched homograph kanji entries: not trustworthy.
        meanings = [];
      }
      var reading = primary && primary.reading ? primary.reading : '';
      var examples = primary && Array.isArray(primary.examples) ? primary.examples.slice() : [];
      var lemma = '';

      // Inflected words: ask for the dictionary form candidates in parallel, then keep the
      // shortest one Youdao actually knows. The suggest index is a second chance because
      // the jc dictionary has gaps (行く, 寝る, 座る…).
      if (!meanings.length) {
        var candidates = (ja.deinflect ? ja.deinflect(text) : [])
          .filter(function (candidate) { return candidate && candidate !== text; })
          .slice(0, MAX_DEINFLECT_CANDIDATES);

        var results = await Promise.all(
          [this.fetchYoudaoSuggest(text)].concat(
            candidates.map((candidate) => this.fetchYoudaoJa(candidate))
          )
        );
        var suggestWord = results[0];
        var candidateResults = results.slice(1);
        if (results.some(function (result) { return result !== null; })) reachable = true;

        var hits = [];
        candidateResults.forEach(function (result, index) {
          if (
            result &&
            Array.isArray(result.meanings) &&
            result.meanings.length &&
            result.originMatched !== false &&
            candidates[index].length > 1
          ) {
            hits.push({ result: result, index: index });
          }
        });
        hits.sort(function (a, b) {
          return candidates[a.index].length - candidates[b.index].length;
        });
        if (hits.length) {
          var best = hits[0];
          lemma = candidates[best.index];
          meanings = best.result.meanings;
          reading = best.result.reading || reading;
          if (!examples.length) examples = best.result.examples || [];
        }

        // 寝ています / 座っています: the jc dictionary has no entry, so try the base
        // form through the suggest index before falling back to the surface form.
        if (!meanings.length && candidates.length) {
          var pool = candidates
            .filter(function (candidate) { return candidate.length > 1; })
            .slice(0, 3);
          if (pool.length) {
            var suggestResults = await Promise.all(pool.map((c) => this.fetchYoudaoSuggest(c)));
            if (suggestResults.some(function (result) { return result !== null; })) reachable = true;
            for (var i = 0; i < suggestResults.length; i += 1) {
              if (suggestResults[i] && suggestResults[i].meanings && suggestResults[i].meanings.length) {
                lemma = pool[i];
                meanings = suggestResults[i].meanings;
                reading = suggestResults[i].reading || reading;
                break;
              }
            }
          }
        }

        if (!meanings.length && suggestWord && suggestWord.meanings && suggestWord.meanings.length) {
          meanings = suggestWord.meanings;
          reading = reading || suggestWord.reading;
        }
      }

      if (!meanings.length) {
        var google = await this.fetchGoogle(text, true);
        if (google) reachable = true;
        if (google && google.meanings && google.meanings.length) {
          meanings = google.meanings;
        } else {
          var translation = google && google.translation ? google.translation : '';
          if (!translation) {
            translation = await this.fetchMyMemory(text);
            if (translation) reachable = true;
          }
          if (translation && translation.toLowerCase() !== text.toLowerCase()) {
            meanings = [{ partOfSpeech: '释义', meanings: [translation] }];
          }
        }
      }

      if (!meanings.length) {
        return reachable ? { status: 'not_found' } : { status: 'unavailable' };
      }
      return {
        status: 'found',
        entry: makeEntry(text, {
          reading: reading,
          lemma: lemma,
          meanings: meanings,
          examples: examples
        })
      };
    }

    async lookupPhrase(text) {
      var wordCount = ja.countWords ? ja.countWords(text) : 1;
      if (wordCount < 2) return this.lookupWord(text);

      var primaryPromise = this.fetchYoudaoJa(text);
      var googlePromise = this.fetchGoogle(text, false);
      var primary = await primaryPromise;
      var google = await googlePromise;
      var reachable = primary !== null || google !== null;
      var translation = google && google.translation ? google.translation : '';
      if (!translation) {
        translation = await this.fetchMyMemory(text);
        if (translation) reachable = true;
      }
      if (translation && translation.toLowerCase() === text.toLowerCase()) translation = '';

      var groups = [];
      if (translation) groups.push({ partOfSpeech: '释义', meanings: [translation] });
      if (primary && Array.isArray(primary.meanings)) {
        primary.meanings.forEach(function (group) {
          groups.push({
            partOfSpeech: group.partOfSpeech || '短语',
            meanings: group.meanings
          });
        });
      }
      var meanings = mergeGroups(groups);
      if (!meanings.length) {
        return reachable ? { status: 'not_found' } : { status: 'unavailable' };
      }
      return {
        status: 'found',
        entry: makeEntry(text, {
          reading: '',
          lemma: '',
          meanings: meanings,
          examples: primary && primary.examples ? primary.examples : []
        })
      };
    }

    async lookup(rawWord) {
      var text = ja.normalizePhrase
        ? ja.normalizePhrase(rawWord)
        : String(rawWord == null ? '' : rawWord).normalize('NFKC').trim();
      if (!text) return { status: 'not_found' };
      var key = text.toLowerCase();
      if (this.cache.has(key)) {
        var hit = this.cache.get(key);
        this.cache.delete(key);
        this.cache.set(key, hit);
        return { status: 'found', entry: hit };
      }
      var wordCount = ja.countWords ? ja.countWords(text) : 1;
      var result = wordCount >= 2 ? await this.lookupPhrase(text) : await this.lookupWord(text);
      if (result && result.status === 'found') this.remember(key, result.entry);
      return result;
    }
  }

  return {
    JapaneseDictionary: JapaneseDictionary
  };
});
