/*
 * Youdao's public dictionary endpoint and parser, ported from LinguaTap's Android YoudaoDictionary.
 *
 * It is not an official API and needs no key; its meanings are Simplified Chinese. Only the
 * word or phrase the learner looked up is sent. The same parser functions are exported so the
 * Node tests can check the JSON shapes against LinguaTap's own test data.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LinguaTap = Object.assign(root.LinguaTap || {}, factory());
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_YOUDAO_ENTRIES = 200;
  var MAX_YOUDAO_RESPONSE_BYTES = 512 * 1024;
  var MAX_YOUDAO_SPEECH_CHARS = 300;
  var MAX_YOUDAO_SPEECH_BYTES = 512 * 1024;

  var YOUDAO_WORD_API = 'https://dict.youdao.com/jsonapi';
  var YOUDAO_VOICE_API = 'https://dict.youdao.com/dictvoice';
  var YOUDAO_SUGGEST_API = 'https://dict.youdao.com/suggest';
  var YOUDAO_DICTS =
    '{"count":99,"dicts":[["ec","expand_ec","blng_sents_part","simple","web_trans"]]}';
  var YOUDAO_JA_DICTS =
    '{"count":12,"dicts":[["jc","blng_sents_part","simple"]]}';
  var JA_PITCH_RE = /[\u2460-\u24EA]/g;
  var JA_KANA_RE = /[\u3040-\u30FF]/;
  var JA_KANJI_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

  var PART_OF_SPEECH_PREFIX = /^\s*([A-Za-z][A-Za-z.&/-]{0,20})\.\s+(.+)$/;
  var KNOWN_PARTS_OF_SPEECH = new Set([
    'n', 'v', 'vt', 'vi', 'adj', 'adv', 'prep', 'conj', 'pron', 'art', 'num',
    'int', 'interj', 'aux', 'modal', 'abbr', 'contr', 'det', 'part', 'pl',
    'prefix', 'suffix', 'link-v', 'comb'
  ]);
  var BOLD_TAG = /<b>(.*?)<\/b>/i;
  var HTML_TAG = /<[^>]*>/g;
  var ENTITY = /&(#x?[0-9A-Fa-f]+|[A-Za-z]+);/g;

  function youdaoWordUrl(word) {
    var url = new URL(YOUDAO_WORD_API);
    url.searchParams.set('q', String(word == null ? '' : word).trim());
    url.searchParams.set('jsonversion', '2');
    url.searchParams.set('client', 'mobile');
    url.searchParams.set('dicts', YOUDAO_DICTS);
    return url;
  }

  /**
   * Youdao's recording URL. English uses the US recording (`type=2`; UK is `type=1`),
   * Japanese uses the Japanese voice endpoint (`le=jap`).
   */
  function youdaoVoiceUrl(text, language) {
    var url = new URL(YOUDAO_VOICE_API);
    url.searchParams.set('audio', String(text == null ? '' : text).trim());
    if (language === 'ja') url.searchParams.set('le', 'jap');
    else url.searchParams.set('type', '2');
    return url;
  }

  /** The Japanese-Chinese (日汉) dictionary response for a word or phrase. */
  function youdaoJaWordUrl(word) {
    var url = new URL(YOUDAO_WORD_API);
    url.searchParams.set('q', String(word == null ? '' : word).trim());
    url.searchParams.set('le', 'jap');
    url.searchParams.set('jsonversion', '2');
    url.searchParams.set('client', 'mobile');
    url.searchParams.set('dicts', YOUDAO_JA_DICTS);
    return url;
  }

  /** The suggest index covers headwords the 日汉 dictionary is missing (行く, 寝る, 座る…). */
  function youdaoJaSuggestUrl(word) {
    var url = new URL(YOUDAO_SUGGEST_API);
    url.searchParams.set('num', '5');
    url.searchParams.set('ver', '3.0');
    url.searchParams.set('doctype', 'json');
    url.searchParams.set('cache', 'false');
    url.searchParams.set('le', 'jap');
    url.searchParams.set('q', String(word == null ? '' : word).trim());
    return url;
  }

  /** An ID3 tag or an MPEG audio frame; an HTML error page is neither. */
  function looksLikeMp3(bytes) {
    if (!bytes || bytes.length < 3) return false;
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true;
    return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  }

  /** One field's strings: a lone string or an array of strings. */
  function stringList(value) {
    var list = [];
    if (typeof value === 'string') {
      list = [value];
    } else if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i += 1) {
        var item = value[i];
        if (typeof item === 'string') list.push(item);
        else if (item && typeof item === 'object' && typeof item.i === 'string') list.push(item.i);
      }
    }
    return list
      .map(function (item) { return item.trim(); })
      .filter(function (item) { return item.length > 0; });
  }

  /** "adj. 最终的，最后的；极限的" -> { partOfSpeech: "adj.", meanings: ["最终的，最后的", "极限的"] }. */
  function parseDictionaryMeaningLine(rawLine) {
    var line = String(rawLine == null ? '' : rawLine).trim();
    if (!line) return null;
    var match = PART_OF_SPEECH_PREFIX.exec(line);
    var prefix = match ? match[1].trim() : null;
    var isPartOfSpeech =
      prefix != null &&
      prefix
        .toLowerCase()
        .split(/[&/,]/)
        .map(function (part) { return part.trim().replace(/\.$/, ''); })
        .every(function (part) { return KNOWN_PARTS_OF_SPEECH.has(part); });
    var body = isPartOfSpeech ? match[2].trim() : line;
    var meanings = splitDictionaryMeanings(body);
    if (meanings.length === 0) return null;
    return {
      partOfSpeech: isPartOfSpeech ? prefix + '.' : '',
      meanings: meanings
    };
  }

  /** Splits meaning text at semicolons that are not inside brackets; commas stay inside a meaning. */
  function splitDictionaryMeanings(text) {
    var result = [];
    var current = '';
    var depth = 0;
    var source = String(text == null ? '' : text);
    for (var i = 0; i < source.length; i += 1) {
      var character = source[i];
      if (character === '(' || character === '（' || character === '[' || character === '【') {
        depth += 1;
        current += character;
      } else if (character === ')' || character === '）' || character === ']' || character === '】') {
        if (depth > 0) depth -= 1;
        current += character;
      } else if (character === '；' || character === ';') {
        if (depth === 0) {
          var part = current.trim();
          if (part && result.indexOf(part) < 0) result.push(part);
          current = '';
        } else {
          current += character;
        }
      } else {
        current += character;
      }
    }
    var tail = current.trim();
    if (tail && result.indexOf(tail) < 0) result.push(tail);
    return result;
  }

  function returnPhrase(object) {
    if (!object || typeof object !== 'object') return null;
    var raw = object['return-phrase'];
    if (raw && typeof raw === 'object') {
      var inner = raw.l && typeof raw.l === 'object' ? raw.l.i : null;
      if (typeof inner === 'string' && inner.trim()) return inner;
      return null;
    }
    if (typeof raw === 'string' && raw.trim()) return raw;
    return null;
  }

  function firstWord(object) {
    if (!object || typeof object !== 'object') return null;
    var words = object.word;
    if (!Array.isArray(words) || !words.length) return null;
    var first = words[0];
    return first && typeof first === 'object' ? first : null;
  }

  function parseEcMeanings(ec) {
    if (!ec || !Array.isArray(ec.trs)) return [];
    var groups = new Map();
    for (var i = 0; i < ec.trs.length; i += 1) {
      var trsItem = ec.trs[i];
      var tr = trsItem && Array.isArray(trsItem.tr) ? trsItem.tr : null;
      if (!tr) continue;
      for (var j = 0; j < tr.length; j += 1) {
        var item = tr[j];
        var lines = item && item.l ? item.l.i : null;
        var parsedLines = stringList(lines);
        for (var k = 0; k < parsedLines.length; k += 1) {
          var parsed = parseDictionaryMeaningLine(parsedLines[k]);
          if (!parsed) continue;
          if (!groups.has(parsed.partOfSpeech)) groups.set(parsed.partOfSpeech, []);
          var kept = groups.get(parsed.partOfSpeech);
          for (var m = 0; m < parsed.meanings.length; m += 1) {
            if (kept.indexOf(parsed.meanings[m]) < 0) kept.push(parsed.meanings[m]);
          }
        }
      }
    }
    var result = [];
    groups.forEach(function (meanings, partOfSpeech) {
      result.push({ partOfSpeech: partOfSpeech, meanings: meanings });
    });
    return result;
  }

  function parseWebMeanings(root, word) {
    var translations =
      root && root.web_trans && Array.isArray(root.web_trans['web-translation'])
        ? root.web_trans['web-translation']
        : null;
    if (!translations) return [];
    var lower = String(word == null ? '' : word).toLowerCase();
    var all = translations.filter(function (item) { return item && typeof item === 'object'; });
    var exact = all.filter(function (item) {
      return String(item.key == null ? '' : item.key).toLowerCase() === lower;
    });
    var targets = exact.length ? exact : all.slice(0, 1);
    var meanings = [];
    targets.forEach(function (item) {
      var trans = Array.isArray(item.trans) ? item.trans : [];
      trans.forEach(function (entry) {
        if (meanings.length >= 6) return;
        var value = entry && entry.value != null ? dictionaryPlainText(String(entry.value)) : '';
        if (value && meanings.indexOf(value) < 0 && meanings.length < 6) meanings.push(value);
      });
    });
    return meanings.length ? [{ partOfSpeech: '', meanings: meanings }] : [];
  }

  /** Text with Youdao's HTML tags removed and the common entities decoded. */
  function dictionaryPlainText(raw) {
    var withoutTags = String(raw == null ? '' : raw).replace(HTML_TAG, '');
    return withoutTags
      .replace(ENTITY, function (match, name) {
        if (name === 'amp') return '&';
        if (name === 'lt') return '<';
        if (name === 'gt') return '>';
        if (name === 'quot') return '"';
        if (name === 'apos') return "'";
        if (name === 'nbsp') return ' ';
        if (name.charAt(0) === '#') {
          var codePoint;
          if (/^#x/i.test(name)) codePoint = parseInt(name.slice(2), 16);
          else codePoint = parseInt(name.slice(1), 10);
          if (Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
            try {
              return String.fromCodePoint(codePoint);
            } catch (_error) {
              return match;
            }
          }
        }
        return match;
      })
      .trim();
  }

  function dictionaryHighlight(raw) {
    var text = String(raw == null ? '' : raw);
    var match = BOLD_TAG.exec(text);
    if (!match) return null;
    var plain = dictionaryPlainText(match[1]);
    return plain || null;
  }

  function formatIpa(raw) {
    var text = raw == null ? '' : String(raw).trim();
    if (!text) return null;
    if ((text.startsWith('/') && text.endsWith('/')) || (text.startsWith('[') && text.endsWith(']'))) {
      return text;
    }
    return '/' + text + '/';
  }

  /**
   * The first run of adjacent <b>...</b> tags, with its text: Youdao marks Japanese
   * matches one character at a time (<b>食</b><b>べ</b><b>る</b>), so they must be joined.
   */
  function boldRunHighlight(raw) {
    var text = String(raw == null ? '' : raw);
    var re = /<b>([\s\S]*?)<\/b>/gi;
    var best = '';
    var run = '';
    var lastEnd = -1;
    var match;
    while ((match = re.exec(text)) !== null) {
      var inner = dictionaryPlainText(match[1]);
      if (!inner) continue;
      if (lastEnd === -1 || lastEnd === match.index) run += inner;
      else run = inner;
      lastEnd = re.lastIndex;
      if (run.length > best.length) best = run;
    }
    return best || null;
  }

  function parseExamples(root, word) {
    var pairs =
      root && root.blng_sents_part && Array.isArray(root.blng_sents_part['sentence-pair'])
        ? root.blng_sents_part['sentence-pair']
        : null;
    if (!pairs) return [];
    var examples = [];
    for (var i = 0; i < pairs.length && examples.length < 2; i += 1) {
      var pair = pairs[i];
      if (!pair || typeof pair !== 'object') continue;
      var rich = pair['sentence-eng'] == null ? '' : String(pair['sentence-eng']);
      var sentence = pair.sentence == null ? '' : String(pair.sentence).trim();
      var english = sentence || dictionaryPlainText(rich);
      var chinese = pair['sentence-translation'] == null ? '' : String(pair['sentence-translation']).trim();
      if (!english || !chinese) continue;
      examples.push({
        english: english,
        highlight: dictionaryHighlight(rich) || word,
        chinese: chinese
      });
    }
    return examples;
  }

  // ==================== Japanese (日 → 中) ====================

  function normalizeJaReading(raw) {
    var s = String(raw == null ? '' : raw)
      .replace(/[·・]/g, '')
      .replace(JA_PITCH_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return '';
    var first = s.split(' ')[0] || '';
    // A "reading" written with kanji is just the headword again.
    return JA_KANA_RE.test(first) ? first : '';
  }

  // jc tr entries wrap their text in {l:{i:[...]}} and sometimes nest exam
  // objects. Collect the strings and skip everything that is example markup.
  function collectJcStrings(node, out) {
    var list = out || [];
    if (node == null) return list;
    if (typeof node === 'string') {
      var text = dictionaryPlainText(node);
      if (text) list.push(text);
      return list;
    }
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i += 1) collectJcStrings(node[i], list);
      return list;
    }
    if (typeof node === 'object') {
      if (typeof node['#text'] === 'string') {
        var plain = dictionaryPlainText(node['#text']);
        if (plain) list.push(plain);
        return list;
      }
      if (node.l) return collectJcStrings(node.l, list);
      if (node.i) return collectJcStrings(node.i, list);
    }
    return list;
  }

  function readJcValue(node) {
    if (!node) return '';
    if (typeof node === 'string') return node.trim();
    if (typeof node.i === 'string') return node.i.trim();
    if (Array.isArray(node.i)) {
      var joined = node.i.filter(function (part) { return typeof part === 'string'; }).join('');
      if (joined) return joined.trim();
    }
    if (node.l) return readJcValue(node.l);
    return '';
  }

  function isKanaOnlyText(text) {
    var s = String(text || '');
    if (!s) return false;
    for (var i = 0; i < s.length; i += 1) {
      var ch = s.charAt(i);
      if (!/[\u3040-\u30FF]/.test(ch) && ch !== 'ー') return false;
    }
    return true;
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

  function parseJaExamples(root, word) {
    var pairs =
      root && root.blng_sents_part && Array.isArray(root.blng_sents_part['sentence-pair'])
        ? root.blng_sents_part['sentence-pair']
        : null;
    if (!pairs) return [];
    var examples = [];
    for (var i = 0; i < pairs.length && examples.length < 2; i += 1) {
      var pair = pairs[i];
      if (!pair || typeof pair !== 'object') continue;
      var rich = pair['sentence-eng'] || pair.sentence || '';
      var sentence = dictionaryPlainText(
        pair.sentence ? String(pair.sentence) : String(rich == null ? '' : rich)
      );
      var chinese = pair['sentence-translation'] == null
        ? ''
        : String(pair['sentence-translation']).trim();
      if (!sentence || !chinese) continue;
      // A few Youdao 日汉 pairs come back with the columns swapped: the Chinese
      // sentence is under "sentence" and the Japanese one under "sentence-translation".
      if (!JA_KANA_RE.test(sentence) && JA_KANA_RE.test(chinese)) {
        var temp = sentence;
        sentence = chinese;
        chinese = temp;
        rich = '';
      }
      examples.push({
        english: sentence,
        highlight: boldRunHighlight(rich) || word,
        chinese: chinese
      });
    }
    return examples;
  }

  /**
   * Parses a Youdao 日汉 (jc) response. [requestedWord] is the queried word; only
   * entries whose origin matches it (or contains it) are used, so かく does not pick
   * up an unrelated homograph first. Kana-only queries only trust exact matches.
   */
  function parseYoudaoJaEntry(raw, requestedWord) {
    var root;
    if (typeof raw === 'string') {
      try {
        root = JSON.parse(raw);
      } catch (_error) {
        return null;
      }
    } else if (raw && typeof raw === 'object') {
      root = raw;
    } else {
      return null;
    }
    if (!root || typeof root !== 'object') return null;
    var word = String(requestedWord == null ? '' : requestedWord).trim();
    if (!word && typeof root.input === 'string') word = root.input.trim();
    if (!word) return null;

    var allWords =
      root.jc && Array.isArray(root.jc.word)
        ? root.jc.word.filter(function (item) { return item && typeof item === 'object'; })
        : [];
    var exactWords = allWords.filter(function (item) {
      return String(item.origin == null ? '' : item.origin).trim() === word;
    });
    var relatedWords = allWords.filter(function (item) {
      return (
        String(item.origin == null ? '' : item.origin).indexOf(word) >= 0 &&
        exactWords.indexOf(item) < 0
      );
    });
    var jcWords =
      exactWords.length > 0 || relatedWords.length > 0
        ? exactWords.concat(relatedWords)
        : allWords.slice(0, 1);
    var jcWord = jcWords[0] || null;
    var simpleWord =
      root.simple && Array.isArray(root.simple.word) ? root.simple.word[0] : null;

    var groups = [];
    for (var w = 0; w < jcWords.length; w += 1) {
      var entryWord = jcWords[w];
      var trs = Array.isArray(entryWord.trs) ? entryWord.trs : [];
      for (var t = 0; t < trs.length; t += 1) {
        var trGroup = trs[t];
        var pos = trGroup && typeof trGroup.pos === 'string' ? trGroup.pos.trim() : '';
        var meanings = [];
        var trList = trGroup && Array.isArray(trGroup.tr) ? trGroup.tr : [];
        for (var k = 0; k < trList.length; k += 1) {
          var item = trList[k];
          var strings = collectJcStrings(item && item.l, []);
          for (var s = 0; s < strings.length; s += 1) {
            if (meanings.indexOf(strings[s]) < 0) meanings.push(strings[s]);
          }
        }
        if (meanings.length > 0) groups.push({ partOfSpeech: pos, meanings: meanings });
      }
    }

    var reading = normalizeJaReading(readJcValue(jcWord && jcWord['return-phrase']));
    if (!reading) reading = normalizeJaReading(readJcValue(simpleWord && simpleWord['return-phrase']));
    if (!reading) {
      var speech = (jcWord && jcWord.speech) || (simpleWord && simpleWord.speech) || '';
      if (speech) {
        try {
          reading = normalizeJaReading(decodeURIComponent(String(speech).split('&')[0]));
        } catch (_error) {
          reading = '';
        }
      }
    }
    if (!reading && JA_KANA_RE.test(word) && !JA_KANJI_RE.test(word)) reading = word;

    return {
      word: word,
      reading: reading,
      meanings: mergeGroups(groups),
      examples: parseJaExamples(root, word),
      // For kana-only queries such as する the jc list is only homograph kanji
      // entries (掏る / 刷る / 擦る); the suggest index has the real entry.
      originMatched:
        exactWords.length > 0 || relatedWords.length > 0 || !isKanaOnlyText(word)
    };
  }

  /**
   * Parses Youdao's suggest reply for an exact headword match. The suggest index fills
   * gaps in the 日汉 dictionary (行く, 寝る, 座る, 帰る…) and supplies a kana reading.
   */
  function parseYoudaoSuggestEntry(raw, requestedWord) {
    var root;
    if (typeof raw === 'string') {
      try {
        root = JSON.parse(raw);
      } catch (_error) {
        return null;
      }
    } else if (raw && typeof raw === 'object') {
      root = raw;
    } else {
      return null;
    }
    var word = String(requestedWord == null ? '' : requestedWord).trim();
    if (!word) return null;
    var entries =
      root && root.data && Array.isArray(root.data.entries) ? root.data.entries : [];
    var exact = null;
    for (var i = 0; i < entries.length; i += 1) {
      var entry = entries[i];
      if (entry && String(entry.entry == null ? '' : entry.entry).trim() === word) {
        exact = entry;
        break;
      }
    }
    if (!exact) return null;

    var show = String(exact.show == null ? '' : exact.show);
    var pipe = show.indexOf('|');
    var reading = pipe >= 0 ? normalizeJaReading(show.slice(pipe + 1)) : '';
    var explain = String(exact.explain == null ? '' : exact.explain).trim();
    if (!explain) return null;

    var posMatch = explain.match(/^【([^】]+)】\s*([\s\S]*)$/);
    var pos = posMatch ? posMatch[1].trim() : '';
    var body = posMatch ? posMatch[2] : explain;
    var meanings = body
      .split(/[。；;]+/)
      .map(function (part) { return part.trim(); })
      .filter(Boolean)
      .slice(0, 8);
    if (!meanings.length) return null;
    return {
      word: word,
      reading: reading,
      meanings: [{ partOfSpeech: pos, meanings: meanings }]
    };
  }

  /** The Youdao word entry in [raw], or null when it has no Chinese meanings. */
  function parseYoudaoEntry(raw) {
    var root;
    if (typeof raw === 'string') {
      try {
        root = JSON.parse(raw);
      } catch (_error) {
        return null;
      }
    } else if (raw && typeof raw === 'object') {
      root = raw;
    } else {
      return null;
    }
    if (!root || typeof root !== 'object') return null;
    var ec = firstWord(root.ec && root.ec.word ? root.ec : null);
    var simple = firstWord(root.simple);
    var input = typeof root.input === 'string' ? root.input.trim() : '';
    var word = returnPhrase(ec) || returnPhrase(simple) || input;
    if (!word) return null;
    var meanings = parseEcMeanings(ec);
    if (!meanings.length) meanings = parseWebMeanings(root, word);
    if (!meanings.length) return null;
    var phone = null;
    if (ec && typeof ec.usphone === 'string' && ec.usphone.trim()) phone = ec.usphone;
    else if (simple && typeof simple.usphone === 'string' && simple.usphone.trim()) phone = simple.usphone;
    return {
      word: word,
      ipa: formatIpa(phone),
      meanings: meanings,
      examples: parseExamples(root, word)
    };
  }

  /**
   * Reads at most [maxBytes] from a fetch Response. Returns null when the answer is larger,
   * unreadable or empty. Works with Chrome's and Node's ReadableStream responses and with
   * simple test responses that only provide arrayBuffer() or text().
   */
  async function readResponseBytesLimited(response, maxBytes) {
    if (!response) return null;
    try {
      var lengthHeader = response.headers && typeof response.headers.get === 'function'
        ? response.headers.get('content-length')
        : null;
      if (lengthHeader != null) {
        var declared = Number(lengthHeader);
        if (Number.isFinite(declared) && declared > maxBytes) return null;
      }
      var body = response.body;
      if (body && typeof body.getReader === 'function') {
        var reader = body.getReader();
        var chunks = [];
        var total = 0;
        while (true) {
          var step = await reader.read();
          if (step.done) break;
          var chunk = step.value;
          if (!chunk || !chunk.byteLength) continue;
          total += chunk.byteLength;
          if (total > maxBytes) {
            try { await reader.cancel(); } catch (_error) { /* noop */ }
            return null;
          }
          chunks.push(chunk);
        }
        var merged = new Uint8Array(total);
        var offset = 0;
        for (var i = 0; i < chunks.length; i += 1) {
          merged.set(chunks[i], offset);
          offset += chunks[i].byteLength;
        }
        return merged;
      }
      if (typeof response.arrayBuffer === 'function') {
        var buffer = await response.arrayBuffer();
        if (!buffer || buffer.byteLength > maxBytes) return null;
        return new Uint8Array(buffer);
      }
      if (typeof response.text === 'function') {
        var text = await response.text();
        var bytes = new TextEncoder().encode(text);
        if (bytes.length > maxBytes) return null;
        return bytes;
      }
      return null;
    } catch (_error) {
      return null;
    }
  }

  return {
    MAX_YOUDAO_ENTRIES: MAX_YOUDAO_ENTRIES,
    MAX_YOUDAO_RESPONSE_BYTES: MAX_YOUDAO_RESPONSE_BYTES,
    MAX_YOUDAO_SPEECH_CHARS: MAX_YOUDAO_SPEECH_CHARS,
    MAX_YOUDAO_SPEECH_BYTES: MAX_YOUDAO_SPEECH_BYTES,
    YOUDAO_WORD_API: YOUDAO_WORD_API,
    YOUDAO_VOICE_API: YOUDAO_VOICE_API,
    YOUDAO_SUGGEST_API: YOUDAO_SUGGEST_API,
    YOUDAO_DICTS: YOUDAO_DICTS,
    YOUDAO_JA_DICTS: YOUDAO_JA_DICTS,
    youdaoWordUrl: youdaoWordUrl,
    youdaoJaWordUrl: youdaoJaWordUrl,
    youdaoJaSuggestUrl: youdaoJaSuggestUrl,
    youdaoVoiceUrl: youdaoVoiceUrl,
    looksLikeMp3: looksLikeMp3,
    stringList: stringList,
    parseDictionaryMeaningLine: parseDictionaryMeaningLine,
    splitDictionaryMeanings: splitDictionaryMeanings,
    dictionaryPlainText: dictionaryPlainText,
    formatIpa: formatIpa,
    parseYoudaoEntry: parseYoudaoEntry,
    parseYoudaoJaEntry: parseYoudaoJaEntry,
    parseYoudaoSuggestEntry: parseYoudaoSuggestEntry,
    readResponseBytesLimited: readResponseBytesLimited
  };
});
