/*
 * LinguaTap's Manifest V3 service worker.
 *
 * It does three things:
 *   1. Looks up words in Youdao for the content script (no page request needed, host permission only).
 *   2. Owns the vocabulary book in chrome.storage.local and serialises writes.
 *   3. Plays Youdao's recorded pronunciation through the offscreen document, and keeps the
 *      toolbar badge in step with Learn mode.
 */
importScripts(
  '/src/shared/ja-lang.js',
  '/src/shared/text-tools.js',
  '/src/shared/youdao.js',
  '/src/shared/ja-dictionary.js',
  '/src/shared/host-access.js',
  '/src/shared/lookup-service.js',
  '/src/shared/vocabulary-data.js',
  '/src/shared/settings-store.js'
);

const LT = self.LinguaTap;
const JA = LT.JA || null;

const MAX_LOOKUP_CHARS = LT.MAX_LOOKUP_CHARS;
const MAX_LOOKUP_WORDS = LT.MAX_LOOKUP_WORDS;
const STORAGE_KEYS = LT.STORAGE_KEYS;
const cleanLookupText = LT.cleanLookupText;
const cleanSpeechText = LT.cleanSpeechText;
const normalizeEntry = LT.normalizeEntry;
const normalizeEntries = LT.normalizeEntries;
const MAX_SAVED_ENTRIES = LT.MAX_SAVED_ENTRIES;
const loadSettings = LT.loadSettings;
const youdaoVoiceUrl = LT.youdaoVoiceUrl;
const hasYoudaoHostAccess =
  typeof LT.hasYoudaoHostAccess === 'function'
    ? LT.hasYoudaoHostAccess
    : () => Promise.resolve(true);

const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
const lookupRepository = new LT.LookupRepository(new LT.YoudaoDictionary());

// ---- Vocabulary book ------------------------------------------------------

let vocabularyQueue = Promise.resolve();

/** Runs storage read-modify-write tasks one after another so parallel saves cannot be lost. */
function withVocabularyLock(task) {
  const run = vocabularyQueue.then(task, task);
  vocabularyQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function readVocabulary() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.VOCABULARY);
  return normalizeEntries(data ? data[STORAGE_KEYS.VOCABULARY] : undefined);
}

async function writeVocabulary(list) {
  const payload = {};
  payload[STORAGE_KEYS.VOCABULARY] = list;
  await chrome.storage.local.set(payload);
}

async function saveEntry(input) {
  return withVocabularyLock(async () => {
    const entry = normalizeEntry(input);
    if (!entry) throw new Error('invalid vocabulary entry');
    const list = await readVocabulary();
    const existing = list.find((item) => item.id === entry.id);
    const savedAt = existing
      ? existing.savedAt
      : entry.savedAt > 0
        ? entry.savedAt
        : Date.now();
    const saved = Object.assign({}, entry, { savedAt: savedAt });
    const next = [saved, ...list.filter((item) => item.id !== saved.id)].slice(
      0,
      MAX_SAVED_ENTRIES
    );
    await writeVocabulary(next);
    return { entry: saved, list: next };
  });
}

async function deleteEntry(id) {
  return withVocabularyLock(async () => {
    const cleanId = typeof id === 'string' ? id.trim() : '';
    const list = await readVocabulary();
    if (!cleanId) return list;
    const next = list.filter((item) => item.id !== cleanId);
    if (next.length !== list.length) await writeVocabulary(next);
    return next;
  });
}

// ---- Dictionary lookup ----------------------------------------------------

async function performLookup(rawWord, rawLang) {
  const lang = rawLang === 'ja' ? 'ja' : 'en';
  const word = cleanLookupText(typeof rawWord === 'string' ? rawWord : '');
  if (!word) return { entry: null, problem: 'NOT_FOUND' };
  if (lang === 'ja') {
    if (!JA || !JA.hasJapaneseChar(word)) return { entry: null, problem: 'NOT_FOUND' };
    if (word.length > MAX_LOOKUP_CHARS || JA.countWords(word) > MAX_LOOKUP_WORDS) {
      return { entry: null, problem: 'NOT_FOUND' };
    }
  } else {
    if (!/\p{L}/u.test(word)) return { entry: null, problem: 'NOT_FOUND' };
    if (word.length > MAX_LOOKUP_CHARS || word.split(/\s+/).length > MAX_LOOKUP_WORDS) {
      return { entry: null, problem: 'NOT_FOUND' };
    }
  }
  // "Site access: On click" withholds the host permission, so fetch would fail as CORS.
  if (!(await hasYoudaoHostAccess())) return { entry: null, problem: 'PERMISSION' };
  const outcome = await lookupRepository.lookup(word, lang);
  let problem = outcome.problem || null;
  if (problem && typeof navigator !== 'undefined' && navigator.onLine === false) {
    problem = 'OFFLINE';
  }
  return { entry: outcome.entry || null, problem: problem };
}

// ---- Pronunciation through the offscreen audio document -------------------

let creatingOffscreen = null;

async function hasOffscreenDocument() {
  try {
    if (!chrome.runtime || typeof chrome.runtime.getContexts !== 'function') return false;
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
    });
    return contexts.length > 0;
  } catch (_error) {
    return false;
  }
}

async function ensureOffscreenDocument() {
  if (!chrome.offscreen || typeof chrome.offscreen.createDocument !== 'function') return false;
  try {
    if (await hasOffscreenDocument()) return true;
    if (!creatingOffscreen) {
      creatingOffscreen = chrome.offscreen
        .createDocument({
          url: OFFSCREEN_PATH,
          reasons: ['AUDIO_PLAYBACK'],
          justification: 'Play dictionary pronunciation audio for looked-up words and examples.'
        })
        .catch((error) => {
          // If the document already exists on an older Chrome, that is fine.
          if (String((error && error.message) || '').includes('single offscreen')) return;
          throw error;
        })
        .finally(() => {
          creatingOffscreen = null;
        });
    }
    await creatingOffscreen;
    return true;
  } catch (_error) {
    return false;
  }
}

async function playPronunciation(rawText, rawLang) {
  const text = cleanSpeechText(rawText);
  if (!text) return { ok: false };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false };
  // Without the host permission the offscreen fetch is a CORS failure; let speaker.js fall
  // back to speechSynthesis instead of logging a network error.
  if (!(await hasYoudaoHostAccess())) return { ok: false, reason: 'PERMISSION' };
  const ready = await ensureOffscreenDocument();
  if (!ready) return { ok: false };
  try {
    const response = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'PLAY_AUDIO',
      url: youdaoVoiceUrl(text, rawLang === 'ja' ? 'ja' : 'en').toString()
    });
    return { ok: Boolean(response && response.ok) };
  } catch (_error) {
    return { ok: false };
  }
}

async function stopPronunciation() {
  try {
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'STOP_AUDIO' });
  } catch (_error) {
    // No offscreen document is running, so nothing is playing.
  }
}

// ---- Messages -------------------------------------------------------------

function openVocabulary() {
  try {
    const created = chrome.tabs.create({
      url: chrome.runtime.getURL('src/vocabulary/vocabulary.html')
    });
    if (created && typeof created.catch === 'function') created.catch(() => {});
  } catch (_error) {
    // Nothing else to do if Chrome refuses to open a tab.
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object' || message.target === 'offscreen') return false;

  switch (message.type) {
    case 'LINGUATAP_LOOKUP':
      performLookup(message.word, message.lang)
        .then(sendResponse)
        .catch(() => sendResponse({ entry: null, problem: 'NETWORK' }));
      return true;

    case 'LINGUATAP_SPEAK':
      playPronunciation(message.text, message.lang)
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false }));
      return true;

    case 'LINGUATAP_STOP_SPEAK':
      stopPronunciation()
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: true }));
      return true;

    case 'LINGUATAP_SAVE_ENTRY':
      saveEntry(message.entry)
        .then(({ entry, list }) => sendResponse({ ok: true, entry: entry, list: list }))
        .catch(() => sendResponse({ ok: false }));
      return true;

    case 'LINGUATAP_DELETE_ENTRY':
      deleteEntry(message.id)
        .then((list) => sendResponse({ ok: true, list: list }))
        .catch(() => sendResponse({ ok: false }));
      return true;

    case 'LINGUATAP_OPEN_VOCABULARY':
      openVocabulary();
      sendResponse({ ok: true });
      return false;

    default:
      return false;
  }
});

// ---- Toolbar badge / title ------------------------------------------------

async function updateActionState() {
  let on = true;
  let access = true;
  try {
    const settings = await loadSettings();
    on = settings.learnMode;
  } catch (_error) {
    on = true;
  }
  try {
    access = await hasYoudaoHostAccess();
  } catch (_error) {
    access = true;
  }
  const badge = !on ? '' : access ? 'ON' : '!';
  try {
    await chrome.action.setBadgeText({ text: badge });
    await chrome.action.setBadgeBackgroundColor({ color: access ? '#0F6D6A' : '#B3261E' });
    if (typeof chrome.action.setBadgeTextColor === 'function') {
      await chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
    }
    await chrome.action.setTitle({
      title: !on
        ? 'LinguaTap — Learn mode off'
        : access
          ? 'LinguaTap — Learn mode on'
          : 'LinguaTap — Dictionary access blocked'
    });
  } catch (_error) {
    // The action API is unavailable only during shutdown.
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  updateActionState();
  if (details && details.reason === 'install') {
    // Mirror LinguaTap's bundled home page: open the sample page once so the first click is easy.
    try {
      const created = chrome.tabs.create({
        url: chrome.runtime.getURL('src/demo/demo.html')
      });
      if (created && typeof created.catch === 'function') created.catch(() => {});
    } catch (_error) {
      // Ignore; the popup offers the same sample page.
    }
  }
});

chrome.runtime.onStartup.addListener(() => {
  updateActionState();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes && changes[STORAGE_KEYS.SETTINGS]) {
    updateActionState();
  }
});

if (chrome.permissions && chrome.permissions.onAdded) {
  chrome.permissions.onAdded.addListener(() => updateActionState());
}
if (chrome.permissions && chrome.permissions.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => updateActionState());
}

updateActionState();
