/* ==========================================================================
   Trợ Lý Dịch & Nghe Sách Tinh Hoa — Dr Xuân Hạnh
   Kiến trúc PWA thuần client-side • 100% Không cần khóa API (Zero-API-Key)
   ========================================================================== */

(() => {
  'use strict';

  const PUBLIC_SHARE_URL = 'https://nguyenxuanhanhdr.github.io/tro-ly-doc-nghe-sach-tinh-hoa/';
  const DB_NAME = 'SachTinhHoaDrXH_DB';
  const DB_VERSION = 1;
  const STORE_BOOKS = 'savedBooks';

  const STORAGE_KEYS = {
    theme: 'sth_drxh_theme',
    font: 'sth_drxh_font',
    speed: 'sth_drxh_speed',
    bilingual: 'sth_drxh_bilingual',
    voiceURI: 'sth_drxh_voice',
    notebook: 'sth_drxh_notebook',
    savedFallback: 'sth_drxh_saved_books_fallback'
  };

  const state = {
    curatedBooks: [],
    savedBooks: [],
    libraryMode: 'curated', // 'curated' | 'saved'
    selectedCategory: 'Tất cả',
    libraryFilter: '',
    activeBook: null,
    activeTier: 1, // 1..5
    bilingual: false,
    vinylMode: false,
    notebook: [],
    deferredInstallPrompt: null,
    db: null,

    // Audio / TTS Engine state
    voices: [],
    selectedVoiceURI: '__online_vi__',
    rate: 1.0,
    playlist: [], // [{ text, tier, domIndex, label }]
    currentIndex: 0,
    isPlaying: false,
    isPaused: false,
    playbackScope: 'tier', // 'tier' | 'all' | 'notebook'
    sleepTimerId: null,
    sleepEndTime: 0,
    silentAudio: null,
    ttsAudioEl: null,
    karaokeTimerId: null,
    ttsSessionToken: 0,
    chromeKeepAliveId: null,
    activeAudioMode: 'idle', // 'mp3' | 'speech' | 'silent_karaoke' | 'idle'

    // Speech Recognition state
    activeRecognition: null
  };

  const $ = (id) => document.getElementById(id);
  const loadedScripts = new Map();

  /* ========================================================================
     1. Utilities: Toast, Safe HTML, Dynamic Lazy Script Loader
     ======================================================================== */
  let toastTimer = null;
  function showToast(message, duration = 3400) {
    const el = $('toastEl');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function decodeHtmlEntities(str) {
    const clean = String(str || '').replace(/<[^>]+>/g, '');
    const ta = document.createElement('textarea');
    ta.innerHTML = clean;
    return ta.value;
  }

  function setStatus(elId, message, type = 'info') {
    const el = $(elId);
    if (!el) return;
    if (!message) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.className = 'status-box';
    if (type === 'error') el.classList.add('is-error');
    if (type === 'success') el.classList.add('is-success');
    el.textContent = message;
  }

  function loadExternalScript(src, globalCheck) {
    if (globalCheck && globalCheck()) return Promise.resolve();
    if (loadedScripts.has(src)) return loadedScripts.get(src);

    const promise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        loadedScripts.delete(src);
        reject(new Error('Không thể tải thư viện bổ trợ: ' + src));
      };
      document.head.appendChild(script);
    });
    loadedScripts.set(src, promise);
    return promise;
  }

  function formatDuration(totalSeconds) {
    const sec = Math.max(0, Math.round(totalSeconds));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function estimateSecondsForText(text, rate = 1.0) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
    // Average natural Vietnamese TTS speed ~145 words/min at 1.0x
    return Math.max(2, Math.round((words / (2.4 * rate))));
  }

  function slugify(str) {
    return String(str || 'sach-tinh-hoa')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 60) || 'sach-tinh-hoa';
  }

  /* ========================================================================
     2. Offline Storage: IndexedDB + LocalStorage Fallback
     ======================================================================== */
  function openDatabase() {
    return new Promise((resolve) => {
      if (!('indexedDB' in window)) {
        resolve(null);
        return;
      }
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_BOOKS)) {
            db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function loadSavedBooks() {
    if (state.db) {
      return new Promise((resolve) => {
        try {
          const tx = state.db.transaction(STORE_BOOKS, 'readonly');
          const store = tx.objectStore(STORE_BOOKS);
          const req = store.getAll();
          req.onsuccess = () => {
            const list = (req.result || []).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
            resolve(list);
          };
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
    }
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEYS.savedFallback) || '[]');
    } catch {
      return [];
    }
  }

  async function persistBookOffline(book) {
    const bookToSave = {
      ...book,
      savedAt: Date.now()
    };
    const existingIdx = state.savedBooks.findIndex((b) => b.id === bookToSave.id);
    if (existingIdx >= 0) {
      state.savedBooks[existingIdx] = bookToSave;
    } else {
      state.savedBooks.unshift(bookToSave);
    }

    if (state.db) {
      await new Promise((resolve) => {
        try {
          const tx = state.db.transaction(STORE_BOOKS, 'readwrite');
          tx.objectStore(STORE_BOOKS).put(bookToSave);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    } else {
      try {
        localStorage.setItem(STORAGE_KEYS.savedFallback, JSON.stringify(state.savedBooks.slice(0, 30)));
      } catch {
        // Ignore quota exceeded
      }
    }
    updateSavedCountUI();
    if (state.libraryMode === 'saved') renderLibraryShelf();
  }

  async function deleteSavedBook(bookId) {
    state.savedBooks = state.savedBooks.filter((b) => b.id !== bookId);
    if (state.db) {
      await new Promise((resolve) => {
        try {
          const tx = state.db.transaction(STORE_BOOKS, 'readwrite');
          tx.objectStore(STORE_BOOKS).delete(bookId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    } else {
      try {
        localStorage.setItem(STORAGE_KEYS.savedFallback, JSON.stringify(state.savedBooks));
      } catch {
        // ignore
      }
    }
    updateSavedCountUI();
    renderLibraryShelf();
    showToast('Đã xóa cuốn sách khỏi mục Đã lưu.');
  }

  function updateSavedCountUI() {
    $('curatedCount').textContent = String(state.curatedBooks.length);
    $('savedCount').textContent = String(state.savedBooks.length);
  }

  /* ========================================================================
     3. Preferences: Theme, Font Size, Bilingual, Favorites Notebook
     ======================================================================== */
  function applyTheme(theme) {
    const valid = ['light', 'sepia', 'dark'].includes(theme) ? theme : 'sepia';
    document.documentElement.setAttribute('data-theme', valid);
    localStorage.setItem(STORAGE_KEYS.theme, valid);
    document.querySelectorAll('.theme-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeSet === valid);
    });
  }

  function applyFontSize(size) {
    const valid = ['sm', 'md', 'lg', 'xl'].includes(size) ? size : 'md';
    document.documentElement.setAttribute('data-font', valid);
    localStorage.setItem(STORAGE_KEYS.font, valid);
    document.querySelectorAll('.font-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fontSize === valid);
    });
  }

  function loadNotebook() {
    try {
      state.notebook = JSON.parse(localStorage.getItem(STORAGE_KEYS.notebook) || '[]');
    } catch {
      state.notebook = [];
    }
    $('notebookCountBadge').textContent = String(state.notebook.length);
  }

  function saveNotebook() {
    try {
      localStorage.setItem(STORAGE_KEYS.notebook, JSON.stringify(state.notebook));
    } catch {
      // ignore
    }
    $('notebookCountBadge').textContent = String(state.notebook.length);
  }

  function toggleQuoteInNotebook(quoteText, bookTitle, author) {
    const idx = state.notebook.findIndex((item) => item.text === quoteText);
    if (idx >= 0) {
      state.notebook.splice(idx, 1);
      saveNotebook();
      showToast('Đã bỏ câu trích dẫn khỏi Sổ Tay Tâm Đắc.');
      return false;
    }
    state.notebook.unshift({
      id: 'q-' + Date.now(),
      text: quoteText,
      bookTitle: bookTitle || 'Sách Tinh Hoa',
      author: author || 'Dr Xuân Hạnh',
      savedAt: new Date().toLocaleDateString('vi-VN')
    });
    saveNotebook();
    showToast('💛 Đã lưu vào Sổ Tay Tâm Đắc!');
    return true;
  }

  function renderNotebookModal() {
    const listEl = $('notebookList');
    if (!state.notebook.length) {
      listEl.innerHTML = '<p class="modal-desc">Chưa có câu tâm đắc nào. Hãy vào <strong>Thẻ 3: Trích dẫn đắt giá</strong> của bất kỳ cuốn sách nào và bấm nút <strong>💛 Lưu tâm đắc</strong> nhé!</p>';
      return;
    }
    listEl.innerHTML = state.notebook.map((item, idx) => `
      <div class="notebook-item">
        <p>“${escapeHtml(item.text)}”</p>
        <div class="notebook-item-foot">
          <span>📚 ${escapeHtml(item.bookTitle)} — ${escapeHtml(item.author)} (${escapeHtml(item.savedAt)})</span>
          <button type="button" class="shelf-delete-btn" data-remove-note="${idx}" title="Xóa khỏi sổ tay">🗑️ Xóa</button>
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-remove-note]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const index = Number(btn.dataset.removeNote);
        state.notebook.splice(index, 1);
        saveNotebook();
        renderNotebookModal();
        renderActiveTier();
      });
    });
  }

  /* ========================================================================
     4. Library Rendering & Active 5-Tier Book Reader
     ======================================================================== */
  function renderCategoryPills(categories) {
    const wrap = $('categoryPills');
    wrap.innerHTML = categories.map((cat) => `
      <button type="button" class="cat-pill ${cat === state.selectedCategory ? 'active' : ''}" data-cat="${escapeHtml(cat)}">
        ${escapeHtml(cat)}
      </button>
    `).join('');

    wrap.querySelectorAll('.cat-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.dataset.cat;
        renderCategoryPills(categories);
        renderLibraryShelf();
      });
    });
  }

  function renderLibraryShelf() {
    const container = $('bookShelfList');
    const sourceList = state.libraryMode === 'curated' ? state.curatedBooks : state.savedBooks;
    const query = state.libraryFilter.trim().toLowerCase();

    const filtered = sourceList.filter((book) => {
      const catOk = state.libraryMode === 'saved' ||
        state.selectedCategory === 'Tất cả' ||
        book.category === state.selectedCategory;
      if (!catOk) return false;
      if (!query) return true;
      const haystack = `${book.title} ${book.originalTitle || ''} ${book.author || ''} ${book.category || ''} ${(book.tags || []).join(' ')}`.toLowerCase();
      return haystack.includes(query);
    });

    if (!filtered.length) {
      container.innerHTML = state.libraryMode === 'saved'
        ? '<p class="modal-desc" style="padding:10px;">Bạn chưa lưu cuốn sách riêng nào. Khi bạn tra cứu sách, chụp ảnh, dán link hoặc tải tệp, sách sẽ tự động lưu tại đây để nghe lại Offline.</p>'
        : '<p class="modal-desc" style="padding:10px;">Không tìm thấy cuốn sách phù hợp trong tủ sách. Hãy thử tìm ở <strong>Cổng Nhập Liệu</strong> phía trên!</p>';
      return;
    }

    container.innerHTML = filtered.map((book) => {
      const isActive = state.activeBook && state.activeBook.id === book.id;
      const initials = (book.title || 'S').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
      const coverBg = book.coverGradient || 'linear-gradient(135deg, #8C3B1A 0%, #D97706 100%)';
      const coverContent = book.coverImage
        ? `<img src="${escapeHtml(book.coverImage)}" alt="" loading="lazy">`
        : escapeHtml(initials);

      return `
        <div class="shelf-card ${isActive ? 'active' : ''}" data-book-id="${escapeHtml(book.id)}" role="button" tabindex="0">
          <div class="shelf-mini-cover" style="background:${escapeHtml(coverBg)}">${coverContent}</div>
          <div class="shelf-info">
            <h3 class="shelf-title">${escapeHtml(book.title)}</h3>
            <p class="shelf-author">${escapeHtml(book.author || 'Nhiều tác giả')}</p>
            <div class="shelf-meta-row">
              <span class="shelf-meta-pill">${escapeHtml(book.category || 'Sách hay')}</span>
              <span class="shelf-meta-pill">⏱️ ~${book.readingMinutes || 5}p</span>
              ${state.libraryMode === 'saved' ? `<button type="button" class="shelf-delete-btn" data-delete-saved="${escapeHtml(book.id)}" title="Xóa sách đã lưu">🗑️</button>` : ''}
            </div>
          </div>
          <button type="button" class="shelf-play-chip" data-quick-play="${escapeHtml(book.id)}" title="Nghe ngay cuốn này" aria-label="Nghe ngay ${escapeHtml(book.title)}">▶</button>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.shelf-card').forEach((card) => {
      const openBook = (autoPlay = false) => {
        const id = card.dataset.bookId;
        const found = sourceList.find((b) => b.id === id);
        if (!found) return;
        selectBook(found, autoPlay);
      };

      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-delete-saved]')) {
          e.stopPropagation();
          deleteSavedBook(e.target.closest('[data-delete-saved]').dataset.deleteSaved);
          return;
        }
        if (e.target.closest('[data-quick-play]')) {
          e.stopPropagation();
          openBook(true);
          return;
        }
        openBook(false);
      });

      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openBook(false);
        }
      });
    });
  }

  function selectBook(book, autoPlay = false) {
    stopAudio();
    state.activeBook = book;
    state.activeTier = 1;

    // Update Hero Cover & Metadata
    const coverEl = $('activeBookCover');
    coverEl.style.background = book.coverGradient || 'linear-gradient(135deg, #8C3B1A 0%, #B45309 100%)';
    const existingImg = coverEl.querySelector('img.real-cover-img');
    if (existingImg) existingImg.remove();
    if (book.coverImage) {
      const img = document.createElement('img');
      img.className = 'real-cover-img';
      img.src = book.coverImage;
      img.alt = book.title;
      img.onerror = () => img.remove();
      coverEl.prepend(img);
    }

    $('activeCoverBadge').textContent = book.coverBadge || book.category || 'Sách Tinh Hoa';
    $('activeCoverTitle').textContent = book.title;
    $('activeCoverAuthor').textContent = book.author || 'Dr Xuân Hạnh';

    $('activeBookCategory').textContent = book.category || 'Tri thức tinh hoa';
    $('activeBookTime').textContent = `⏱️ ~${book.readingMinutes || 5} phút nghe`;

    const sourceBadge = $('activeBookSourceBadge');
    if (book.sourceLabel) {
      sourceBadge.textContent = book.sourceLabel;
      sourceBadge.classList.remove('hidden');
    } else {
      sourceBadge.classList.add('hidden');
    }

    $('activeBookTitle').textContent = book.title;
    const subParts = [book.author || 'Tác giả tổng hợp'];
    if (book.originalTitle && book.originalTitle !== book.title) subParts.push(book.originalTitle);
    if (book.year) subParts.push(`(${book.year})`);
    $('activeBookSub').textContent = subParts.join(' • ');

    $('vinylLabelTitle').textContent = book.title.slice(0, 32);
    $('vinylLabelAuthor').textContent = book.author || 'Dr Xuân Hạnh';

    // Check if book has bilingual content
    const hasOrig = (book.paragraphs || []).some((p) => p.orig && p.orig.trim().length > 4) ||
      (book.quotes || []).some((q) => q.orig && q.orig.trim().length > 4);
    $('bilingualToggleWrap').classList.toggle('hidden', !hasOrig);

    updateTierTabUI();
    renderActiveTier();
    renderLibraryShelf();
    buildPlaylistForScope('tier');

    if (autoPlay) {
      playCurrentBook(0);
    } else if (window.innerWidth <= 1024) {
      $('readerSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function updateTierTabUI() {
    document.querySelectorAll('.tier-tab').forEach((tab) => {
      const active = Number(tab.dataset.tier) === state.activeTier;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
  }

  function renderActiveTier() {
    const book = state.activeBook;
    if (!book) return;
    const area = $('tierContentArea');
    const showOrig = state.bilingual;

    if (state.activeTier === 1) {
      const sentences = splitIntoReadableBlocks(book.overview || '');
      const tagsHtml = (book.tags || []).length
        ? `<div class="overview-tags">${book.tags.map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('')}</div>`
        : '';
      area.innerHTML = sentences.map((s, idx) => `
        <div class="karaoke-item" data-dom-idx="${idx}" tabindex="0">
          <p class="karaoke-vi">${escapeHtml(s)}</p>
        </div>
      `).join('') + tagsHtml;
    } else if (state.activeTier === 2) {
      const kps = book.keyPoints || [];
      area.innerHTML = kps.map((kp, idx) => `
        <div class="karaoke-item" data-dom-idx="${idx}" tabindex="0">
          <p class="kp-title">${escapeHtml(kp.title)}</p>
          <p class="karaoke-vi">${escapeHtml(kp.detail)}</p>
        </div>
      `).join('');
    } else if (state.activeTier === 3) {
      const quotes = book.quotes || [];
      area.innerHTML = quotes.map((q, idx) => {
        const isSaved = state.notebook.some((n) => n.text === q.vi);
        return `
          <div class="karaoke-item quote-card" data-dom-idx="${idx}" tabindex="0">
            ${showOrig && q.orig ? `<span class="karaoke-orig">“${escapeHtml(q.orig)}”</span>` : ''}
            <p class="quote-text">“${escapeHtml(q.vi)}”</p>
            <div class="quote-footer">
              <span>— ${escapeHtml(book.author || book.title)}</span>
              <button type="button" class="save-quote-btn ${isSaved ? 'saved' : ''}" data-save-quote-idx="${idx}">
                ${isSaved ? '💛 Đã lưu tâm đắc' : '💛 Lưu câu tâm đắc'}
              </button>
            </div>
          </div>
        `;
      }).join('');
    } else if (state.activeTier === 4) {
      const app = book.applications || {};
      const blocks = [
        { icon: '🌿', title: 'Ứng dụng cho THÂN (Sức khỏe & Nhịp sống)', text: app.than || 'Duy trì vận động nhẹ nhàng, ăn uống lành mạnh và ngủ đủ giấc mỗi ngày.' },
        { icon: '🪷', title: 'Ứng dụng cho TÂM (Bình an & Cảm xúc)', text: app.tam || 'Giữ tâm thế điềm tĩnh, biết ơn và lan tỏa lời nói ấm áp tới gia đình, bạn bè.' },
        { icon: '💡', title: 'Ứng dụng cho TRÍ (Minh triết & Học hỏi)', text: app.tri || 'Ghi lại một ý tưởng giá trị nhất từ cuốn sách này để thực hành trong tuần.' }
      ];
      area.innerHTML = `<div class="ttt-grid">${blocks.map((b, idx) => `
        <div class="karaoke-item" data-dom-idx="${idx}" tabindex="0">
          <div class="ttt-card-head">
            <span class="ttt-badge" aria-hidden="true">${b.icon}</span>
            <span>${escapeHtml(b.title)}</span>
          </div>
          <p class="karaoke-vi">${escapeHtml(b.text)}</p>
        </div>
      `).join('')}</div>`;
    } else if (state.activeTier === 5) {
      const paras = book.paragraphs || [];
      area.innerHTML = paras.map((p, idx) => `
        <div class="karaoke-item" data-dom-idx="${idx}" tabindex="0">
          ${showOrig && p.orig ? `<span class="karaoke-orig">${escapeHtml(p.orig)}</span>` : ''}
          <p class="karaoke-vi">${escapeHtml(p.vi)}</p>
        </div>
      `).join('');
    }

    // Bind click-to-speak on every karaoke item
    area.querySelectorAll('.karaoke-item').forEach((item) => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('[data-save-quote-idx]')) {
          e.stopPropagation();
          const qIdx = Number(e.target.closest('[data-save-quote-idx]').dataset.saveQuoteIdx);
          const q = (book.quotes || [])[qIdx];
          if (q) {
            toggleQuoteInNotebook(q.vi, book.title, book.author);
            renderActiveTier();
          }
          return;
        }
        const domIdx = Number(item.dataset.domIdx);
        buildPlaylistForScope('tier');
        const targetIdx = state.playlist.findIndex((p) => p.tier === state.activeTier && p.domIndex === domIdx);
        playFromIndex(targetIdx >= 0 ? targetIdx : 0);
      });
    });

    highlightActiveKaraokeItem();
  }

  function splitIntoReadableBlocks(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const sentences = clean.match(/[^.!?。！？]+[.!?。！？]*/g) || [clean];
    const blocks = [];
    let current = '';
    for (const s of sentences) {
      const trimmed = s.trim();
      if (!trimmed) continue;
      if ((current + ' ' + trimmed).length > 260 && current) {
        blocks.push(current.trim());
        current = trimmed;
      } else {
        current = current ? `${current} ${trimmed}` : trimmed;
      }
    }
    if (current.trim()) blocks.push(current.trim());
    return blocks;
  }

  /* ========================================================================
     5. Multi-Layer TTS Audio Player & Media Session API
     ======================================================================== */
  function createSilentAudioDataUri() {
    // Minimal 1-second 8kHz 8-bit silent WAV (base64) to keep MediaSession active on iOS/Android lock screens
    const sampleRate = 8000;
    const numSamples = 4000;
    const buffer = new ArrayBuffer(44 + numSamples);
    const view = new DataView(buffer);
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples, true);
    for (let i = 0; i < numSamples; i++) view.setUint8(44 + i, 128);
    const blob = new Blob([buffer], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  }

  function ensureSilentAudio() {
    if (!state.silentAudio) {
      const audio = new Audio(createSilentAudioDataUri());
      audio.loop = true;
      audio.volume = 0.01;
      state.silentAudio = audio;
    }
    return state.silentAudio;
  }

  function updateMediaSession(playing) {
    if (!('mediaSession' in navigator)) return;
    const book = state.activeBook;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: book ? book.title : 'Trợ Lý Nghe Sách Tinh Hoa',
        artist: book ? (book.author || 'Dr Xuân Hạnh') : 'Dr Xuân Hạnh',
        album: 'Sách Tinh Hoa — Dr Xuân Hạnh',
        artwork: [
          { src: './assets/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: './assets/icon-512.png', sizes: '512x512', type: 'image/png' }
        ]
      });
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => togglePlayPause());
      navigator.mediaSession.setActionHandler('pause', () => togglePlayPause());
      navigator.mediaSession.setActionHandler('stop', () => stopAudio());
      navigator.mediaSession.setActionHandler('previoustrack', () => stepChunk(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => stepChunk(1));
    } catch {
      // Ignore browsers with partial MediaSession support
    }
  }

  function rankVietnameseVoice(v) {
    const lang = (v.lang || '').toLowerCase();
    const name = (v.name || '').toLowerCase();
    let score = 0;
    if (lang.startsWith('vi')) score += 100;
    if (name.includes('vietnam') || name.includes('tiếng việt') || name.includes('hoaimy') || name.includes('namminh') || name.includes('linh')) score += 60;
    if (name.includes('natural') || name.includes('online') || name.includes('google') || name.includes('microsoft')) score += 30;
    if (name.includes('hoaimy')) score += 20;
    if (name.includes('linh')) score += 18;
    return score;
  }

  function setAudioDiag(msg, isWarn = false) {
    const el = $('audioDiagStrip');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.classList.remove('hidden');
    el.classList.toggle('is-warn', isWarn);
    el.textContent = msg;
  }

  function playGentleTestChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const now = ctx.currentTime;
      [523.25, 659.25].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.14);
        gain.gain.setValueAtTime(0.001, now + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.22, now + i * 0.14 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.14);
        osc.stop(now + i * 0.14 + 0.3);
      });
      setTimeout(() => { try { ctx.close(); } catch {} }, 800);
      return true;
    } catch {
      return false;
    }
  }

  function populateVoices() {
    const select = $('voiceSelect');
    const savedURI = localStorage.getItem(STORAGE_KEYS.voiceURI) || '';
    const raw = ('speechSynthesis' in window) ? (window.speechSynthesis.getVoices() || []) : [];

    const viVoices = raw
      .filter((v) => (v.lang || '').toLowerCase().startsWith('vi'))
      .sort((a, b) => rankVietnameseVoice(b) - rankVietnameseVoice(a));
    state.voices = viVoices;

    const options = [];
    // If browser has high-quality native Vietnamese voices (Edge HoaiMy/NamMinh, iPhone Linh, Android Google Tiếng Việt), put best one alongside cookie-free Online MP3
    viVoices.forEach((v) => {
      const shortName = v.name.replace(/^Microsoft\s+/i, '').replace(/\s*-\s*.*$/, '').slice(0, 22);
      options.push({ value: v.voiceURI, label: `🗣️ ${shortName} (Tiếng Việt)` });
    });
    options.push({ value: '__online_vi__', label: '🇻🇳 Nữ Tiếng Việt (Online MP3)' });
    options.push({ value: '__online_vi_alt__', label: '🇻🇳 Nữ Tiếng Việt (Kênh 2)' });

    select.innerHTML = options
      .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
      .join('');

    if (savedURI && options.some((o) => o.value === savedURI)) {
      state.selectedVoiceURI = savedURI;
      select.value = savedURI;
    } else if (viVoices.length && viVoices[0].name && /hoaimy|namminh|linh|google/i.test(viVoices[0].name)) {
      // Natural native Vietnamese voice available (Edge / iPhone / Android)
      state.selectedVoiceURI = viVoices[0].voiceURI;
      select.value = viVoices[0].voiceURI;
    } else {
      // Cookie-free Online Vietnamese MP3 works on every Windows Chrome / Firefox without Vietnamese OS voice pack
      state.selectedVoiceURI = '__online_vi__';
      select.value = '__online_vi__';
    }
  }

  function splitIntoSpeechChunks(text, maxLen = 148) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];

    const sentences = clean.match(/[^.!?。！？;:\n]+[.!?。！？;:\n]*/g) || [clean];
    const chunks = [];
    let current = '';

    for (const part of sentences) {
      const seg = part.trim();
      if (!seg) continue;
      if (seg.length > maxLen) {
        if (current) {
          chunks.push(current.trim());
          current = '';
        }
        // Further split long sentence by commas or spaces
        const subParts = seg.split(/(?<=,)\s+/);
        let subCur = '';
        for (const sp of subParts) {
          if ((subCur + ' ' + sp).length > maxLen && subCur) {
            chunks.push(subCur.trim());
            subCur = sp;
          } else {
            subCur = subCur ? `${subCur} ${sp}` : sp;
          }
        }
        if (subCur.trim()) chunks.push(subCur.trim());
      } else if ((current + ' ' + seg).length > maxLen && current) {
        chunks.push(current.trim());
        current = seg;
      } else {
        current = current ? `${current} ${seg}` : seg;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks;
  }

  function buildTierItems(book, tierNum) {
    const items = [];
    if (!book) return items;

    if (tierNum === 1) {
      const blocks = splitIntoReadableBlocks(book.overview || '');
      blocks.forEach((b, idx) => {
        splitIntoSpeechChunks(b).forEach((chunk) => {
          items.push({ text: chunk, tier: 1, domIndex: idx, label: 'Thẻ 1: Tổng quan' });
        });
      });
    } else if (tierNum === 2) {
      (book.keyPoints || []).forEach((kp, idx) => {
        const full = `${kp.title}. ${kp.detail}`;
        splitIntoSpeechChunks(full).forEach((chunk) => {
          items.push({ text: chunk, tier: 2, domIndex: idx, label: 'Thẻ 2: Luận điểm tinh hoa' });
        });
      });
    } else if (tierNum === 3) {
      (book.quotes || []).forEach((q, idx) => {
        splitIntoSpeechChunks(q.vi).forEach((chunk) => {
          items.push({ text: chunk, tier: 3, domIndex: idx, label: 'Thẻ 3: Trích dẫn đắt giá' });
        });
      });
    } else if (tierNum === 4) {
      const app = book.applications || {};
      const arr = [
        `Ứng dụng cho Thân: ${app.than || ''}`,
        `Ứng dụng cho Tâm: ${app.tam || ''}`,
        `Ứng dụng cho Trí: ${app.tri || ''}`
      ];
      arr.forEach((text, idx) => {
        splitIntoSpeechChunks(text).forEach((chunk) => {
          items.push({ text: chunk, tier: 4, domIndex: idx, label: 'Thẻ 4: Ứng dụng Thân – Tâm – Trí' });
        });
      });
    } else if (tierNum === 5) {
      (book.paragraphs || []).forEach((p, idx) => {
        splitIntoSpeechChunks(p.vi).forEach((chunk) => {
          items.push({ text: chunk, tier: 5, domIndex: idx, label: 'Thẻ 5: Toàn văn / Bản dịch' });
        });
      });
    }
    return items;
  }

  function buildPlaylistForScope(scope = 'tier') {
    state.playbackScope = scope;
    const book = state.activeBook;
    if (!book) {
      state.playlist = [];
      updatePlayerUI();
      return;
    }

    if (scope === 'all') {
      state.playlist = [
        { text: `Cuốn sách: ${book.title}. Tác giả: ${book.author || 'Tổng hợp'}.`, tier: 1, domIndex: 0, label: 'Giới thiệu sách' },
        ...buildTierItems(book, 1),
        ...buildTierItems(book, 2),
        ...buildTierItems(book, 3),
        ...buildTierItems(book, 4),
        ...buildTierItems(book, 5)
      ];
    } else if (scope === 'notebook') {
      state.playlist = state.notebook.flatMap((n, idx) =>
        splitIntoSpeechChunks(`${n.text}. Trích từ sách ${n.bookTitle}.`).map((chunk) => ({
          text: chunk,
          tier: 0,
          domIndex: idx,
          label: 'Sổ Tay Tâm Đắc'
        }))
      );
    } else {
      state.playlist = buildTierItems(book, state.activeTier);
    }

    state.currentIndex = 0;
    updatePlayerUI();
  }

  function highlightActiveKaraokeItem() {
    document.querySelectorAll('.karaoke-item.is-speaking').forEach((el) => el.classList.remove('is-speaking'));
    const current = state.playlist[state.currentIndex];
    if (!current || (!state.isPlaying && !state.isPaused)) return;

    if (current.tier && current.tier !== state.activeTier && state.playbackScope === 'all') {
      state.activeTier = current.tier;
      updateTierTabUI();
      renderActiveTier();
    }

    const activeEl = document.querySelector(`.karaoke-item[data-dom-idx="${current.domIndex}"]`);
    if (activeEl) {
      activeEl.classList.add('is-speaking');
      if (state.isPlaying && !state.vinylMode) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    if (state.vinylMode) {
      $('vinylCurrentSentence').textContent = current.text;
    }
  }

  function updatePlayerUI() {
    const total = state.playlist.length;
    const idx = Math.min(state.currentIndex, Math.max(0, total - 1));
    const current = state.playlist[idx];

    $('playerNowTitle').textContent = state.activeBook
      ? `${state.activeBook.title}${current ? ' • ' + current.label : ''}`
      : 'Sẵn sàng nghe sách';
    $('playerChunkCounter').textContent = total ? `Đoạn ${idx + 1} / ${total}` : 'Đoạn 0 / 0';

    const slider = $('playerSeekSlider');
    slider.max = String(Math.max(0, total - 1));
    slider.value = String(idx);

    // Estimate elapsed & total seconds
    const totalSec = state.playlist.reduce((sum, item) => sum + estimateSecondsForText(item.text, state.rate), 0);
    const elapsedSec = state.playlist.slice(0, idx).reduce((sum, item) => sum + estimateSecondsForText(item.text, state.rate), 0);
    $('playerTimeEstimate').textContent = `${formatDuration(elapsedSec)} / ${formatDuration(totalSec)}`;

    const playBtn = $('playPauseBtn');
    const heroBtn = $('heroPlayBtn');
    const dot = $('playingIndicatorDot');
    const disc = $('vinylDiscVisual');
    const shield = $('silentShieldBanner');

    if (state.isPlaying) {
      playBtn.textContent = '⏸ Tạm dừng';
      heroBtn.textContent = '⏸ Đang đọc — Bấm tạm dừng';
      dot.classList.add('is-active');
      disc.classList.add('is-spinning');
      const modeMsg = state.activeAudioMode === 'mp3'
        ? '🔊 Đang phát giọng đọc Tiếng Việt rõ nét — Bạn có thể chạm vào bất kỳ đoạn chữ nào để nghe từ đúng vị trí đó.'
        : state.activeAudioMode === 'speech'
          ? '🔊 Đang phát giọng đọc cài sẵn trên thiết bị — Chạm vào bất kỳ câu nào để nhảy đoạn.'
          : '🔇 Chế độ chữ chạy (chưa kết nối âm thanh) — Hãy kiểm tra loa thiết bị, tăng âm lượng hoặc kiểm tra mạng rồi bấm 🔊 Thử loa.';
      shield.innerHTML = `<span>${modeMsg}</span>`;
    } else if (state.isPaused) {
      playBtn.textContent = '▶ Tiếp tục';
      heroBtn.textContent = '▶ Tiếp tục nghe sách';
      dot.classList.remove('is-active');
      disc.classList.remove('is-spinning');
    } else {
      playBtn.textContent = '▶ Nghe';
      heroBtn.textContent = '▶ Nghe Sách Này Ngay';
      dot.classList.remove('is-active');
      disc.classList.remove('is-spinning');
      shield.innerHTML = '<span aria-hidden="true">🔕</span><span>Đang ở chế độ Im Lặng — Ứng dụng chỉ cất tiếng khi bạn chủ động bấm nút <strong>Nghe</strong> hoặc chạm vào một câu văn.</span>';
    }
  }

  function startChromeKeepAlive() {
    clearInterval(state.chromeKeepAliveId);
    // Workaround for Chromium desktop where speechSynthesis can silently pause after ~14s
    state.chromeKeepAliveId = setInterval(() => {
      if (state.isPlaying && window.speechSynthesis && window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }, 9000);
  }

  function getTtsAudioEl() {
    if (!state.ttsAudioEl) {
      state.ttsAudioEl = $('ttsAudioEl') || new Audio();
      state.ttsAudioEl.volume = 1.0;
      state.ttsAudioEl.muted = false;
    }
    return state.ttsAudioEl;
  }

  function buildOnlineTtsUrls(text, preferAlt = false) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const q = encodeURIComponent(clean);
    // Primary uses googleapis.com (cookie-free domain, avoids Google personal cookie / CAPTCHA blocks on signed-in Chrome)
    const primary = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=vi&q=${q}`;
    const alt = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q=${q}`;
    return preferAlt ? [alt, primary] : [primary, alt];
  }

  function advanceToNextChunk(token) {
    if (token !== state.ttsSessionToken || !state.isPlaying) return;
    state.currentIndex += 1;
    if (state.currentIndex < state.playlist.length) {
      setTimeout(() => {
        if (token === state.ttsSessionToken && state.isPlaying) {
          speakCurrentChunk();
        }
      }, 90);
    } else {
      stopAudio();
      showToast('🎉 Đã đọc xong trọn phần nội dung!');
    }
  }

  function playKaraokePacerFallback(item, token) {
    if (token !== state.ttsSessionToken || !state.isPlaying) return;
    state.activeAudioMode = 'silent_karaoke';
    updatePlayerUI();
    const ms = Math.max(2500, estimateSecondsForText(item.text, state.rate) * 1000);
    clearTimeout(state.karaokeTimerId);
    state.karaokeTimerId = setTimeout(() => advanceToNextChunk(token), ms);
  }

  function speakViaNativeSpeech(item, token, voiceObj, onFail) {
    if (!('speechSynthesis' in window)) {
      if (onFail) onFail();
      return;
    }
    state.activeAudioMode = 'speech';
    updatePlayerUI();

    const utter = new SpeechSynthesisUtterance(item.text);
    utter.lang = 'vi-VN';
    utter.rate = state.rate;
    utter.pitch = 1.0;
    utter.volume = 1.0;
    if (voiceObj) {
      utter.voice = voiceObj;
      utter.lang = voiceObj.lang || 'vi-VN';
    }

    let started = false;
    const startGuard = setTimeout(() => {
      if (!started && token === state.ttsSessionToken && state.isPlaying) {
        try { window.speechSynthesis.cancel(); } catch {}
        if (onFail) onFail();
      }
    }, 3200);

    utter.onstart = () => {
      started = true;
      clearTimeout(startGuard);
      if (token !== state.ttsSessionToken) return;
      state.activeAudioMode = 'speech';
      updatePlayerUI();
      updateMediaSession(true);
    };

    utter.onend = () => {
      clearTimeout(startGuard);
      advanceToNextChunk(token);
    };

    utter.onerror = (evt) => {
      clearTimeout(startGuard);
      if (token !== state.ttsSessionToken) return;
      if (evt.error === 'interrupted' || evt.error === 'canceled') return;
      if (onFail) onFail();
    };

    try { ensureSilentAudio().play().catch(() => {}); } catch {}
    startChromeKeepAlive();

    const needsCancel = window.speechSynthesis.speaking || window.speechSynthesis.pending;
    if (needsCancel) {
      window.speechSynthesis.cancel();
      setTimeout(() => {
        if (token === state.ttsSessionToken && state.isPlaying) {
          window.speechSynthesis.speak(utter);
        }
      }, 45);
    } else {
      window.speechSynthesis.speak(utter);
    }
  }

  function playViaOnlineMp3(item, token, preferAlt = false) {
    if (token !== state.ttsSessionToken || !state.isPlaying) return;
    const urls = buildOnlineTtsUrls(item.text, preferAlt);
    const audio = getTtsAudioEl();
    let urlIdx = 0;

    // Stop silent helper so real MP3 owns the audio session cleanly
    if (state.silentAudio) {
      try { state.silentAudio.pause(); } catch {}
    }

    const tryNextUrl = () => {
      if (token !== state.ttsSessionToken || !state.isPlaying) return;
      if (urlIdx >= urls.length) {
        // Fallback to native speechSynthesis if online MP3 unreachable (e.g. Offline)
        const nativeVi = state.voices[0] || null;
        speakViaNativeSpeech(item, token, nativeVi, () => playKaraokePacerFallback(item, token));
        return;
      }

      const srcUrl = urls[urlIdx++];
      audio.onended = null;
      audio.onerror = null;
      audio.onplaying = null;
      audio.pause();
      audio.src = srcUrl;
      audio.volume = 1.0;
      audio.muted = false;
      audio.playbackRate = Math.min(2.0, Math.max(0.5, state.rate));

      audio.onplaying = () => {
        if (token !== state.ttsSessionToken) return;
        state.activeAudioMode = 'mp3';
        audio.dataset.audioState = 'playing';
        updatePlayerUI();
        updateMediaSession(true);
        const dur = isFinite(audio.duration) ? formatDuration(audio.duration) : '...';
        setAudioDiag(`🔊 Đang phát MP3 Tiếng Việt (Đoạn ${state.currentIndex + 1}/${state.playlist.length} • Độ dài ${dur} • Âm lượng 100%)`);
      };

      audio.ontimeupdate = () => {
        if (token !== state.ttsSessionToken || !state.isPlaying) return;
        if (isFinite(audio.duration) && audio.duration > 0) {
          setAudioDiag(`🔊 Đang phát MP3 Tiếng Việt (${formatDuration(audio.currentTime)} / ${formatDuration(audio.duration)} • Âm lượng 100%)`);
        }
      };

      audio.onended = () => {
        if (token !== state.ttsSessionToken) return;
        advanceToNextChunk(token);
      };

      audio.onerror = () => {
        if (token !== state.ttsSessionToken || !state.isPlaying) return;
        const code = audio.error ? audio.error.code : 'unknown';
        setAudioDiag(`⚠️ Kênh MP3 ${urlIdx} gặp sự cố (mã ${code}), đang tự chuyển kênh dự phòng...`, true);
        tryNextUrl();
      };

      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => {
          if (token !== state.ttsSessionToken || !state.isPlaying) return;
          setAudioDiag(`⚠️ Trình duyệt chặn tự phát (${err && err.name ? err.name : 'Autoplay'}), đang thử kênh dự phòng...`, true);
          tryNextUrl();
        });
      }
    };

    state.activeAudioMode = 'mp3';
    tryNextUrl();
  }

  function speakCurrentChunk() {
    if (state.currentIndex >= state.playlist.length) {
      stopAudio();
      showToast('🎉 Đã hoàn thành phần nghe! Chúc bạn luôn an vui và minh mẫn.');
      return;
    }

    const token = ++state.ttsSessionToken;
    const item = state.playlist[state.currentIndex];
    clearTimeout(state.karaokeTimerId);

    state.isPlaying = true;
    state.isPaused = false;
    updatePlayerUI();
    highlightActiveKaraokeItem();
    updateMediaSession(true);

    const choice = state.selectedVoiceURI || '__online_vi__';
    if (choice === '__online_vi__' || choice === '__online_vi_alt__') {
      playViaOnlineMp3(item, token, choice === '__online_vi_alt__');
      return;
    }

    const nativeVoice = state.voices.find((v) => v.voiceURI === choice) || null;
    if (nativeVoice) {
      speakViaNativeSpeech(item, token, nativeVoice, () => playViaOnlineMp3(item, token, false));
    } else {
      playViaOnlineMp3(item, token, false);
    }
  }

  function testSpeakerOutput() {
    stopAudio();
    const chimeOk = playGentleTestChime();
    const audio = getTtsAudioEl();
    const sample = 'Xin chào! Giọng đọc sách tinh hoa của Bác sĩ Xuân Hạnh đã sẵn sàng phục vụ.';
    const urls = buildOnlineTtsUrls(sample, false);
    let idx = 0;

    setAudioDiag('⏳ Đang phát chuông nhẹ & kiểm tra giọng đọc Tiếng Việt...');

    const tryTest = () => {
      if (idx >= urls.length) {
        if ('speechSynthesis' in window) {
          const u = new SpeechSynthesisUtterance(sample);
          u.lang = 'vi-VN';
          if (state.voices[0]) u.voice = state.voices[0];
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(u);
          setAudioDiag('🗣️ Đang thử phát bằng giọng có sẵn trên thiết bị. Nếu không nghe tiếng, hãy kiểm tra loa máy tính/điện thoại.', true);
        } else {
          setAudioDiag('⚠️ Không phát được âm thanh. Hãy kiểm tra âm lượng loa hoặc tắt chế độ im lặng của máy.', true);
        }
        return;
      }
      audio.onplaying = () => {
        audio.dataset.audioState = 'playing';
        const msg = chimeOk
          ? '🔊 Loa & Giọng Tiếng Việt đang phát tốt (100%)! Nếu vẫn im lặng, hãy kiểm tra âm lượng loa Windows hoặc biểu tượng loa trên tab trình duyệt.'
          : '🔊 Giọng Tiếng Việt MP3 đang phát! Bấm ▶ Nghe để nghe sách ngay.';
        setAudioDiag(msg);
        showToast('🔊 Đang phát thử chuông & giọng Tiếng Việt!');
      };
      audio.onended = () => {
        audio.dataset.audioState = 'stopped';
        setAudioDiag('✅ Đã phát xong câu thử loa! Bấm ▶ Nghe để bắt đầu nghe sách.');
      };
      audio.onerror = () => tryTest();
      audio.pause();
      audio.src = urls[idx++];
      audio.volume = 1.0;
      audio.muted = false;
      audio.playbackRate = state.rate;
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => tryTest());
    };

    tryTest();
  }

  function playFromIndex(index) {
    if (!state.playlist.length) buildPlaylistForScope('tier');
    if (!state.playlist.length) {
      showToast('Chưa có nội dung để đọc.');
      return;
    }
    state.currentIndex = Math.max(0, Math.min(index, state.playlist.length - 1));
    speakCurrentChunk();
  }

  function playCurrentBook(startIdx = 0) {
    buildPlaylistForScope('all');
    playFromIndex(startIdx);
  }

  function togglePlayPause() {
    if (state.isPlaying) {
      state.ttsSessionToken++;
      state.isPlaying = false;
      state.isPaused = true;
      clearInterval(state.chromeKeepAliveId);
      clearTimeout(state.karaokeTimerId);
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      if (state.ttsAudioEl) { try { state.ttsAudioEl.pause(); } catch {} }
      if (state.silentAudio) state.silentAudio.pause();
      updatePlayerUI();
      updateMediaSession(false);
    } else if (state.isPaused && state.playlist.length) {
      speakCurrentChunk();
    } else {
      if (!state.playlist.length) buildPlaylistForScope('all');
      playFromIndex(state.currentIndex || 0);
    }
  }

  function stopAudio() {
    state.ttsSessionToken++;
    state.isPlaying = false;
    state.isPaused = false;
    state.activeAudioMode = 'idle';
    clearInterval(state.chromeKeepAliveId);
    clearTimeout(state.karaokeTimerId);
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (state.ttsAudioEl) {
      try {
        state.ttsAudioEl.onended = null;
        state.ttsAudioEl.onerror = null;
        state.ttsAudioEl.onplaying = null;
        state.ttsAudioEl.pause();
        state.ttsAudioEl.currentTime = 0;
        state.ttsAudioEl.dataset.audioState = 'stopped';
      } catch {}
    }
    if (state.silentAudio) {
      state.silentAudio.pause();
      state.silentAudio.currentTime = 0;
    }
    state.currentIndex = 0;
    document.querySelectorAll('.karaoke-item.is-speaking').forEach((el) => el.classList.remove('is-speaking'));
    setAudioDiag('');
    updatePlayerUI();
    updateMediaSession(false);
  }

  function stepChunk(delta) {
    if (!state.playlist.length) buildPlaylistForScope('tier');
    if (!state.playlist.length) return;
    const nextIdx = Math.max(0, Math.min(state.currentIndex + delta, state.playlist.length - 1));
    state.currentIndex = nextIdx;
    if (state.isPlaying) {
      speakCurrentChunk();
    } else {
      updatePlayerUI();
      highlightActiveKaraokeItem();
    }
  }

  function setSleepTimer(minutes) {
    clearInterval(state.sleepTimerId);
    state.sleepTimerId = null;
    const badge = $('sleepCountdownBadge');

    if (!minutes || minutes <= 0) {
      state.sleepEndTime = 0;
      badge.classList.add('hidden');
      badge.textContent = '';
      return;
    }

    state.sleepEndTime = Date.now() + minutes * 60 * 1000;
    badge.classList.remove('hidden');

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((state.sleepEndTime - Date.now()) / 1000));
      if (remaining <= 0) {
        clearInterval(state.sleepTimerId);
        state.sleepTimerId = null;
        badge.classList.add('hidden');
        $('sleepTimerSelect').value = '0';
        stopAudio();
        showToast('😴 Hết giờ hẹn ngủ — Đã tắt giọng đọc êm dịu. Chúc bạn ngủ thật ngon!');
        return;
      }
      badge.textContent = `😴 Còn ${formatDuration(remaining)}`;
    };

    tick();
    state.sleepTimerId = setInterval(tick, 1000);
    showToast(`😴 Đã hẹn tắt ngủ sau ${minutes} phút.`);
  }

  /* ========================================================================
     6. Auto-Language Detection, Free Public Translation & 5-Tier Distillation
     ======================================================================== */
  function isMostlyVietnamese(text) {
    const sample = String(text || '').slice(0, 1500);
    const vnChars = (sample.match(/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi) || []).length;
    const letters = (sample.match(/[a-zA-Zà-ỹ]/g) || []).length;
    if (letters < 15) return true;
    return (vnChars / letters) >= 0.06;
  }

  async function translateChunkToVietnamese(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return '';

    // Primary: Free public Google Translate GTX endpoint (Zero API Key)
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=vi&dt=t&q=${encodeURIComponent(trimmed)}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && Array.isArray(data[0])) {
          const translated = data[0].map((seg) => (seg && seg[0]) ? seg[0] : '').join('');
          if (translated.trim()) return translated.trim();
        }
      }
    } catch {
      // Fall through to MyMemory
    }

    // Fallback: Free public MyMemory API (Zero API Key)
    try {
      const shortText = trimmed.slice(0, 480);
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(shortText)}&langpair=en|vi`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const translated = data && data.responseData && data.responseData.translatedText;
        if (translated && !translated.toUpperCase().includes('MYMEMORY WARNING')) {
          return translated.trim();
        }
      }
    } catch {
      // Return original gracefully
    }

    return trimmed;
  }

  async function translateParagraphsIfNeeded(rawParagraphs, onProgress) {
    const joined = rawParagraphs.join(' ');
    if (isMostlyVietnamese(joined)) {
      return {
        wasTranslated: false,
        paragraphs: rawParagraphs.map((p) => ({ vi: p, orig: '' }))
      };
    }

    const limitParas = rawParagraphs.slice(0, 18); // Keep snappy on 4G
    const result = [];
    for (let i = 0; i < limitParas.length; i++) {
      if (onProgress) onProgress(`Đang tự động dịch sang tiếng Việt (${i + 1}/${limitParas.length})...`);
      const orig = limitParas[i];
      const vi = await translateChunkToVietnamese(orig.slice(0, 850));
      result.push({ vi: vi || orig, orig });
    }
    return {
      wasTranslated: true,
      paragraphs: result
    };
  }

  function cleanRawTextIntoParagraphs(rawText) {
    const normalized = String(rawText || '')
      .replace(/\r\n/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .trim();

    let parts = normalized
      .split(/\n{2,}/)
      .map((p) => p.replace(/\n+/g, ' ').trim())
      .filter((p) => p.length >= 25);

    if (parts.length <= 2) {
      // Split single long wall of text into comfortable paragraphs (~350 chars each)
      const sentences = normalized.replace(/\n+/g, ' ').match(/[^.!?。！？]+[.!?。！？]*/g) || [normalized];
      parts = [];
      let cur = '';
      for (const s of sentences) {
        const t = s.trim();
        if (!t) continue;
        if ((cur + ' ' + t).length > 360 && cur) {
          parts.push(cur.trim());
          cur = t;
        } else {
          cur = cur ? `${cur} ${t}` : t;
        }
      }
      if (cur.trim()) parts.push(cur.trim());
    }

    return parts.slice(0, 40);
  }

  function scoreSentenceForEssence(sentence, idx, total) {
    const len = sentence.length;
    if (len < 35 || len > 320) return -1;
    let score = 10;
    if (len >= 70 && len <= 220) score += 8;
    if (idx < Math.max(3, total * 0.2)) score += 4;
    if (/(cốt lõi|quan trọng|nguyên tắc|bí quyết|bài học|giá trị|sức khỏe|hạnh phúc|bình an|trí tuệ|thói quen|yêu thương|cuộc sống|thành công|tư duy|chìa khóa|meaning|health|habit|principle|wisdom|important|life)/i.test(sentence)) {
      score += 12;
    }
    if (/(“|”|"|—|:)/.test(sentence)) score += 3;
    return score;
  }

  function buildThanTamTriApplications(fullViText, title) {
    const lower = fullViText.toLowerCase();
    const isHealth = /(sức khỏe|bệnh|ngủ|ăn|dinh dưỡng|tim mạch|huyết áp|enzyme|thể dục|não|tế bào|y học|dưỡng sinh)/.test(lower);
    const isMind = /(tâm|hạnh phúc|bình an|lo âu|giận|yêu thương|thiền|buông|trái tim|cảm xúc|tha thứ)/.test(lower);

    return {
      than: isHealth
        ? `Áp dụng ngay các nguyên tắc sức khỏe từ "${title}": ưu tiên ăn lành, ngủ đúng giờ, uống đủ nước ấm và duy trì 20–30 phút vận động vừa sức mỗi ngày.`
        : `Dành 15–20 phút đi bộ thư thái hoặc thả lỏng cơ thể trong lúc nghe lại cuốn "${title}" để vừa khỏe thân thể vừa thấm sâu tri thức.`,
      tam: isMind
        ? `Thực hành hít thở chậm và giữ tâm thế bao dung, bình an theo tinh thần của "${title}" mỗi khi gặp áp lực hay bất đồng trong gia đình.`
        : `Nuôi dưỡng niềm vui học hỏi nhẹ nhàng, chia sẻ điều tâm đắc từ "${title}" cùng bạn bè, người thân để thêm gắn kết ấm áp.`,
      tri: `Chọn ra 1 luận điểm đắt giá nhất trong "${title}", lưu vào Sổ Tay Tâm Đắc và thực hành đều đặn trong 7 ngày tới để tri thức hóa thành thói quen sống.`
    };
  }

  async function createFiveTierBookFromRaw({
    title,
    originalTitle = '',
    author = 'Nguồn đọc của bạn',
    year = new Date().getFullYear(),
    category = 'Sách bạn thêm',
    coverImage = '',
    sourceLabel = 'Tự nhập liệu',
    rawText,
    onProgress
  }) {
    const rawParas = cleanRawTextIntoParagraphs(rawText);
    if (!rawParas.length) {
      throw new Error('Nội dung văn bản quá ngắn hoặc trống. Vui lòng cung cấp thêm nội dung để chắt lọc.');
    }

    if (onProgress) onProgress('Đang phân tích ngôn ngữ & dịch thuật (nếu cần)...');
    const { wasTranslated, paragraphs } = await translateParagraphsIfNeeded(rawParas, onProgress);

    if (onProgress) onProgress('Đang chắt lọc nội dung thành 5 tầng tinh hoa...');

    const fullVi = paragraphs.map((p) => p.vi).join(' ');
    const allSentences = (fullVi.match(/[^.!?。！？]+[.!?。！？]*/g) || [fullVi])
      .map((s) => s.trim())
      .filter((s) => s.length >= 25);

    // Tier 1: Overview (lead paragraphs synthesized cleanly)
    const overviewParts = paragraphs.slice(0, 2).map((p) => p.vi);
    const overview = overviewParts.join(' ').slice(0, 720) +
      (wasTranslated ? ' (Bản tiếng Việt được dịch tự động kèm đối chiếu song ngữ Gốc – Việt).' : '');

    // Tier 2: 5–7 Key Points
    const scored = allSentences
      .map((s, idx) => ({ s, idx, score: scoreSentenceForEssence(s, idx, allSentences.length) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    const chosenPoints = [];
    for (const item of scored) {
      if (chosenPoints.length >= 6) break;
      const tooSimilar = chosenPoints.some((c) => c.s.slice(0, 40) === item.s.slice(0, 40));
      if (!tooSimilar) chosenPoints.push(item);
    }
    chosenPoints.sort((a, b) => a.idx - b.idx);

    const keyPoints = (chosenPoints.length >= 3 ? chosenPoints : allSentences.slice(0, 5).map((s, idx) => ({ s, idx })))
      .map((item, i) => {
        const words = item.s.split(/\s+/);
        const shortHeading = words.slice(0, 8).join(' ').replace(/[,;:.!?]+$/, '');
        return {
          title: `${i + 1}. ${shortHeading}...`,
          detail: item.s
        };
      });

    // Tier 3: Memorable Quotes (match each quote cleanly to its corresponding original sentence, avoiding repeats)
    const quoteCandidates = allSentences
      .filter((s) => s.length >= 40 && s.length <= 210)
      .slice(0, 20);
    const quotes = [];
    const usedOrig = new Set();
    const step = Math.max(1, Math.floor(quoteCandidates.length / 4));
    for (let i = 0; i < quoteCandidates.length && quotes.length < 4; i += step) {
      const qVi = quoteCandidates[i];
      let matchedOrig = '';
      const matchingPara = paragraphs.find((p) => p.vi.includes(qVi.slice(0, 32)));
      if (matchingPara && matchingPara.orig) {
        const viSents = (matchingPara.vi.match(/[^.!?。！？]+[.!?。！？]*/g) || [matchingPara.vi]).map((s) => s.trim());
        const origSents = (matchingPara.orig.match(/[^.!?。！？]+[.!?。！？]*/g) || [matchingPara.orig]).map((s) => s.trim());
        const relIdx = viSents.findIndex((s) => s.includes(qVi.slice(0, 28)));
        const candidateOrig = (relIdx >= 0 && origSents[relIdx]) ? origSents[relIdx] : (origSents[quotes.length] || '');
        if (candidateOrig && !usedOrig.has(candidateOrig)) {
          usedOrig.add(candidateOrig);
          matchedOrig = candidateOrig.slice(0, 220);
        }
      }
      quotes.push({ vi: qVi, orig: matchedOrig });
    }
    if (!quotes.length && paragraphs[0]) {
      quotes.push({ vi: paragraphs[0].vi.slice(0, 200), orig: '' });
    }

    // Tier 4: Applications Thân - Tâm - Trí
    const applications = buildThanTamTriApplications(fullVi, title);

    const totalWords = fullVi.split(/\s+/).filter(Boolean).length;
    const readingMinutes = Math.max(1, Math.round(totalWords / 145));

    const gradients = [
      'linear-gradient(135deg, #7C2D12 0%, #B45309 60%, #D97706 100%)',
      'linear-gradient(135deg, #1B4D3E 0%, #2D6A4F 60%, #40916C 100%)',
      'linear-gradient(135deg, #1E3A5F 0%, #2C5282 60%, #4A7AB5 100%)',
      'linear-gradient(135deg, #4A235A 0%, #6C3483 60%, #8E44AD 100%)'
    ];
    const gradient = gradients[Math.floor(Math.random() * gradients.length)];

    const newBook = {
      id: 'user-' + slugify(title) + '-' + Date.now().toString(36),
      title: title || 'Tài liệu đọc & nghe',
      originalTitle,
      author,
      year,
      category,
      readingMinutes,
      coverGradient: gradient,
      coverImage,
      coverBadge: sourceLabel,
      sourceLabel,
      tags: wasTranslated ? ['Dịch song ngữ', sourceLabel, 'Thân - Tâm - Trí'] : [sourceLabel, 'Thân - Tâm - Trí'],
      overview,
      keyPoints,
      quotes,
      applications,
      paragraphs
    };

    await persistBookOffline(newBook);
    if (wasTranslated) {
      state.bilingual = true;
      $('bilingualCheckbox').checked = true;
    }
    selectBook(newBook, false);
    showToast(`✨ Đã chắt lọc 5 tầng cho "${newBook.title}" và lưu nghe Offline!`);
    return newBook;
  }

  /* ========================================================================
     7. Input Tab 1: Multi-Source Public Book Search (Zero API Key)
     ======================================================================== */
  async function searchPublicBooks(query) {
    const q = String(query || '').trim();
    if (!q) {
      setStatus('searchStatus', 'Vui lòng nhập tên cuốn sách hoặc tên tác giả để tra cứu.', 'error');
      return;
    }

    setStatus('searchStatus', `🔎 Đang tra cứu "${q}" từ Google Books, Open Library & Wikipedia (không cần khóa API)...`);
    $('searchResultsGrid').innerHTML = '';

    const [gbRes, olRes, wikiViRes, wikiEnRes] = await Promise.allSettled([
      fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=5`).then((r) => r.ok ? r.json() : null),
      fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=5&fields=key,title,author_name,first_publish_year,cover_i,subject,first_sentence`).then((r) => r.ok ? r.json() : null),
      fetch(`https://vi.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=3&format=json&origin=*`).then((r) => r.ok ? r.json() : null),
      fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q + ' book')}&srlimit=2&format=json&origin=*`).then((r) => r.ok ? r.json() : null)
    ]);

    const items = [];

    // 1. Vietnamese Wikipedia (prioritize exact/close title match first!)
    if (wikiViRes.status === 'fulfilled' && wikiViRes.value && wikiViRes.value.query) {
      const qLower = q.toLowerCase();
      const sortedWiki = [...(wikiViRes.value.query.search || [])].sort((a, b) => {
        const aHit = a.title.toLowerCase().includes(qLower) ? 1 : 0;
        const bHit = b.title.toLowerCase().includes(qLower) ? 1 : 0;
        return bHit - aHit;
      });
      for (const w of sortedWiki) {
        items.push({
          source: 'Wikipedia Tiếng Việt',
          wikiLang: 'vi',
          wikiTitle: w.title,
          title: w.title,
          author: 'Bách khoa Tri thức mở',
          year: '',
          cover: '',
          snippet: decodeHtmlEntities(w.snippet),
          rawText: ''
        });
      }
    }

    // 2. Google Books Public Volumes API
    if (gbRes.status === 'fulfilled' && gbRes.value && Array.isArray(gbRes.value.items)) {
      for (const g of gbRes.value.items) {
        const info = g.volumeInfo || {};
        if (!info.title) continue;
        const thumb = info.imageLinks ? (info.imageLinks.thumbnail || info.imageLinks.smallThumbnail || '').replace('http://', 'https://') : '';
        items.push({
          source: 'Google Books',
          title: info.title,
          author: (info.authors || ['Chưa rõ tác giả']).join(', '),
          year: (info.publishedDate || '').slice(0, 4),
          cover: thumb,
          snippet: info.description || info.subtitle || 'Sách tra cứu từ thư viện Google Books công khai.',
          rawText: info.description || ''
        });
      }
    }

    // 3. Open Library Search API
    if (olRes.status === 'fulfilled' && olRes.value && Array.isArray(olRes.value.docs)) {
      for (const d of olRes.value.docs) {
        if (!d.title) continue;
        const cover = d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '';
        const firstSentence = Array.isArray(d.first_sentence) ? d.first_sentence[0] : (d.first_sentence || '');
        const subjects = Array.isArray(d.subject) ? d.subject.slice(0, 6).join(', ') : '';
        items.push({
          source: 'Open Library',
          olKey: d.key,
          title: d.title,
          author: (d.author_name || ['Chưa rõ tác giả']).join(', '),
          year: d.first_publish_year || '',
          cover,
          snippet: firstSentence || (subjects ? `Chủ đề chính: ${subjects}` : 'Ấn phẩm từ thư viện mở toàn cầu Open Library.'),
          rawText: [firstSentence, subjects ? `Chủ đề chính của sách: ${subjects}.` : ''].filter(Boolean).join('\n\n')
        });
      }
    }

    // 4. English Wikipedia
    if (wikiEnRes.status === 'fulfilled' && wikiEnRes.value && wikiEnRes.value.query) {
      for (const w of wikiEnRes.value.query.search || []) {
        items.push({
          source: 'Wikipedia (Anh → Dịch Việt)',
          wikiLang: 'en',
          wikiTitle: w.title,
          title: w.title,
          author: 'Wikipedia Encyclopedia',
          year: '',
          cover: '',
          snippet: decodeHtmlEntities(w.snippet),
          rawText: ''
        });
      }
    }

    if (!items.length) {
      setStatus('searchStatus', `Không tìm thấy kết quả trực tuyến cho "${q}". Hãy thử từ khóa ngắn gọn hơn hoặc kiểm tra kết nối mạng.`, 'error');
      return;
    }

    setStatus('searchStatus', `✅ Tìm thấy ${items.length} kết quả từ kho sách mở toàn cầu. Bấm vào cuốn bạn muốn để chắt lọc & nghe ngay!`, 'success');

    const grid = $('searchResultsGrid');
    grid.innerHTML = items.map((item, idx) => `
      <div class="search-result-card">
        <div class="search-result-top">
          <div class="result-thumb">
            ${item.cover ? `<img src="${escapeHtml(item.cover)}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;">` : '📖'}
          </div>
          <div class="result-meta">
            <h3>${escapeHtml(item.title)}</h3>
            <p class="result-author">${escapeHtml(item.author)}${item.year ? ` (${escapeHtml(item.year)})` : ''}</p>
            <span class="result-source-tag">${escapeHtml(item.source)}</span>
          </div>
        </div>
        <p class="result-snippet">${escapeHtml(item.snippet)}</p>
        <button type="button" class="btn-md btn-brand" data-pick-result="${idx}">✨ Chắt lọc 5 tầng &amp; Nghe</button>
      </div>
    `).join('');

    grid.querySelectorAll('[data-pick-result]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = items[Number(btn.dataset.pickResult)];
        if (!item) return;
        btn.disabled = true;
        btn.textContent = '⏳ Đang tổng hợp nội dung...';
        try {
          await hydrateAndOpenSearchResult(item);
        } catch (err) {
          setStatus('searchStatus', err.message || 'Không thể xử lý kết quả này.', 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = '✨ Chắt lọc 5 tầng & Nghe';
        }
      });
    });
  }

  async function fetchWikipediaExtract(lang, title) {
    const url = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages&explaintext=1&exchars=5500&pithumbsize=300&titles=${encodeURIComponent(title)}&format=json&origin=*`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const pages = data && data.query && data.query.pages;
    if (!pages) return null;
    const firstPage = Object.values(pages)[0];
    if (!firstPage || firstPage.missing) return null;
    return {
      title: firstPage.title,
      extract: firstPage.extract || '',
      thumbnail: firstPage.thumbnail ? firstPage.thumbnail.source : ''
    };
  }

  async function hydrateAndOpenSearchResult(item) {
    let fullText = item.rawText || '';
    let cover = item.cover || '';

    setStatus('searchStatus', `⏳ Đang tải thông tin chi tiết cho "${item.title}"...`);

    if (item.wikiLang && item.wikiTitle) {
      const wiki = await fetchWikipediaExtract(item.wikiLang, item.wikiTitle);
      if (wiki && wiki.extract) {
        fullText = wiki.extract;
        if (wiki.thumbnail && !cover) cover = wiki.thumbnail;
      }
    } else if (item.olKey) {
      try {
        const res = await fetch(`https://openlibrary.org${item.olKey}.json`);
        if (res.ok) {
          const work = await res.json();
          const desc = typeof work.description === 'string' ? work.description : (work.description && work.description.value);
          if (desc) fullText = `${desc}\n\n${fullText}`;
        }
      } catch {
        // keep snippet
      }
    }

    // If description is short (< 350 chars), enrich from Vietnamese/English Wikipedia automatically
    if (fullText.length < 350) {
      for (const lang of ['vi', 'en']) {
        try {
          const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(item.title)}&srlimit=1&format=json&origin=*`;
          const sRes = await fetch(searchUrl).then((r) => r.ok ? r.json() : null);
          const hit = sRes && sRes.query && sRes.query.search && sRes.query.search[0];
          if (hit) {
            const wiki = await fetchWikipediaExtract(lang, hit.title);
            if (wiki && wiki.extract && wiki.extract.length > 200) {
              fullText = `${fullText}\n\n${wiki.extract}`.trim();
              if (wiki.thumbnail && !cover) cover = wiki.thumbnail;
              break;
            }
          }
        } catch {
          // continue
        }
      }
    }

    if (fullText.length < 80) {
      fullText = `${item.title} của tác giả ${item.author}. ${item.snippet} Đây là một tác phẩm đáng đọc giúp mở rộng góc nhìn, bồi đắp tri thức và nuôi dưỡng đời sống tinh thần phong phú hơn mỗi ngày.`;
    }

    await createFiveTierBookFromRaw({
      title: item.title,
      author: item.author,
      year: item.year || '',
      category: 'Tra cứu trực tuyến',
      coverImage: cover,
      sourceLabel: item.source,
      rawText: fullText,
      onProgress: (msg) => setStatus('searchStatus', '⏳ ' + msg)
    });

    setStatus('searchStatus', `✅ Đã mở cuốn "${item.title}" trong Trình đọc & Nghe 5 tầng phía dưới!`, 'success');
    $('readerSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ========================================================================
     8. Input Tab 2: Browser OCR (Tesseract.js Lazy-Loaded)
     ======================================================================== */
  async function handleOcrImageFile(file) {
    if (!file) return;
    const progressWrap = $('ocrProgressWrap');
    const progressText = $('ocrProgressText');
    const progressPct = $('ocrProgressPct');
    const progressBar = $('ocrProgressBar');
    const resultBox = $('ocrResultBox');

    const imgUrl = URL.createObjectURL(file);
    $('ocrPreviewImg').src = imgUrl;
    resultBox.classList.remove('hidden');
    progressWrap.classList.remove('hidden');
    progressText.textContent = 'Đang tải bộ nhận diện chữ Tesseract.js (lần đầu mất vài giây)...';
    progressPct.textContent = '10%';
    progressBar.style.width = '10%';

    try {
      await loadExternalScript(
        'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
        () => Boolean(window.Tesseract)
      );

      const lang = $('ocrLangSelect').value || 'vie+eng';
      progressText.textContent = 'Đang nhận diện chữ trên ảnh...';

      const { data } = await window.Tesseract.recognize(file, lang, {
        logger: (m) => {
          if (!m) return;
          const pct = Math.min(99, Math.max(12, Math.round((m.progress || 0) * 100)));
          progressPct.textContent = `${pct}%`;
          progressBar.style.width = `${pct}%`;
          if (m.status === 'loading language traineddata') {
            progressText.textContent = 'Đang tải gói ngôn ngữ Tiếng Việt & Tiếng Anh...';
          } else if (m.status === 'recognizing text') {
            progressText.textContent = `Đang đọc chữ trên ảnh (${pct}%)...`;
          }
        }
      });

      const recognized = (data && data.text ? data.text : '').replace(/\n{3,}/g, '\n\n').trim();
      progressPct.textContent = '100%';
      progressBar.style.width = '100%';
      progressText.textContent = recognized
        ? '✅ Đã nhận diện xong! Bạn có thể bấm "Tra cứu sách" hoặc "Chắt lọc & Nghe ngay".'
        : '⚠️ Ảnh hơi mờ nên chưa đọc rõ chữ. Hãy thử chụp gần hơn và đủ sáng hơn nhé.';
      $('ocrExtractedText').value = recognized;
    } catch (err) {
      progressText.textContent = '❌ Không thể tải bộ OCR khi mất mạng hoặc ảnh không hợp lệ: ' + (err.message || '');
    }
  }

  /* ========================================================================
     9. Input Tab 3: Clean URL Extraction (Jina Reader + Wikipedia + Fallback)
     ======================================================================== */
  async function extractFromUrl(rawUrl) {
    let urlStr = String(rawUrl || '').trim();
    if (!urlStr) {
      setStatus('urlStatus', 'Vui lòng dán đường dẫn (URL) trang sách hoặc bài viết.', 'error');
      return;
    }
    if (!/^https?:\/\//i.test(urlStr)) {
      urlStr = 'https://' + urlStr;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(urlStr);
    } catch {
      setStatus('urlStatus', 'Đường link chưa đúng định dạng. Vui lòng kiểm tra lại.', 'error');
      return;
    }

    setStatus('urlStatus', '🔗 Đang trích xuất văn bản sạch từ đường link (không cần khóa API)...');

    let title = parsedUrl.hostname.replace(/^www\./, '');
    let extractedText = '';
    let coverImage = '';

    // Fast, 100% CORS-safe path for Wikipedia URLs
    const wikiMatch = parsedUrl.hostname.match(/^([a-z]{2,3})\.wikipedia\.org$/i);
    if (wikiMatch && parsedUrl.pathname.startsWith('/wiki/')) {
      const lang = wikiMatch[1].toLowerCase();
      const pageTitle = decodeURIComponent(parsedUrl.pathname.replace(/^\/wiki\//, '')).replace(/_/g, ' ');
      const wiki = await fetchWikipediaExtract(lang, pageTitle);
      if (wiki && wiki.extract) {
        title = wiki.title;
        extractedText = wiki.extract;
        coverImage = wiki.thumbnail || '';
      }
    }

    // Primary public reader endpoint: Jina Reader (Zero API Key)
    if (!extractedText) {
      try {
        const jinaRes = await fetch(`https://r.jina.ai/${urlStr}`, {
          headers: { Accept: 'text/plain' }
        });
        if (jinaRes.ok) {
          const md = await jinaRes.text();
          const titleMatch = md.match(/^Title:\s*(.+)$/m);
          if (titleMatch) title = titleMatch[1].trim();
          const cleaned = md
            .replace(/^Title:.*$/gm, '')
            .replace(/^URL Source:.*$/gm, '')
            .replace(/^Published Time:.*$/gm, '')
            .replace(/^Markdown Content:.*$/gm, '')
            .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
            .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/^#+\s*/gm, '')
            .replace(/[*_`>#]/g, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          const isBotGate = /(human verification|verify you are human|just a moment\.\.\.|checking your browser|access denied|enable javascript and cookies)/i.test(cleaned.slice(0, 600));
          if (cleaned.length > 150 && !isBotGate) extractedText = cleaned;
        }
      } catch {
        // Fallback below
      }
    }

    // Fallback public CORS proxy + DOMParser HTML readability extractor
    if (!extractedText) {
      try {
        const proxyRes = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(urlStr)}`);
        if (proxyRes.ok) {
          const html = await proxyRes.text();
          const doc = new DOMParser().parseFromString(html, 'text/html');
          if (doc.title) title = doc.title.trim();
          doc.querySelectorAll('script, style, nav, header, footer, aside, noscript, iframe').forEach((n) => n.remove());
          const root = doc.querySelector('article, main, [role="main"]') || doc.body;
          const paras = Array.from(root.querySelectorAll('p, h2, h3, li'))
            .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
            .filter((t) => t.length > 30);
          extractedText = paras.join('\n\n');
        }
      } catch {
        // handled below
      }
    }

    if (!extractedText || extractedText.length < 80) {
      setStatus('urlStatus', 'Trang web này chặn truy cập tự động. Bạn hãy sao chép văn bản bài viết và dán vào thẻ "✍️ Văn bản & Giọng nói" để nghe ngay nhé!', 'error');
      return;
    }

    await createFiveTierBookFromRaw({
      title,
      author: parsedUrl.hostname.replace(/^www\./, ''),
      category: 'Bài viết từ Link',
      coverImage,
      sourceLabel: 'Trích xuất URL',
      rawText: extractedText.slice(0, 14000),
      onProgress: (msg) => setStatus('urlStatus', '⏳ ' + msg)
    });

    setStatus('urlStatus', `✅ Đã trích xuất & chắt lọc xong bài "${title}"!`, 'success');
    $('readerSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ========================================================================
     10. Input Tab 4: Multi-Format File Reader (PDF, EPUB, DOCX, TXT)
     ======================================================================== */
  async function handleBookFileUpload(file) {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const cleanTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

    setStatus('fileStatus', `📂 Đang đọc tệp "${file.name}" trực tiếp trên trình duyệt...`);

    try {
      let text = '';

      if (ext === 'txt') {
        text = await file.text();
      } else if (ext === 'pdf') {
        setStatus('fileStatus', '⏳ Đang tải trình đọc PDF.js (tải một lần duy nhất)...');
        await loadExternalScript(
          'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
          () => Boolean(window.pdfjsLib)
        );
        window.pdfjsLib.GlobalWorkerOptions.workerSrc =
          'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

        const arrayBuffer = await file.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        const maxPages = Math.min(pdf.numPages, 60);
        const pageTexts = [];
        for (let p = 1; p <= maxPages; p++) {
          setStatus('fileStatus', `📄 Đang đọc trang ${p} / ${maxPages} của tệp PDF...`);
          const page = await pdf.getPage(p);
          const content = await page.getTextContent();
          const line = content.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim();
          if (line) pageTexts.push(line);
        }
        text = pageTexts.join('\n\n');
        if (!text.trim()) {
          throw new Error('Tệp PDF này là bản scan dạng ảnh (không có lớp chữ). Hãy chụp/xuất trang sang ảnh và dùng thẻ "📷 Ảnh bìa / Trang sách (OCR)" nhé!');
        }
      } else if (ext === 'docx') {
        setStatus('fileStatus', '⏳ Đang tải trình đọc Word Mammoth.js...');
        await loadExternalScript(
          'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js',
          () => Boolean(window.mammoth)
        );
        const arrayBuffer = await file.arrayBuffer();
        const res = await window.mammoth.extractRawText({ arrayBuffer });
        text = res.value || '';
      } else if (ext === 'epub') {
        setStatus('fileStatus', '⏳ Đang tải trình giải nén sách EPUB (JSZip)...');
        await loadExternalScript(
          'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
          () => Boolean(window.JSZip)
        );
        const zip = await window.JSZip.loadAsync(file);
        const parser = new DOMParser();

        // Find OPF spine order
        let chapterPaths = [];
        const containerFile = zip.file('META-INF/container.xml');
        if (containerFile) {
          const cXml = parser.parseFromString(await containerFile.async('string'), 'application/xml');
          const rootEl = cXml.querySelector('rootfile');
          const opfPath = rootEl ? rootEl.getAttribute('full-path') : '';
          if (opfPath && zip.file(opfPath)) {
            const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
            const opfXml = parser.parseFromString(await zip.file(opfPath).async('string'), 'application/xml');
            const manifest = new Map();
            opfXml.querySelectorAll('manifest > item').forEach((it) => {
              manifest.set(it.getAttribute('id'), baseDir + it.getAttribute('href'));
            });
            opfXml.querySelectorAll('spine > itemref').forEach((ref) => {
              const href = manifest.get(ref.getAttribute('idref'));
              if (href) chapterPaths.push(href);
            });
          }
        }
        if (!chapterPaths.length) {
          chapterPaths = Object.keys(zip.files).filter((k) => /\.(xhtml|html|htm)$/i.test(k)).sort();
        }

        const sections = [];
        for (const path of chapterPaths.slice(0, 35)) {
          const entry = zip.file(path) || zip.file(decodeURIComponent(path));
          if (!entry) continue;
          const htmlStr = await entry.async('string');
          const doc = parser.parseFromString(htmlStr, 'text/html');
          const bodyText = (doc.body ? doc.body.textContent : '').replace(/\s+/g, ' ').trim();
          if (bodyText.length > 40) sections.push(bodyText);
        }
        text = sections.join('\n\n');
      } else {
        throw new Error('Định dạng tệp chưa được hỗ trợ. Vui lòng chọn tệp .PDF, .EPUB, .DOCX hoặc .TXT.');
      }

      if (!text.trim()) {
        throw new Error('Không đọc được văn bản từ tệp này.');
      }

      await createFiveTierBookFromRaw({
        title: cleanTitle || 'Sách tải từ máy',
        author: `Tệp ${ext.toUpperCase()} cá nhân`,
        category: 'Sách từ tệp cá nhân',
        sourceLabel: `Tệp .${ext.toUpperCase()}`,
        rawText: text.slice(0, 20000),
        onProgress: (msg) => setStatus('fileStatus', '⏳ ' + msg)
      });

      setStatus('fileStatus', `✅ Đã mở tệp "${file.name}" thành công! Bấm ▶ Nghe ở khung dưới để thưởng thức.`, 'success');
      $('readerSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      setStatus('fileStatus', '❌ ' + (err.message || 'Lỗi khi đọc tệp.'), 'error');
    }
  }

  /* ========================================================================
     11. Input Tab 5: Voice Input (Web Speech API)
     ======================================================================== */
  function startVoiceInput(targetInputId, buttonEl, onComplete) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Trình duyệt hiện tại chưa hỗ trợ nhập bằng giọng nói. Hãy dùng Chrome hoặc Edge trên điện thoại/máy tính.');
      return;
    }

    if (state.activeRecognition) {
      state.activeRecognition.stop();
      state.activeRecognition = null;
      return;
    }

    const rec = new SpeechRec();
    rec.lang = 'vi-VN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    state.activeRecognition = rec;

    const origLabel = buttonEl.textContent;
    buttonEl.classList.add('voice-recording');
    buttonEl.textContent = '🔴 Đang nghe... (Nói ngay)';

    rec.onresult = (e) => {
      const transcript = (e.results[0] && e.results[0][0] && e.results[0][0].transcript) || '';
      const inputEl = $(targetInputId);
      if (inputEl && transcript) {
        inputEl.value = inputEl.tagName === 'TEXTAREA' && inputEl.value.trim()
          ? `${inputEl.value.trim()} ${transcript}`
          : transcript;
        showToast(`🎙️ Đã nhận giọng nói: "${transcript}"`);
        if (onComplete) onComplete(transcript);
      }
    };

    rec.onerror = () => {
      showToast('Chưa nghe rõ giọng nói hoặc chưa cấp quyền Micro. Hãy thử lại nhé.');
    };

    rec.onend = () => {
      buttonEl.classList.remove('voice-recording');
      buttonEl.textContent = origLabel;
      state.activeRecognition = null;
    };

    rec.start();
  }

  /* ========================================================================
     12. Export, Copy Summary & Web Share API
     ======================================================================== */
  function buildPlainTextSummary(book) {
    if (!book) return '';
    const lines = [
      '============================================================',
      `SÁCH TINH HOA: ${book.title.toUpperCase()}`,
      `Tác giả: ${book.author || 'Tổng hợp'}${book.year ? ` (${book.year})` : ''}`,
      'Nguồn: Trợ Lý Dịch & Nghe Sách Tinh Hoa — Dr Xuân Hạnh',
      '============================================================',
      '',
      '1. TỔNG QUAN & GIÁ TRỊ CỐT LÕI',
      book.overview || '',
      '',
      '2. LUẬN ĐIỂM TINH HOA NHẤT',
      ...(book.keyPoints || []).map((kp) => `- ${kp.title}: ${kp.detail}`),
      '',
      '3. NHỮNG CÂU TRÍCH DẪN ĐẮT GIÁ',
      ...(book.quotes || []).map((q) => `• “${q.vi}”${q.orig ? `\n  (${q.orig})` : ''}`),
      '',
      '4. GỢI Ý ỨNG DỤNG THÂN – TÂM – TRÍ',
      `- Thân (Sức khỏe): ${(book.applications && book.applications.than) || ''}`,
      `- Tâm (Bình an): ${(book.applications && book.applications.tam) || ''}`,
      `- Trí (Minh triết): ${(book.applications && book.applications.tri) || ''}`,
      '',
      '5. TOÀN VĂN / BẢN DỊCH CHI TIẾT',
      ...(book.paragraphs || []).map((p) => p.orig && state.bilingual ? `[Gốc] ${p.orig}\n[Việt] ${p.vi}\n` : `${p.vi}\n`)
    ];
    return lines.join('\n');
  }

  async function copyTextSafe(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(okMsg);
    }
  }

  function downloadTxtFile(filename, content) {
    const blob = new Blob(['\uFEFF' + content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`⬇️ Đã tải về tệp ${filename}`);
  }

  function getShareableLink() {
    const loc = window.location.href;
    if (loc.startsWith('http://127.0.0.1') || loc.startsWith('http://localhost') || loc.startsWith('file://')) {
      return PUBLIC_SHARE_URL;
    }
    return loc.split('#')[0];
  }

  async function shareApplicationOrBook(book = null) {
    const shareUrl = getShareableLink();
    const shareTitle = book
      ? `Nghe sách tinh hoa: ${book.title} — Dr Xuân Hạnh`
      : 'Trợ Lý Dịch & Nghe Sách Tinh Hoa — Dr Xuân Hạnh';
    const shareText = book
      ? `Mời bạn cùng nghe bản tóm tắt 5 tầng cuốn "${book.title}" (${book.author}) trên Trợ Lý Sách Tinh Hoa — Dr Xuân Hạnh (chạm là nghe, miễn phí, không cần khóa API):`
      : 'Gửi tặng bạn Trợ Lý Dịch & Nghe Sách Tinh Hoa — Dr Xuân Hạnh: chữ to rõ nét, chạm là nghe ngay 12 sách kinh điển & dịch sách miễn phí hoàn toàn!';

    if (navigator.share) {
      try {
        await navigator.share({ title: shareTitle, text: shareText, url: shareUrl });
        showToast('🎉 Cảm ơn bạn đã chia sẻ tri thức hay tới bạn bè!');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    $('shareUrlInput').value = shareUrl;
    $('shareModal').classList.remove('hidden');
  }

  /* ========================================================================
     13. Event Wiring & Bootstrap
     ======================================================================== */
  function bindEvents() {
    // Font size & Theme buttons
    document.querySelectorAll('.font-btn').forEach((btn) => {
      btn.addEventListener('click', () => applyFontSize(btn.dataset.fontSize));
    });
    document.querySelectorAll('.theme-btn').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.dataset.themeSet));
    });

    // Studio toggle & Library jump
    $('toggleInputStudioBtn').addEventListener('click', () => {
      const sec = $('inputStudioSection');
      sec.classList.remove('hidden');
      sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('collapseStudioBtn').addEventListener('click', () => {
      const sec = $('inputStudioSection');
      const isCollapsed = sec.classList.toggle('studio-collapsed');
      const panels = sec.querySelectorAll('.source-tabs, .source-panel');
      panels.forEach((p) => {
        if (isCollapsed) p.style.display = 'none';
        else p.style.display = '';
      });
      $('collapseStudioBtn').textContent = isCollapsed ? 'Mở rộng ▼' : 'Thu gọn ▲';
    });
    $('jumpToLibraryBtn').addEventListener('click', () => {
      $('librarySection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // 5 Source Tabs
    document.querySelectorAll('.source-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.sourceTab;
        document.querySelectorAll('.source-tab').forEach((t) => {
          const active = t.dataset.sourceTab === target;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.source-panel').forEach((p) => {
          p.classList.toggle('active', p.id === `panel-${target}`);
        });
      });
    });

    // Tab 1: Search
    $('runBookSearchBtn').addEventListener('click', () => searchPublicBooks($('bookSearchInput').value));
    $('bookSearchInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') searchPublicBooks($('bookSearchInput').value);
    });
    $('voiceSearchBtn').addEventListener('click', () => {
      startVoiceInput('bookSearchInput', $('voiceSearchBtn'), (q) => searchPublicBooks(q));
    });
    document.querySelectorAll('.suggest-pill[data-query]').forEach((pill) => {
      pill.addEventListener('click', () => {
        $('bookSearchInput').value = pill.dataset.query;
        searchPublicBooks(pill.dataset.query);
      });
    });

    // Tab 2: OCR
    $('ocrGalleryInput').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) handleOcrImageFile(e.target.files[0]);
      e.target.value = '';
    });
    $('ocrCameraInput').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) handleOcrImageFile(e.target.files[0]);
      e.target.value = '';
    });
    $('ocrSearchBookBtn').addEventListener('click', () => {
      const txt = $('ocrExtractedText').value.trim();
      if (!txt) {
        showToast('Chưa có chữ nhận diện để tra cứu.');
        return;
      }
      const firstLine = txt.split(/\n+/).map((l) => l.trim()).filter((l) => l.length > 2).slice(0, 2).join(' ').slice(0, 80);
      $('tabBtnSearch').click();
      $('bookSearchInput').value = firstLine;
      searchPublicBooks(firstLine);
    });
    $('ocrDistillReadBtn').addEventListener('click', async () => {
      const txt = $('ocrExtractedText').value.trim();
      if (txt.length < 25) {
        showToast('Văn bản nhận diện hơi ngắn. Bạn có thể gõ bổ sung rồi bấm lại nhé.');
        return;
      }
      const firstLine = txt.split(/\n+/)[0].trim().slice(0, 60) || 'Trang sách chụp OCR';
      await createFiveTierBookFromRaw({
        title: firstLine,
        author: 'Ảnh chụp trang sách (OCR)',
        category: 'Trang sách chụp ảnh',
        sourceLabel: 'Nhận diện ảnh OCR',
        rawText: txt
      });
      $('readerSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Tab 3: URL
    $('runUrlExtractBtn').addEventListener('click', () => extractFromUrl($('urlExtractInput').value));
    $('urlExtractInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') extractFromUrl($('urlExtractInput').value);
    });
    document.querySelectorAll('.url-sample-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        $('urlExtractInput').value = pill.dataset.url;
        extractFromUrl(pill.dataset.url);
      });
    });

    // Tab 4: File upload & drag-drop
    const dropZone = $('fileDropZone');
    const fileInput = $('bookFileInput');
    dropZone.addEventListener('click', () => fileInput.click());
    dropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleBookFileUpload(e.dataTransfer.files[0]);
      }
    });
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) handleBookFileUpload(e.target.files[0]);
      e.target.value = '';
    });

    // Tab 5: Manual Text & Voice Dictation
    $('voiceDictateBtn').addEventListener('click', () => {
      startVoiceInput('manualContentInput', $('voiceDictateBtn'));
    });
    $('manualClearBtn').addEventListener('click', () => {
      $('manualTitleInput').value = '';
      $('manualContentInput').value = '';
      setStatus('manualStatus', '');
    });
    $('manualProcessBtn').addEventListener('click', async () => {
      const content = $('manualContentInput').value.trim();
      const title = $('manualTitleInput').value.trim() || content.split(/[.!?\n]/)[0].slice(0, 60) || 'Bài đọc của tôi';
      if (content.length < 30) {
        setStatus('manualStatus', 'Vui lòng nhập hoặc đọc ít nhất một vài câu văn để hệ thống chắt lọc & đọc thành tiếng.', 'error');
        return;
      }
      try {
        await createFiveTierBookFromRaw({
          title,
          author: 'Ghi chú & Bài đọc cá nhân',
          category: 'Văn bản cá nhân',
          sourceLabel: 'Nhập tay / Giọng nói',
          rawText: content,
          onProgress: (msg) => setStatus('manualStatus', '⏳ ' + msg)
        });
        setStatus('manualStatus', `✅ Đã xử lý xong "${title}"!`, 'success');
        $('readerSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (err) {
        setStatus('manualStatus', '❌ ' + err.message, 'error');
      }
    });

    // Library controls
    document.querySelectorAll('[data-lib-mode]').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.libraryMode = tab.dataset.libMode;
        document.querySelectorAll('[data-lib-mode]').forEach((t) => {
          const active = t.dataset.libMode === state.libraryMode;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        $('categoryPills').classList.toggle('hidden', state.libraryMode === 'saved');
        renderLibraryShelf();
      });
    });

    $('libraryFilterInput').addEventListener('input', (e) => {
      state.libraryFilter = e.target.value;
      renderLibraryShelf();
    });

    // 5-Tier tabs
    document.querySelectorAll('.tier-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const nextTier = Number(tab.dataset.tier);
        state.activeTier = nextTier;
        updateTierTabUI();
        renderActiveTier();
        if (!state.isPlaying) {
          buildPlaylistForScope('tier');
        }
      });
    });

    // Reader controls
    $('heroPlayBtn').addEventListener('click', () => {
      if (state.isPlaying) {
        togglePlayPause();
      } else {
        playCurrentBook(0);
      }
    });

    $('playCurrentTierBtn').addEventListener('click', () => {
      buildPlaylistForScope('tier');
      playFromIndex(0);
    });

    $('playAllTiersBtn').addEventListener('click', () => {
      playCurrentBook(0);
    });

    $('bilingualCheckbox').addEventListener('change', (e) => {
      state.bilingual = e.target.checked;
      localStorage.setItem(STORAGE_KEYS.bilingual, state.bilingual ? '1' : '0');
      renderActiveTier();
    });

    const toggleVinyl = (forceVal) => {
      state.vinylMode = typeof forceVal === 'boolean' ? forceVal : !state.vinylMode;
      $('vinylStage').classList.toggle('hidden', !state.vinylMode);
      $('fiveTierContainer').classList.toggle('hidden', state.vinylMode);
      $('toggleVinylModeBtn').textContent = state.vinylMode ? '📖 Hiện lời Karaoke' : '💿 Đĩa nghe tập trung';
      if (state.vinylMode && state.playlist[state.currentIndex]) {
        $('vinylCurrentSentence').textContent = state.playlist[state.currentIndex].text;
      }
    };
    $('toggleVinylModeBtn').addEventListener('click', () => toggleVinyl());
    $('exitVinylBtn').addEventListener('click', () => toggleVinyl(false));

    // Utility Actions: Copy, Download TXT, Save Offline, Share
    $('copySummaryBtn').addEventListener('click', () => {
      if (!state.activeBook) return;
      copyTextSafe(buildPlainTextSummary(state.activeBook), '📋 Đã sao chép trọn bộ tóm tắt 5 tầng!');
    });
    $('downloadTxtBtn').addEventListener('click', () => {
      if (!state.activeBook) return;
      downloadTxtFile(`${slugify(state.activeBook.title)}.txt`, buildPlainTextSummary(state.activeBook));
    });
    $('saveBookOfflineBtn').addEventListener('click', async () => {
      if (!state.activeBook) return;
      await persistBookOffline(state.activeBook);
      showToast(`💾 Đã lưu "${state.activeBook.title}" vào Tủ Sách Offline!`);
    });
    $('shareBookBtn').addEventListener('click', () => shareApplicationOrBook(state.activeBook));
    $('shareAppBtn').addEventListener('click', () => shareApplicationOrBook(null));

    // Bottom Audio Player Controls
    $('playPauseBtn').addEventListener('click', () => togglePlayPause());
    $('stopAudioBtn').addEventListener('click', () => stopAudio());
    $('prevChunkBtn').addEventListener('click', () => stepChunk(-1));
    $('nextChunkBtn').addEventListener('click', () => stepChunk(1));

    $('playerSeekSlider').addEventListener('input', (e) => {
      const idx = Number(e.target.value);
      state.currentIndex = idx;
      if (state.isPlaying) {
        speakCurrentChunk();
      } else {
        updatePlayerUI();
        highlightActiveKaraokeItem();
      }
    });

    $('voiceSelect').addEventListener('change', (e) => {
      state.selectedVoiceURI = e.target.value;
      localStorage.setItem(STORAGE_KEYS.voiceURI, state.selectedVoiceURI);
      if (state.isPlaying) speakCurrentChunk();
    });

    $('speedSelect').addEventListener('change', (e) => {
      state.rate = parseFloat(e.target.value) || 1.0;
      localStorage.setItem(STORAGE_KEYS.speed, String(state.rate));
      updatePlayerUI();
      if (state.isPlaying) speakCurrentChunk();
    });

    $('sleepTimerSelect').addEventListener('change', (e) => {
      setSleepTimer(Number(e.target.value));
    });

    if ($('testSpeakerBtn')) {
      $('testSpeakerBtn').addEventListener('click', () => testSpeakerOutput());
    }

    $('mobileExpandPlayerBtn').addEventListener('click', () => {
      const dock = $('playerDock');
      const expanded = dock.classList.toggle('is-expanded');
      $('mobileExpandPlayerBtn').setAttribute('aria-expanded', String(expanded));
      $('mobileExpandPlayerBtn').textContent = expanded ? '🎛️ Thu gọn ▼' : '🎛️ Tùy chỉnh ▲';
    });

    // Notebook Modal
    $('openNotebookBtn').addEventListener('click', () => {
      renderNotebookModal();
      $('notebookModal').classList.remove('hidden');
    });
    $('closeNotebookBtn').addEventListener('click', () => $('notebookModal').classList.add('hidden'));
    $('notebookModal').addEventListener('click', (e) => {
      if (e.target === $('notebookModal')) $('notebookModal').classList.add('hidden');
    });
    $('listenNotebookBtn').addEventListener('click', () => {
      if (!state.notebook.length) {
        showToast('Sổ Tay Tâm Đắc đang trống.');
        return;
      }
      $('notebookModal').classList.add('hidden');
      buildPlaylistForScope('notebook');
      playFromIndex(0);
    });
    $('copyNotebookBtn').addEventListener('click', () => {
      if (!state.notebook.length) return;
      const text = state.notebook.map((n, i) => `${i + 1}. “${n.text}” — ${n.bookTitle} (${n.author})`).join('\n\n');
      copyTextSafe(text, '📋 Đã sao chép toàn bộ Sổ Tay Tâm Đắc!');
    });
    $('downloadNotebookBtn').addEventListener('click', () => {
      if (!state.notebook.length) return;
      const text = 'SỔ TAY TÂM ĐẮC — DR XUÂN HẠNH\n\n' +
        state.notebook.map((n, i) => `${i + 1}. “${n.text}”\n   — ${n.bookTitle} (${n.author})`).join('\n\n');
      downloadTxtFile('so-tay-tam-dac-dr-xuan-hanh.txt', text);
    });

    // Share Modal
    $('closeShareBtn').addEventListener('click', () => $('shareModal').classList.add('hidden'));
    $('shareModal').addEventListener('click', (e) => {
      if (e.target === $('shareModal')) $('shareModal').classList.add('hidden');
    });
    $('copyShareUrlBtn').addEventListener('click', () => {
      copyTextSafe($('shareUrlInput').value, '✅ Đã sao chép link ứng dụng! Bạn hãy dán gửi qua Zalo/Messenger nhé.');
    });

    // PWA Install Prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      $('installPwaBtn').classList.remove('hidden');
    });
    $('installPwaBtn').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      const { outcome } = await state.deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        showToast('📲 Đã thêm biểu tượng Sách Tinh Hoa ra màn hình chính!');
      }
      state.deferredInstallPrompt = null;
      $('installPwaBtn').classList.add('hidden');
    });
  }

  async function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      try {
        const reg = await navigator.serviceWorker.register('./sw.js');
        reg.update().catch(() => {});
        // Automatically reload once when a new Service Worker activates so users never get stuck on old cached audio code
        let refreshing = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (refreshing) return;
          refreshing = true;
          window.location.reload();
        });
      } catch {
        // Silent fail if blocked
      }
    }
  }

  async function init() {
    // 1. Apply saved UI preferences immediately
    applyTheme(localStorage.getItem(STORAGE_KEYS.theme) || 'sepia');
    applyFontSize(localStorage.getItem(STORAGE_KEYS.font) || 'md');
    state.rate = parseFloat(localStorage.getItem(STORAGE_KEYS.speed) || '1') || 1.0;
    $('speedSelect').value = String(state.rate);
    state.bilingual = localStorage.getItem(STORAGE_KEYS.bilingual) === '1';
    $('bilingualCheckbox').checked = state.bilingual;

    loadNotebook();
    bindEvents();

    // 2. Initialize Voices (always include Online Vietnamese MP3 immediately, even if speechSynthesis hasn't fired yet)
    populateVoices();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = populateVoices;
    }

    // 3. Open IndexedDB & Load Curated Books concurrently
    const [db, libRes] = await Promise.all([
      openDatabase(),
      fetch('./books-library.json').then((r) => r.json()).catch(() => null)
    ]);

    state.db = db;
    state.savedBooks = await loadSavedBooks();

    if (libRes && Array.isArray(libRes.books)) {
      state.curatedBooks = libRes.books;
      renderCategoryPills(libRes.categories || ['Tất cả', 'Sức khỏe chủ động', 'Tâm an', 'Trí sáng', 'Lịch sử & Kỹ năng sống']);
    }

    updateSavedCountUI();
    renderLibraryShelf();

    if (state.curatedBooks.length) {
      selectBook(state.curatedBooks[0], false);
    }

    // 4. Register Service Worker for Offline & Slow 4G speed
    registerServiceWorker();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
