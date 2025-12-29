// protected-assets/adminmedanpedia.js
// Frontend logic for Medanpedia API Key panel.
// - GET /admin/medanpedia-key  -> load current key (if admin)
// - POST /admin/medanpedia-key -> save or clear key
// - Features: mask/unmask, copy, Alt+M shortcut, confirm before save/delete,
//             loading state, graceful fallbacks.
// Place this file under protected-assets/ so server middleware only serves to authenticated admins.

(function () {
  'use strict';

  // Fallback modal/confirm helpers: prefer window.showConfirm if provided by page,
  // otherwise fallback to native confirm/alert.
  function showConfirm(title, message, okLabel = 'OK', cancelLabel = 'Batal') {
    if (typeof window.showConfirm === 'function') {
      try {
        // some pages expose a promise-based showConfirm
        return window.showConfirm(title, message, okLabel, cancelLabel);
      } catch (e) {
        // fall through to native below
      }
    }

    return new Promise((resolve) => {
      // If cancelLabel is empty, treat as info-only (alert)
      if (!cancelLabel) {
        try { window.alert((title ? (title + '\n\n') : '') + message); } catch (e) {}
        return resolve(true);
      }
      const full = (title ? (title + '\n\n') : '') + message;
      try {
        const ok = window.confirm(full);
        resolve(Boolean(ok));
      } catch (e) {
        // last resort: accept
        resolve(true);
      }
    });
  }

  function showInfo(title, message) {
    // use showConfirm with no cancel label as info modal if available
    return showConfirm(title, message, 'OK', '');
  }

  // Utility: set element disabled + simple text change for button
  function setLoadingState(button, inputEl, isLoading) {
    if (button) button.disabled = isLoading;
    if (inputEl) inputEl.disabled = isLoading;
    if (button) {
      if (isLoading) {
        button._prevText = button.textContent;
        button.textContent = 'Menyimpan...';
      } else {
        button.textContent = button._prevText || 'Simpan API Key';
      }
    }
  }

  // DOM ready
  window.addEventListener('DOMContentLoaded', function () {
    const keyInput = document.getElementById('medanKeyInput');
    const saveBtn = document.getElementById('medanKeySaveBtn');
    const panel = document.getElementById('apiKeyPanel');

    if (!keyInput || !saveBtn || !panel) {
      console.warn('Medanpedia key UI not found. Make sure HTML contains #medanKeyInput, #medanKeySaveBtn and #apiKeyPanel.');
      return;
    }

    // For safety, show masked input by default
    try { keyInput.type = 'password'; } catch (e) { /* ignore */ }

    // Enhance UI: add toggle (Tampilkan/Sembunyikan) and Copy button
    (function addControls() {
      const ctrl = document.createElement('div');
      ctrl.style.display = 'inline-flex';
      ctrl.style.gap = '8px';
      ctrl.style.alignItems = 'center';
      ctrl.style.marginLeft = '6px';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'medan-toggle';
      toggleBtn.title = 'Tampilkan / Sembunyikan API key';
      toggleBtn.style.height = '36px';
      toggleBtn.style.padding = '0 10px';
      toggleBtn.style.borderRadius = '6px';
      toggleBtn.style.cursor = 'pointer';
      toggleBtn.textContent = 'Tampilkan';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'medan-copy';
      copyBtn.title = 'Salin API key';
      copyBtn.style.height = '36px';
      copyBtn.style.padding = '0 10px';
      copyBtn.style.borderRadius = '6px';
      copyBtn.style.cursor = 'pointer';
      copyBtn.textContent = 'Salin';

      // Insert before save button so layout matches examples
      panel.insertBefore(ctrl, saveBtn);
      ctrl.appendChild(toggleBtn);
      ctrl.appendChild(copyBtn);

      let visible = false;
      toggleBtn.addEventListener('click', function () {
        visible = !visible;
        try { keyInput.type = visible ? 'text' : 'password'; } catch (e) {}
        toggleBtn.textContent = visible ? 'Sembunyikan' : 'Tampilkan';
        if (visible) { try { keyInput.focus(); keyInput.select(); } catch (e) {} }
      });

      copyBtn.addEventListener('click', async function () {
        const val = String(keyInput.value || '').trim();
        if (!val) {
          await showInfo('Salin', 'Tidak ada API key untuk disalin.');
          return;
        }
        // Try Clipboard API first
        try {
          await navigator.clipboard.writeText(val);
          await showInfo('Berhasil', 'API key disalin ke clipboard.');
        } catch (e) {
          // Fallback: select + execCommand
          try {
            const prevType = keyInput.type;
            keyInput.type = 'text';
            keyInput.select();
            document.execCommand('copy');
            keyInput.type = prevType;
            await showInfo('Berhasil', 'API key disalin (metode fallback).');
          } catch (err) {
            await showInfo('Gagal', 'Tidak dapat menyalin API key: ' + (err && (err.message || err)));
          }
        }
      });
    })();

    // Load existing key (if admin). Errors are silent in UI; console logs available.
    async function loadKey() {
      try {
        const resp = await fetch('/admin/medanpedia-key', { method: 'GET', cache: 'no-store' });
        if (!resp.ok) {
          // if not OK (401/403), do nothing visible
          console.warn('GET /admin/medanpedia-key returned', resp.status);
          return;
        }
        const j = await resp.json().catch(()=>null);
        if (j && typeof j.key === 'string') {
          keyInput.value = j.key;
        } else if (typeof j === 'string' && j) {
          // fallback if backend returns raw string (unlikely)
          keyInput.value = j;
        } else {
          keyInput.value = '';
        }
      } catch (err) {
        console.warn('Failed to load Medanpedia key:', err && (err.message || err));
      }
    }

    // Save handler
    saveBtn.addEventListener('click', async function (ev) {
      ev.preventDefault();

      const val = String(keyInput.value || '').trim();

      const confirmMessage = val
        ? 'Simpan Medanpedia API key yang dimasukkan?'
        : 'Kosongkan untuk menghapus API key yang tersimpan. Lanjutkan?';

      const ok = await showConfirm('Simpan API Key', confirmMessage, 'Simpan', 'Batal');
      if (!ok) return;

      setLoadingState(saveBtn, keyInput, true);
      try {
        const resp = await fetch('/admin/medanpedia-key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: val })
        });

        let body = null;
        try { body = await resp.json(); } catch (e) { body = null; }

        if (resp.ok) {
          await showInfo('Berhasil', (body && body.message) ? body.message : 'Medanpedia API key berhasil disimpan.');
        } else {
          // friendly error messages
          let msg = (body && body.message) ? body.message : (resp.statusText || 'Gagal menyimpan API key.');
          if (resp.status === 401) msg = 'Tidak terautentikasi. Silakan login kembali.';
          else if (resp.status === 403) msg = 'Akses ditolak. Hanya admin yang dapat menyimpan API key.';
          await showInfo('Gagal', msg);
        }
      } catch (err) {
        await showInfo('Gagal', 'Tidak dapat menyimpan API key: ' + (err && (err.message || err)));
      } finally {
        setLoadingState(saveBtn, keyInput, false);
      }
    });

    // Shortcut Alt+M or Cmd+M to focus the input
    document.addEventListener('keydown', function (e) {
      const k = e.key && e.key.toLowerCase && e.key.toLowerCase();
      if ((e.altKey || e.metaKey) && k === 'm') {
        e.preventDefault();
        try { keyInput.focus(); keyInput.select(); } catch (err) {}
      }
    });

    // initial load
    loadKey().catch(()=>{});
  });
})();