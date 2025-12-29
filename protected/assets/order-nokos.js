// order-nokos.js
// Core utilities, modal + notification API, and fetchWithTimeout.
// Exposes window.Nokos namespace.

(function(){
  'use strict';

  // DOM refs (HTML harus menyediakan elemen ini)
  const notifyEl = document.getElementById('_nokos_order_notify');
  const loadingModal = document.getElementById('_nokos_order_modal');
  const loadingTextEl = loadingModal ? loadingModal.querySelector('._nokos_modal_text') : null;
  const resultModal = document.getElementById('_nokos_order_result_modal');
  const resultIcon = resultModal ? resultModal.querySelector('._nokos_result_icon') : null;
  const resultTitle = resultModal ? resultModal.querySelector('._nokos_result_title') : null;
  const resultSub = resultModal ? resultModal.querySelector('._nokos_result_sub') : null;
  const resultActions = resultModal ? resultModal.querySelector('._nokos_result_actions') : null;

  // safe no-op if missing
  function _safeEl(el) { return el && typeof el !== 'undefined'; }

  /* ---------- Notification ---------- */
  function showNotify(type, text){
    if (!notifyEl) {
      console.warn('[Nokos] notify element missing:', text);
      return;
    }
    notifyEl.textContent = text || '';
    if (type === 'loading') {
      notifyEl.style.background = '#fff7e6';
      notifyEl.style.color = '#7a4b00';
      notifyEl.style.border = '1px solid #ffecb3';
    } else if (type === 'success') {
      notifyEl.style.background = '#e6ffed';
      notifyEl.style.color = '#0b6d2b';
      notifyEl.style.border = '1px solid #bff0c6';
    } else if (type === 'error') {
      notifyEl.style.background = '#ffecec';
      notifyEl.style.color = '#8a1b1b';
      notifyEl.style.border = '1px solid #ffb3b3';
    } else {
      notifyEl.style.background = 'var(--card-bg)';
      notifyEl.style.color = '#333';
      notifyEl.style.border = '1px solid #eee';
    }
    notifyEl.style.display = 'block';
  }
  function hideNotify(){
    if (!notifyEl) return;
    notifyEl.style.display = 'none';
  }

  /* ---------- Loading modal ---------- */
  // safety auto-hide after MAX ms to avoid stuck UI
  const LOADING_AUTO_HIDE_MS = 30000; // 30s
  function showLoading(text){
    if (!loadingModal) { showNotify('loading', text || 'Memproses...'); return; }
    if (loadingTextEl) loadingTextEl.textContent = text || 'Memproses pesanan...';
    loadingModal.classList.add('active');
    loadingModal.setAttribute('aria-hidden','false');
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    // safety auto-hide timer (store on element)
    clearLoadingAutoHide();
    loadingModal.__nokos_auto_hide = setTimeout(()=>{
      // if still active after timeout, auto hide + show notification
      if (loadingModal.classList.contains('active')) {
        loadingModal.classList.remove('active');
        loadingModal.setAttribute('aria-hidden','true');
        document.documentElement.style.overflow = '';
        document.body.style.overflow = '';
        showNotify('error', 'Permintaan terlalu lama — coba lagi.');
      }
      clearLoadingAutoHide();
    }, LOADING_AUTO_HIDE_MS);
  }
  function clearLoadingAutoHide(){
    try {
      if (loadingModal && loadingModal.__nokos_auto_hide) {
        clearTimeout(loadingModal.__nokos_auto_hide);
        delete loadingModal.__nokos_auto_hide;
      }
    } catch(e){}
  }
  function hideLoading(){
    if (!loadingModal) { hideNotify(); return; }
    clearLoadingAutoHide();
    loadingModal.classList.remove('active');
    loadingModal.setAttribute('aria-hidden','true');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
  }

  /* ---------- Result modal (simple) ---------- */
  function _clearRedirectTimer(wrap){
    try {
      if (!wrap) wrap = resultModal;
      if (!wrap) return;
      if (wrap.__nokos_redirect_timer) { clearInterval(wrap.__nokos_redirect_timer); delete wrap.__nokos_redirect_timer; }
      if (wrap.__nokos_redirect_timeout) { clearTimeout(wrap.__nokos_redirect_timeout); delete wrap.__nokos_redirect_timeout; }
    } catch(e){}
  }

  function showResult(type, mainText, subText, opts){
    opts = opts || {};
    if (!resultModal) {
      // fallback alert and optional redirect
      if (type === 'success') alert((mainText||'Sukses') + '\n\n' + (subText||''));
      else alert((mainText||'Gagal') + '\n\n' + (subText||''));
      if (opts.redirect) {
        try { window.location.href = opts.redirect; } catch(e){ window.location.assign(opts.redirect); }
      }
      return;
    }

    _clearRedirectTimer(resultModal);
    // reset
    if (resultIcon) resultIcon.innerHTML = '';
    if (resultTitle) resultTitle.textContent = mainText || '';
    if (resultSub) resultSub.textContent = subText || '';
    if (resultActions) resultActions.innerHTML = '';

    if (resultIcon) {
      if (type === 'success') {
        resultIcon.style.background = '#e6ffed';
        resultIcon.innerHTML = `<svg width="72" height="72" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="12" fill="#2ecc71"/><path d="M6.5 12.2l2.8 2.8L17.5 6.8" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      } else {
        resultIcon.style.background = '#ffecec';
        resultIcon.innerHTML = `<svg width="72" height="72" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="12" fill="#ff4d4f"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      }
    }

    // close button when needed
    if (resultActions && (type === 'error' || opts.showClose)) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = 'Tutup';
      Object.assign(closeBtn.style, { padding:'8px 12px', borderRadius:'10px', border:'none', fontWeight:'700', cursor:'pointer', background:'#f0f0f3' });
      closeBtn.addEventListener('click', hideResult);
      resultActions.appendChild(closeBtn);
    }

    if (opts.redirect) {
      const redirectDelay = (typeof opts.redirectDelay === 'number' && opts.redirectDelay > 0) ? opts.redirectDelay : (opts.autoHideMs || 5000);
      let seconds = Math.ceil(redirectDelay / 1000);

      const countdownEl = document.createElement('div');
      countdownEl.textContent = `Mengalihkan dalam ${seconds} detik...`;
      countdownEl.style.fontWeight = '700';
      countdownEl.style.marginTop = '6px';

      if (resultSub) {
        const wrapper = document.createElement('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.alignItems = 'center';
        wrapper.appendChild(document.createTextNode(subText || ''));
        wrapper.appendChild(countdownEl);
        resultSub.innerHTML = '';
        resultSub.appendChild(wrapper);
      }

      const goNow = document.createElement('button');
      goNow.type = 'button';
      goNow.textContent = 'Pergi sekarang';
      Object.assign(goNow.style, { padding:'10px 14px', borderRadius:'10px', border:'none', fontWeight:'800', cursor:'pointer', background:'var(--primary)', color:'#fff' });
      goNow.addEventListener('click', ()=>{
        _clearRedirectTimer(resultModal);
        hideResult();
        try { window.location.href = opts.redirect; } catch(e){ window.location.assign(opts.redirect); }
      });

      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Batal';
      Object.assign(cancel.style, { padding:'10px 14px', borderRadius:'10px', border:'1px solid #e6e6e9', fontWeight:'700', cursor:'pointer', background:'#fff' });
      cancel.addEventListener('click', ()=>{
        _clearRedirectTimer(resultModal);
        hideResult();
      });

      if (resultActions) {
        resultActions.appendChild(goNow);
        resultActions.appendChild(cancel);
      }

      // start timers
      const intervalId = setInterval(()=>{
        seconds -= 1;
        if (seconds <= 0) {
          countdownEl.textContent = `Mengalihkan...`;
          _clearRedirectTimer(resultModal);
          hideResult();
          try { window.location.href = opts.redirect; } catch(e){ window.location.assign(opts.redirect); }
        } else {
          countdownEl.textContent = `Mengalihkan dalam ${seconds} detik...`;
        }
      }, 1000);

      resultModal.__nokos_redirect_timer = intervalId;
      resultModal.__nokos_redirect_timeout = setTimeout(()=>{
        _clearRedirectTimer(resultModal);
        hideResult();
        try { window.location.href = opts.redirect; } catch(e){ window.location.assign(opts.redirect); }
      }, redirectDelay);
    } else if (typeof opts.autoHideMs === 'number' && opts.autoHideMs > 0) {
      setTimeout(hideResult, opts.autoHideMs);
    }

    resultModal.classList.add('active');
    resultModal.setAttribute('aria-hidden','false');
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }

  function hideResult(){
    if (!resultModal) return;
    _clearRedirectTimer(resultModal);
    resultModal.classList.remove('active');
    resultModal.setAttribute('aria-hidden','true');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
  }

  /* ---------- fetchWithTimeout ---------- */
  async function fetchWithTimeout(url, opts = {}, timeout = 20000) { // default 20s
    const controller = new AbortController();
    const id = setTimeout(()=> controller.abort(), timeout);
    opts.signal = controller.signal;
    try {
      const res = await fetch(url, opts);
      clearTimeout(id);
      return res;
    } catch (err) {
      clearTimeout(id);
      // normalize error
      if (err && err.name === 'AbortError') {
        const e = new Error('timeout');
        e.code = 'ETIMEOUT';
        throw e;
      }
      throw err;
    }
  }

  /* ---------- expose API ---------- */
  window.Nokos = {
    showNotify,
    hideNotify,
    showLoading,
    hideLoading,
    showResult,
    hideResult,
    fetchWithTimeout,
    LOADING_AUTO_HIDE_MS
  };

})();