// /public/assets/otp-nokos.js
// Full client-side script for OTP Nokos page (separated from HTML).
// Modified: sidebar behavior adjusted to match the earlier Order Nokos HTML/CSS:
// - inject image logo if available (or fallback to existing text)
// - sidebar width & position adjustments
// - pointer/touch drag-to-close handle implementation (with tombstone + overlay handling)
// - preserves original ADA & VIRTUSIM flows
(function(){
  'use strict';

  // ---------------------
  // Sidebar logo sources (customize as needed)
  // ---------------------
  const LOGO_URLS = [
    'https://image2url.com/r2/bucket2/images/1766722067452-9f81f3ed-c474-41f7-ac80-2f77457b4c44.png'
    // add more urls as fallback order if you want
  ];

  // ---------------------
  // Config: cancel policy
  // ---------------------
  const MIN_CANCEL_SECONDS = 3 * 60; // 3 minutes
  const MIN_CANCEL_MS = MIN_CANCEL_SECONDS * 1000;

  // ---------------------
  // Shared globals between ADA and VIRTUSIM flows
  // ---------------------
  const GLOBAL_ACTIVE_CARDS = new Map(); // rowNumber -> controller
  const GLOBAL_TEMP_REMOVED = new Map(); // rowNumber -> timestamp (ms)
  const MISS_COUNTS = new Map(); // virtusim miss counters
  const MISS_THRESHOLD = 3; // require 3 misses in a row before removing
  const TEMP_REMOVE_MS = 5000; // tombstone duration
  const CACHE_KEY = 'nokos_active_cards_v1';

  // ---------------------
  // Status helpers: normalize server status into numeric codes
  // 1 = pending/progress, 2 = canceled, 3 = resend, 4 = success
  // 'ready' treated as pending
  // ---------------------
  function parseStatus(s) {
    if (s === null || s === undefined) return 1;
    if (typeof s === 'number' && Number.isFinite(s)) {
      const n = Math.floor(s);
      if (n >= 1 && n <= 4) return n;
      return 1;
    }
    const str = String(s).trim().toLowerCase();
    if (/^[0-9]+$/.test(str)) {
      const n = Number(str);
      if (n >= 1 && n <= 4) return n;
    }
    if (str === 'pending' || str === 'progress' || str === 'processing' || str === 'ready' || str === '1') return 1;
    if (str === 'canceled' || str === 'cancel' || str === '2') return 2;
    if (str === 'resend' || str === '3') return 3;
    if (str === 'success' || str === 'done' || str === '4') return 4;
    return 1;
  }

  // ---------------------
  // DOM shortcuts for shared UI elements
  // ---------------------
  const sidebar = document.getElementById('sidebar');
  const sidebarOverlay = document.getElementById('sidebarOverlay');
  const hamburgerArea = document.getElementById('hamburgerArea');
  const profileBtn = document.getElementById('profileBtn');
  const profileDropdown = document.getElementById('profileDropdown');
  const ddName = document.getElementById('ddName');
  const ddEmail = document.getElementById('ddEmail');
  const ddSaldo = document.getElementById('ddSaldo');
  const ddLogout = document.getElementById('ddLogout');
  const logoutModalOverlay = document.getElementById('logoutModalOverlay');
  const modalCancel = document.getElementById('modalCancel');
  const modalConfirm = document.getElementById('modalConfirm');

  // We'll try to support both patterns: image element with id=sidebarLogoImg
  // or the text container .sidebar-logo
  let sidebarLogoImg = document.getElementById('sidebarLogoImg');
  const sidebarLogoTextContainer = document.querySelector('.sidebar-logo');

  // ---------------------
  // Sidebar visual adjustments & logo injection
  // ---------------------
  function setSidebarWidthForViewport() {
    if (!sidebar) return;
    // Default width 300px on desktop, smaller on narrower viewports
    const base = 300;
    const small = 240;
    const w = (window.innerWidth <= 640) ? small : base;
    try {
      sidebar.style.width = w + 'px';
    } catch(e){}
  }

  function setSidebarLogo() {
    try {
      // prefer existing img#sidebarLogoImg if present in DOM
      if (!sidebarLogoImg && sidebarLogoTextContainer) {
        // create an image element and inject it, but keep the text accessible if image fails
        const img = document.createElement('img');
        img.id = 'sidebarLogoImg';
        img.alt = 'Logo RENZO';
        img.style.width = 'calc(100% - 24px)';
        img.style.maxHeight = '80px';
        img.style.objectFit = 'contain';
        img.style.display = 'block';
        img.style.margin = '-8px auto 12px';
        // place before the text content
        sidebarLogoTextContainer.innerHTML = '';
        sidebarLogoTextContainer.appendChild(img);
        sidebarLogoImg = img;
      }
      if (!sidebarLogoImg) return;
      const tryUrl = (Array.isArray(LOGO_URLS) && LOGO_URLS.length) ? LOGO_URLS[0] : '';
      if (!tryUrl) {
        sidebarLogoImg.style.display = 'none';
        return;
      }
      sidebarLogoImg.src = tryUrl;
      sidebarLogoImg.alt = 'Logo RENZO';
      sidebarLogoImg.addEventListener('error', function(){ 
        try { sidebarLogoImg.style.display = 'none'; } catch(e){}
      });
      sidebarLogoImg.addEventListener('load', function(){ 
        try { sidebarLogoImg.style.display = 'block'; } catch(e){}
      });
      // accessibility: make it focusable & announceable as button
      sidebarLogoImg.setAttribute('role','button');
      sidebarLogoImg.setAttribute('tabindex','0');
      sidebarLogoImg.setAttribute('aria-label','Beranda');
      // clicking logo goes home (close sidebar then navigate)
      sidebarLogoImg.addEventListener('click', function(e){
        e.preventDefault();
        try{ closeSidebar(); } catch(e){}
        if (typeof window.onHomeClicked === 'function') {
          try{ window.onHomeClicked(); } catch(err){ console.error('onHomeClicked error', err); }
          return;
        }
        window.location.href = '/user';
      });
      sidebarLogoImg.addEventListener('keydown', function(e){
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          try{ closeSidebar(); } catch(e){}
          if (typeof window.onHomeClicked === 'function') {
            try{ window.onHomeClicked(); } catch(err){ console.error('onHomeClicked error', err); }
            return;
          }
          window.location.href = '/user';
        }
      });
    } catch (e) {
      console.warn('setSidebarLogo error', e);
    }
  }

  // ---------------------
  // Sidebar & dropdown behavior (open/close)
  // ---------------------
  function openSidebar() {
      if (!sidebar) return;
      sidebar.classList.add('active');
      sidebar.setAttribute('aria-hidden', 'false');
      if (sidebarOverlay) {
        sidebarOverlay.classList.add('active');
        sidebarOverlay.setAttribute('aria-hidden','false');
      }
    }
  function closeSidebar() {
      if (!sidebar) return;
      sidebar.classList.remove('active');
      sidebar.setAttribute('aria-hidden', 'true');
      if (sidebarOverlay) {
        sidebarOverlay.classList.remove('active');
        sidebarOverlay.setAttribute('aria-hidden','true');
      }
  }
  function toggleSidebar() {
      sidebar && (sidebar.classList.contains('active') ? closeSidebar() : openSidebar());
  }

  if (hamburgerArea) hamburgerArea.addEventListener('click', toggleSidebar);
  if (sidebarOverlay) sidebarOverlay.addEventListener('click', closeSidebar);
  window.addEventListener('keydown', (e) => {
      if ((e.altKey || e.metaKey) && e.key.toLowerCase() === 'm') {
          e.preventDefault();
          toggleSidebar();
      }
  });

  // profile dropdown behavior
  function showProfileDropdown() {
      if (!profileDropdown || !profileBtn) return;
      profileDropdown.classList.add('active');
      profileDropdown.setAttribute('aria-hidden','false');
      profileBtn.setAttribute('aria-expanded','true');
  }
  function hideProfileDropdown() {
      if (!profileDropdown || !profileBtn) return;
      profileDropdown.classList.remove('active');
      profileDropdown.setAttribute('aria-hidden','true');
      profileBtn.setAttribute('aria-expanded','false');
  }
  function toggleProfileDropdown(){ if (profileDropdown && profileDropdown.classList.contains('active')) hideProfileDropdown(); else showProfileDropdown(); }
  if (profileBtn) profileBtn.addEventListener('click', (e)=>{ e.stopPropagation(); toggleProfileDropdown(); });
  document.addEventListener('click', (e)=>{ if (profileDropdown && !profileDropdown.contains(e.target) && profileBtn && !profileBtn.contains(e.target)) hideProfileDropdown(); });
  document.addEventListener('keydown', (e)=>{ if (e.key === 'Escape') hideProfileDropdown(); });
  if (modalCancel) modalCancel.addEventListener('click', (e)=>{ e.preventDefault(); if (logoutModalOverlay) logoutModalOverlay.classList.remove('active'); });
  if (ddLogout) ddLogout.addEventListener('click', (e) => { e.preventDefault(); if (logoutModalOverlay) logoutModalOverlay.classList.add('active'); });
  if (modalConfirm) modalConfirm.addEventListener('click', async (e) => {
    e.preventDefault();
    try {
      await fetch('/logout', { method:'POST', credentials:'same-origin', headers:{ 'Content-Type':'application/json' }});
    } catch (err) {}
    window.location.href = '/login';
  });

  // ---------------------
  // Drag-to-close implementation (pointer + touch) — adapted from your Order Nokos code
  // ---------------------
  (function(){
    if (!sidebar) return;
    const handle = document.querySelector('._drag_close_handle') || sidebar;
    let isDragging = false;
    let startX = 0;
    let currentX = 0;
    let sidebarWidth = sidebar.getBoundingClientRect().width || 300;
    let pointerId = null;

    function onPointerDown(e){
      // only start drag if sidebar open
      if (!sidebar.classList.contains('active')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); } catch(err){}
      isDragging = true;
      pointerId = e.pointerId;
      startX = e.clientX;
      currentX = startX;
      sidebarWidth = sidebar.getBoundingClientRect().width || sidebarWidth;
      sidebar.style.transition = 'none';
      if (sidebarOverlay) sidebarOverlay.style.transition = 'none';
    }
    function onPointerMove(e){
      if (!isDragging || e.pointerId !== pointerId) return;
      currentX = e.clientX;
      let delta = currentX - startX;
      if (delta > 0) delta = 0;
      const translateX = Math.max(delta, -sidebarWidth);
      sidebar.style.transform = `translateX(${translateX}px)`;
      if (sidebarOverlay) {
        const prog = 1 - Math.abs(translateX) / sidebarWidth;
        sidebarOverlay.style.opacity = String(0.5 * prog);
      }
    }
    function onPointerUp(e){
      if (!isDragging || e.pointerId !== pointerId) return;
      isDragging = false;
      try { e.target.releasePointerCapture && e.target.releasePointerCapture(e.pointerId); } catch(err){}
      const delta = currentX - startX;
      const absDelta = Math.abs(delta);
      const threshold = Math.min(sidebarWidth * 0.32, 220);
      sidebar.style.transition = '';
      if (sidebarOverlay) sidebarOverlay.style.transition = '';
      if (absDelta > threshold) {
        sidebar.style.transform = `translateX(-100%)`;
        if (sidebarOverlay) sidebarOverlay.style.opacity = '0';
        setTimeout(()=> closeSidebar(), 240);
      } else {
        sidebar.style.transform = '';
        if (sidebarOverlay) sidebarOverlay.style.opacity = '';
      }
    }

    handle.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    // Touch fallback
    let touchActive = false;
    let touchStartX = 0;
    let touchCurrentX = 0;
    function touchStartHandler(ev){
      if (!sidebar.classList.contains('active')) return;
      touchActive = true;
      touchStartX = ev.touches[0].clientX;
      touchCurrentX = touchStartX;
      sidebarWidth = sidebar.getBoundingClientRect().width || sidebarWidth;
      sidebar.style.transition = 'none';
      if (sidebarOverlay) sidebarOverlay.style.transition = 'none';
    }
    function touchMoveHandler(ev){
      if (!touchActive) return;
      touchCurrentX = ev.touches[0].clientX;
      let delta = touchCurrentX - touchStartX;
      if (delta > 0) delta = 0;
      const translateX = Math.max(delta, -sidebarWidth);
      sidebar.style.transform = `translateX(${translateX}px)`;
      if (sidebarOverlay) {
        const prog = 1 - Math.abs(translateX) / sidebarWidth;
        sidebarOverlay.style.opacity = String(0.5 * prog);
      }
    }
    function touchEndHandler(ev){
      if (!touchActive) return;
      touchActive = false;
      const delta = touchCurrentX - touchStartX;
      const absDelta = Math.abs(delta);
      const threshold = Math.min(sidebarWidth * 0.32, 220);
      sidebar.style.transition = '';
      if (sidebarOverlay) sidebarOverlay.style.transition = '';
      if (absDelta > threshold) {
        sidebar.style.transform = `translateX(-100%)`;
        if (sidebarOverlay) sidebarOverlay.style.opacity = '';
        setTimeout(()=> closeSidebar(), 240);
      } else {
        sidebar.style.transform = '';
        if (sidebarOverlay) sidebarOverlay.style.opacity = '';
      }
    }

    sidebar.addEventListener('touchstart', touchStartHandler, {passive:true});
    window.addEventListener('touchmove', touchMoveHandler, {passive:true});
    window.addEventListener('touchend', touchEndHandler);

    // handle window resize to adjust width
    window.addEventListener('resize', () => {
      try { setSidebarWidthForViewport(); } catch(e){}
    });

    // initial width set
    setSidebarWidthForViewport();
  })();

  // ---------------------
  // Auth check
  // ---------------------
  async function mustBeAuthenticated() {
      try {
          const r = await fetch('/api/me', { credentials: 'same-origin' });
          if (!r.ok) {
              window.location.href = '/login?needLogin=1';
              return null;
          }
          const me = await r.json().catch(()=>null);
          if (!me) { window.location.href = '/login?needLogin=1'; return null; }
          if (ddName) ddName.textContent = me.username || '-';
          if (ddEmail) ddEmail.textContent = me.email || (me.username || '-');
          let w = String(me.wallet || '0').replace(/[^\d\-]/g,'') || '0';
          if (ddSaldo) ddSaldo.textContent = 'Rp ' + (Number(w) || 0).toLocaleString('id-ID');
          return me;
      } catch (err) {
          console.error('auth check failed', err);
          window.location.href = '/login?needLogin=1';
          return null;
      }
  }

  // ---------------------
  // Toggle states (empty vs data)
  // ---------------------
  function toggleStates(hasData) {
      const emptyState = document.getElementById('emptyState');
      const dataState = document.getElementById('dataState');
      if (!emptyState || !dataState) return;
      if (hasData) {
          emptyState.classList.remove('active');
          dataState.classList.add('active');
      } else {
          emptyState.classList.add('active');
          dataState.classList.remove('active');
      }
  }

  // ---------------------
  // WIB helpers
  // ---------------------
  function nowWibString() {
    try {
      const opts = { timeZone: 'Asia/Jakarta', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false };
      const df = new Intl.DateTimeFormat('en-GB', opts);
      const parts = df.formatToParts(new Date());
      const map = {};
      parts.forEach(p => { if (p.type && p.type !== 'literal') map[p.type] = p.value; });
      const y = map.year, m = map.month, d = map.day, H = map.hour, i = map.minute, s = map.second;
      return `${y}-${m}-${d} ${H}:${i}:${s}`;
    } catch (e) {
      const now = new Date();
      const ms = now.getTime() + (7 * 3600 * 1000);
      const d = new Date(ms);
      const pad = (v)=>String(v).padStart(2,'0');
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    }
  }
  function parsePossibleWibToMs(str) {
    if (!str) return NaN;
    const tryIso = Date.parse(str);
    if (!isNaN(tryIso)) return tryIso;
    const m = str.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
    if (m) {
      const Y = Number(m[1]), Mo = Number(m[2]), D = Number(m[3]);
      const H = Number(m[4]), Mi = Number(m[5]), S = Number(m[6]);
      const offsetMs = 7 * 3600 * 1000;
      const epoch = Date.UTC(Y, Mo - 1, D, H, Mi, S) - offsetMs;
      return epoch;
    }
    const num = Number(str);
    if (!isNaN(num)) {
      if (num > 1e12) return num;
      if (num > 1e9) return num * 1000;
      if (num > 25000 && num < 60000) {
        return (num - 25569) * 86400000;
      }
    }
    return NaN;
  }

  // ---------------------
  // Improved OTP extraction util
  // ---------------------
  function extractOtpAuto(text, opts = {}) {
    if (!text && text !== 0) return '';
    const s = String(text);
    const MIN = ('min' in opts) ? opts.min : 3;
    const MAX = ('max' in opts) ? opts.max : 12;
    const PREFER_MIN = ('preferMin' in opts) ? opts.preferMin : 4;
    const PREFER_MAX = ('preferMax' in opts) ? opts.preferMax : 8;
    const regex = /\d+(?:\s*-\s*\d+)*/g;
    const all = [...s.matchAll(regex)];
    const candidates = [];
    for (const m of all) {
      const match = m[0];
      const idx = typeof m.index === 'number' ? m.index : s.indexOf(match);
      const start = idx;
      const end = idx + match.length;
      const charBefore = start > 0 ? s[start - 1] : null;
      const charAfter = end < s.length ? s[end] : null;
      const beforeIsLetter = charBefore && /[A-Za-z]/.test(charBefore);
      const afterIsLetter = charAfter && /[A-Za-z]/.test(charAfter);
      if (beforeIsLetter || afterIsLetter) continue;
      const cleaned = match.replace(/\D+/g, '');
      if (!cleaned) continue;
      candidates.push(cleaned);
    }
    if (!candidates.length) return '';
    const preferred = candidates.find(c => c.length >= PREFER_MIN && c.length <= PREFER_MAX);
    if (preferred) return preferred;
    const inRange = candidates.filter(c => c.length >= MIN && c.length <= MAX);
    if (inRange.length) {
      inRange.sort((a,b)=>b.length - a.length);
      return inRange[0];
    }
    candidates.sort((a,b)=>b.length - a.length);
    return candidates[0];
  }

  // ---------------------
  // isNumericOtp helper (Virtusim rule)
  // Accept only pure-digit OTPs of reasonable length (3..12).
  // ---------------------
  function isNumericOtp(s, min=3, max=12) {
    if (s === null || s === undefined) return false;
    const str = String(s).trim();
    if (!/^\d+$/.test(str)) return false;
    const L = str.length;
    return L >= min && L <= max;
  }

  // ---------------------
  // localStorage caching utilities
  // ---------------------
  function loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return {};
      const obj = JSON.parse(raw);
      if (typeof obj === 'object' && obj) return obj;
      return {};
    } catch (e) {
      console.warn('loadCache failed', e);
      return {};
    }
  }
  function saveCache(cacheObj) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(cacheObj));
    } catch (e) {
      console.warn('saveCache failed', e);
    }
  }
  function setCacheEntry(rowNumber, entry) {
    try {
      const cache = loadCache();
      cache[String(rowNumber)] = entry;
      saveCache(cache);
    } catch (e) { console.warn('setCacheEntry', e); }
  }
  function removeCacheEntry(rowNumber) {
    try {
      const cache = loadCache();
      if (cache && cache[String(rowNumber)]) {
        delete cache[String(rowNumber)];
        saveCache(cache);
      }
    } catch (e) { console.warn('removeCacheEntry', e); }
  }
  function pruneCache(expireSeconds) {
    try {
      const cache = loadCache();
      const now = Date.now();
      let changed = false;
      for (const k of Object.keys(cache)) {
        const e = cache[k];
        const createdTs = Number(e.createdTs || 0);
        if (!createdTs || (createdTs + (expireSeconds * 1000) <= now)) {
          delete cache[k];
          changed = true;
        }
      }
      if (changed) saveCache(cache);
    } catch (e) { console.warn('pruneCache', e); }
  }

  // ---------------------
  // Shared modal & processing overlay utilities
  // ---------------------
  const cancelConfirmOverlayEl = document.getElementById('cancelConfirmOverlay');
  const cancelConfirmYesBtn = document.getElementById('cancelConfirmYes');
  const cancelConfirmNoBtn = document.getElementById('cancelConfirmNo');
  const processingOverlayEl = document.getElementById('processingOverlay'); // may be absent in some layouts
  const cannotCancelOverlayEl = document.getElementById('cannotCancelOverlay');
  const cannotCancelMsgEl = document.querySelector('#cannotCancelOverlay .cannot-msg') || document.querySelector('#cannotCancelOverlay p') || null;
  const cannotCancelOkBtn = document.getElementById('cannotCancelOk');

  window._sharedPendingCancel = { row: null, controller: null };
  window._sharedProcessingCount = 0;
  function showProcessingOverlay() {
    try {
      if (typeof window._sharedProcessingCount === 'undefined') window._sharedProcessingCount = 0;
      window._sharedProcessingCount = Number(window._sharedProcessingCount) + 1;
      if (processingOverlayEl) {
        processingOverlayEl.classList.add('active');
        processingOverlayEl.setAttribute('aria-hidden', 'false');
      }
    } catch(e){}
  }
  function hideProcessingOverlay() {
    try {
      if (typeof window._sharedProcessingCount === 'undefined') window._sharedProcessingCount = 0;
      window._sharedProcessingCount = Math.max(0, Number(window._sharedProcessingCount) - 1);
      if (Number(window._sharedProcessingCount) <= 0) {
        if (processingOverlayEl) {
          processingOverlayEl.classList.remove('active');
          processingOverlayEl.setAttribute('aria-hidden', 'true');
        }
        window._sharedProcessingCount = 0;
      }
    } catch(e){}
  }
  function showCancelConfirm() {
    try {
      if (!cancelConfirmOverlayEl) return;
      cancelConfirmOverlayEl.classList.add('active');
      cancelConfirmOverlayEl.setAttribute('aria-hidden','false');
    } catch (e) {}
  }
  function hideCancelConfirm() {
    try {
      if (!cancelConfirmOverlayEl) return;
      cancelConfirmOverlayEl.classList.remove('active');
      cancelConfirmOverlayEl.setAttribute('aria-hidden','true');
    } catch (e) {}
  }
  function showCannotCancel(createdTs, msgOverride) {
    try {
      if (!cannotCancelOverlayEl) return;
      if (cannotCancelMsgEl) {
        if (msgOverride) {
          cannotCancelMsgEl.textContent = msgOverride;
        } else if (createdTs) {
          const now = Date.now();
          const remainingMs = Math.max(0, MIN_CANCEL_MS - (now - Number(createdTs)));
          const sec = Math.ceil(remainingMs / 1000);
          cannotCancelMsgEl.textContent = `Tidak dapat membatalkan — tunggu ${sec} detik lagi sebelum bisa membatalkan.`;
        } else {
          cannotCancelMsgEl.textContent = `Tidak dapat membatalkan saat ini — timestamp pesanan belum tersedia. Silakan coba beberapa detik lagi.`;
        }
      }
      cannotCancelOverlayEl.classList.add('active');
      cannotCancelOverlayEl.setAttribute('aria-hidden','false');
    } catch (e) {}
  }
  function hideCannotCancel() {
    try {
      if (!cannotCancelOverlayEl) return;
      cannotCancelOverlayEl.classList.remove('active');
      cannotCancelOverlayEl.setAttribute('aria-hidden','true');
    } catch (e) {}
  }
  if (cannotCancelOkBtn) cannotCancelOkBtn.addEventListener('click', (e)=>{ e.preventDefault(); hideCannotCancel(); });

  // expose shared functions to global so Virtusim block can reuse them
  window.showSharedCancelConfirm = function(row, controller){
    window._sharedPendingCancel.row = row || null;
    window._sharedPendingCancel.controller = controller || null;
    showCancelConfirm();
  };
  window.hideSharedCancelConfirm = function(){
    window._sharedPendingCancel.row = null;
    window._sharedPendingCancel.controller = null;
    hideCancelConfirm();
  };

  // Shared cancel confirm handler
  if (cancelConfirmYesBtn) cancelConfirmYesBtn.addEventListener('click', async (e) => {
    e.preventDefault();
    cancelConfirmYesBtn.disabled = true;
    if (cancelConfirmNoBtn) cancelConfirmNoBtn.disabled = true;
    showProcessingOverlay();
    try {
      const pending = window._sharedPendingCancel || {};
      const row = pending.row || null;
      const controller = pending.controller || null;

      let ctrlCreated = controller && (controller.createdTs || controller.created_ts || controller.created) ? Number(controller.createdTs || controller.created_ts || controller.created) : null;
      if (ctrlCreated && (Date.now() - ctrlCreated) < MIN_CANCEL_MS) {
        hideProcessingOverlay();
        hideCancelConfirm();
        showCannotCancel(ctrlCreated);
        return;
      }

      if (!ctrlCreated) {
        try {
          const rowToTry = (controller && controller.rowNumber) || (pending && pending.row) || null;
          if (rowToTry) {
            try {
              const rr = await fetch(`/api/otp-orders/${rowToTry}`, { credentials: 'same-origin' });
              if (rr && rr.ok) {
                const jj = await rr.json().catch(()=>null);
                const maybeTs = jj && jj.data && (jj.data.timestamp || (jj.data.rawRow && jj.data.rawRow[10])) ? (jj.data.timestamp || (jj.data.rawRow && jj.data.rawRow[10])) : null;
                if (maybeTs) {
                  const parsed = parsePossibleWibToMs(String(maybeTs));
                  if (!isNaN(parsed)) {
                    if (controller) controller.createdTs = parsed;
                    ctrlCreated = parsed;
                  }
                }
              }
            } catch (e) {
              console.warn('refresh timestamp failed', e);
            }
          }
        } catch(e){/*ignore*/}
        if (!ctrlCreated) {
          hideProcessingOverlay();
          hideCancelConfirm();
          showCannotCancel(null, 'Timestamp pesanan belum tersedia. Mohon tunggu beberapa detik lalu coba lagi.');
          return;
        }
      }

      // safety: if controller.dom has numeric OTP, abort
      try {
        const ctrl = controller || window._sharedPendingCancel.controller;
        if (ctrl && ctrl.dom) {
          const otpInput = ctrl.dom.querySelector && (ctrl.dom.querySelector('.input-group input.input-field[type="text"], .input-group input.input-field') || ctrl.dom.querySelector('input.input-field'));
          const otpVal = otpInput ? (otpInput.value || '').trim() : (ctrl.otp || '');
          if (otpVal && isNumericOtp(otpVal)) {
            hideProcessingOverlay();
            hideCancelConfirm();
            showCannotCancel(null, 'Pesanan ini sudah sukses (OTP diterima). Pesanan tidak dapat dibatalkan.');
            return;
          }
        }
      } catch(e){}

      // execute cancel
      let resp = null, json = null;
      if (controller && typeof controller.cancelFn === 'function') {
        try {
          resp = await controller.cancelFn();
          if (resp && typeof resp.json === 'function') {
            json = await resp.json().catch(()=>null);
          } else {
            json = resp;
          }
        } catch (err) {
          resp = null; json = null;
        }
      } else if (row) {
        try {
          const r = await fetch(`/api/otp-orders/${row}/cancel`, { method:'POST', credentials:'same-origin', headers:{ 'Content-Type':'application/json' }});
          resp = r;
          try { json = await r.json().catch(()=>null); } catch(e){ json = null; }
        } catch (e) { resp = null; json = null; }
      } else {
        hideProcessingOverlay();
        hideCancelConfirm();
        return;
      }

      const ok = (resp && resp.ok) || (json && (json.ok === true || json.success === true));
      if (!ok) {
        const errMsg = (json && (json.message || json.error)) ? (json.message || json.error) : ('Gagal membatalkan (server)');
        hideProcessingOverlay();
        hideCancelConfirm();
        alert('Gagal membatalkan: ' + errMsg);
        return;
      }

      try { if (row) removeCacheEntry(row); } catch(e){}
      if (controller && typeof controller.removeNow === 'function') {
        try { controller.removeNow(); } catch(e){}
      } else if (row) {
        try {
          const dataStateEl = document.getElementById('dataState');
          const el = (dataStateEl && dataStateEl.querySelector(`.order-card[data-row="${row}"]`)) || document.querySelector(`.order-card[data-row="${row}"]`);
          if (el) el.remove();
        } catch(e){}
      }

      hideProcessingOverlay();
      hideCancelConfirm();
    } catch (err) {
      console.error('cancel confirm error', err);
      hideProcessingOverlay();
      hideCancelConfirm();
      alert('Gagal membatalkan: ' + (err && err.message || err));
    } finally {
      cancelConfirmYesBtn.disabled = false;
      if (cancelConfirmNoBtn) cancelConfirmNoBtn.disabled = false;
    }
  });
  if (cancelConfirmNoBtn) cancelConfirmNoBtn.addEventListener('click', (e)=>{ e.preventDefault(); hideCancelConfirm(); });

  // ---------------------
  // UTIL: update existing card DOM instead of recreating
  // ---------------------
  function updateExistingCard(rowNumber, payload) {
    // payload can contain: orderId, nomor, layanan, asal, otpVal, statusNum, createdTs
    try {
      const el = document.querySelector(`.order-card[data-row="${rowNumber}"]`);
      if (!el) return null;
      // header/service
      const serviceEl = el.querySelector('.order-service');
      if (serviceEl && (payload.layanan || payload.asal)) {
        serviceEl.textContent = `${payload.layanan || serviceEl.textContent.split('—')[0].trim() || '-'} — ${payload.asal || (serviceEl.textContent.split('—')[1] && serviceEl.textContent.split('—')[1].trim()) || '-'}`;
      }
      const idEl = el.querySelector('.order-id');
      if (idEl && (payload.orderId !== undefined)) idEl.textContent = `#${payload.orderId || ''}`;
      const inputs = el.querySelectorAll('.input-group input.input-field');
      if (inputs && inputs.length >= 1 && (payload.nomor !== undefined)) {
        inputs[0].value = payload.nomor || '';
      }
      if (inputs && inputs.length >= 2 && (payload.otpVal !== undefined)) {
        inputs[1].value = payload.otpVal || '';
        if (payload.otpVal && !isNumericOtp(payload.otpVal)) {
          inputs[1].style.fontStyle = 'italic';
          inputs[1].title = 'Pesan non-numeric (pending)';
        } else {
          inputs[1].style.fontStyle = '';
          inputs[1].title = '';
        }
      }
      // status badge
      const header = el.querySelector('.order-header');
      const metaEl = header ? header.querySelector('.order-meta') : null;
      const badge = header ? header.querySelector('.status-badge') : null;
      if (payload.statusNum === 4) {
        if (!badge && header && metaEl) {
          const b = document.createElement('div');
          b.className = 'status-badge';
          b.textContent = 'SUCCESS';
          header.insertBefore(b, metaEl);
        }
        // disable cancel button
        const cancelBtn = el.querySelector('.btn-cancel');
        if (cancelBtn) { cancelBtn.disabled = true; cancelBtn.title = 'Tidak dapat dibatalkan (sudah sukses)'; }
        const timeEl = el.querySelector('.order-time');
        if (timeEl) timeEl.textContent = 'SUCCESS';
      } else {
        if (badge) badge.remove();
      }
      // store createdTs on dataset
      if (payload.createdTs) el.dataset.createdTs = String(payload.createdTs);
      return el;
    } catch (e) {
      console.warn('updateExistingCard error', e);
      return null;
    }
  }

  // ---------------------
  // ADA OTP logic (cards, polling, cancel)
  // ---------------------
  (function(){
    const POLL_INTERVAL_MS = 5000;
    const COUNTDOWN_INTERVAL_MS = 1000;
    const EXPIRE_SECONDS = 20 * 60;
    const API_LIST_ACTIVE = '/api/otp-orders';
    const API_GET_ORDER = (rowNumber) => `/api/otp-orders/${rowNumber}`;
    const API_MARK_READY = (rowNumber) => `/api/otp-orders/${rowNumber}/mark-ready`;
    const API_SET_TS = (rowNumber) => `/api/otp-orders/${rowNumber}/set-ts`;
    const API_CANCEL = (rowNumber) => `/api/otp-orders/${rowNumber}/cancel`;
    const dataStateEl = document.getElementById('dataState');
    if (!dataStateEl) return;

    async function fetchJSON(url, opts) {
      const res = await fetch(url, Object.assign({ credentials:'same-origin' }, opts || {}));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }
    async function fetchActiveSummary() {
      try {
        const j = await fetchJSON(API_LIST_ACTIVE);
        if (!j || !j.ok || !Array.isArray(j.data)) return [];
        return j.data;
      } catch (e) {
        console.warn('fetchActiveSummary failed', e);
        return [];
      }
    }
    async function fetchOrderDetail(rowNumber) {
      try {
        const j = await fetchJSON(API_GET_ORDER(rowNumber));
        if (j && j.ok && j.data) return j.data;
        return null;
      } catch (e) {
        console.warn('fetchOrderDetail', rowNumber, e);
        return null;
      }
    }
    async function updateOrderStatus(rowNumber, newStatus) {
      try {
        const res = await fetch(API_MARK_READY(rowNumber), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: String(newStatus || '') })
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return true;
      } catch (e) {
        console.error('updateOrderStatus error', rowNumber, e);
        return false;
      }
    }
    async function setTimestampOnServer(rowNumber, wibString) {
      try {
        const resp = await fetch(API_SET_TS(rowNumber), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ts: String(wibString) })
        });
        return resp.ok;
      } catch (e) {
        console.warn('setTimestampOnServer error', e);
        return false;
      }
    }
    function formatMmSs(sec) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0');
    }

    function createCard(detail) {
      const rowNumber = Number(detail.rowNumber);
      const raw = detail.rawRow || [];
      const orderId = raw[2] || detail.orderid || '';
      const nomor = raw[3] || detail.nomor || '';
      if ((!orderId || String(orderId).trim() === '') && (!nomor || String(nomor).trim() === '')) {
        console.debug('ADA: skip createCard: missing orderId and nomor for row', rowNumber);
        return null;
      }

      // if recently temp removed -> skip (tombstone)
      const tomb = GLOBAL_TEMP_REMOVED.get(rowNumber);
      if (tomb && (Date.now() - tomb < TEMP_REMOVE_MS)) {
        console.debug('ADA: skipping re-create due to tombstone', rowNumber);
        return null;
      }

      // if card exists -> update and return existing controller
      const existingEl = document.querySelector(`.order-card[data-row="${rowNumber}"]`);
      if (existingEl) {
        updateExistingCard(rowNumber, { orderId, nomor, layanan: raw[5] || detail.nama_layanan, asal: raw[7] || detail.country, otpVal: extractOtpAuto(raw[9] || '') , statusNum: parseStatus(detail.status || ''), createdTs: Number(detail.createdTs) || parsePossibleWibToMs(raw[10]) || Date.now() });
        // ensure data-source contains ada
        const sources = (existingEl.dataset.sources || '').split(',').filter(Boolean);
        if (!sources.includes('ada')) {
          sources.push('ada');
          existingEl.dataset.sources = sources.join(',');
        }
        // return controller if in global map
        if (GLOBAL_ACTIVE_CARDS.has(rowNumber)) return GLOBAL_ACTIVE_CARDS.get(rowNumber);
        // else we'll continue to create a controller wrapper around the existing DOM
      }

      const layanan = raw[5] || detail.nama_layanan || '';
      const asal = raw[7] || detail.country || '';
      const otpVal = extractOtpAuto(raw[9] || '', { min:3, max:12, preferMin:4, preferMax:8 });
      let createdTs = null;
      if (detail && detail.createdTs && !isNaN(Number(detail.createdTs))) createdTs = Number(detail.createdTs);
      const rawK = (raw[10] || '').toString().trim();
      if (!createdTs) {
        if (rawK) {
          const parsed = parsePossibleWibToMs(rawK);
          createdTs = (!isNaN(parsed)) ? parsed : Date.now();
        } else {
          const nowWib = nowWibString();
          createdTs = parsePossibleWibToMs(nowWib) || Date.now();
          setTimestampOnServer(rowNumber, nowWib).catch(()=>{});
        }
      }
      if (createdTs > Date.now()) createdTs = Date.now();

      const wrapper = document.createElement('div');
      wrapper.className = 'order-card';
      wrapper.setAttribute('data-row', String(rowNumber));
      wrapper.dataset.sources = (wrapper.dataset.sources || '') ? `${wrapper.dataset.sources},ada` : 'ada';
      wrapper.setAttribute('data-source', 'ada');
      wrapper.dataset.createdTs = String(createdTs);

      const header = document.createElement('div'); header.className = 'order-header';
      const serviceEl = document.createElement('div'); serviceEl.className = 'order-service';
      serviceEl.textContent = `${layanan || '-'} — ${asal || '-'}`;
      const metaEl = document.createElement('div'); metaEl.className = 'order-meta';
      const idEl = document.createElement('div'); idEl.className = 'order-id'; idEl.textContent = `#${orderId || ''}`;
      const timeEl = document.createElement('div'); timeEl.className = 'order-time'; timeEl.textContent = formatMmSs(EXPIRE_SECONDS);
      metaEl.appendChild(idEl); metaEl.appendChild(timeEl);
      header.appendChild(serviceEl); header.appendChild(metaEl);

      const inputsWrap = document.createElement('div'); inputsWrap.className = 'input-group';
      const lblNum = document.createElement('label'); lblNum.className='input-label'; lblNum.textContent = 'NOMER';
      const inNum = document.createElement('input'); inNum.className='input-field'; inNum.readOnly = true; inNum.value = nomor || '';
      const lblOtp = document.createElement('label'); lblOtp.className='input-label'; lblOtp.textContent = 'OTP';
      const inOtp = document.createElement('input'); inOtp.className='input-field'; inOtp.placeholder = 'Menunggu OTP...'; inOtp.readOnly = true;
      if (otpVal) inOtp.value = otpVal;
      inputsWrap.appendChild(lblNum); inputsWrap.appendChild(inNum);
      inputsWrap.appendChild(lblOtp); inputsWrap.appendChild(inOtp);

      const actions = document.createElement('div'); actions.className = 'action-buttons';
      const btnResend = document.createElement('button'); btnResend.className = 'btn-action btn-resend';
      btnResend.innerHTML = '<span class="iconify" data-icon="mdi:send" style="font-size:16px;"></span>Kirim ulang';
      const btnCancel = document.createElement('button'); btnCancel.className = 'btn-action btn-cancel';
      btnCancel.innerHTML = '<span class="iconify" data-icon="mdi:close" style="font-size:16px;"></span>Cancel';
      actions.appendChild(btnResend); actions.appendChild(btnCancel);

      wrapper.appendChild(header);
      wrapper.appendChild(inputsWrap);
      wrapper.appendChild(actions);

      const container = dataStateEl.querySelector('.data-state') || dataStateEl;
      container.appendChild(wrapper);

      let pollingHandle = null;
      let countdownHandle = null;
      let removed = false;
      let currentStatus = (detail.status || '').toString().toLowerCase() || '';
      let resendInProgress = false;

      function getRemainingSeconds() {
        const now = Date.now();
        const elapsed = Math.floor((now - createdTs) / 1000);
        return Math.max(0, EXPIRE_SECONDS - elapsed);
      }

      async function pollOnce() {
        if (removed || resendInProgress) return;
        try {
          const fresh = await fetchOrderDetail(rowNumber);
          if (!fresh || !fresh.rawRow) return;
          const curStatusNum = parseStatus(fresh.status || '');
          if (curStatusNum === 2) {
            removeCacheEntry(rowNumber);
            removeNow();
            return;
          }
          const otpRaw = (fresh.rawRow[9] || '').toString();
          const otpNow = extractOtpAuto(otpRaw, { min:3, max:12, preferMin:4, preferMax:8 });
          const curStatus = (fresh.status || '').toString().toLowerCase();
          currentStatus = curStatus || currentStatus;
          if (currentStatus === 'success') {
            if (!header.querySelector('.status-badge')) {
              const badge = document.createElement('div');
              badge.className = 'status-badge';
              badge.textContent = 'SUCCESS';
              header.insertBefore(badge, metaEl);
            }
            try { btnCancel.disabled = true; btnCancel.title = 'Tidak dapat dibatalkan (sudah sukses)'; } catch(e){}
          }
          const freshK = (fresh.rawRow[10] || '').toString().trim();
          if (freshK) {
            const parsed = parsePossibleWibToMs(freshK);
            if (!isNaN(parsed) && Math.abs(parsed - createdTs) > 1000) createdTs = parsed;
          } else {
            const nowWib = nowWibString();
            setTimestampOnServer(rowNumber, nowWib).then(ok => { if (ok) createdTs = parsePossibleWibToMs(nowWib) || createdTs; }).catch(()=>{});
          }
          if (otpNow && !inOtp.value) inOtp.value = otpNow;
          setCacheEntry(rowNumber, {
            rowNumber,
            rawRow: fresh.rawRow || raw,
            status: curStatus || currentStatus,
            createdTs: createdTs,
            otp: otpNow || inOtp.value || ''
          });
          if (otpNow && curStatus !== 'success') {
            await updateOrderStatus(rowNumber, 'success');
            currentStatus = 'success';
            if (!wrapper.querySelector('.status-badge')) {
              const badge = document.createElement('div');
              badge.className = 'status-badge';
              badge.textContent = 'SUCCESS';
              header.insertBefore(badge, metaEl);
            }
            try { btnCancel.disabled = true; btnCancel.title = 'Tidak dapat dibatalkan (sudah sukses)'; } catch(e){}
          }
          if (currentStatus === 'success') {
            try { btnCancel.disabled = true; btnCancel.title = 'Tidak dapat dibatalkan (sudah sukses)'; } catch(e){}
          }
          const remain = getRemainingSeconds();
          if (remain <= 0) {
            try {
              await fetch(API_CANCEL(rowNumber), { method:'POST', credentials:'same-origin', headers:{ 'Content-Type':'application/json' } });
            } catch (e) {}
            removeCacheEntry(rowNumber);
            removeNow();
            return;
          }
        } catch (e) {
          console.warn('ADA pollOnce error', rowNumber, e);
        }
      }

      function startPolling() {
        if (pollingHandle) clearInterval(pollingHandle);
        pollOnce();
        pollingHandle = setInterval(pollOnce, POLL_INTERVAL_MS);
      }

      function startCountdown() {
        if (countdownHandle) clearInterval(countdownHandle);
        function tick() {
          if (removed) { clearInterval(countdownHandle); return; }
          const rem = getRemainingSeconds();
          const timeEl = wrapper.querySelector('.order-time');
          if (timeEl) timeEl.textContent = formatMmSs(rem);
          if (rem <= 0) {
            clearInterval(countdownHandle);
            removeCacheEntry(rowNumber);
            removeNow();
            return;
          }
        }
        tick();
        countdownHandle = setInterval(tick, COUNTDOWN_INTERVAL_MS);
      }

      function removeNow() {
        if (removed) return;
        removed = true;
        if (pollingHandle) clearInterval(pollingHandle);
        if (countdownHandle) clearInterval(countdownHandle);
        try { wrapper.remove(); } catch (e){}
        GLOBAL_ACTIVE_CARDS.delete(rowNumber);
        GLOBAL_TEMP_REMOVED.set(rowNumber, Date.now());
        setTimeout(()=>{ if (GLOBAL_TEMP_REMOVED.get(rowNumber) && (Date.now() - GLOBAL_TEMP_REMOVED.get(rowNumber) >= TEMP_REMOVE_MS)) GLOBAL_TEMP_REMOVED.delete(rowNumber); }, TEMP_REMOVE_MS + 50);
      }

      function scheduleRemove(afterSeconds) {
        setTimeout(() => {
          removeCacheEntry(rowNumber);
          removeNow();
        }, (afterSeconds||0)*1000);
      }

      // resend with spinner
      btnResend.addEventListener('click', async (e) => {
        e.preventDefault();
        if (currentStatus !== 'success') return;
        resendInProgress = true;
        if (pollingHandle) clearInterval(pollingHandle);
        const otpContainer = inputsWrap;
        const originalInput = inOtp;
        const spinnerDiv = document.createElement('div');
        spinnerDiv.className = 'otp-loading-container';
        spinnerDiv.innerHTML = '<div class="otp-spinner"></div>';
        otpContainer.replaceChild(spinnerDiv, originalInput);
        setTimeout(() => {
          otpContainer.replaceChild(originalInput, spinnerDiv);
          originalInput.value = 'Gagal mendapatkan kode baru';
          originalInput.style.color = '#7f8894';
          originalInput.style.fontStyle = 'italic';
          resendInProgress = false;
          startPolling();
        }, 30000);
      });

      // cancel behavior (ADA): reuse shared modal flow
      btnCancel.addEventListener('click', async (e) => {
        e.preventDefault();
        window.showSharedCancelConfirm && window.showSharedCancelConfirm(rowNumber, { rowNumber, dom: wrapper, createdTs, removeNow, cancelFn: async () => {
          return fetch(API_CANCEL(rowNumber), { method:'POST', credentials:'same-origin', headers:{ 'Content-Type':'application/json' }});
        }});
      });

      setCacheEntry(rowNumber, {
        rowNumber,
        rawRow: raw,
        status: currentStatus,
        createdTs,
        otp: otpVal || ''
      });

      // register controller globally
      const controller = { rowNumber, dom: wrapper, removeNow, scheduleRemove, createdTs, refresh: pollOnce };
      GLOBAL_ACTIVE_CARDS.set(rowNumber, controller);

      startPolling();
      startCountdown();

      return controller;
    }

    async function showOrdersFor() {
      pruneCache(EXPIRE_SECONDS);
      const summary = await fetchActiveSummary().catch(()=>[]);
      const detailPromises = (summary || []).map(it => fetchOrderDetail(Number(it.rowNumber)).catch(()=>null));
      const details = await Promise.all(detailPromises);
      const enriched = [];
      for (let i = 0; i < (summary || []).length; i++) {
        const s = summary[i];
        const full = details[i];
        if (!full) continue;
        const statusNum = parseStatus(full.status || '');
        if (statusNum === 2) continue; // SKIP canceled items
        const raw = full.rawRow || [];
        let createdTs = NaN;
        if (raw[10]) {
          const parsed = parsePossibleWibToMs(String(raw[10]));
          if (!isNaN(parsed)) createdTs = parsed;
        }
        if (isNaN(createdTs)) {
          createdTs = Date.now() - ((Number(s.rowNumber) || 0) * 1000);
        }
        enriched.push(Object.assign({}, full, { createdTs: Number(createdTs) || 0 }));
      }

      const cache = loadCache();
      const now = Date.now();
      const cachedEntries = [];
      for (const key of Object.keys(cache || {})) {
        try {
          const e = cache[key];
          const row = Number(key);
          if (!e || !e.createdTs) continue;
          const createdTs = Number(e.createdTs);
          if (createdTs + (EXPIRE_SECONDS * 1000) <= now) {
            delete cache[key];
            continue;
          }
          const present = enriched.find(x => Number(x.rowNumber) === row);
          if (!present) {
            cachedEntries.push({
              rowNumber: row,
              rawRow: e.rawRow || [],
              status: e.status || '',
              createdTs: createdTs
            });
          } else {
            setCacheEntry(row, {
              rowNumber: row,
              rawRow: present.rawRow || e.rawRow || [],
              status: present.status || e.status || '',
              createdTs: present.createdTs || createdTs,
              otp: e.otp || ''
            });
          }
        } catch (ex) { console.warn('processing cache entry', ex); }
      }
      saveCache(cache);

      const allToShow = enriched.concat(cachedEntries);

      // tombstone + filter canceled (defensive)
      const nowTs = Date.now();
      const filtered = (allToShow || []).filter(item => {
        const rn = Number(item.rowNumber);
        if (GLOBAL_TEMP_REMOVED.has(rn)) {
          const t = Number(GLOBAL_TEMP_REMOVED.get(rn) || 0);
          if (nowTs - t < TEMP_REMOVE_MS) return false;
          GLOBAL_TEMP_REMOVED.delete(rn);
        }
        const sNum = parseStatus(item.status || (item.rawRow && item.rawRow[11]) || '');
        if (sNum === 2) return false;
        return true;
      });
      const finalToShow = filtered;

      if (!finalToShow.length) {
        if (GLOBAL_ACTIVE_CARDS.size === 0) {
          toggleStates(false);
        } else {
          toggleStates(true);
        }
        return;
      }

      finalToShow.sort((a,b) => {
        if ((b.createdTs || 0) !== (a.createdTs || 0)) return Number(b.createdTs || 0) - Number(a.createdTs || 0);
        return Number(b.rowNumber || 0) - Number(a.rowNumber || 0);
      });

      toggleStates(true);
      const container = dataStateEl.querySelector('.data-state') || dataStateEl;
      const desiredSet = new Set(finalToShow.map(x => Number(x.rowNumber)));

      for (const full of finalToShow) {
        const rn = Number(full.rowNumber);
        if (GLOBAL_ACTIVE_CARDS.has(rn)) {
          const existingCtrl = GLOBAL_ACTIVE_CARDS.get(rn);
          // update timestamps if changed
          if (!container.contains(existingCtrl.dom)) container.appendChild(existingCtrl.dom);
          if (full.createdTs && existingCtrl.createdTs !== full.createdTs) existingCtrl.createdTs = Number(full.createdTs);
          // update DOM fields
          updateExistingCard(rn, {
            orderId: (full.rawRow && full.rawRow[2]) || full.orderid,
            nomor: (full.rawRow && full.rawRow[3]) || full.nomor,
            layanan: (full.rawRow && full.rawRow[5]) || full.nama_layanan,
            asal: (full.rawRow && full.rawRow[7]) || full.country,
            otpVal: (full.rawRow && full.rawRow[9]) || ''
          });
          continue;
        }
        const ctrl = createCard(full);
        if (ctrl) GLOBAL_ACTIVE_CARDS.set(Number(full.rowNumber), ctrl);
      }

      // cleanup local cards that are not desired anymore (respect createdTs expiry)
      const toRemove = [];
      for (const k of GLOBAL_ACTIVE_CARDS.keys()) {
        if (!desiredSet.has(Number(k))) {
          const c = GLOBAL_ACTIVE_CARDS.get(k);
          if (c && c.createdTs) {
            const elapsed = Math.floor((Date.now() - Number(c.createdTs)) / 1000);
            if (elapsed >= EXPIRE_SECONDS) toRemove.push(Number(k));
          } else toRemove.push(Number(k));
        }
      }
      for (const r of toRemove) {
        const c = GLOBAL_ACTIVE_CARDS.get(r);
        if (c && typeof c.removeNow === 'function') {
          removeCacheEntry(r);
          c.removeNow();
        }
      }
    }

    window.addEventListener('load', async () => {
      // Setup sidebar logo after DOM ready
      try { setSidebarLogo(); } catch(e){}
      setTimeout(() => { closeSidebar(); hideProfileDropdown(); }, 250);
      const me = await mustBeAuthenticated();
      if (!me) return;
      toggleStates(false);
      await showOrdersFor();
      setInterval(async () => {
        try { await showOrdersFor(); } catch(e) { console.warn('periodic showOrdersFor failed', e); }
      }, 8000);
    });
  })();

  // ---------- VIRTUSIM logic ----------
  (function(){
    const POLL_MS = 1000; // original fast poll (kept)
    const EXPIRE_SECONDS = 20 * 60;
    const API_LIST = '/api/virtusim/orders';
    const API_ACTION = (row) => `/api/virtusim/orders/${row}/action`;
    const API_MARK_READY = (row) => `/api/virtusim/orders/${row}/mark-ready`;
    const container = (document.getElementById('dataState') && document.getElementById('dataState').querySelector('.data-state')) || null;
    if (!container) return;

    async function fetchList() {
      try {
        const res = await fetch(API_LIST, { credentials:'same-origin' });
        if (!res.ok) return [];
        const j = await res.json().catch(()=>null);
        if (!j || !j.ok || !Array.isArray(j.data)) return [];
        return j.data;
      } catch (e) {
        console.warn('virtusim fetchList error', e);
        return [];
      }
    }

    async function setVirtusimStatusWithRetries(row, statusStr, attempts = 3) {
      let lastErr = null;
      for (let i = 0; i < attempts; i++) {
        try {
          const res = await fetch(API_MARK_READY(row), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: String(statusStr) })
          });
          if (res && res.ok) return true;
          try { const body = await res.json().catch(()=>null); console.warn('setVirtusimStatusWithRetries attempt', i, 'status', res.status, body); } catch(e){}
          lastErr = new Error('HTTP ' + (res && res.status));
        } catch (e) {
          lastErr = e;
          console.warn('setVirtusimStatusWithRetries network attempt', i, e);
        }
        await new Promise(r => setTimeout(r, 300 * (i + 1)));
      }
      console.warn('setVirtusimStatusWithRetries failed for row', row, 'error:', lastErr);
      return false;
    }

    function formatMmSs(sec) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0');
    }

    function buildCardElement(item) {
      const rn = Number(item.rowNumber);
      // skip canceled items immediately
      const incomingStatusNum = parseStatus(item.status || '');
      if (incomingStatusNum === 2) return null;

      // tombstone: if recently removed, skip
      const tomb = GLOBAL_TEMP_REMOVED.get(rn);
      if (tomb && (Date.now() - tomb < TEMP_REMOVE_MS)) {
        console.debug('Virtusim: skipping create due to tombstone', rn);
        return null;
      }

      // if card exists -> update and return existing controller
      const existing = document.querySelector(`.order-card[data-row="${rn}"]`);
      const raw = item.rawRow || [];
      const orderId = item.orderid || raw[2] || '';
      const nomor = item.nomor || raw[3] || '';
      if ((!orderId || String(orderId).trim() === '') && (!nomor || String(nomor).trim() === '')) {
        console.debug('Virtusim: skip buildCardElement: missing orderId and nomor for row', rn);
        return null;
      }
      if (existing) {
        updateExistingCard(rn, { orderId, nomor, layanan: item.nama_layanan || raw[5], asal: item.country || raw[7], otpVal: item.otp || (raw[9] || '') , statusNum: parseStatus(item.status || ''), createdTs: parsePossibleWibToMs(item.timestamp || raw[10]) || Date.now() });
        const sarr = (existing.dataset.sources || '').split(',').filter(Boolean);
        if (!sarr.includes('virtusim')) {
          sarr.push('virtusim');
          existing.dataset.sources = sarr.join(',');
        }
        if (GLOBAL_ACTIVE_CARDS.has(rn)) return GLOBAL_ACTIVE_CARDS.get(rn);
        // else continue to create controller around existing DOM
      }

      // Create new element (if not existing)
      let createdTs = Date.now();
      if (item.timestamp) {
        const parsed = parsePossibleWibToMs(String(item.timestamp));
        if (!isNaN(parsed)) createdTs = parsed;
      } else if (raw[10]) {
        const parsed = parsePossibleWibToMs(String(raw[10]));
        if (!isNaN(parsed)) createdTs = parsed;
      }
      if (createdTs > Date.now()) createdTs = Date.now();

      const wrapper = document.createElement('div');
      wrapper.className = 'order-card';
      wrapper.setAttribute('data-row', String(rn));
      wrapper.dataset.sources = (wrapper.dataset.sources || '') ? `${wrapper.dataset.sources},virtusim` : 'virtusim';
      wrapper.setAttribute('data-source', 'virtusim');
      wrapper.dataset.createdTs = String(createdTs);

      const header = document.createElement('div'); header.className = 'order-header';
      const serviceEl = document.createElement('div'); serviceEl.className = 'order-service';
      serviceEl.textContent = `${item.nama_layanan || raw[5] || '-'} — ${item.country || raw[7] || '-'}`;
      const metaEl = document.createElement('div'); metaEl.className = 'order-meta';
      const idEl = document.createElement('div'); idEl.className = 'order-id'; idEl.textContent = `#${orderId || ''}`;
      const timeEl = document.createElement('div'); timeEl.className = 'order-time'; timeEl.textContent = formatMmSs(EXPIRE_SECONDS);
      metaEl.appendChild(idEl); metaEl.appendChild(timeEl);
      header.appendChild(serviceEl); header.appendChild(metaEl);

      const inputsWrap = document.createElement('div'); inputsWrap.className = 'input-group';
      const lblNum = document.createElement('label'); lblNum.className='input-label'; lblNum.textContent = 'NOMER';
      const inNum = document.createElement('input'); inNum.className='input-field'; inNum.readOnly = true; inNum.value = nomor || '';
      const lblOtp = document.createElement('label'); lblOtp.className='input-label'; lblOtp.textContent = 'OTP';
      const inOtp = document.createElement('input'); inOtp.className='input-field'; inOtp.placeholder = 'Menunggu OTP...'; inOtp.readOnly = true;

      if (item.otp || raw[9]) {
        const otpVal = item.otp || raw[9];
        if (isNumericOtp(otpVal)) {
          inOtp.value = otpVal;
        } else {
          inOtp.value = otpVal;
          inOtp.style.fontStyle = 'italic';
          inOtp.title = 'Pesan non-numeric (pending)';
        }
      }

      inputsWrap.appendChild(lblNum); inputsWrap.appendChild(inNum);
      inputsWrap.appendChild(lblOtp); inputsWrap.appendChild(inOtp);

      const actions = document.createElement('div'); actions.className = 'action-buttons';
      const btnResend = document.createElement('button'); btnResend.className = 'btn-action btn-resend';
      btnResend.innerHTML = '<span class="iconify" data-icon="mdi:send" style="font-size:16px;"></span>Kirim ulang';
      const btnCancel = document.createElement('button'); btnCancel.className = 'btn-action btn-cancel';
      btnCancel.innerHTML = '<span class="iconify" data-icon="mdi:close" style="font-size:16px;"></span>Cancel';
      actions.appendChild(btnResend); actions.appendChild(btnCancel);

      wrapper.appendChild(header);
      wrapper.appendChild(inputsWrap);
      wrapper.appendChild(actions);

      container.appendChild(wrapper);

      let removed = false;
      let currentStatusNum = parseStatus(item.status || '');
      let resendInProgress = false;
      let pollHandle = null;
      let countdownHandle = null;

      function getRemainingSeconds() {
        const now = Date.now();
        const elapsed = Math.floor((now - createdTs) / 1000);
        return Math.max(0, EXPIRE_SECONDS - elapsed);
      }

      async function refreshOnce() {
        if (removed || resendInProgress) return;
        try {
          const all = await fetchList();
          const found = (all || []).find(x => Number(x.rowNumber) === rn);
          if (!found) {
            // not found in list -> increment miss count (grace)
            const prev = MISS_COUNTS.get(rn) || 0;
            const nowCount = prev + 1;
            MISS_COUNTS.set(rn, nowCount);
            console.debug('Virtusim miss', rn, nowCount);
            if (nowCount >= MISS_THRESHOLD) {
              try { removeCacheEntry(rn); } catch(e){}
              removeNow();
              MISS_COUNTS.delete(rn);
            }
            return;
          } else {
            // reset miss count if found
            if (MISS_COUNTS.has(rn)) MISS_COUNTS.delete(rn);
          }

          const freshRaw = found.rawRow || [];
          const otpRaw = (found.otp || freshRaw[9] || '') || '';
          const otpNow = extractOtpAuto(otpRaw, { min:3, max:12, preferMin:4, preferMax:8 });
          const curStatusNum = parseStatus(found.status || '');

          if (curStatusNum === 2) {
            try { removeCacheEntry(rn); } catch(e){}
            removeNow();
            return;
          }

          if (curStatusNum === 4) {
            currentStatusNum = 4;
            if (!header.querySelector('.status-badge')) {
              const badge = document.createElement('div');
              badge.className = 'status-badge';
              badge.textContent = 'SUCCESS';
              header.insertBefore(badge, metaEl);
            }
            try { btnCancel.disabled = true; btnCancel.title = 'Tidak dapat dibatalkan (sudah sukses)'; } catch(e){}
            if (otpNow && !inOtp.value) inOtp.value = otpNow;
            if (countdownHandle) { clearInterval(countdownHandle); countdownHandle = null; }
            try { timeEl.textContent = 'SUCCESS'; } catch(e){}
          } else if (otpNow && isNumericOtp(otpNow)) {
            // numeric OTP found: try to mark server as success
            try {
              const res = await fetch(API_MARK_READY(rn), {
                method:'POST', credentials:'same-origin',
                headers:{ 'Content-Type':'application/json' },
                body: JSON.stringify({ status: '4' })
              });
              let body = null;
              try { body = await res.json().catch(()=>null); } catch(e){}
              const serverOk = (res && res.ok) || (body && (body.ok === true || body.success === true));
              if (serverOk) {
                currentStatusNum = 4;
                if (!header.querySelector('.status-badge')) {
                  const badge = document.createElement('div');
                  badge.className = 'status-badge';
                  badge.textContent = 'SUCCESS';
                  header.insertBefore(badge, metaEl);
                }
                try { btnCancel.disabled = true; btnCancel.title = 'Tidak dapat dibatalkan (sudah sukses)'; } catch(e){}
                if (otpNow && !inOtp.value) inOtp.value = otpNow;
                if (countdownHandle) { clearInterval(countdownHandle); countdownHandle = null; }
                try { timeEl.textContent = 'SUCCESS'; } catch(e){}
              } else {
                if (otpNow && !inOtp.value) inOtp.value = otpNow;
                console.warn('virtusim mark-ready rejected by server for row', rn, res.status, body);
              }
            } catch (e) {
              if (otpNow && !inOtp.value) inOtp.value = otpNow;
              console.warn('virtusim mark-ready fetch error', e);
            }
          } else {
            currentStatusNum = curStatusNum;
            if (otpNow && !inOtp.value) {
              inOtp.value = otpNow;
              if (!isNumericOtp(otpNow)) {
                inOtp.style.fontStyle = 'italic';
                inOtp.title = 'Pesan non-numeric (pending)';
              }
            }
          }

          const freshK = (found.timestamp || freshRaw[10] || '') || '';
          if (freshK) {
            const parsed = parsePossibleWibToMs(String(freshK));
            if (!isNaN(parsed) && Math.abs(parsed - createdTs) > 1000) createdTs = parsed;
          }
          setCacheEntry(rn, {
            rowNumber: rn,
            rawRow: found.rawRow || raw,
            status: currentStatusNum,
            createdTs: createdTs,
            otp: otpNow || inOtp.value || ''
          });
        } catch (e) {
          console.warn('virtusim refreshOnce error', rn, e);
        }
      }

      pollHandle = setInterval(refreshOnce, 5000);
      refreshOnce().catch(()=>{});

      countdownHandle = setInterval(() => {
        if (removed) { clearInterval(countdownHandle); countdownHandle = null; return; }
        if (currentStatusNum === 4) {
          if (countdownHandle) { clearInterval(countdownHandle); countdownHandle = null; }
          try { timeEl.textContent = 'SUCCESS'; } catch(e){}
          return;
        }
        const rem = getRemainingSeconds();
        timeEl.textContent = formatMmSs(rem);
        if (rem <= 0) {
          if (currentStatusNum !== 4) {
            fetch(API_ACTION(rn), { method:'POST', credentials:'same-origin', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ action:'cancel' }) }).catch(()=>{});
            removeNow();
            return;
          } else {
            try { timeEl.textContent = 'SUCCESS'; } catch(e){}
          }
        }
      }, 1000);

      // resend spinner behavior
      btnResend.addEventListener('click', async (e) => {
        e.preventDefault();
        if (currentStatusNum !== 4) return;
        resendInProgress = true;
        const originalInput = inOtp;
        const spinnerDiv = document.createElement('div');
        spinnerDiv.className = 'otp-loading-container';
        spinnerDiv.innerHTML = '<div class="otp-spinner"></div>';
        try { inputsWrap.replaceChild(spinnerDiv, originalInput); } catch(e){}
        setTimeout(() => {
          try { inputsWrap.replaceChild(originalInput, spinnerDiv); } catch(e){}
          originalInput.value = 'Gagal mendapatkan kode baru';
          originalInput.style.color = '#7f8894';
          originalInput.style.fontStyle = 'italic';
          resendInProgress = false;
        }, 30000);
      });

      // CANCEL: immediate execution when age >= 3 minutes (no confirm)
      btnCancel.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
          const domOtp = inOtp && inOtp.value ? inOtp.value.trim() : '';
          if (currentStatusNum === 4 || (domOtp && isNumericOtp(domOtp))) {
            showCannotCancel(createdTs);
            return;
          }
          const now = Date.now();
          if (createdTs && (now - createdTs) < MIN_CANCEL_MS) {
            showCannotCancel(createdTs);
            return;
          }

          if (typeof showProcessingOverlay === 'function') showProcessingOverlay();
          try {
            // 1) request cancel action
            const cancelResp = await fetch(API_ACTION(rn), {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'cancel' })
            });
            if (!cancelResp || !cancelResp.ok) {
              const body = await (cancelResp && cancelResp.json ? cancelResp.json().catch(()=>null) : null);
              const msg = (body && (body.message||body.error)) ? (body.message||body.error) : `Cancel failed (${cancelResp && cancelResp.status})`;
              alert('Gagal membatalkan: ' + msg);
              return;
            }

            // 2) try set status = 2 on server (3 attempts)
            const setOk = await setVirtusimStatusWithRetries(rn, '2', 3);
            if (!setOk) {
              console.warn('Virtusim: set status=2 failed after retries for row', rn);
            }

            // 3) cleanup UI & cache
            try { removeCacheEntry(rn); } catch(e){}
            removeNow();

          } finally {
            if (typeof hideProcessingOverlay === 'function') hideProcessingOverlay();
          }
        } catch (err) {
          console.error('virtusim cancel immediate error', err);
          if (typeof hideProcessingOverlay === 'function') hideProcessingOverlay();
          alert('Gagal membatalkan: ' + (err && err.message || err));
        }
      });

      function removeNow() {
        if (removed) return;
        removed = true;
        try { wrapper.remove(); } catch (e){}
        try { if (pollHandle) clearInterval(pollHandle); if (countdownHandle) clearInterval(countdownHandle); } catch(e){}
        GLOBAL_ACTIVE_CARDS.delete(rn);
        GLOBAL_TEMP_REMOVED.set(rn, Date.now());
        setTimeout(()=>{ if (GLOBAL_TEMP_REMOVED.get(rn) && (Date.now() - GLOBAL_TEMP_REMOVED.get(rn) >= TEMP_REMOVE_MS)) GLOBAL_TEMP_REMOVED.delete(rn); }, TEMP_REMOVE_MS + 50);
      }

      const controller = { rowNumber: rn, dom: wrapper, createdTs, removeNow, refresh: refreshOnce };
      GLOBAL_ACTIVE_CARDS.set(rn, controller);
      return controller;
    }

    async function refreshAll() {
      const list = await fetchList();
      const wanted = new Set((list || []).filter(it => parseStatus(it.status||'') !== 2).map(x => Number(x.rowNumber)));
      for (const it of (list||[])) {
        if (parseStatus(it.status || '') === 2) continue;
        const rn = Number(it.rowNumber);
        if (document.querySelector(`.order-card[data-row="${rn}"]`)) continue;
        if (GLOBAL_ACTIVE_CARDS.has(rn)) {
          const c = GLOBAL_ACTIVE_CARDS.get(rn);
          if (c && typeof c.refresh === 'function') c.refresh().catch(()=>{});
        } else {
          const ctrl = buildCardElement(it);
          if (ctrl && ctrl.dom) {
            container.appendChild(ctrl.dom);
            GLOBAL_ACTIVE_CARDS.set(rn, ctrl);
          }
        }
      }
      // cleanup local cards not in wanted
      for (const k of Array.from(GLOBAL_ACTIVE_CARDS.keys())) {
        if (!wanted.has(Number(k))) {
          const c = GLOBAL_ACTIVE_CARDS.get(k);
          // don't remove immediately — virtusim uses missCounts (handled in each controller)
          // but if card is stale beyond EXPIRE_SECONDS, remove
          if (c && c.createdTs) {
            const elapsed = Math.floor((Date.now() - Number(c.createdTs)) / 1000);
            if (elapsed >= EXPIRE_SECONDS) {
              if (c && typeof c.removeNow === 'function') c.removeNow();
            }
          }
        }
      }
    }

    // initial and periodic
    refreshAll().catch(()=>{});
    setInterval(() => { refreshAll().catch(()=>{}); }, POLL_MS);
  })();

  // Ensure sidebar logo is set on initial load if not already done
  try {
    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      setSidebarLogo();
    } else {
      window.addEventListener('DOMContentLoaded', setSidebarLogo);
    }
  } catch(e){}
})();