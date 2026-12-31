/*
 * The lookup pipeline: Youdao's fetch + in-memory cache, and the repository that turns a
 * dictionary result into the card's {entry, problem} state. The same shape as LinguaTap's
 * LookupRepository / YoudaoDictionary.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./youdao.js'), require('./ja-dictionary.js'));
  } else {
    root.LinguaTap = Object.assign(
      root.LinguaTap || {},
      factory(root.LinguaTap || {}, root.LinguaTap || {})
    );
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (youdao, jaDictionaryModule) {
  'use strict';

  var MAX_YOUDAO_ENTRIES = youdao.MAX_YOUDAO_ENTRIES || 200;
  var MAX_RESPONSE_BYTES = youdao.MAX_YOUDAO_RESPONSE_BYTES || 512 * 1024;

  function defaultFetch(url, init) {
    return fetch(url, init);
  }

  /**
   * Looks up English words and phrases in Youdao, with an in-memory LRU cache for the
   * service worker's run. Returns:
   *   { status: 'found', entry }
   *   { status: 'not_found' }
   *   { status: 'unavailable' }
   */
  class YoudaoDictionary {
    constructor(options) {
      options = options || {};
      this.client = options.fetchImpl || defaultFetch;
      this.maxEntries = options.maxEntries || MAX_YOUDAO_ENTRIES;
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

    async lookup(word) {
      var query = String(word == null ? '' : word).trim();
      if (!query) return { status: 'not_found' };
      var key = query.toLowerCase();
      if (this.cache.has(key)) {
        var hit = this.cache.get(key);
        this.cache.delete(key);
        this.cache.set(key, hit);
        return { status: 'found', entry: hit };
      }
      var result = await this.fetchEntry(query);
      if (result.status === 'found') this.remember(key, result.entry);
      return result;
    }

    async fetchEntry(query) {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller
        ? setTimeout(function () { controller.abort(); }, this.timeoutMs)
        : null;
      try {
        var requestUrl = youdao.youdaoWordUrl(query).toString();
        var response = await this.client(requestUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          redirect: 'error',
          signal: controller ? controller.signal : undefined
        });
        if (!response) return { status: 'unavailable' };
        if (response.status === 404) return { status: 'not_found' };
        if (!response.ok) return { status: 'unavailable' };
        var bytes = await youdao.readResponseBytesLimited(response, MAX_RESPONSE_BYTES);
        if (!bytes) return { status: 'unavailable' };
        var text = new TextDecoder().decode(bytes);
        var entry = youdao.parseYoudaoEntry(text);
        if (!entry) return { status: 'not_found' };
        return { status: 'found', entry: entry };
      } catch (_error) {
        return { status: 'unavailable' };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  }

  /**
   * The card's single entry point for English and Japanese; a missing entry and an
   * unreachable server stay distinct. The language comes from the lookup request
   * ('en' by default, 'ja' for Japanese).
   */
  class LookupRepository {
    constructor(dictionary, jaDictionary) {
      this.dictionary = dictionary || new YoudaoDictionary();
      this.jaDictionary =
        jaDictionary ||
        (jaDictionaryModule && typeof jaDictionaryModule.JapaneseDictionary === 'function'
          ? new jaDictionaryModule.JapaneseDictionary()
          : null);
    }

    async lookup(word, language) {
      var dictionary =
        language === 'ja' && this.jaDictionary ? this.jaDictionary : this.dictionary;
      var result = await dictionary.lookup(word);
      if (result && result.status === 'found') {
        return { entry: result.entry, problem: null };
      }
      if (result && result.status === 'unavailable') {
        return { entry: null, problem: 'NETWORK' };
      }
      return { entry: null, problem: 'NOT_FOUND' };
    }
  }

  return {
    YoudaoDictionary: YoudaoDictionary,
    LookupRepository: LookupRepository
  };
});
