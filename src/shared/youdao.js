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
  var YOUDAO_DICTS =
    '{"count":99,"dicts":[["ec","expand_ec","blng_sents_part","simple","web_trans"]]}';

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

  /** Youdao's US recording (`type=2`); its UK recording is `type=1`. */
  function youdaoVoiceUrl(text) {
    var url = new URL(YOUDAO_VOICE_API);
    url.searchParams.set('audio', String(text == null ? '' : text).trim());
    url.searchParams.set('type', '2');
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
    YOUDAO_DICTS: YOUDAO_DICTS,
    youdaoWordUrl: youdaoWordUrl,
    youdaoVoiceUrl: youdaoVoiceUrl,
    looksLikeMp3: looksLikeMp3,
    stringList: stringList,
    parseDictionaryMeaningLine: parseDictionaryMeaningLine,
    splitDictionaryMeanings: splitDictionaryMeanings,
    dictionaryPlainText: dictionaryPlainText,
    formatIpa: formatIpa,
    parseYoudaoEntry: parseYoudaoEntry,
    readResponseBytesLimited: readResponseBytesLimited
  };
});
