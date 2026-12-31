(function () {
  'use strict';

  var LT = globalThis.LinguaTap || {};
  var JA = LT.JA || {};
  var jaKanaToRomaji = typeof JA.kanaToRomaji === 'function' ? JA.kanaToRomaji : null;
  var VocabularyKind = LT.VocabularyKind || { ALL: 'ALL', WORDS: 'WORDS', PHRASES: 'PHRASES' };
  var normalizeEntries =
    typeof LT.normalizeEntries === 'function'
      ? LT.normalizeEntries
      : function (raw) {
          return Array.isArray(raw) ? raw : [];
        };
  var filterVocabulary =
    typeof LT.filterVocabulary === 'function'
      ? LT.filterVocabulary
      : function (entries) {
          return entries;
        };
  var meaningSummary =
    typeof LT.meaningSummary === 'function'
      ? LT.meaningSummary
      : function () {
          return '';
        };
  var vocabularyCsv =
    typeof LT.vocabularyCsv === 'function'
      ? LT.vocabularyCsv
      : function () {
          return '';
        };
  var formatSavedDate =
    typeof LT.formatSavedDate === 'function'
      ? LT.formatSavedDate
      : function () {
          return '';
        };
  var hostOf =
    typeof LT.hostOf === 'function'
      ? LT.hostOf
      : function () {
          return null;
        };
  var isHttpUrl =
    typeof LT.isHttpUrl === 'function'
      ? LT.isHttpUrl
      : function (url) {
          return /^https?:\/\//i.test(String(url == null ? '' : url).trim());
        };
  var isPhrase =
    typeof LT.isPhrase === 'function'
      ? LT.isPhrase
      : function (word) {
          return /\s+/.test(String(word == null ? '' : word).trim());
        };
  var speakText =
    typeof LT.speakText === 'function'
      ? LT.speakText
      : function () {
          return Promise.resolve(false);
        };
  var STORAGE_KEYS = LT.STORAGE_KEYS || {
    VOCABULARY: 'linguatap_vocabulary'
  };

  var ICONS = {
    volume:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    external:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/><path d="M10 11v6M14 11v6"/></svg>'
  };

  var state = {
    entries: [],
    query: '',
    kind: VocabularyKind.ALL,
    selectedId: null,
    pendingDeleteId: null
  };
  var toastTimer = 0;
  var lastFocused = null;

  var savedCount = document.getElementById('saved-count');
  var exportBtn = document.getElementById('export-btn');
  var searchInput = document.getElementById('search-input');
  var clearSearchBtn = document.getElementById('clear-search');
  var chipButtons = Array.prototype.slice.call(document.querySelectorAll('.chip'));
  var wordList = document.getElementById('word-list');
  var emptyState = document.getElementById('empty-state');
  var emptyTitle = document.getElementById('empty-title');
  var emptyBody = document.getElementById('empty-body');
  var detailDrawer = document.getElementById('detail-drawer');
  var drawerBackdrop = document.getElementById('drawer-backdrop');
  var confirmBackdrop = document.getElementById('confirm-backdrop');
  var confirmTitle = document.getElementById('confirm-title');
  var confirmBody = document.getElementById('confirm-body');
  var confirmCancel = document.getElementById('confirm-cancel');
  var confirmDelete = document.getElementById('confirm-delete');
  var toastEl = document.getElementById('toast');

  // ---- DOM helpers --------------------------------------------------------

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function icon(name) {
    var holder = document.createElement('span');
    holder.innerHTML = ICONS[name] || '';
    return holder.firstElementChild || holder;
  }

  function iconButton(className, title, iconName) {
    var button = el('button', className);
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.appendChild(icon(iconName));
    return button;
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastTimer = 0;
      toastEl.classList.remove('show');
    }, 2400);
  }

  function sendRuntimeMessage(message, callback) {
    try {
      if (
        typeof chrome === 'undefined' ||
        !chrome.runtime ||
        typeof chrome.runtime.sendMessage !== 'function'
      ) {
        callback(null);
        return;
      }
      chrome.runtime.sendMessage(message, function (response) {
        if (chrome.runtime.lastError) {
          callback(null);
          return;
        }
        callback(response || null);
      });
    } catch (_error) {
      callback(null);
    }
  }

  function openSource(url) {
    if (!isHttpUrl(url)) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.create === 'function') {
        var created = chrome.tabs.create({ url: url });
        if (created && typeof created.catch === 'function') created.catch(function () {});
        return;
      }
    } catch (_error) {
      // fall through to window.open
    }
    try {
      window.open(url, '_blank', 'noopener');
    } catch (_error) {
      // noop
    }
  }

  function pronounce(text, language) {
    if (!text) return;
    var options = language ? { language: language } : undefined;
    Promise.resolve(speakText(text, options)).then(function (ok) {
      if (!ok) showToast('Text-to-speech is not available in this browser.');
    });
  }

  function entryRomaji(entry) {
    if (!entry || entry.language !== 'ja' || !entry.ipa || !jaKanaToRomaji) return '';
    return jaKanaToRomaji(entry.ipa);
  }

  function entryById(id) {
    if (!id) return null;
    for (var i = 0; i < state.entries.length; i += 1) {
      if (state.entries[i].id === id) return state.entries[i];
    }
    return null;
  }

  // ---- List rendering -----------------------------------------------------

  function updateHeader() {
    savedCount.textContent = state.entries.length + ' saved';
    exportBtn.disabled = state.entries.length === 0;
  }

  function buildWordCard(entry) {
    var card = el('article', 'word-card');
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', entry.word + ' — open details');

    var main = el('div', 'word-main');
    var line = el('div', 'word-line');
    line.appendChild(el('span', 'word-title', entry.word));
    if (isPhrase(entry.word)) line.appendChild(el('span', 'badge-phrase', 'phrase'));
    main.appendChild(line);

    if (entry.ipa) {
      var ipaLine = el('div', 'word-ipa');
      ipaLine.appendChild(el('span', null, entry.ipa));
      var romaji = entryRomaji(entry);
      if (romaji) ipaLine.appendChild(el('span', 'word-romaji', ' · ' + romaji));
      main.appendChild(ipaLine);
    }
    if (entry.lemma) main.appendChild(el('div', 'word-lemma', 'Base form: ' + entry.lemma));
    var summary = meaningSummary(entry).replace(/\n/g, ' · ');
    if (summary) main.appendChild(el('div', 'word-meaning', summary));

    var metaParts = [];
    var host = hostOf(entry.sourceUrl);
    if (host) metaParts.push(host);
    var savedLabel = formatSavedDate(entry.savedAt);
    if (savedLabel) metaParts.push(savedLabel);
    if (metaParts.length) main.appendChild(el('div', 'word-meta', metaParts.join(' · ')));
    card.appendChild(main);

    var speakButton = iconButton('icon-btn', 'Pronounce ' + entry.word, 'volume');
    speakButton.addEventListener('click', function (event) {
      event.stopPropagation();
      var spoken = entry.language === 'ja' && entry.ipa ? entry.ipa : entry.word;
      pronounce(spoken, entry.language);
    });
    card.appendChild(speakButton);

    card.addEventListener('click', function () {
      openDetail(entry.id);
    });
    card.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openDetail(entry.id);
      }
    });
    return card;
  }

  function renderList() {
    var filtered = filterVocabulary(state.entries, state.query, state.kind);
    wordList.textContent = '';
    filtered.forEach(function (entry) {
      wordList.appendChild(buildWordCard(entry));
    });

    var hasEntries = state.entries.length > 0;
    if (filtered.length === 0) {
      emptyState.hidden = false;
      emptyTitle.textContent = hasEntries ? 'No matches' : 'No saved words yet';
      emptyBody.textContent = hasEntries
        ? 'Try another word or clear the filters.'
        : 'Turn on Learn mode, click a word while you browse, and save it here with its sentence.';
    } else {
      emptyState.hidden = true;
    }
  }

  // ---- Detail drawer ------------------------------------------------------

  function buildHighlightedDiv(text, highlight, className) {
    var line = el('div', className);
    var target = typeof highlight === 'string' ? highlight.trim() : '';
    if (!target) {
      line.textContent = text;
      return line;
    }
    var start = text.toLowerCase().indexOf(target.toLowerCase());
    if (start < 0) {
      line.textContent = text;
      return line;
    }
    var end = start + target.length;
    if (start > 0) line.appendChild(document.createTextNode(text.slice(0, start)));
    line.appendChild(el('strong', 'detail-hl', text.slice(start, end)));
    if (end < text.length) line.appendChild(document.createTextNode(text.slice(end)));
    return line;
  }

  function buildSoftCard(label, sentence, translation, onSpeak) {
    var card = el('div', 'detail-soft-card');
    var speakButton = iconButton('icon-btn', 'Pronounce', 'volume');
    speakButton.addEventListener('click', function () {
      onSpeak();
    });
    card.appendChild(speakButton);
    var content = el('div', 'detail-soft-content');
    content.appendChild(el('div', 'detail-label', label));
    content.appendChild(el('div', 'detail-sentence', sentence));
    if (translation) content.appendChild(el('div', 'detail-sentence-cn', translation));
    card.appendChild(content);
    return card;
  }

  function buildExampleCard(example, language) {
    var card = el('div', 'detail-soft-card detail-example-card');
    var speakButton = iconButton('icon-btn', 'Read this example aloud', 'volume');
    speakButton.addEventListener('click', function () {
      pronounce(example.english, language);
    });
    card.appendChild(speakButton);
    var content = el('div', 'detail-soft-content');
    content.appendChild(
      buildHighlightedDiv(example.english || '', example.highlight, 'detail-example-en')
    );
    content.appendChild(el('div', 'detail-example-cn', example.chinese || ''));
    card.appendChild(content);
    return card;
  }

  function renderDetail(entry) {
    detailDrawer.textContent = '';

    var head = el('div', 'detail-head');
    var wordBlock = el('div', 'detail-word-block');
    var wordRow = el('div', 'detail-word-row');
    wordRow.appendChild(
      el('h2', 'detail-word' + (entry.word.length > 30 ? ' long' : ''), entry.word)
    );
    if (isPhrase(entry.word)) wordRow.appendChild(el('span', 'badge-phrase', 'phrase'));
    wordBlock.appendChild(wordRow);
    if (entry.lemma) wordBlock.appendChild(el('div', 'detail-lemma', 'Base form: ' + entry.lemma));

    var pronounceBtn = el('button', 'detail-pron');
    pronounceBtn.type = 'button';
    pronounceBtn.title = 'Pronounce';
    pronounceBtn.appendChild(icon('volume'));
    if (entry.ipa) {
      pronounceBtn.appendChild(el('span', 'accent-label', entry.language === 'ja' ? '日' : 'US'));
      pronounceBtn.appendChild(el('span', null, entry.ipa));
      var romaji = entryRomaji(entry);
      if (romaji) pronounceBtn.appendChild(el('span', 'pron-romaji', ' · ' + romaji));
    } else {
      pronounceBtn.appendChild(el('span', null, 'Listen'));
    }
    pronounceBtn.addEventListener('click', function () {
      var spoken = entry.language === 'ja' && entry.ipa ? entry.ipa : entry.word;
      pronounce(spoken, entry.language);
    });
    wordBlock.appendChild(pronounceBtn);
    head.appendChild(wordBlock);

    var closeButton = iconButton('icon-btn detail-close', 'Close', 'close');
    closeButton.addEventListener('click', function () {
      closeDetail();
    });
    head.appendChild(closeButton);
    detailDrawer.appendChild(head);

    var metaParts = [];
    var host = hostOf(entry.sourceUrl);
    if (host) metaParts.push(host);
    var savedLabel = formatSavedDate(entry.savedAt);
    if (savedLabel) metaParts.push('Saved ' + savedLabel);
    if (metaParts.length) detailDrawer.appendChild(el('div', 'detail-meta', metaParts.join(' · ')));

    var actions = el('div', 'detail-actions');
    if (entry.sourceUrl && isHttpUrl(entry.sourceUrl)) {
      var openButton = el('button', 'btn btn-outline');
      openButton.type = 'button';
      openButton.appendChild(icon('external'));
      openButton.appendChild(el('span', null, 'Open source page'));
      openButton.addEventListener('click', function () {
        openSource(entry.sourceUrl);
      });
      actions.appendChild(openButton);
    }
    var deleteButton = el('button', 'btn btn-danger');
    deleteButton.type = 'button';
    deleteButton.appendChild(icon('trash'));
    deleteButton.appendChild(el('span', null, 'Delete'));
    deleteButton.addEventListener('click', function () {
      askDelete(entry);
    });
    actions.appendChild(deleteButton);
    detailDrawer.appendChild(actions);

    if (Array.isArray(entry.meanings) && entry.meanings.length) {
      var meanings = el('div', 'detail-section');
      var appended = 0;
      entry.meanings.forEach(function (group) {
        if (!group) return;
        if (appended > 0) meanings.appendChild(el('div', 'detail-divider'));
        appended += 1;
        var row = el('div', 'detail-meaning');
        if (group.partOfSpeech && String(group.partOfSpeech).trim()) {
          row.appendChild(el('span', 'pos-chip', String(group.partOfSpeech).trim()));
        }
        row.appendChild(
          el('div', 'detail-meaning-text', (Array.isArray(group.meanings) ? group.meanings : []).join('；'))
        );
        meanings.appendChild(row);
      });
      detailDrawer.appendChild(meanings);
    } else if (entry.translation) {
      var translation = el('div', 'detail-section');
      translation.appendChild(el('div', 'detail-label', 'Translation'));
      translation.appendChild(el('div', 'detail-meaning-text', entry.translation));
      detailDrawer.appendChild(translation);
    } else {
      var noDefinition = el('div', 'detail-section');
      noDefinition.appendChild(
        el(
          'div',
          'detail-no-definition',
          'No dictionary entry was found. This word was saved without meanings.'
        )
      );
      detailDrawer.appendChild(noDefinition);
    }

    if (entry.sentence) {
      var context = el('div', 'detail-section');
      context.appendChild(
        buildSoftCard(
          'From this page',
          entry.sentence,
          entry.sentenceTranslation || null,
          function () {
            pronounce(entry.sentence, entry.language);
          }
        )
      );
      detailDrawer.appendChild(context);
    }

    if (Array.isArray(entry.examples) && entry.examples.length) {
      var examples = el('div', 'detail-section');
      examples.appendChild(el('div', 'detail-label', 'Examples'));
      entry.examples.forEach(function (example) {
        if (example) examples.appendChild(buildExampleCard(example, entry.language));
      });
      detailDrawer.appendChild(examples);
    }

    if (entry.sourceTitle) {
      detailDrawer.appendChild(el('div', 'detail-source-title', entry.sourceTitle));
    }
  }

  function openDetail(id) {
    var entry = entryById(id);
    if (!entry) return;
    state.selectedId = id;
    lastFocused = document.activeElement;
    renderDetail(entry);
    detailDrawer.classList.add('open');
    detailDrawer.setAttribute('aria-hidden', 'false');
    drawerBackdrop.classList.add('open');
    updateBodyLock();
    var closeButton = detailDrawer.querySelector('.detail-close');
    if (closeButton) {
      try {
        closeButton.focus({ preventScroll: true });
      } catch (_error) {
        closeButton.focus();
      }
    }
  }

  function closeDetail(restoreFocus) {
    if (!state.selectedId && !detailDrawer.classList.contains('open')) return;
    state.selectedId = null;
    detailDrawer.classList.remove('open');
    detailDrawer.setAttribute('aria-hidden', 'true');
    drawerBackdrop.classList.remove('open');
    updateBodyLock();
    if (restoreFocus !== false && lastFocused && lastFocused.isConnected) {
      try {
        lastFocused.focus({ preventScroll: true });
      } catch (_error) {
        // noop
      }
    }
    lastFocused = null;
  }

  function updateBodyLock() {
    var open = detailDrawer.classList.contains('open') || !confirmBackdrop.hidden;
    document.body.classList.toggle('drawer-open', open);
  }

  // ---- Delete confirmation ------------------------------------------------

  function askDelete(entry) {
    state.pendingDeleteId = entry.id;
    confirmTitle.textContent = 'Remove “' + entry.word + '”?';
    confirmBody.textContent =
      'This removes the word and its saved sentence from your vocabulary book.';
    confirmBackdrop.hidden = false;
    updateBodyLock();
    try {
      confirmCancel.focus({ preventScroll: true });
    } catch (_error) {
      confirmCancel.focus();
    }
  }

  function hideConfirmDialog() {
    state.pendingDeleteId = null;
    confirmBackdrop.hidden = true;
    updateBodyLock();
  }

  function confirmDeleteEntry() {
    var id = state.pendingDeleteId;
    if (!id) return;
    confirmDelete.disabled = true;
    sendRuntimeMessage({ type: 'LINGUATAP_DELETE_ENTRY', id: id }, function (response) {
      confirmDelete.disabled = false;
      if (!response || !response.ok) {
        showToast('The word could not be removed.');
        return;
      }
      state.entries = normalizeEntries(response.list);
      hideConfirmDialog();
      if (state.selectedId === id) closeDetail(false);
      refreshAll();
      showToast('Removed from vocabulary');
    });
  }

  // ---- Overall refresh ----------------------------------------------------

  function refreshAll() {
    updateHeader();
    renderList();
    if (state.selectedId) {
      var selected = entryById(state.selectedId);
      if (selected) renderDetail(selected);
      else closeDetail(false);
    }
    if (state.pendingDeleteId && !entryById(state.pendingDeleteId)) hideConfirmDialog();
  }

  // ---- Export -------------------------------------------------------------

  function exportCsv() {
    if (!state.entries.length) {
      showToast('There are no words to export.');
      return;
    }
    try {
      var csv = vocabularyCsv(state.entries);
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = 'linguatap-vocabulary.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
      showToast('Vocabulary exported.');
    } catch (_error) {
      showToast('The file could not be written.');
    }
  }

  // ---- Events -------------------------------------------------------------

  searchInput.addEventListener('input', function () {
    state.query = searchInput.value;
    clearSearchBtn.hidden = state.query.length === 0;
    renderList();
  });

  clearSearchBtn.addEventListener('click', function () {
    searchInput.value = '';
    state.query = '';
    clearSearchBtn.hidden = true;
    searchInput.focus();
    renderList();
  });

  chipButtons.forEach(function (chip) {
    chip.addEventListener('click', function () {
      var kind = chip.getAttribute('data-kind');
      if (kind !== VocabularyKind.WORDS && kind !== VocabularyKind.PHRASES) {
        kind = VocabularyKind.ALL;
      }
      state.kind = kind;
      chipButtons.forEach(function (item) {
        var active = item === chip;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      renderList();
    });
  });

  exportBtn.addEventListener('click', exportCsv);
  drawerBackdrop.addEventListener('click', function () {
    closeDetail();
  });
  confirmCancel.addEventListener('click', function () {
    hideConfirmDialog();
  });
  confirmDelete.addEventListener('click', confirmDeleteEntry);
  confirmBackdrop.addEventListener('click', function (event) {
    if (event.target === confirmBackdrop) hideConfirmDialog();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' && event.key !== 'Esc') return;
    if (!confirmBackdrop.hidden) {
      event.preventDefault();
      hideConfirmDialog();
      return;
    }
    if (detailDrawer.classList.contains('open')) {
      event.preventDefault();
      closeDetail();
    }
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName !== 'local' || !changes) return;
      if (changes[STORAGE_KEYS.VOCABULARY]) {
        state.entries = normalizeEntries(changes[STORAGE_KEYS.VOCABULARY].newValue);
        refreshAll();
      }
    });
  }

  // ---- Start --------------------------------------------------------------

  function loadEntries() {
    if (
      typeof chrome === 'undefined' ||
      !chrome.storage ||
      !chrome.storage.local ||
      typeof chrome.storage.local.get !== 'function'
    ) {
      return Promise.resolve([]);
    }
    return chrome.storage.local
      .get(STORAGE_KEYS.VOCABULARY)
      .then(function (data) {
        return normalizeEntries(data ? data[STORAGE_KEYS.VOCABULARY] : undefined);
      })
      .catch(function () {
        return [];
      });
  }

  refreshAll();
  loadEntries().then(function (entries) {
    state.entries = entries;
    refreshAll();
  });
})();
