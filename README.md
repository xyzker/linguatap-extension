# LinguaTap — Chrome extension

A Manifest V3 Chrome extension version of the Android app **LinguaTap**.
Read the web. Click a word. Keep it.

It turns any ordinary web page into a place to learn English or Japanese vocabulary: click a word
to see its IPA (English) or kana reading with romaji (Japanese), hear it pronounced, read Chinese meanings and
bilingual examples, and save the word (or a selected phrase) with the sentence it came from. Saved
words are underlined on every page and kept in a local vocabulary book with search, filters, detail
view and CSV export.

No build step, no dependencies, no framework. Load the folder directly in Chrome or Edge.

---

## Features

- **English and Japanese** — the popup's **Lookup language** switch offers **Auto**, **English**
  and **日本語**. Auto detects Japanese from kana, from the surrounding text or from a `lang="ja"`
  attribute, and treats Latin words as English; choose **日本語** to force Japanese for kanji-only
  pages and **English** to force English. Changes apply immediately without a page reload.
- **Japanese lookups** — words are cut with `Intl.Segmenter('ja')` and conjugated kana tails are
  re-joined (食べました is one word), then de-inflected to the dictionary form (食べました → 食べる)
  so the card shows the base form (`Base form: 食べる`), the kana reading and romaji (たべる · taberu), part of speech,
  Simplified Chinese meanings and Japanese-Chinese example sentences. Particles and
  polite/auxiliary forms (は, を, です, しました…) come from a built-in grammar glossary so they are
  not mistaken for dictionary homographs (は → 刃). Lookup order: grammar glossary → Youdao 日汉
  dictionary (`jc`) → Youdao suggest headwords (行く, 寝る, 座る…) and de-inflected candidates →
  Google `ja→zh-CN` → MyMemory. Japanese phrases (2+ words) use Google/MyMemory translation plus a
  dictionary entry when Youdao has one.
- **Learn mode** — a global switch in the toolbar popup (on by default) with an `ON` badge.
  With it on, clicking ordinary page text looks the word up. Links, buttons,
  inputs, textareas, selects, labels and `contenteditable` regions keep their normal behavior, and
  clicking blank space around text still belongs to the page. Turning Learn mode off
  makes pages behave normally; saved-word underlines stay visible.
- **Phrase lookup** — drag-select multiple words (up to 10 words / 80 characters). If the drag
  starts or ends inside a word, the selection expands to the whole word; the phrase card then
  opens automatically as one entry, without a separate **Look up** click, and closes when the
  pointer moves away. Single words stay click-triggered.
- **Word card** — anchored beside the word in a shadow-root overlay, with:
  - word, IPA (or Japanese kana reading with romaji) and a pronunciation pill (`Listen` when there is no
    IPA/reading), plus the base form for inflected Japanese words;
  - meanings grouped by part of speech (Simplified Chinese, via Youdao);
  - **From this page** — the sentence around the word, with its own speaker;
  - **Examples** — up to two bilingual examples with the looked-up word highlighted;
  - loading state, **offline / network error** messages with **Retry**, and an honest
    “No dictionary entry was found” state that still allows saving;
  - **Add to vocabulary** (bookmark-plus adds the word; a filled bookmark removes it again —
    clicking blank space, pressing `Esc`, the close button, or moving the pointer away closes the card).
  - The looked-up word gets a warm highlight while the card is open.
  - Press `R` while the card is open to add the word or phrase to the vocabulary book, or remove it
    again when it is already saved (even while the dictionary request is still loading).
- **Pronunciation** — Youdao's recorded voice (`dict.youdao.com/dictvoice`: US English, or the
  Japanese voice with `le=jap`, using the kana reading) plays through a Manifest V3 offscreen
  document, so page CSP and service-worker sleep cannot get in the way. If the recording cannot be
  fetched or played, the browser's `speechSynthesis` (en-US / ja-JP, 0.93 rate) takes over
  automatically. The word is spoken as soon as the card opens, matching LinguaTap.
- **Saved-word underlines** — every English or Japanese word and phrase in the vocabulary book
  is underlined on every page using the **CSS Custom Highlight API**, so no page node is wrapped,
  moved or restyled. Japanese words are matched on segmenter word boundaries, and saved Japanese
  phrases get one continuous underline across their words.
- **Vocabulary book** — a full extension page, opened from the popup, the saved bookmark in the
  word card, or the sample page:
  - search across word, IPA, meanings, examples, sentence, source title and URL;
  - filter **All / Words / Phrases**;
  - PC-friendly detail drawer with IPA/pronunciation (Japanese kana and romaji), meanings, the saved page sentence, examples,
    **Open source page** and **Delete** with confirmation;
  - **Export CSV** with a UTF-8 BOM, Excel-friendly quoting and the same columns as the Android app;
  - empty states and live updates across tabs.
- **Sample page** — mirrors LinguaTap's bundled home page (“The luck of reading”). It opens once
  when the extension is installed and can be reopened from the popup, so the first lookup takes one
  click. Its scripts are loaded directly so it works without special permissions.
- **Privacy** — the word or phrase you look up is sent to `dict.youdao.com`; if Youdao has no
  entry, it may also be sent to `translate.googleapis.com` and `api.mymemory.translated.net` for
  a machine translation. The vocabulary book, settings and in-memory dictionary cache stay on
  this computer (`chrome.storage.local` + memory). No analytics, accounts, sync or other hosts.

---

## What changed from the Android app

LinguaTap for Android is a complete WebView browser. On a PC, Chrome already is the browser, so
mobile-only browser chrome was deliberately left out and the learning features were adapted to the
desktop web:

| Android LinguaTap | Chrome extension |
| --- | --- |
| Built-in WebView browser, address bar, search box, tabs, tab switcher, session restore, bookmarks, full screen, zoom, download manager, file chooser, external intents, page error overlay | Left to Chrome (tabs, bookmarks, zoom, downloads, history, full screen all work as usual). |
| Tap a word / long-press and drag a phrase | Click a word / mouse-drag a phrase (partial words snap to whole words); **Esc**, clicking outside, or moving the pointer away closes the card. |
| Learn mode button in the browser top bar | Toolbar action popup switch + `ON` badge + action title. |
| Native `LookupPopup` beside the word | Shadow-DOM word card anchored beside the word on the page itself. |
| Word painted with absolutely positioned `<div>` overlays | CSS Custom Highlight API for both the looked-up word and saved-word underlines. |
| SQLite vocabulary database | `chrome.storage.local` vocabulary book (validated and bounded on every read/write). |
| Vocabulary screen replacing the browser view | Vocabulary extension page opened in a tab. |
| Android `MediaPlayer` + Android `TextToSpeech` | Offscreen document playing Youdao audio + browser `speechSynthesis` fallback. |
| Bundled `home.html` start page | Bundled sample page, opened on install / from the popup. |
| Mobile viewport meta relaxation / pinch zoom handling | Not needed on desktop Chrome. |
| Android `ConnectivityManager` offline check | Service worker `navigator.onLine` plus fetch failure handling. |
| Page-side `LinguaTap.onLookup` JavaScript bridge | Content script `chrome.runtime` messages to the service worker. |

Kept faithfully: Youdao JSON parsing (parts of speech, meanings, IPA, examples, web-translation
fallback), sentence extraction around the word or selection, text cleaning limits, vocabulary
matching and filtering rules, CSV format, error wording, and the light/dark teal-and-cream look.
Japanese mode reuses the same card, save flow and vocabulary book; its tokenizer, de-inflection,
grammar glossary and 日汉/Google lookup order are ported from the sibling
`youtube-language-reactor` project.

---

## Install (Chrome / Edge, developer mode)

1. Open `chrome://extensions/` (or `edge://extensions/`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder:
   `D:\project\linguatap-extension`
4. The sample page opens once so you can try a lookup immediately.
5. **Reload any tabs that were already open before installing or updating the extension** —
   Chrome does not inject content scripts into existing tabs retroactively.

Requires Chrome/Chromium **116 or newer** (`minimum_chrome_version` in `manifest.json`; needed for
`chrome.runtime.getContexts` and offscreen audio). No `npm install` or build step is needed.

The test suite only needs Node.js 18+ (uses the built-in `node:test` runner).

---

## Usage

- **Toolbar icon** — opens the popup: Learn mode switch, vocabulary count and **Open**, and the
  **Try it on the sample page** button. The badge reads `ON` while Learn mode is on.
- **Look up a word** — with Learn mode on, click any English word. The card loads the
  definition, speaks the word, and highlights it. Click the speaker/IPA pill to replay it.
- **Look up a phrase** — drag-select multiple words in a paragraph. A partial-word drag expands
  to whole words and the phrase card opens automatically (no extra button). Sentences and
  selections are clipped to the same limits as the Android app.
- **Save / remove** — click the bookmark-plus icon in the word card, or press `R` while the card is
  open, to add the word. When it is already in the vocabulary book the icon is a filled bookmark;
  click it or press `R` again to remove it. Saving shows “Added to vocabulary”, fills the icon and
  underlines the word on pages; removing shows “Removed from vocabulary” and clears the underline.
- **Vocabulary book** — search, switch filters, click a card for details, open the source page,
  delete with confirmation, or export the CSV. Downloads land in your browser's download folder as
  `linguatap-vocabulary.csv`.
- **Learn mode off** — click the switch in the popup (or toggle via storage); pages work normally
  again and no lookup card appears. The saved-word underlines remain.

---

## Permissions and data

| Manifest entry | Why |
| --- | --- |
| `storage` | Settings (`linguatap_settings`) and the vocabulary book (`linguatap_vocabulary`) in `chrome.storage.local`. |
| `offscreen` | A hidden extension document that plays Youdao's pronunciation audio without page CSP or service-worker lifecycle problems. |
| `host_permissions: https://dict.youdao.com/*` | Dictionary JSON (`/jsonapi`, `/suggest`) and recorded voices (`/dictvoice` for English and Japanese). |
| `host_permissions: https://translate.googleapis.com/*`, `https://api.mymemory.translated.net/*` | Fallback machine translation when the Youdao dictionary has no entry (especially Japanese words and phrases). They are only queried after Youdao fails to provide meanings. |
| `content_scripts` on `http://*/*` and `https://*/*` | Injects the Learn mode click/selection helper, the word card and saved-word underlines into ordinary web pages. Chrome shows the usual “read and change your data on websites” warning for this. |

- The vocabulary book is stored locally under `linguatap_vocabulary`; settings under
  `linguatap_settings`. Nothing is uploaded anywhere else.
- Youdao's `jsonapi` endpoint is a public, unofficial endpoint without a key. It can change or be
  rate-limited; the card then shows the network error state with Retry. This project is not
  affiliated with Youdao.
- Lookups sent to Youdao contain only the cleaned word/phrase. The page sentence is kept locally
  with the saved entry and is not sent to Youdao (matching the Android app).

---

## Project structure

```text
manifest.json                         Manifest V3 configuration
icons/                                Toolbar / extension icons (16, 32, 48, 128 px)
src/
  shared/                             UMD modules shared by the worker, content script and pages
    ja-lang.js                        Japanese segmentation, de-inflection and grammar glossary
    text-tools.js                     Lookup/sentence cleaning, id, URL helpers
    youdao.js                         Youdao URLs (English + Japanese), MP3 sniffing, JSON parsers, limited body reader
    ja-dictionary.js                  JapaneseDictionary (glossary → 日汉 jc → suggest → Google/MyMemory)
    lookup-service.js                 YoudaoDictionary (LRU cache + fetch), JapaneseDictionary and LookupRepository
    vocabulary-data.js                Entry validation, search/filter, CSV export, date formatting
    settings-store.js                 Storage keys, defaults, load/save settings
    speaker.js                        Background-audio-first speakText + speechSynthesis fallback
  background/
    service-worker.js                 Lookups, vocabulary writes, offscreen audio, badge/title, sample-page onboarding
  offscreen/
    offscreen.html, offscreen.js      Fetches and plays Youdao MP3 in a blob-backed Audio element
  content/
    content.js                        Learn-mode click/selection lookup, word card UI, underlines
    highlight.css                     ::highlight() styles for saved words and the looked-up word
  popup/
    popup.html, popup.css, popup.js   Toolbar popup: Learn mode, vocabulary count/Open, sample page
  vocabulary/
    vocabulary.html, vocabulary.css,
    vocabulary.js                     Full vocabulary book: search, filters, drawer, delete, export
  demo/
    demo.html, demo.css               Bundled sample page (manually loads the content scripts)
tests/                                Node test runner tests
package.json                          `npm test`
```

### How a lookup flows

1. `content.js` (isolated world) detects the language (forced setting or auto: kana/Latin/lang
   attribute), resolves the clicked word or selected phrase (expanded to whole words) with
   `caretAt` + `wordAt` for English or `JA.segmentSpans` + `jaWordAt` for Japanese, and extracts
   the surrounding sentence (`。！？` stop Japanese sentences).
2. It sends `{type: 'LINGUATAP_LOOKUP', word, lang}` to `service-worker.js`.
3. The service worker validates the text for that language and calls `LookupRepository.lookup`.
   English uses the Youdao `ec` fetch/parse path; Japanese uses `JapaneseDictionary` (glossary →
   日汉 `jc` → suggest/de-inflected candidates → Google/MyMemory). Responses are capped at
   512 KiB and mapped to `{entry}` / `NOT_FOUND` / `NETWORK` (or `OFFLINE` when offline).
4. While that happens, the content script shows the loading card and starts pronunciation
   (`LINGUATAP_SPEAK` with `lang` → offscreen Youdao voice → fallback `speechSynthesis` en-US or
   ja-JP).
5. Saving sends the card fields (including `language`, `lemma` and the reading as `ipa`) as
   `LINGUATAP_SAVE_ENTRY`. The service worker validates them with `normalizeEntry`, preserves the
   original `savedAt` when re-saving, prepends the entry, and writes `linguatap_vocabulary`.
   `chrome.storage.onChanged` updates underlines and any open vocabulary pages in other tabs.

---

## Development and tests

```bash
cd D:\project\linguatap-extension
npm test
```

The tests use only Node's built-in test runner and cover:

- Youdao URL construction (English and Japanese), response parsing (word/phrase/web-translation
  fallbacks, IPA, Japanese reading/meanings/examples, split `<b>` highlights, swapped example
  columns, HTML entities), MP3 detection and body-size cap;
- Japanese segmentation, conjugation re-joining, de-inflection, boundary snapping and glossary;
- Japanese dictionary pipeline (glossary, 日汉, de-inflected candidates, suggest, Google/MyMemory,
  phrase translation, offline errors, caching);
- lookup repository result mapping (English + Japanese routing), Youdao fetch/cache/error behaviour;
- text cleaning, vocabulary ids/phrases (English + Japanese), host/URL helpers, sentence field
  sanitising;
- saved-entry validation, meaning summaries, search/filter, CSV quoting/BOM/columns;
- settings defaults and storage round-trip (with a fake `chrome.storage.local`);
- manifest permissions/file references and extension-page script references.

Manual test checklist:

1. Load unpacked; the sample page opens. Click **serendipity** → card loads, speaks, shows
   meanings and two examples; moving the pointer away closes it. Click the word again, click the
   bookmark icon or press `R` → toast; click the filled bookmark or press `R` again → removed.
1b. On the sample page's Japanese section, click **食べました** (or any inflected word) → card
   shows the kana reading and romaji (たべる · taberu), `Base form: 食べる`, Chinese meanings and Japanese-Chinese examples;
   pressing `R` saves it and underlines Japanese words on pages. Switch **Lookup language** to
   日本語 in the popup to force Japanese on a kanji-only page, and back to Auto.
2. On any article, click words, drag-select from the middle of one word to the middle of
   another (the selection expands to whole words and the card opens automatically), press `Esc` /
   click outside; confirm links, inputs and buttons still work.
3. Toggle Learn mode off in the popup → clicking words does nothing; toggle back on.
4. In the vocabulary book: search, filter Words/Phrases, open details, delete with confirmation,
   Export CSV and check the BOM/Chinese columns in Excel.
5. After changing code: reload the extension on `chrome://extensions/` and refresh test tabs.

---

## Notes and limitations

- Youdao's endpoint is unofficial; dictionary results, rate limits and availability are outside
  this project's control.
- **Site access must be “On all sites”** (Chrome/Edge → `chrome://extensions` → LinguaTap →
  Details → Site access). If it is set to **On click** (or **On specific sites** without
  `dict.youdao.com`), Chrome withholds the `https://dict.youdao.com/*` host permission, the
  service worker/offscreen fetch is treated as a CORS request, and the console shows
  “No 'Access-Control-Allow-Origin' header is present”. The toolbar badge shows `!` and the
  popup offers **Allow access** to request the permission back; setting Site access to
  **On all sites** also fixes it immediately.
- Content scripts run in the top frame of `http` / `https` pages only. Chrome's own pages
  (`chrome://`, the Web Store), view-source and browser PDF viewers are not ordinary pages and are
  not modified; Word/PDF style in-browser documents may need their own extension APIs.
- The saved-word underline scans normal text nodes in `document.body` (skipping inputs, editable
  regions, scripts/styles and LinguaTap's own UI) and caps ranges at 4000 per page, like the
  Android helper. Text inside other extensions' closed shadow roots or cross-origin iframes is not
  scanned.
- On YouTube, LinguaTap works on page text (titles, descriptions, comments) but skips Language
  Reactor's overlay/sidebar/card and YouTube's own player and site menus (settings menu, context
  menu, tooltips, control bars, popups and dialogs), so clicking a menu item never starts a lookup
  or leaves the word card over an open menu.
- Single-word lookups stay click-triggered; drag-selecting multiple words opens the phrase card
  automatically (Japanese phrases are counted with the segmenter because they have no spaces).
- In Japanese **Auto** mode a kanji-only word uses the surrounding kana or the nearest `lang="ja"`
  attribute to recognise Japanese; on an unmarked page that contains only kanji, pick **日本語**
  in the popup. Japanese word boundaries depend on the browser's `Intl.Segmenter` (available in
  the required Chrome 116+).
- Youdao's Japanese `jc` dictionary has gaps; the suggest index and Google/MyMemory fallbacks
  fill most of them, but machine translations are marked `释义` and can be less precise than a
  dictionary entry. Youdao occasionally returns example sentence/translation columns swapped; the
  parser detects kana on the wrong side and puts them back in order.
- Re-saving an existing word preserves its original `savedAt` and moves it to the top; the book is
  capped at 2000 entries to stay far below the `storage.local` quota. English ids use `en:` and
  Japanese ids use `ja:`, so the same spelling in both languages stays separate.
- Entries saved from the bundled sample page have no source URL (it is an extension page, not an
  `http(s)` page), so their detail view omits **Open source page**.
- Chrome extensions please refresh tabs that were open before the extension was installed or
  updated; a reload injects the latest content script.
