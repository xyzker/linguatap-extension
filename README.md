# LinguaTap — Chrome extension

A Manifest V3 Chrome extension version of the Android app **LinguaTap**.
Read the web. Click a word. Keep it.

It turns any ordinary web page into a place to learn English vocabulary: click an English word to
see its IPA, hear its US pronunciation, read Chinese meanings and bilingual examples, and save
the word (or a selected phrase) with the sentence it came from. Saved words are underlined on every
page and kept in a local vocabulary book with search, filters, detail view and CSV export.

No build step, no dependencies, no framework. Load the folder directly in Chrome or Edge.

---

## Features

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
  - word, IPA and a US pronunciation pill (`Listen` when there is no IPA);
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
- **Pronunciation** — Youdao's recorded US voice (`dict.youdao.com/dictvoice`) plays through a
  Manifest V3 offscreen document, so page CSP and service-worker sleep cannot get in the way. If
  the recording cannot be fetched or played, the browser's `speechSynthesis` (en-US, 0.93 rate)
  takes over automatically. The word is spoken as soon as the card opens, matching LinguaTap.
- **Saved-word underlines** — every word and phrase in the vocabulary book is underlined on every
  page using the **CSS Custom Highlight API**, so no page node is wrapped, moved or restyled.
- **Vocabulary book** — a full extension page, opened from the popup, the saved bookmark in the
  word card, or the sample page:
  - search across word, IPA, meanings, examples, sentence, source title and URL;
  - filter **All / Words / Phrases**;
  - PC-friendly detail drawer with IPA/pronunciation, meanings, the saved page sentence, examples,
    **Open source page** and **Delete** with confirmation;
  - **Export CSV** with a UTF-8 BOM, Excel-friendly quoting and the same columns as the Android app;
  - empty states and live updates across tabs.
- **Sample page** — mirrors LinguaTap's bundled home page (“The luck of reading”). It opens once
  when the extension is installed and can be reopened from the popup, so the first lookup takes one
  click. Its scripts are loaded directly so it works without special permissions.
- **Privacy** — only the word or phrase you look up (plus the page dictionary request itself) is
  sent to `dict.youdao.com`. The vocabulary book, settings and dictionary cache stay on this
  computer (`chrome.storage.local` + in-memory cache). No analytics, accounts, sync or other hosts.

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
| `host_permissions: https://dict.youdao.com/*` | The only network host: dictionary JSON (`/jsonapi`) and recorded US voice (`/dictvoice`). |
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
    text-tools.js                     Lookup/sentence cleaning, id, URL helpers
    youdao.js                         Youdao URLs, MP3 sniffing, JSON parser, limited body reader
    lookup-service.js                 YoudaoDictionary (LRU cache + fetch) and LookupRepository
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

1. `content.js` (isolated world) resolves the clicked word or selected phrase (expanded to
   whole words) with `caretAt` / `wordAt` and extracts the surrounding sentence with `sentenceAround`.
2. It sends `{type: 'LINGUATAP_LOOKUP', word}` to `service-worker.js`.
3. The service worker checks its in-memory LRU cache, otherwise fetches `dict.youdao.com/jsonapi`,
   caps the response at 512 KiB, parses it with `parseYoudaoEntry` and maps the answer to
   `{entry}` / `NOT_FOUND` / `NETWORK` (or `OFFLINE` when `navigator.onLine` is false).
4. While that happens, the content script shows the loading card and starts pronunciation
   (`LINGUATAP_SPEAK` → offscreen Youdao voice → fallback `speechSynthesis`).
5. Saving sends the card fields as `LINGUATAP_SAVE_ENTRY`. The service worker validates them with
   `normalizeEntry`, preserves the original `savedAt` when re-saving, prepends the entry, and writes
   `linguatap_vocabulary`. `chrome.storage.onChanged` updates underlines and any open vocabulary
   pages in other tabs.

---

## Development and tests

```bash
cd D:\project\linguatap-extension
npm test
```

The tests use only Node's built-in test runner and cover:

- Youdao URL construction, response parsing (word/phrase/web-translation fallbacks, IPA, examples,
  meaning splitting, HTML entities), MP3 detection and body-size cap;
- lookup repository result mapping, Youdao fetch/cache/error behaviour;
- text cleaning, vocabulary ids, host/URL helpers, sentence field sanitising;
- saved-entry validation, meaning summaries, search/filter, CSV quoting/BOM/columns;
- settings defaults and storage round-trip (with a fake `chrome.storage.local`);
- manifest permissions/file references and extension-page script references.

Manual test checklist:

1. Load unpacked; the sample page opens. Click **serendipity** → card loads, speaks, shows
   meanings and two examples; moving the pointer away closes it. Click the word again, click the
   bookmark icon or press `R` → toast; click the filled bookmark or press `R` again → removed.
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
- Single-word lookups stay click-triggered; drag-selecting multiple words opens the phrase card
  automatically.
- Re-saving an existing word preserves its original `savedAt` and moves it to the top; the book is
  capped at 2000 entries to stay far below the `storage.local` quota.
- Entries saved from the bundled sample page have no source URL (it is an extension page, not an
  `http(s)` page), so their detail view omits **Open source page**.
- Chrome extensions please refresh tabs that were open before the extension was installed or
  updated; a reload injects the latest content script.
