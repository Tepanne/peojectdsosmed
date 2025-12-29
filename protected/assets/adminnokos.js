// /protected/assets/adminnokos.js

(() => {
  const API_BASE = ''; // same origin
  const PROXY_SERVICES = '/proxy/services';
  const PROXY_COUNTRIES = (sid) => `/proxy/services/${encodeURIComponent(sid)}/countries`;
  const ADD_SERVICE = '/add-service-nokos';
  const ADAOTP_KEY_GET = '/adaotp-key';
  const ADAOTP_KEY_SET = '/adaotp-key';

  // DOM
  const serviceList = document.getElementById('serviceList');
  const errorMsg = document.getElementById('errorMsg');
  const qInput = document.getElementById('q');
  const newServiceId = document.getElementById('newServiceId');
  const newServiceSvcId = document.getElementById('newServiceSvcId'); // service id override
  const newProfit = document.getElementById('newProfit');
  const btnAddService = document.getElementById('btnAddService');
  const adaKeyInput = document.getElementById('adaKeyInput');
  const adaKeySaveBtn = document.getElementById('adaKeySaveBtn');

  // Sidebar elements (toggle handling)
  const sidebar = document.getElementById('sidebar');
  const sidebarOverlay = document.getElementById('sidebarOverlay');
  const hamburgerArea = document.getElementById('hamburgerArea');
  const hamburgerIcon = document.getElementById('hamburgerIcon');

  // modal
  const renzoBackdrop = document.getElementById('renzoModalBackdrop');
  const renzoModalTitle = document.getElementById('renzoModalTitle');
  const renzoModalMessage = document.getElementById('renzoModalMessage');
  const renzoModalClose = document.getElementById('renzoModalClose');
  const renzoModalOk = document.getElementById('renzoModalOk');

  let lastServices = [];
  let countriesRequestToken = 0;
  let debounceTimerSvcId = null;
  let debounceTimerSearch = null;

  /* ===== Sidebar toggle + accessibility ===== */
  (function initSidebarToggle(){
    if (!sidebar || !sidebarOverlay || !hamburgerArea) return;

    function openSidebar() {
      sidebar.classList.add('active');
      sidebar.setAttribute('aria-hidden', 'false');
      sidebarOverlay.classList.add('active');
      sidebarOverlay.setAttribute('aria-hidden', 'false');
      hamburgerArea.setAttribute('aria-pressed', 'true');
      // lock page scroll while sidebar open
      try { document.documentElement.style.overflow = 'hidden'; } catch (e) {}
      // move focus into sidebar for keyboard users
      const firstFocusable = sidebar.querySelector('a, button, input, [tabindex]:not([tabindex="-1"])');
      try { if (firstFocusable) firstFocusable.focus(); } catch(e){}
    }

    function closeSidebar() {
      sidebar.classList.remove('active');
      sidebar.setAttribute('aria-hidden', 'true');
      sidebarOverlay.classList.remove('active');
      sidebarOverlay.setAttribute('aria-hidden', 'true');
      hamburgerArea.setAttribute('aria-pressed', 'false');
      try { document.documentElement.style.overflow = ''; } catch (e) {}
      try { hamburgerArea.focus(); } catch(e){}
    }

    hamburgerArea.addEventListener('click', (e) => {
      if (sidebar.classList.contains('active')) closeSidebar();
      else openSidebar();
    });

    // allow clicking overlay to close
    sidebarOverlay.addEventListener('click', (e) => {
      closeSidebar();
    });

    // keyboard support
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sidebar.classList.contains('active')) {
        closeSidebar();
        return;
      }
      // Alt+K focuses API key input (convention in your UI)
      if (e.altKey && (e.key === 'k' || e.key === 'K')) {
        if (adaKeyInput) {
          adaKeyInput.focus();
          e.preventDefault();
        }
      }
    });

    // initialize aria states
    sidebar.setAttribute('aria-hidden', 'true');
    sidebarOverlay.setAttribute('aria-hidden', 'true');
    hamburgerArea.setAttribute('aria-pressed', 'false');
  })();

  function escapeHtml(t){ return (t||'').toString().replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function showError(msg){ if(!errorMsg) return; errorMsg.textContent = msg; errorMsg.style.display = 'block'; }
  function hideError(){ if(!errorMsg) return; errorMsg.style.display = 'none'; }

  function showPopup(title, message, { autoCloseMs } = {}) {
    if (!renzoBackdrop || !renzoModalTitle || !renzoModalMessage) {
      alert((title||'Notifikasi') + '\n\n' + (message||''));
      return;
    }
    renzoModalTitle.textContent = title || 'Notifikasi';
    renzoModalMessage.textContent = message || '';
    renzoBackdrop.style.display = 'flex';
    renzoBackdrop.setAttribute('aria-hidden','false');
    try { renzoModalOk.focus(); } catch(e){}
    if (autoCloseMs && Number(autoCloseMs) > 0) setTimeout(hidePopup, Number(autoCloseMs));
  }
  function hidePopup(){ if(!renzoBackdrop) return; renzoBackdrop.style.display = 'none'; renzoBackdrop.setAttribute('aria-hidden','true'); }
  if (renzoModalClose) renzoModalClose.addEventListener('click', hidePopup);
  if (renzoModalOk) renzoModalOk.addEventListener('click', hidePopup);
  if (renzoBackdrop) renzoBackdrop.addEventListener('click', (e)=>{ if (e.target === renzoBackdrop) hidePopup(); });

  function renderServiceList(services){
    if (!Array.isArray(services) || services.length === 0) {
      serviceList.innerHTML = `<div class="service-card empty"><div class="label"> Tidak ada layanan </div></div>`;
      return;
    }
    const html = services.map(s => {
      const sid = escapeHtml(String(s.id || ''));
      const text = escapeHtml(s.text || '');
      const icon = escapeHtml(s.icon || '');
      const iconHtml = icon ? `<img src="${icon}" alt="${text}" style="width:44px;height:44px;object-fit:contain;border-radius:8px">` : `<div style="width:44px;height:44px;border-radius:8px;background:#f0f0f0"></div>`;
      return `
        <div class="service-card" data-id="${sid}">
          <div style="display:flex;align-items:center;gap:12px">
            ${iconHtml}
            <div style="flex:1;min-width:0">
              <div style="font-weight:700">${text}</div>
              <div style="font-size:13px;color:#666;margin-top:6px">Service ID: <strong>${sid}</strong></div>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px">
              <button class="btn-small btn-refresh-countries" data-service-id="${sid}">Refresh Countries</button>
            </div>
          </div>
          <div class="country-list" data-countries-for="${sid}"></div>
        </div>
      `;
    }).join('');
    serviceList.innerHTML = html;
  }

  async function loadServicesList() {
    hideError();
    serviceList.innerHTML = `<div class="service-card empty"><div class="label"> Memuat layanan... </div></div>`;
    try {
      const res = await fetch(API_BASE + PROXY_SERVICES, { method: 'GET' });
      if (res.status === 401 || res.status === 403) { showError('Akses ditolak: login admin'); serviceList.innerHTML = `<div class="service-card empty"><div class="label">Akses ditolak (admin only)</div></div>`; return; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      if (Array.isArray(j.data)) lastServices = j.data.map(s => ({ id: s.id, text: s.text, icon: s.icon }));
      else if (Array.isArray(j)) lastServices = j.map(s => ({ id: s.id, text: s.text, icon: s.icon }));
      else lastServices = [];
      renderServiceList(lastServices);

      const svcOverride = (newServiceSvcId && newServiceSvcId.value && newServiceSvcId.value.trim()) ? newServiceSvcId.value.trim() : '';
      if (svcOverride) fetchAndRenderCountriesOnce(svcOverride);
    } catch (err) {
      console.error('loadServicesList error', err);
      showError('Gagal memuat layanan: ' + (err && err.message));
      serviceList.innerHTML = `<div class="service-card empty"><div class="label">Gagal memuat layanan</div></div>`;
    }
  }

  async function fetchAndRenderCountriesOnce(serviceId) {
    if (!serviceId) return;
    const token = ++countriesRequestToken;
    let container = serviceList.querySelector(`.country-list[data-countries-for="${escapeHtml(serviceId)}"]`);
    if (!container) {
      const temp = document.createElement('div');
      temp.className = 'service-card';
      temp.innerHTML = `<div style="display:flex;align-items:center;gap:12px"><div style="width:44px;height:44px;border-radius:8px;background:#f0f0f0"></div><div style="flex:1;min-width:0"><div style="font-weight:700">Service ${escapeHtml(String(serviceId))}</div><div style="font-size:13px;color:#666;margin-top:6px">Service ID: <strong>${escapeHtml(String(serviceId))}</strong></div></div><div style="display:flex;flex-direction:column;gap:8px"><button class="btn-small btn-refresh-countries" data-service-id="${escapeHtml(String(serviceId))}">Refresh Countries</button></div></div><div class="country-list" data-countries-for="${escapeHtml(String(serviceId))}">Memuat negara...</div>`;
      serviceList.insertAdjacentElement('afterbegin', temp);
      container = temp.querySelector('.country-list');
    } else {
      container.innerHTML = 'Memuat negara...';
    }

    try {
      const res = await fetch(API_BASE + PROXY_COUNTRIES(serviceId), { method: 'GET' });
      if (token !== countriesRequestToken) return;
      if (res.status === 401 || res.status === 403) { container.innerHTML = `<div class="label">Akses ditolak (admin only)</div>`; return; }
      if (!res.ok) {
        const body = await res.text().catch(()=>'<no-body>');
        container.innerHTML = `<div class="label">Gagal memuat negara (HTTP ${res.status})</div>`;
        console.warn(`Skipping service ${serviceId} - countries fetch failed: ${res.status} — body: ${body}`);
        return;
      }
      const j = await res.json();
      if (token !== countriesRequestToken) return;
      const countries = (j && j.data && j.data.countries) ? j.data.countries : (Array.isArray(j) ? j : []);
      if (!Array.isArray(countries) || countries.length === 0) {
        container.innerHTML = `<div class="label"> Tidak ada negara / stok habis </div>`;
        return;
      }
      container.innerHTML = countries.map(c => {
        const cid = escapeHtml(String(c.id || ''));
        const name = escapeHtml(c.name || '');
        const iso = escapeHtml(c.iso || '');
        const prefix = escapeHtml(c.prefix || '');
        const price = (c.price_formatted || (typeof c.price !== 'undefined' ? ('Rp ' + Number(c.price).toLocaleString('id-ID')) : '-'));
        const stock = String(c.stock || '-');
        const available = !!c.available;
        const delivery = (typeof c.delivery_percent !== 'undefined') ? (String(c.delivery_percent) + '%') : '-';
        return `<div class="country-item">
          <div style="min-width:0">
            <div style="font-weight:700">${name} <span style="font-weight:600;color:#777">(${iso})</span></div>
            <div style="font-size:13px;color:#666;margin-top:6px">Country ID: ${cid} — Prefix: ${prefix} — Stok: ${stock} — ${available ? 'Tersedia' : 'Tidak tersedia'}</div>
          </div>
          <div style="text-align:right;min-width:110px">
            <div style="font-weight:800">${price}</div>
            <div style="font-size:13px;color:#666;margin-top:6px">Delivery ${delivery}</div>
            <div style="margin-top:8px">
              <button class="btn-small btn-use-country" data-country-id="${cid}" data-service-id="${escapeHtml(String(serviceId))}">Pakai ID</button>
            </div>
          </div>
        </div>`;
      }).join('');
    } catch (err) {
      if (token !== countriesRequestToken) return;
      container.innerHTML = `<div class="label">Gagal memuat negara: ${escapeHtml(err && err.message || 'error')}</div>`;
      console.error('fetchAndRenderCountriesOnce error for', serviceId, err);
    }
  }

  btnAddService.addEventListener('click', async () => {
    const countryId = (newServiceId && newServiceId.value) ? newServiceId.value.trim() : '';
    const profit = (newProfit && newProfit.value) ? newProfit.value.trim() : '';
    const svcId = (newServiceSvcId && newServiceSvcId.value) ? newServiceSvcId.value.trim() : '';
    if (!countryId || !profit) { showPopup('Gagal', 'Isi Country ID dan Profit terlebih dahulu.', { autoCloseMs: 3000 }); return; }
    btnAddService.disabled = true;
    const prevText = btnAddService.innerText;
    btnAddService.innerText = 'Menambah...';
    try {
      const body = { service_id: countryId, profit: profit };
      if (svcId) body.svc_id = svcId;
      const res = await fetch(API_BASE + ADD_SERVICE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const j = await res.json().catch(()=>({}));
      if (res.ok && j && j.ok) {
        let msg = 'Layanan berhasil ditambahkan ke spreadsheet.';
        const parts = [];
        if (typeof j.processed !== 'undefined') parts.push(`processed: ${j.processed}`);
        if (typeof j.updated !== 'undefined') parts.push(`updated: ${j.updated}`);
        if (typeof j.appended !== 'undefined') parts.push(`appended: ${j.appended}`);
        if (parts.length) msg += ' (' + parts.join(', ') + ')';
        showPopup('Sukses', msg, { autoCloseMs: 4000 });
        newServiceId.value = '';
        newServiceSvcId.value = '';
        newProfit.value = '';
        countriesRequestToken++;
        setTimeout(loadServicesList, 600);
      } else {
        const err = (j && (j.error || j.msg)) || `HTTP ${res.status}`;
        showPopup('Gagal', String(err), { autoCloseMs: 5000 });
      }
    } catch (err) {
      showPopup('Error', String(err && err.message || err), { autoCloseMs: 5000 });
    } finally {
      btnAddService.disabled = false;
      btnAddService.innerText = prevText;
    }
  });

  serviceList.addEventListener('click', (e) => {
    const refreshBtn = e.target.closest('.btn-refresh-countries');
    if (refreshBtn) {
      const svcOverride = (newServiceSvcId && newServiceSvcId.value && newServiceSvcId.value.trim()) ? newServiceSvcId.value.trim() : '';
      const sid = svcOverride || refreshBtn.dataset.serviceId;
      if (!sid) return;
      fetchAndRenderCountriesOnce(sid);
      return;
    }
    const useBtn = e.target.closest('.btn-use-country');
    if (useBtn) {
      const cid = useBtn.dataset.countryId;
      const svc = useBtn.dataset.serviceId || '';
      if (newServiceId) newServiceId.value = cid || '';
      if (newServiceSvcId) newServiceSvcId.value = svc || '';
      if (newProfit) newProfit.focus();
      return;
    }
  });

  qInput.addEventListener('input', () => {
    if (debounceTimerSearch) clearTimeout(debounceTimerSearch);
    debounceTimerSearch = setTimeout(() => {
      const q = (qInput.value || '').trim().toLowerCase();
      const filtered = lastServices.filter(s => {
        if (!q) return true;
        return String(s.id).toLowerCase().includes(q) || (s.text || '').toLowerCase().includes(q);
      });
      renderServiceList(filtered);
      const svcOverride = (newServiceSvcId && newServiceSvcId.value && newServiceSvcId.value.trim()) ? newServiceSvcId.value.trim() : '';
      if (svcOverride) fetchAndRenderCountriesOnce(svcOverride);
    }, 180);
  });

  if (newServiceSvcId) {
    newServiceSvcId.addEventListener('input', () => {
      if (debounceTimerSvcId) clearTimeout(debounceTimerSvcId);
      debounceTimerSvcId = setTimeout(() => {
        const svcVal = (newServiceSvcId.value || '').trim();
        if (!svcVal) {
          countriesRequestToken++;
          const lists = serviceList.querySelectorAll('.country-list');
          lists.forEach(l => { l.innerHTML = ''; });
          return;
        }
        fetchAndRenderCountriesOnce(svcVal);
      }, 500);
    });
  }

  async function getAdaOtpKey() {
    try {
      const res = await fetch(API_BASE + ADAOTP_KEY_GET, { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      return (j && j.key) ? j.key : '';
    } catch (err) { console.warn('getAdaOtpKey', err); return ''; }
  }
  async function setAdaOtpKey(newKey) {
    try {
      const res = await fetch(API_BASE + ADAOTP_KEY_SET, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: newKey })
      });
      const j = await res.json();
      return (j && j.ok);
    } catch (err) { console.warn('setAdaOtpKey', err); return false; }
  }
  if (adaKeySaveBtn) {
    adaKeySaveBtn.addEventListener('click', async () => {
      const val = (adaKeyInput.value || '').trim();
      const ok = confirm(val ? 'Simpan API key baru?' : 'Hapus API key sekarang?');
      if (!ok) return;
      const r = await setAdaOtpKey(val);
      if (r) showPopup('Sukses', 'API key tersimpan.', { autoCloseMs: 2000 });
      else showPopup('Gagal', 'Gagal menyimpan API key.', { autoCloseMs: 3000 });
      adaKeyInput.value = '';
      setTimeout(loadServicesList, 600);
    });
  }

  window.addEventListener('load', () => {
    loadServicesList();
    (async () => {
      const key = await getAdaOtpKey();
      if (adaKeyInput && key) adaKeyInput.placeholder = key.length > 6 ? (key.slice(0,3) + '...' + key.slice(-3)) : key;
    })();
  });

})();