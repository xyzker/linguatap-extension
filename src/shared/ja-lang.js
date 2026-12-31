/*
 * Japanese helpers shared by the content script (clicking words, snapping selections,
 * finding saved words) and the service worker (dictionary lookups).
 *
 * Ported from youtube-language-reactor's src/shared/ja-lang.js: word boundaries come from
 * Intl.Segmenter('ja'), conjugated kana tails are re-joined so 食べました stays one word, and
 * common conjugations are de-inflected back to a dictionary form (食べました -> 食べる).
 *
 * Loaded as a classic script in the browser (attaching to globalThis.LinguaTap.JA) and as a
 * CommonJS module in the Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LinguaTap = Object.assign(root.LinguaTap || {}, { JA: factory() });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const KANJI_RE = /[\u3005\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
  const KANJI_GLOBAL_RE = /[\u3005\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g;
  const HIRA_RE = /[\u3040-\u309F]/;
  const KATA_RE = /[\u30A0-\u30FF\u31F0-\u31FF]/;
  const KANA_RE = /[\u3040-\u30FF]/;
  const JA_CHAR_RE = /[\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
  const JA_CHAR_GLOBAL_RE = /[\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g;

  // Katakana -> hiragana so dictionary forms match regardless of script.
  function toHiragana(text) {
    return String(text || '').replace(/[\u30A1-\u30F6]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60)
    );
  }

  // ==================== Romaji ====================
  // Hepburn-style kana -> romaji for showing beside the Japanese reading on the card
  // and in the vocabulary book. Long vowels are written as repeated vowels (コーヒー ->
  // koohii), which matches how Japanese learners usually read romaji.
  const KANA_ROMAJI = {
    あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
    か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
    が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
    さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
    ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
    た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
    だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
    な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
    は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
    ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
    ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
    ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
    や: 'ya', ゆ: 'yu', よ: 'yo',
    ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
    わ: 'wa', ゐ: 'wi', ゑ: 'we', を: 'o', ん: 'n', ゔ: 'vu',
    ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
    ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ゎ: 'wa', ゕ: 'ka', ゖ: 'ke'
  };

  const KANA_COMBO_ROMAJI = {
    きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo',
    しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
    ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
    にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
    ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
    みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
    りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
    ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
    じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
    ぢゃ: 'ja', ぢゅ: 'ju', ぢょ: 'jo',
    びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
    ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
    ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', ふゅ: 'fyu',
    うぃ: 'wi', うぇ: 'we', うぉ: 'wo',
    ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo',
    てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du',
    しぇ: 'she', じぇ: 'je', ちぇ: 'che',
    つぁ: 'tsa', つぃ: 'tsi', つぇ: 'tse', つぉ: 'tso',
    くぁ: 'kwa', くぃ: 'kwi', くぇ: 'kwe', くぉ: 'kwo',
    ぐぁ: 'gwa', ぐぃ: 'gwi', ぐぇ: 'gwe', ぐぉ: 'gwo'
  };

  function romajiTokenAt(source, index) {
    if (index < 0 || index >= source.length) return null;
    if (index + 1 < source.length) {
      const pair = source.slice(index, index + 2);
      const combo = KANA_COMBO_ROMAJI[pair];
      if (combo) return { romaji: combo, length: 2 };
    }
    const single = KANA_ROMAJI[source[index]];
    return single ? { romaji: single, length: 1 } : null;
  }

  /**
   * Converts a kana reading (hiragana or katakana) to lowercase Hepburn romaji.
   * たべる -> taberu, コーヒー -> koohii, がっこう -> gakkou, まっちゃ -> matcha.
   * Non-kana characters (kanji, punctuation) are skipped.
   */
  function kanaToRomaji(text) {
    const source = toHiragana(String(text == null ? '' : text).normalize('NFKC'));
    if (!source) return '';
    let out = '';
    for (let i = 0; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === 'っ') {
        const next = romajiTokenAt(source, i + 1);
        if (next) {
          const r = next.romaji;
          if (r.indexOf('ch') === 0) out += 't';
          else if (/^[bcdfghjklmnpqrstvwxyz]/.test(r)) out += r[0];
        }
        continue;
      }
      if (ch === 'ん') {
        const next = romajiTokenAt(source, i + 1);
        out += next && /^[aeiouy]/.test(next.romaji) ? "n'" : 'n';
        continue;
      }
      if (ch === 'ー') {
        const vowel = out.match(/[aeiou](?=[^aeiou]*$)/);
        if (vowel) out += vowel[0];
        continue;
      }
      const token = romajiTokenAt(source, i);
      if (token) {
        out += token.romaji;
        i += token.length - 1;
        continue;
      }
      if (/[A-Za-z0-9]/.test(ch)) out += ch.toLowerCase();
      else if (/\s/.test(ch)) out += ' ';
    }
    return out;
  }

  function hasKanji(text) {
    return KANJI_RE.test(String(text || ''));
  }

  function hasKana(text) {
    return KANA_RE.test(String(text || ''));
  }

  function hasJapaneseChar(text) {
    return JA_CHAR_RE.test(String(text || ''));
  }

  function isKanaOnly(text) {
    const s = String(text || '');
    if (!s) return false;
    for (const ch of s) {
      if (!HIRA_RE.test(ch) && !KATA_RE.test(ch) && ch !== 'ー') return false;
    }
    return true;
  }

  function isHiraganaOnly(text) {
    const s = String(text || '');
    if (!s) return false;
    for (const ch of s) {
      if (!HIRA_RE.test(ch)) return false;
    }
    return true;
  }

  function countJaChars(text) {
    return (String(text || '').match(JA_CHAR_GLOBAL_RE) || []).length;
  }

  function isJapaneseText(text) {
    const s = String(text || '').trim();
    if (!s) return false;
    const kana = (s.match(KANA_RE) || []).length;
    if (kana > 0) return true;
    const ja = countJaChars(s.replace(/\s+/g, ''));
    const total = s.replace(/\s+/g, '').length || 1;
    return ja / total > 0.5;
  }

  function countKanji(text) {
    return (String(text || '').match(KANJI_GLOBAL_RE) || []).length;
  }

  // ==================== Segmentation ====================
  let wordSegmenter = null;
  let segmenterChecked = false;

  function getWordSegmenter() {
    if (segmenterChecked) return wordSegmenter;
    segmenterChecked = true;
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
        wordSegmenter = new Intl.Segmenter('ja', { granularity: 'word' });
      }
    } catch (_err) {
      wordSegmenter = null;
    }
    return wordSegmenter;
  }

  function classifyChar(ch) {
    if (KANJI_RE.test(ch)) return 'kanji';
    if (HIRA_RE.test(ch)) return 'hira';
    if (KATA_RE.test(ch) || ch === 'ー' || ch === '・') return 'kata';
    if (/[0-9]/.test(ch)) return 'num';
    if (/[A-Za-z]/.test(ch)) return 'latin';
    return 'other';
  }

  // Fallback tokenizer used when Intl.Segmenter is unavailable: runs of one
  // character class become candidate words.
  function scanSegments(text) {
    const out = [];
    let run = '';
    let runKind = '';
    let runStart = 0;
    let offset = 0;
    const flush = (end) => {
      if (!run) return;
      const word = runKind === 'kanji' || runKind === 'hira' || runKind === 'kata' ||
        runKind === 'latin' || runKind === 'num' || runKind === 'kata2';
      out.push({ text: run, word, start: runStart, end });
      run = '';
      runKind = '';
    };
    for (const ch of String(text || '')) {
      const kind = classifyChar(ch);
      if (kind === 'other') {
        flush(offset);
        out.push({ text: ch, word: false, start: offset, end: offset + ch.length });
        offset += ch.length;
        continue;
      }
      if (run && kind !== runKind) flush(offset);
      if (!run) runStart = offset;
      runKind = kind;
      run += ch;
      offset += ch.length;
    }
    flush(offset);
    return out;
  }

  function rawSegments(text) {
    const str = String(text || '');
    if (!str) return [];
    const seg = getWordSegmenter();
    if (!seg) return scanSegments(str);
    const out = [];
    let offset = 0;
    try {
      for (const part of seg.segment(str)) {
        const piece = part.segment;
        if (!piece) continue;
        out.push({
          text: piece,
          word: Boolean(part.isWordLike),
          start: offset,
          end: offset + piece.length
        });
        offset += piece.length;
      }
    } catch (_err) {
      return scanSegments(str);
    }
    return out.length > 0 ? out : scanSegments(str);
  }

  // ICU cannot inflect, so it happily cuts a conjugated verb into pieces such as
  // 食|べ|ま|した. Re-join the kana tail whenever the joined form can be
  // de-inflected to a dictionary form.
  const ABSORB_MAX_CHARS = 8;
  const ABSORB_MAX_PARTS = 6;
  const TRAILING_PARTICLES = new Set([
    'は', 'が', 'を', 'に', 'で', 'と', 'へ', 'も', 'の', 'や', 'か', 'ね', 'よ',
    'わ', 'ぞ', 'ぜ', 'さ', 'な', 'し', 'ばかり', 'から', 'まで'
  ]);

  function canAbsorbTail(baseText, tail) {
    const s = String(baseText || '');
    if (!s) return false;
    const last = s.slice(-1);
    if (isKanaOnly(last)) return true;
    // A kanji-only stem is a verb/adjective stem when the word is a single kanji
    // (食, 見, 着). Multi-kanji nouns (学校, 一生懸命) are never verb stems, but an
    // adjective ending (面白|かった) may still follow them.
    if (KANJI_RE.test(last)) {
      if (countKanji(s) <= 1) return true;
      return /^[かくけこ]/.test(String(tail || ''));
    }
    return false;
  }

  /**
   * Splits [text] into segments with character offsets:
   *   [{ text, word, start, end }]
   * where [start, end) indexes into [text].
   */
  function segmentWords(text) {
    const str = String(text || '');
    const segs = rawSegments(str);
    const out = [];
    let i = 0;
    while (i < segs.length) {
      const seg = segs[i];
      if (!seg.word) {
        out.push({ text: seg.text, word: false, start: seg.start, end: seg.end });
        i += 1;
        continue;
      }

      let bestEnd = i;
      let merged = seg.text;
      let acc = '';
      {
        for (let j = i + 1; j < segs.length; j += 1) {
          const next = segs[j];
          if (!next.word || !isHiraganaOnly(next.text)) break;
          acc += next.text;
          if (acc.length > ABSORB_MAX_CHARS || j - i > ABSORB_MAX_PARTS) break;
          if (!canAbsorbTail(seg.text, acc)) break;
          const candidate = seg.text + acc;
          // 学校で / 私で / 学生でした: a noun must not swallow the particle or
          // copula that follows it. Keep looking for a longer, valid ending.
          if (TRAILING_PARTICLES.has(candidate.slice(-1))) continue;
          if (/^(です|でした|でしょう|だ|だった)$/.test(acc)) continue;
          if (deinflect(candidate).length > 0) {
            bestEnd = j;
            merged = candidate;
          }
        }
      }

      out.push({
        text: merged,
        word: true,
        start: seg.start,
        end: segs[bestEnd].end
      });
      i = bestEnd + 1;
    }
    return out;
  }

  function splitWords(text) {
    return segmentWords(text)
      .filter((seg) => seg.word)
      .map((seg) => normalizeWord(seg.text))
      .filter(Boolean);
  }

  function countWords(text) {
    return segmentWords(text).filter((seg) => seg.word).length;
  }

  /**
   * Expands a [start, end) slice to whole word boundaries using the same segments as
   * segmentWords, so a drag selection that starts or ends inside a Japanese word snaps out
   * to the whole word.
   */
  function expandWordBoundaries(text, start, end) {
    const source = String(text == null ? '' : text);
    const length = source.length;
    let from = start == null ? 0 : Math.max(0, Math.min(length, start));
    let to = end == null ? from : Math.max(0, Math.min(length, end));
    if (to < from) {
      const swap = from;
      from = to;
      to = swap;
    }
    const spans = segmentWords(source).filter((seg) => seg.word);
    if (!spans.length) return { start: from, end: to };

    for (const span of spans) {
      if (from > span.start && from < span.end) {
        from = span.start;
        break;
      }
    }
    for (let i = spans.length - 1; i >= 0; i -= 1) {
      const span = spans[i];
      if (to > span.start && to < span.end) {
        to = span.end;
        break;
      }
    }
    return { start: from, end: to };
  }

  // ==================== De-inflection ====================
  const U_ROW = {
    あ: 'う', か: 'く', さ: 'す', た: 'つ', な: 'ぬ', は: 'ふ', ま: 'む', や: 'ゆ',
    ら: 'る', わ: 'う', が: 'ぐ', ざ: 'ず', だ: 'づ', ば: 'ぶ', ぱ: 'ぷ',
    い: 'う', き: 'く', し: 'す', ち: 'つ', に: 'ぬ', ひ: 'ふ', み: 'む', り: 'る',
    ぎ: 'ぐ', じ: 'ず', ぢ: 'づ', び: 'ぶ', ぴ: 'ぷ',
    え: 'う', け: 'く', せ: 'す', て: 'つ', ね: 'ぬ', へ: 'ふ', め: 'む', れ: 'る',
    げ: 'ぐ', ぜ: 'ず', で: 'づ', べ: 'ぶ', ぺ: 'ぷ',
    お: 'う', こ: 'く', そ: 'す', と: 'つ', の: 'ぬ', ほ: 'ふ', も: 'む', よ: 'ゆ',
    ろ: 'る', ご: 'ぐ', ぞ: 'ず', ど: 'づ', ぼ: 'ぶ', ぽ: 'ぷ'
  };
  const I_ROW = new Set('いきしちにひみりぎじびぴ');
  const E_ROW = new Set('えけせてねへめれげぜでべぺ');

  // Suffixes that leave a stem behind: strip it, then resolve the stem.
  const STEM_RULES = [
    'ませんでしたら', 'ませんでした', 'ませんでしょう', 'ましょう', 'まして', 'ません', 'ました', 'ます',
    'たくなかった', 'たかったら', 'たかった', 'たくない', 'たがる', 'たい',
    'ていました', 'ていません', 'ています', 'ている', 'ていて', 'てい',
    'ておきます', 'ておいた', 'ておく',
    'てしまった', 'てしまいます', 'てしまう',
    'てください', 'てみました', 'てみます', 'てみた', 'てみる', 'てある', 'てほしい',
    'でいました', 'でいます', 'でいる', 'でいた', 'でいて',
    'させられました', 'させられた', 'させられます', 'させられる', 'させます', 'させた', 'させる', 'させて',
    'られました', 'られた', 'られます', 'られる', 'れました', 'れた', 'れます', 'れて', 'れる', 'られ',
    'すぎます', 'すぎた', 'すぎる',
    'ちゃった', 'じゃった', 'ちゃいます', 'ちゃって', 'ちゃう', 'じゃう',
    'なければ', 'なきゃ', 'なくて', 'なかった', 'なく', 'ない',
    'ながら', 'たり', 'だり', 'つつ', 'たら', 'なら',
    'て', 'た'
  ];

  // Suffixes that already produce a dictionary form on their own.
  const DICT_RULES = [
    ['かった', 'い'],
    ['くなかった', 'い'],
    ['くない', 'い'],
    ['ければ', 'い'],
    // 〜ている forms of く / ぐ verbs keep an い that would otherwise be read as
    // an u-row stem (書い -> 書う), so map the whole ending.
    ['いでいます', 'ぐ'],
    ['いでいました', 'ぐ'],
    ['いています', 'く'],
    ['いていました', 'く'],
    // 行く is irregular in the te/ta form (行って / 行った).
    ['行っています', '行く'],
    ['行っている', '行く'],
    ['行って', '行く'],
    ['行った', '行く'],
    ['いた', 'く'],
    ['いて', 'く'],
    ['いだ', 'ぐ'],
    ['いで', 'ぐ'],
    ['した', 'す'],
    ['して', 'す'],
    ['った', 'う'],
    ['って', 'う'],
    ['った', 'つ'],
    ['って', 'つ'],
    ['った', 'る'],
    ['って', 'る'],
    ['んだ', 'む'],
    ['んで', 'む'],
    ['んだ', 'ぶ'],
    ['んで', 'ぶ'],
    ['んだ', 'ぬ'],
    ['んで', 'ぬ']
  ];

  const deinflectCache = new Map();

  // Longest suffix first: the most specific ending wins (ました before た), and a
  // direct dictionary-form rule beats a stem rule of the same length.
  const RULES = [];
  for (const [suffix, replacement] of DICT_RULES) {
    RULES.push({ suffix, replacement, stem: false });
  }
  for (const suffix of STEM_RULES) {
    RULES.push({ suffix, replacement: '', stem: true });
  }
  RULES.sort((a, b) => b.suffix.length - a.suffix.length || Number(a.stem) - Number(b.stem));

  function isPlausibleStem(stem) {
    if (!stem) return false;
    const last = stem.slice(-1);
    if (isKanaOnly(last)) return true;
    if (KANJI_RE.test(last)) return countKanji(stem) <= 1;
    return false;
  }

  function stemCandidates(stem) {
    const out = [];
    if (!isPlausibleStem(stem)) return out;
    const last = stem.slice(-1);
    const push = (value) => {
      if (value && !out.includes(value)) out.push(value);
    };

    if (last === 'し') push(`${stem}する`);
    if (stem === 'さ' || stem === 'し') push('する');
    if (stem === 'こ' || stem === 'き') push('くる');
    if (stem === 'こ' || stem === '来') push('来る');
    // て/た forms replace the dictionary-form kana: 使って -> 使う (drop っ),
    // 読んで -> 読む (drop ん).
    if (last === 'っ' && stem.length > 1) {
      const base = stem.slice(0, -1);
      push(`${base}う`);
      push(`${base}つ`);
      push(`${base}る`);
    }
    if (last === 'ん' && stem.length > 1) {
      const base = stem.slice(0, -1);
      push(`${base}む`);
      push(`${base}ぶ`);
      push(`${base}ぬ`);
    }

    if (E_ROW.has(last)) {
      push(`${stem}る`);
      if (U_ROW[last]) push(stem.slice(0, -1) + U_ROW[last]);
    } else if (I_ROW.has(last)) {
      if (U_ROW[last]) push(stem.slice(0, -1) + U_ROW[last]);
      push(`${stem}る`);
      // 書いて / 泳いで / 買って stems also end in い for く / ぐ verbs.
      if (last === 'い' && stem.length > 1) {
        const base = stem.slice(0, -1);
        push(`${base}く`);
        push(`${base}ぐ`);
      }
    } else if (U_ROW[last]) {
      push(stem.slice(0, -1) + U_ROW[last]);
    } else if (KANJI_RE.test(last) && countKanji(stem) <= 1) {
      push(`${stem}る`);
    }
    return out;
  }

  function deinflect(word, out = [], depth = 0) {
    const key = depth === 0 ? String(word || '') : '';
    if (depth === 0 && deinflectCache.has(key)) return deinflectCache.get(key);
    if (!word || depth > 3) return out;
    const push = (value) => {
      if (value && value !== word && !out.includes(value)) out.push(value);
    };

    for (const rule of RULES) {
      if (!word.endsWith(rule.suffix)) continue;
      const stem = word.slice(0, -rule.suffix.length) + rule.replacement;
      if (rule.stem) {
        for (const candidate of stemCandidates(stem)) push(candidate);
        // Stacked endings: 食べさせられた -> 食べさせられ -> 食べ
        deinflect(stem, out, depth + 1);
      } else {
        push(stem);
      }
    }

    if (depth === 0) {
      if (deinflectCache.size > 4000) deinflectCache.clear();
      deinflectCache.set(key, out);
    }
    return out;
  }

  // ==================== Lookup text normalization ====================
  const EDGE_PUNCT_RE = /^[\s、。，．,.!?！？「」『』（）()\[\]【】〈〉《》「」…‥・:：;；"'“”‘’~〜\-—–_/\\]+|[\s、。，．,.!?！？「」『』（）()\[\]【】〈〉《》「」…‥・:：;；"'“”‘’~〜\-—–_/\\]+$/gu;

  function normalizeWord(raw) {
    const s = String(raw || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    return s.replace(EDGE_PUNCT_RE, '').trim();
  }

  function normalizePhrase(raw) {
    const s = String(raw || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    return s.replace(EDGE_PUNCT_RE, '').trim();
  }

  // ==================== Kana function words ====================
  // Particles and auxiliary verbs are written in kana only, so a dictionary
  // lookup for them returns unrelated homographs (は -> 刃, と -> 戸, した -> 下).
  // They are also the most common tokens in Japanese subtitles, so they get a
  // built-in grammatical gloss that is shown before any online lookup.
  const GLOSSARY = {
    は: { pos: '助词', meanings: ['提示主题（读作 wa）'] },
    が: { pos: '助词', meanings: ['提示主语'] },
    を: { pos: '助词', meanings: ['提示宾语'] },
    に: { pos: '助词', meanings: ['时间、地点、方向、对象'] },
    で: { pos: '助词', meanings: ['地点、手段、原因、材料'] },
    と: { pos: '助词', meanings: ['和，与；引用'] },
    も: { pos: '助词', meanings: ['也，都'] },
    の: { pos: '助词', meanings: ['的；所属；名词化'] },
    や: { pos: '助词', meanings: ['和……等（列举）'] },
    か: { pos: '助词', meanings: ['疑问；或者'] },
    ね: { pos: '助词', meanings: ['吧（确认、共感）'] },
    よ: { pos: '助词', meanings: ['哟（提醒对方）'] },
    へ: { pos: '助词', meanings: ['往，向'] },
    から: { pos: '助词', meanings: ['从；因为'] },
    まで: { pos: '助词', meanings: ['到……为止'] },
    より: { pos: '助词', meanings: ['比；从'] },
    だけ: { pos: '助词', meanings: ['只，仅仅'] },
    しか: { pos: '助词', meanings: ['只（后接否定）'] },
    など: { pos: '助词', meanings: ['等等'] },
    ので: { pos: '接续', meanings: ['因为（客观原因）'] },
    のに: { pos: '接续', meanings: ['却；为了'] },
    けど: { pos: '接续', meanings: ['虽然（口语转折）'] },
    けれど: { pos: '接续', meanings: ['虽然（转折）'] },
    ながら: { pos: '接续', meanings: ['一边……一边……'] },
    たり: { pos: '接续', meanings: ['……啦……啦（列举）'] },
    だり: { pos: '接续', meanings: ['……啦……啦（列举）'] },
    って: { pos: '助词', meanings: ['（口语）引用；说起'] },
    ば: { pos: '助词', meanings: ['如果（假定形）'] },
    な: { pos: '助词', meanings: ['不要（禁止）；感叹语气'] },
    し: { pos: '接续', meanings: ['又……又……（并列理由）'] },
    わ: { pos: '助词', meanings: ['（女性语气）'] },
    ぞ: { pos: '助词', meanings: ['（强调语气）'] },
    ぜ: { pos: '助词', meanings: ['（强调语气，男性）'] },
    さ: { pos: '助词', meanings: ['（语气词）'] },
    でも: { pos: '接续', meanings: ['但是；即使'] },
    そして: { pos: '接续', meanings: ['然后，而且'] },
    だ: { pos: '助动词', meanings: ['是（断定）'] },
    です: { pos: '助动词', meanings: ['是（礼貌断定）'] },
    だった: { pos: '助动词', meanings: ['是（过去断定）'] },
    でした: { pos: '助动词', meanings: ['是（过去礼貌断定）'] },
    だろう: { pos: '助动词', meanings: ['大概……吧'] },
    でしょう: { pos: '助动词', meanings: ['大概……吧（礼貌）'] },
    ます: { pos: '助动词', meanings: ['礼貌体助动词（です・ます体）'] },
    ました: { pos: '助动词', meanings: ['……了（礼貌体过去）'] },
    ません: { pos: '助动词', meanings: ['不……（礼貌体否定）'] },
    ませんでした: { pos: '助动词', meanings: ['没有……（礼貌体过去否定）'] },
    する: { pos: '动词', meanings: ['做，干；使……变成'] },
    します: { pos: '动词', meanings: ['做（する的礼貌体）'] },
    した: { pos: '动词', meanings: ['做了（する的过去式）'] },
    して: { pos: '动词', meanings: ['做（する的て形）'] },
    しない: { pos: '动词', meanings: ['不做（する的否定形）'] },
    しよう: { pos: '动词', meanings: ['做吧（する的意志形）'] },
    すれば: { pos: '动词', meanings: ['如果做（する的假定形）'] },
    ある: { pos: '动词', meanings: ['有，在（无生命）'] },
    あります: { pos: '动词', meanings: ['有（ある的礼貌体）'] },
    あった: { pos: '动词', meanings: ['有过（ある的过去式）'] },
    あって: { pos: '动词', meanings: ['有（ある的て形）'] },
    いる: { pos: '动词', meanings: ['在，有（有生命）'] },
    います: { pos: '动词', meanings: ['在（いる的礼貌体）'] },
    いた: { pos: '动词', meanings: ['在过（いる的过去式）'] },
    いて: { pos: '动词', meanings: ['在（いる的て形）'] },
    なる: { pos: '动词', meanings: ['成为，变成'] },
    なります: { pos: '动词', meanings: ['成为（なる的礼貌体）'] },
    なった: { pos: '动词', meanings: ['变成了（なる的过去式）'] },
    なって: { pos: '动词', meanings: ['变成（なる的て形）'] },
    ない: { pos: '形容词', meanings: ['没有；不（否定）'] },
    なかった: { pos: '形容词', meanings: ['没有……（过去否定）'] }
  };

  function lookupGlossary(raw) {
    const word = normalizeWord(raw);
    if (!word) return null;
    const hit = GLOSSARY[word];
    if (!hit) return null;
    return { word, pos: hit.pos, meanings: hit.meanings.slice() };
  }

  return {
    isJapaneseText,
    isKanaOnly,
    isHiraganaOnly,
    hasKanji,
    hasKana,
    hasJapaneseChar,
    countKanji,
    toHiragana,
    kanaToRomaji,
    segmentWords,
    segmentSpans: segmentWords,
    expandWordBoundaries,
    splitWords,
    countWords,
    normalizeWord,
    normalizePhrase,
    deinflect,
    stemCandidates,
    lookupGlossary
  };
});
