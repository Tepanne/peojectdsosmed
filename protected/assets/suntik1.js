(function(){
  'use strict';

  /* --------------------------
     DOM SELECTORS / CONFIG
     -------------------------- */
  const LOGO_URLS = [
    // ganti dengan URL logo yang valid jika perlu
    'https://image2url.com/r2/bucket2/images/1766722067452-9f81f3ed-c474-41f7-ac80-2f77457b4c44.png'
  ];

  const sidebar = document.getElementById('sidebar');
  // prefer class-based overlay selection to avoid duplicate-id issues in markup
  const sidebarOverlay = document.querySelector('.sidebar-overlay');
  const hamburgerArea = document.getElementById('hamburgerArea');
  const sidebarLogoImg = document.getElementById('sidebarLogoImg');
  const dragHandle = document.querySelector('._drag_close_handle');

  const profileBtn = document.getElementById('profileBtn');
  const profileDropdown = document.getElementById('profileDropdown');
  const ddName = document.getElementById('ddName');
  const ddEmail = document.getElementById('ddEmail');
  const ddSaldo = document.getElementById('ddSaldo');
  const profileSettings = document.getElementById('profileSettings');
  const profileLogout = document.getElementById('profileLogout');

  const logoutModalOverlay = document.getElementById('logoutModalOverlay');
  const modalCancel = document.getElementById('modalCancel');
  const modalConfirm = document.getElementById('modalConfirm');

  const linkInput = document.getElementById('linkInput');
  const jumlahInput = document.getElementById('jumlahInput');
  const estimasiList = document.getElementById('estimasiList');
  const hargaPerItemHint = document.getElementById('hargaPerItemHint');
  const linkMinMaxHint = document.getElementById('linkMinMaxHint');
  const orderResultsList = document.getElementById('orderResultsList');
  const btnOrderAll = document.getElementById('btnOrderAll');
  const globalProgress = document.getElementById('globalProgress');

  const serviceModalOverlay = document.getElementById('serviceModalOverlay');
  const serviceSearchInput = document.getElementById('serviceSearchInput');
  const serviceSearchClear = document.getElementById('serviceSearchClear');
  const serviceOptionsList = document.getElementById('serviceOptionsList');
  const serviceSelectBtn = document.getElementById('serviceSelectBtn');
  const serviceModalClose = document.getElementById('serviceModalClose');

  const infoCard = document.getElementById('serviceInfoCard');
  const svcTitle = document.getElementById('svcTitle');
  const svcPrice = document.getElementById('svcPrice');
  const svcDesc = document.getElementById('svcDesc');
  const svcMeta = document.getElementById('svcMeta');

  const descToggleBtn = document.getElementById('descToggleBtn');
  const descCard = document.getElementById('descCard');
  const descCardContent = document.getElementById('descCardContent');
  const descCardBottom = document.getElementById('descCardBottom');

  const receiptModalOverlay = document.getElementById('receiptModalOverlay');
  const receiptPreviewImg = document.getElementById('receiptPreview');
  const downloadReceiptLink = document.getElementById('downloadReceiptLink');
  const receiptCloseX = document.getElementById('receiptCloseX');
  const closeReceiptBtn = document.getElementById('closeReceiptBtn');

  const pemberitahuanContent = document.getElementById('pemberitahuanContent');

  const MAX_LINKS = 50;
  const HARGA_PER_ITEM_DEFAULT = 1000;

  window.__medan_services = [];
  window.__selectedServiceIndex = undefined;
  window.__me = null;

  /* --------------------------
     UTILS
     -------------------------- */
  function escapeHtml(str){
    return String(str || '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  }

  function parseNumberFromValue(v){
    if (v === undefined || v === null) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const s = String(v).trim();
    if (!s) return null;
    const cleaned = s.replace(/[^0-9\.\-]/g, '');
    if (cleaned === '' || cleaned === '.' || cleaned === '-') return null;
    const n = Number(cleaned);
    return Number.isNaN(n) ? null : n;
  }

  function formatCurrencyTwo(n){
    if (n === null || n === undefined) return '-';
    const num = Number(n) || 0;
    return 'Rp ' + num.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function formatCurrencyOne(n){
    if (n === null || n === undefined) return '-';
    const num = Number(n) || 0;
    return 'Rp ' + num.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function parseJumlahDariBaris(baris){
    if (!baris) return null;
    const idx = baris.lastIndexOf('|');
    if (idx === -1) return null;
    const after = baris.slice(idx + 1).trim();
    if (after === '') return null;
    const match = after.match(/^[-+]?\d+/);
    if (!match) return null;
    const val = parseInt(match[0], 10);
    if (Number.isNaN(val)) return null;
    return val;
  }

  function customRound(n, decimals = 1){
    const num = Number(n) || 0;
    const dec = Number.isFinite(decimals) ? Math.max(0, Math.floor(decimals)) : 1;
    const pow = Math.pow(10, dec);
    const shifted = num * pow;
    const flo = Math.floor(shifted);
    const frac = Math.abs(shifted - flo);
    const rounded = (frac < 0.5) ? flo : Math.ceil(shifted);
    return rounded / pow;
  }

  function getDisplayPriceNumber(svc){
    if (!svc) return null;
    if (svc.total !== undefined && svc.total !== null){
      const n = parseNumberFromValue(svc.total);
      if (n !== null) return n;
    }
    const tries = ['price_profit','priceProfit','profit','kolomK','kolom_k','price','harga','k','K','colK'];
    for (const k of tries){
      if (Object.prototype.hasOwnProperty.call(svc, k)){
        const n = parseNumberFromValue(svc[k]);
        if (n !== null) return n;
      }
    }
    if (Array.isArray(svc.rowValues) && svc.rowValues.length > 10){
      const n = parseNumberFromValue(svc.rowValues[10]);
      if (n !== null) return n;
    }
    if (svc.rawJson && typeof svc.rawJson === 'string'){
      try {
        const p = JSON.parse(svc.rawJson);
        if (p.total !== undefined){
          const n = parseNumberFromValue(p.total);
          if (n !== null) return n;
        }
        for (const k of tries){
          if (p[k] !== undefined){
            const n = parseNumberFromValue(p[k]);
            if (n !== null) return n;
          }
        }
        if (Array.isArray(p.rowValues) && p.rowValues.length > 10){
          const n2 = parseNumberFromValue(p.rowValues[10]);
          if (n2 !== null) return n2;
        }
      } catch (e){}
    }
    for (const k in svc){
      if (!Object.prototype.hasOwnProperty.call(svc, k)) continue;
      const n = parseNumberFromValue(svc[k]);
      if (n !== null) return n;
    }
    return null;
  }

  function ellipsize(s, maxChars){
    if (!s) return s;
    if (s.length <= maxChars) return s;
    return s.slice(0, Math.max(0, maxChars - 3)) + '...';
  }

  /* --------------------------
     SIDEBAR LOGO + BASIC SIDEBAR LOGIC
     -------------------------- */
  (function setSidebarLogo(){
    if (!sidebarLogoImg) return;
    const tryUrl = (Array.isArray(LOGO_URLS) && LOGO_URLS.length) ? LOGO_URLS[0] : '';
    if (!tryUrl) {
      sidebarLogoImg.style.display = 'none';
      return;
    }
    sidebarLogoImg.src = tryUrl;
    sidebarLogoImg.alt = 'Logo RENZO';
    sidebarLogoImg.addEventListener('error', function(){
      sidebarLogoImg.style.display = 'none';
    });
    sidebarLogoImg.addEventListener('load', function(){
      sidebarLogoImg.style.display = 'block';
    });
  })();

  function openSidebar(){
    if (!sidebar) return;
    // remove inline transform only when opening so CSS .active takes over
    sidebar.style.removeProperty('transform');
    if (sidebarOverlay) sidebarOverlay.style.removeProperty('opacity');
    sidebar.classList.add('active');
    sidebar.setAttribute('aria-hidden','false');
    if (sidebarOverlay) { sidebarOverlay.classList.add('active'); sidebarOverlay.setAttribute('aria-hidden','false'); }
  }

  function closeSidebar(){
    if (!sidebar) return;
    sidebar.classList.remove('active');
    sidebar.setAttribute('aria-hidden','true');
    if (sidebarOverlay) { sidebarOverlay.classList.remove('active'); sidebarOverlay.setAttribute('aria-hidden','true'); }
    setTimeout(()=> {
      try {
        sidebar.style.removeProperty('transform');
        if (sidebarOverlay) sidebarOverlay.style.removeProperty('opacity');
      } catch(e){}
    }, 360);
  }

  function toggleSidebar(){ if (sidebar && sidebar.classList.contains('active')) closeSidebar(); else openSidebar(); }

  if (hamburgerArea) hamburgerArea.addEventListener('click', toggleSidebar);
  if (sidebarOverlay) sidebarOverlay.addEventListener('click', closeSidebar);
  window.addEventListener('keydown', (e) => {
    if ((e.altKey || e.metaKey) && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleSidebar();
    }
  });

  /* drag-to-close (pointer + touch) */
  (function(){
    if (!sidebar) return;
    const handle = dragHandle || sidebar;
    let isDragging = false;
    let startX = 0;
    let currentX = 0;
    let sidebarWidth = sidebar.getBoundingClientRect().width || 300;
    let pointerId = null;

    function onPointerDown(e){
      if (!sidebar.classList.contains('active')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); } catch(err){}
      isDragging = true; pointerId = e.pointerId; startX = e.clientX; currentX = startX;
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

    // touch fallback
    let touchActive = false; let touchStartX = 0; let touchCurrentX = 0;
    function touchStartHandler(ev){ if (!sidebar.classList.contains('active')) return; touchActive = true; touchStartX = ev.touches[0].clientX; touchCurrentX = touchStartX; sidebarWidth = sidebar.getBoundingClientRect().width || sidebarWidth; sidebar.style.transition = 'none'; if (sidebarOverlay) sidebarOverlay.style.transition = 'none'; }
    function touchMoveHandler(ev){ if (!touchActive) return; touchCurrentX = ev.touches[0].clientX; let delta = touchCurrentX - touchStartX; if (delta > 0) delta = 0; const translateX = Math.max(delta, -sidebarWidth); sidebar.style.transform = `translateX(${translateX}px)`; if (sidebarOverlay) { const prog = 1 - Math.abs(translateX) / sidebarWidth; sidebarOverlay.style.opacity = String(0.5 * prog); } }
    function touchEndHandler(ev){ if (!touchActive) return; touchActive = false; const delta = touchCurrentX - touchStartX; const absDelta = Math.abs(delta); const threshold = Math.min(sidebarWidth * 0.32, 220); sidebar.style.transition = ''; if (sidebarOverlay) sidebarOverlay.style.transition = ''; if (absDelta > threshold) { sidebar.style.transform = `translateX(-100%)`; if (sidebarOverlay) sidebarOverlay.style.opacity = '0'; setTimeout(()=> closeSidebar(), 240); } else { sidebar.style.transform = ''; if (sidebarOverlay) sidebarOverlay.style.opacity = ''; } }
    sidebar.addEventListener('touchstart', touchStartHandler, { passive:true });
    window.addEventListener('touchmove', touchMoveHandler, { passive:true });
    window.addEventListener('touchend', touchEndHandler);
  })();

  /* --------------------------
     LOGO as HOME BUTTON (click + keyboard)
     - close sidebar then execute custom hook window.onHomeClicked or fallback to /user
     -------------------------- */
  (function setupLogoHomeBehavior(){
    if (!sidebarLogoImg) return;

    function goHomeLogic(){
      try { closeSidebar(); } catch(e){}
      if (typeof window.onHomeClicked === 'function') {
        try { window.onHomeClicked(); } catch(err){ console.error('onHomeClicked error', err); }
        return;
      }
      // fallback navigation
      window.location.href = '/user';
    }

    sidebarLogoImg.addEventListener('click', function(e){
      e.preventDefault();
      goHomeLogic();
    });

    sidebarLogoImg.addEventListener('keydown', function(e){
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        goHomeLogic();
      }
    });

    // ensure pointer events enabled
    if (!sidebarLogoImg.style.pointerEvents) sidebarLogoImg.style.pointerEvents = 'auto';
  })();

  /* --------------------------
     PROFILE DROPDOWN + LOGOUT modal
     -------------------------- */
  function showProfileDropdown(){ if(!profileDropdown) return; profileDropdown.classList.add('active'); profileDropdown.setAttribute('aria-hidden','false'); profileBtn && profileBtn.setAttribute('aria-expanded','true'); }
  function hideProfileDropdown(){ if(!profileDropdown) return; profileDropdown.classList.remove('active'); profileDropdown.setAttribute('aria-hidden','true'); profileBtn && profileBtn.setAttribute('aria-expanded','false'); }
  function toggleProfileDropdown(){ profileDropdown && (profileDropdown.classList.contains('active') ? hideProfileDropdown() : showProfileDropdown()); }

  if (profileBtn) profileBtn.addEventListener('click', (e)=>{ e.stopPropagation(); toggleProfileDropdown(); });
  document.addEventListener('click', (e)=>{ if (!profileDropdown || !profileBtn) return; if (!profileDropdown.contains(e.target) && !profileBtn.contains(e.target)) hideProfileDropdown(); });
  document.addEventListener('keydown', (e)=>{ if (e.key === 'Escape') hideProfileDropdown(); });

  function openLogoutModal(){ if (!logoutModalOverlay) return; logoutModalOverlay.classList.add('active'); logoutModalOverlay.setAttribute('aria-hidden','false'); }
  function closeLogoutModal(){ if (!logoutModalOverlay) return; logoutModalOverlay.classList.remove('active'); logoutModalOverlay.setAttribute('aria-hidden','true'); }

  if (modalCancel) modalCancel.addEventListener('click', (e)=>{ e.preventDefault(); closeLogoutModal(); });
  if (profileLogout) profileLogout.addEventListener('click', (e)=>{ e.preventDefault(); hideProfileDropdown(); openLogoutModal(); });
  if (profileSettings) profileSettings.addEventListener('click', (e)=>{ hideProfileDropdown(); /* anchor navigation */ });

  if (modalConfirm) modalConfirm.addEventListener('click', async (e)=>{ 
    e.preventDefault();
    try { await fetch('/logout', { method: 'POST', credentials: 'same-origin' }); } catch(e){}
    window.location.href = '/login';
  });

  /* --------------------------
     AUTH CHECK (populate profile info)
     -------------------------- */
  async function mustBeAuthenticated(){
    try {
      const r = await fetch('/api/me', { credentials:'same-origin' });
      if (!r.ok) { return null; }
      const me = await r.json().catch(()=>null);
      if (!me) return null;
      ddName.textContent = me.username || '-';
      ddEmail.textContent = me.email || (me.username || '-');
      let w = String(me.wallet || '0').replace(/[^\d\-]/g,'') || '0';
      ddSaldo.textContent = 'Rp ' + (Number(w)||0).toLocaleString('id-ID');
      window.__me = me;
      return me;
    } catch(err){ console.error('auth check failed', err); return null; }
  }

  /* --------------------------
     ESTIMASI (parsing input + update)
     -------------------------- */
  function getSelectedServicePerItemPrice(){
    const selIdx = window.__selectedServiceIndex;
    if (selIdx === undefined || selIdx === null) return Number(HARGA_PER_ITEM_DEFAULT);
    const svc = (window.__medan_services && window.__medan_services[selIdx]) ? window.__medan_services[selIdx] : null;
    if (!svc) return Number(HARGA_PER_ITEM_DEFAULT);
    const priceNum = (svc.total !== undefined && svc.total !== null) ? parseNumberFromValue(svc.total) : (svc._priceNumber !== undefined ? svc._priceNumber : getDisplayPriceNumber(svc));
    if (priceNum === null || priceNum === 0) return Number(HARGA_PER_ITEM_DEFAULT);
    return Number(priceNum) / 1000;
  }

  function updateEstimasiFromInputs(){
    const raw = linkInput ? (linkInput.value || '') : '';
    const lines = raw.split(/\r?\n/).map(l => l.trim());
    const jumlahDefault = (jumlahInput && jumlahInput.value !== '') ? parseInt(jumlahInput.value, 10) : 0;
    const entries = [];
    let ignored = 0;
    for (let i = 0, used = 0; i < lines.length; i++){
      const line = lines[i];
      if (line === '') continue;
      if (used >= MAX_LINKS){ ignored++; continue; }
      used++;
      const parsed = parseJumlahDariBaris(line);
      const jumlahDipakai = (parsed !== null) ? parsed : (Number.isFinite(jumlahDefault) ? jumlahDefault : 0);
      entries.push({ rawLine: line, jumlah: jumlahDipakai });
    }
    const perItem = getSelectedServicePerItemPrice();
    let totalItems = 0;
    const totalHarga = entries.reduce((acc, e) => { const q = Number.isFinite(e.jumlah) ? e.jumlah : 0; totalItems += q; return acc + q * perItem; }, 0);
    let html = '';
    if (entries.length === 0) html = '<div class="estimasi-row"><span class="estimasi-left">Tidak ada link</span><span class="estimasi-right">—</span></div>';
    else {
      entries.forEach(e => {
        const displayLine = e.rawLine.length > 200 ? e.rawLine.slice(0,197) + '...' : e.rawLine;
        const hargaRow = Number.isFinite(e.jumlah) ? e.jumlah * perItem : 0;
        html += `<div class="estimasi-row"><span class="estimasi-left" title="${escapeHtml(e.rawLine)}">${escapeHtml(displayLine)}</span><span class="estimasi-right" title="${escapeHtml(e.jumlah.toLocaleString('id') + ' × ' + formatCurrencyTwo(perItem) + ' = ' + formatCurrencyTwo(hargaRow))}">${e.jumlah.toLocaleString('id')} × ${formatCurrencyTwo(perItem)} = ${formatCurrencyTwo(hargaRow)}</span></div>`;
      });
    }
    html += `<div class="estimasi-row estimasi-total"><span class="estimasi-left" title="Total item">Total item:</span><span class="estimasi-right" title="${totalItems}">${totalItems.toLocaleString('id')}</span></div>
            <div class="estimasi-row estimasi-total"><span class="estimasi-left" title="Total estimasi">Total estimasi:</span><span class="estimasi-right" title="${formatCurrencyTwo(totalHarga)}">${formatCurrencyTwo(totalHarga)}</span></div>`;
    if (ignored > 0) html += `<div class="estimasi-row" style="color:#6a4a9e;font-weight:600"><span class="estimasi-left">Catatan:</span><span class="estimasi-right">${ignored} baris terabaikan (maks ${MAX_LINKS} link)</span></div>`;
    if (estimasiList) estimasiList.innerHTML = html;
    if (hargaPerItemHint) hargaPerItemHint.textContent = `Harga 1: ${formatCurrencyTwo(getSelectedServicePerItemPrice())}`;
  }

  if (linkInput) linkInput.addEventListener('input', updateEstimasiFromInputs);
  if (jumlahInput) jumlahInput.addEventListener('input', updateEstimasiFromInputs);

  let lastSnapshot = { links:'', jumlah:'' };
  function pollAndMaybeUpdate(){
    const cl = linkInput ? (linkInput.value || '') : '';
    const cj = jumlahInput ? (jumlahInput.value || '') : '';
    if (cl !== lastSnapshot.links || cj !== lastSnapshot.jumlah){
      updateEstimasiFromInputs();
      lastSnapshot.links = cl; lastSnapshot.jumlah = cj;
    }
  }
  window.addEventListener('load', ()=>{ updateEstimasiFromInputs(); setInterval(pollAndMaybeUpdate, 700); });

  /* --------------------------
     MEDANPEDIA / SERVICES modal + search + selection
     -------------------------- */
  (function MedanpediaDropdownIntegration(){
    let filteredServices = [];

    function debounce(fn, wait = 200){
      let t;
      return (...args)=>{ clearTimeout(t); t = setTimeout(()=>fn.apply(this,args), wait); };
    }

    async function loadServices(){
      try {
        const r = await fetch('/api/medanpedia/services/saved', { credentials:'same-origin' });
        if (!r.ok){ console.warn('Failed to fetch services', r.status); populateFallback(); return; }
        const j = await r.json().catch(()=>null);
        if (!j || !j.ok || !Array.isArray(j.data)){ console.warn('Invalid services payload', j); populateFallback(); return; }
        window.__medan_services = j.data.map((it, idx) => {
          const normalized = Object.assign({}, it);
          normalized._id = (it.id !== undefined && it.id !== null) ? String(it.id) : (it.rowNumber ? String(it.rowNumber) : String(idx));
          if (!normalized.rawJson && (normalized.raw || normalized.rawjson)) normalized.rawJson = normalized.raw || normalized.rawjson;
          const priceNum = getDisplayPriceNumber(normalized);
          normalized._priceNumber = priceNum;
          normalized._priceFormatted = (priceNum === null) ? '-' : formatCurrencyTwo(priceNum);
          normalized._min = (normalized.min !== undefined && normalized.min !== null) ? String(normalized.min) : '';
          normalized._max = (normalized.max !== undefined && normalized.max !== null) ? String(normalized.max) : '';
          if (normalized.rawJson && typeof normalized.rawJson === 'string'){
            try{
              const p = JSON.parse(normalized.rawJson);
              if (!normalized._min && (p.min !== undefined && p.min !== null)) normalized._min = String(p.min);
              if (!normalized._max && (p.max !== undefined && p.max !== null)) normalized._max = String(p.max);
              if (!normalized.description && (p.description || p.desc || p.keterangan)) normalized.description = p.description || p.desc || p.keterangan;
              if (!normalized.average_time && p.average_time) normalized.average_time = p.average_time;
            } catch(e){}
          }
          return normalized;
        });
        filteredServices = window.__medan_services.slice();
        renderOptions(filteredServices);
      } catch (e) { console.error('loadServices error', e); populateFallback(); }
    }

    function populateFallback(){
      window.__medan_services = [];
      filteredServices = [];
      if (serviceOptionsList) serviceOptionsList.innerHTML = `<div style="font-size:13px;color:var(--muted);padding:8px">Gagal memuat layanan.</div>`;
    }

    function renderOptions(list){
      if (!serviceOptionsList) return;
      serviceOptionsList.innerHTML = '';
      const arr = Array.isArray(list) ? list : (window.__medan_services || []);
      if (!arr || arr.length === 0){
        serviceOptionsList.innerHTML = `<div style="font-size:13px;color:var(--muted);padding:8px">Tidak ada layanan yang cocok</div>`;
        return;
      }
      arr.forEach((s, i) => {
        const label = s.name ? s.name : (s.title || s.service || `Service ${s._id}`);
        const priceHint = (s._priceFormatted && s._priceFormatted !== '-') ? `${s._priceFormatted}` : '';
        const div = document.createElement('div');
        div.className = 'service-option';
        div.tabIndex = 0;
        div.innerHTML = `<div style="font-weight:800;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:56%">${escapeHtml(label)}</div><div style="font-size:13px;color:var(--muted);font-weight:700;white-space:nowrap">${escapeHtml(priceHint)}</div>`;
        div.addEventListener('click', ()=> selectServiceById(s._id));
        div.addEventListener('keydown', (e)=>{ if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectServiceById(s._id); } });
        serviceOptionsList.appendChild(div);
      });
    }

    function selectServiceById(id){
      const idx = (window.__medan_services || []).findIndex(x => String(x._id) === String(id) || String(x.id) === String(id));
      if (idx === -1) return;
      selectService(idx);
    }

    function cleanDescription(s){
      if (!s) return '';
      let t = String(s).replace(/<br\s*\/?>/gi,' ');
      t = t.replace(/\r\n/g,'\n').replace(/\r/g,'\n');
      t = t.split('\n').map(l => l.replace(/\s+/g,' ').trim()).join('\n').trim();
      return t;
    }

    function selectService(idx){
      const svc = window.__medan_services[idx];
      window.__selectedServiceIndex = idx;
      const lbl = serviceSelectBtn ? serviceSelectBtn.querySelector('.label') : null;
      if (lbl && svc) {
        lbl.textContent = (svc.name || svc.title || svc.service || `Service ${svc._id}`);
        serviceSelectBtn.style.fontWeight = '700';
        lbl.style.fontWeight = '700';
      }
      if (serviceModalOverlay) { serviceModalOverlay.classList.remove('active'); serviceModalOverlay.setAttribute('aria-hidden','true'); }
      if (svcTitle) svcTitle.textContent = svc.name || svc.title || svc.service || `Service ${svc._id}`;
      const priceNum = (svc._priceNumber !== undefined) ? svc._priceNumber : getDisplayPriceNumber(svc);
      if (svcPrice) svcPrice.textContent = (priceNum === null) ? '-' : formatCurrencyTwo(priceNum);
      let desc = svc.description || '';
      if ((!desc || desc.trim() === '') && svc.rawJson && typeof svc.rawJson === 'string'){
        try{ const p = JSON.parse(svc.rawJson); desc = p.description || p.desc || p.keterangan || ''; } catch(e){}
      }
      desc = cleanDescription(desc);
      if (svcDesc) svcDesc.innerHTML = desc ? escapeHtml(desc).replace(/\n/g,'<br>') : '(Tidak ada deskripsi)';
      const avg = svc._average_time || svc.average_time || svc.average || svc.avg_time || svc.avg || '';
      const minNum = svc._min ? parseInt(String(svc._min).replace(/[^\d]/g,''),10) : null;
      const maxNum = svc._max ? parseInt(String(svc._max).replace(/[^\d]/g,''),10) : null;
      if (svcMeta) svcMeta.innerHTML = `<div style="font-weight:700;margin-bottom:6px">Id: ${escapeHtml(svc.id!==undefined&&svc.id!==null?String(svc.id):(svc._id||'-'))}</div><div style="font-size:13px;color:var(--muted)">Min: ${escapeHtml(minNum!==null?String(minNum):'-')} &nbsp;|&nbsp; Max: ${escapeHtml(maxNum!==null?String(maxNum):'-')}</div><div style="font-size:13px;color:var(--muted);margin-top:6px">Rata-rata: ${escapeHtml(String(avg||'-'))}</div>`;
      if (jumlahInput) {
        jumlahInput.min = (minNum !== null) ? String(minNum) : 100;
        jumlahInput.max = (maxNum !== null) ? String(maxNum) : 100000;
      }
      if (linkMinMaxHint) linkMinMaxHint.textContent = `Min: ${jumlahInput ? jumlahInput.min : '100'} | Max: ${jumlahInput ? jumlahInput.max : '100000'}`;
      const perItem = (priceNum !== null) ? (Number(priceNum) / 1000) : Number(HARGA_PER_ITEM_DEFAULT);
      if (hargaPerItemHint) hargaPerItemHint.textContent = `Harga 1: ${formatCurrencyTwo(perItem)}`;

      const descriptionText = desc && desc.trim() !== '' ? desc : '(Tidak ada deskripsi untuk layanan ini)';
      let detailHtml = '';
      detailHtml += `<div style="font-size:13px;font-weight:600;margin-bottom:8px">Rata-rata: ${escapeHtml(String(avg || '-'))}</div>`;
      detailHtml += `<div style="font-size:13px;font-weight:600;color:var(--primary);white-space:pre-wrap;">${escapeHtml(descriptionText)}</div>`;
      if (descCardContent) descCardContent.innerHTML = detailHtml;
      if (descCardBottom) descCardBottom.textContent = 'Dengan memesan anda telah menyetujui ketentuan kami.';
      if (infoCard && infoCard.style) infoCard.style.display = 'none';
      if (descCard) {
        descCard.classList.remove('open');
        descToggleBtn && descToggleBtn.classList.remove('open');
        descToggleBtn && descToggleBtn.setAttribute('aria-expanded','false');
        descCard.setAttribute('aria-hidden','true');
      }
      updateEstimasiFromInputs();
    }

    function doFilter(q){
      if (!q || !q.trim()){
        filteredServices = window.__medan_services.slice();
        renderOptions(filteredServices);
        return;
      }
      const lower = q.trim().toLowerCase();
      const res = (window.__medan_services || []).filter(s => {
        const label = (s.name || s.title || s.service || '').toString().toLowerCase();
        const price = (s._priceFormatted || '').toString().toLowerCase();
        return label.indexOf(lower) !== -1 || price.indexOf(lower) !== -1;
      });
      filteredServices = res;
      renderOptions(filteredServices);
    }

    const debouncedFilter = debounce(doFilter, 180);

    if (serviceSearchInput) serviceSearchInput.addEventListener('input', (e) => { const v = e.target.value; debouncedFilter(v); });
    if (serviceSearchClear) serviceSearchClear.addEventListener('click', ()=>{ if (!serviceSearchInput) return; serviceSearchInput.value = ''; serviceSearchInput.focus(); doFilter(''); });

    if (serviceSelectBtn) serviceSelectBtn.addEventListener('click', (e)=>{
      e.preventDefault();
      if (!serviceModalOverlay) return;
      serviceModalOverlay.classList.add('active');
      serviceModalOverlay.setAttribute('aria-hidden','false');
      serviceSelectBtn.setAttribute('aria-expanded','true');
      setTimeout(()=> {
        if (serviceSearchInput) { serviceSearchInput.focus(); doFilter(serviceSearchInput.value || ''); }
        const firstOpt = serviceOptionsList ? serviceOptionsList.querySelector('.service-option') : null;
        if (firstOpt) firstOpt.focus();
      }, 120);
    });

    if (serviceModalClose) serviceModalClose.addEventListener('click', ()=>{ if (!serviceModalOverlay) return; serviceModalOverlay.classList.remove('active'); serviceModalOverlay.setAttribute('aria-hidden','true'); serviceSelectBtn.setAttribute('aria-expanded','false'); });
    if (serviceModalOverlay) serviceModalOverlay.addEventListener('click', (e)=>{ if (e.target === serviceModalOverlay){ serviceModalOverlay.classList.remove('active'); serviceModalOverlay.setAttribute('aria-hidden','true'); serviceSelectBtn.setAttribute('aria-expanded','false'); } });

    if (descToggleBtn) descToggleBtn.addEventListener('click', function(e){
      e.preventDefault();
      if (!descCard) return;
      const isOpen = descCard.classList.contains('open');
      if (isOpen) {
        descCard.classList.remove('open');
        descToggleBtn.classList.remove('open');
        descToggleBtn.setAttribute('aria-expanded','false');
        descCard.setAttribute('aria-hidden','true');
      } else {
        descCard.classList.add('open');
        descToggleBtn.classList.add('open');
        descToggleBtn.setAttribute('aria-expanded','true');
        descCard.setAttribute('aria-hidden','false');
        if (!descCardContent.textContent || descCardContent.textContent.trim() === '') {
          descCardContent.textContent = 'Tidak ada deskripsi tersedia untuk layanan ini.';
        }
      }
    });

    loadServices();
    window.refreshMedanpediaServices = loadServices;
  })();

  /* --------------------------
     ORDER (bulk) logic
     -------------------------- */
  function setBtnOrderLabel(txt){
    if (!btnOrderAll) { console.warn('btnOrderAll not found when setting label:', txt); return; }
    let lbl = btnOrderAll.querySelector('.btn-label');
    if (!lbl) {
      const textNodes = Array.from(btnOrderAll.childNodes).filter(n => n.nodeType === 3 && n.textContent && n.textContent.trim() !== '');
      const initialText = textNodes.map(n => n.textContent.trim()).join(' ').trim() || btnOrderAll.textContent.trim();
      textNodes.forEach(n => n.remove());
      lbl = document.createElement('span');
      lbl.className = 'btn-label';
      lbl.textContent = initialText || '';
      btnOrderAll.appendChild(lbl);
    }
    lbl.textContent = txt;
  }

  async function sendOrderSingle({ serviceId, serviceName, target, quantity, totalPrice, description, colI, colJ }){
    try {
      const payload = {
        service: String(serviceId || ''),
        target: String(target || ''),
        quantity: Number(quantity || 0),
        serviceName: String(serviceName || ''),
        totalPrice: Number(totalPrice || 0)
      };
      if (description !== undefined && description !== null) payload.description = String(description);
      if (colI !== undefined && colI !== null) payload.colI = String(colI);
      if (colJ !== undefined && colJ !== null) payload.colJ = Number(colJ);
      const r = await fetch('/api/medanpedia/order-and-log', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const j = await r.json().catch(()=>null);
      return { ok: r.ok, status: r.status, body: j };
    } catch (e) {
      return { ok:false, error: String(e) };
    }
  }

  function makeResultNode({ idx, line, qty }){
    const wrapper = document.createElement('div');
    wrapper.style.marginBottom = '8px';
    wrapper.style.padding = '8px';
    wrapper.style.background = '#fff';
    wrapper.style.borderRadius = '8px';
    wrapper.dataset.idx = String(idx);

    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.justifyContent = 'space-between';
    row.style.alignItems = 'center';

    const left = document.createElement('div');
    left.innerHTML = `<div style="font-weight:800">Baris ${idx+1}</div><div style="font-size:13px;color:#666"> ${escapeHtml(line)}</div>`;

    const right = document.createElement('div');
    right.style.textAlign = 'right';
    right.innerHTML = `<div style="font-weight:800">${qty.toLocaleString('id')}</div>`;

    row.appendChild(left);
    row.appendChild(right);

    const statusEl = document.createElement('div');
    statusEl.className = 'row-status pending';
    statusEl.textContent = 'Menunggu...';

    const metaEl = document.createElement('div');
    metaEl.style.marginTop = '8px';
    metaEl.appendChild(statusEl);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '8px';
    actions.style.justifyContent = 'flex-end';
    actions.style.marginTop = '8px';

    const btnBukti = document.createElement('button');
    btnBukti.className = 'btn-bukti-order small-primary';
    btnBukti.style.display = 'none';
    btnBukti.textContent = 'Bukti';
    actions.appendChild(btnBukti);

    metaEl.appendChild(actions);

    wrapper.appendChild(row);
    wrapper.appendChild(metaEl);
    return { wrapper, statusEl, btnBukti, actions };
  }

  async function processBulkOrders(){
    const svcIdx = (window.__selectedServiceIndex === undefined) ? null : window.__selectedServiceIndex;
    const svcObj = (svcIdx !== null && window.__medan_services && window.__medan_services[svcIdx]) ? window.__medan_services[svcIdx] : null;
    if (!svcObj) { alert('Pilih layanan terlebih dahulu.'); return; }

    if (btnOrderAll) btnOrderAll.disabled = true;
    setBtnOrderLabel('Memproses...');
    if (globalProgress) globalProgress.style.width = '0%';
    const resultsSection = document.getElementById('orderResultsSection');
    if (resultsSection) resultsSection.style.display = 'block';
    if (orderResultsList) orderResultsList.innerHTML = '';

    const raw = linkInput ? (linkInput.value || '') : '';
    const linesAll = raw.split(/\r?\n/).map(l => l.trim()).filter(l => l !== '').slice(0, MAX_LINKS);
    const jumlahDefault = (jumlahInput && jumlahInput.value !== '') ? parseInt(jumlahInput.value, 10) : 0;

    if (linesAll.length === 0) {
      alert('Tidak ada link untuk dipesan.');
      if (btnOrderAll) btnOrderAll.disabled = false;
      setBtnOrderLabel('Order Semua Baris');
      return;
    }

    const perItem = getSelectedServicePerItemPrice();
    const minAllowed = (svcObj && svcObj._min) ? parseInt(String(svcObj._min).replace(/[^\d]/g,''),10) : 100;
    const maxAllowed = (svcObj && svcObj._max) ? parseInt(String(svcObj._max).replace(/[^\d]/g,''),10) : 100000;
    const serviceId = svcObj.id || svcObj._id || svcObj.service || '';
    const serviceName = svcObj.name || svcObj.title || svcObj.service || String(serviceId);

    let svcDescription = '';
    if (svcObj) {
      if (svcObj.description && String(svcObj.description).trim() !== '') svcDescription = String(svcObj.description);
      else if (svcObj.rawJson && String(svcObj.rawJson).trim() !== '') svcDescription = String(svcObj.rawJson);
      else if (svcObj.raw && String(svcObj.raw).trim() !== '') svcDescription = String(svcObj.raw);
      else svcDescription = '';
    }

    const resultsNodes = [];
    let processed = 0;

    for (let i = 0; i < linesAll.length; i++){
      const rawLine = linesAll[i];
      const parsed = parseJumlahDariBaris(rawLine);
      const qty = (parsed !== null) ? parsed : (Number.isFinite(jumlahDefault) ? jumlahDefault : 0);

      const maybeIdx = rawLine.lastIndexOf('|');
      const explicitTarget = (maybeIdx === -1) ? rawLine : rawLine.slice(0, maybeIdx).trim();

      const nodeInfo = makeResultNode({ idx: i, line: rawLine, qty });
      if (orderResultsList) orderResultsList.appendChild(nodeInfo.wrapper);
      resultsNodes.push(nodeInfo);

      if (!Number.isFinite(qty) || qty <= 0 || qty < minAllowed || qty > maxAllowed) {
        nodeInfo.statusEl.className = 'row-status failed';
        nodeInfo.statusEl.textContent = `Invalid jumlah (${qty}) — harus ${minAllowed}-${maxAllowed}`;
        processed++;
        if (globalProgress) globalProgress.style.width = `${Math.round((processed/linesAll.length)*100)}%`;
        continue;
      }

      const totalRaw = Number(qty) * Number(perItem || 0);
      const totalRounded = customRound(totalRaw, 1);

      nodeInfo.statusEl.className = 'row-status pending';
      nodeInfo.statusEl.textContent = 'Mengirim pesanan...';

      const resp = await sendOrderSingle({
        serviceId,
        serviceName,
        target: explicitTarget,
        quantity: qty,
        totalPrice: totalRounded,
        description: svcDescription,
        colI: explicitTarget,
        colJ: qty
      });

      processed++;
      if (globalProgress) globalProgress.style.width = `${Math.round((processed/linesAll.length)*100)}%`;

      if (!resp || (resp.ok === false && !resp.body)) {
        nodeInfo.statusEl.className = 'row-status failed';
        nodeInfo.statusEl.textContent = `Request gagal: ${resp && resp.error ? resp.error : 'unknown'}`;
        continue;
      }

      const body = resp.body || {};
      if (resp.ok && body && body.ok !== false) {
        const externalId = body.externalId || (body.medanpediaResponse && body.medanpediaResponse.data && (body.medanpediaResponse.data.id || body.medanpediaResponse.data.order_id)) || '';
        nodeInfo.statusEl.className = 'row-status success';
        nodeInfo.statusEl.textContent = `Sukses — ID: ${externalId || '(tidak tersedia)'} • ${formatCurrencyOne(totalRounded)}`;

        nodeInfo.btnBukti.style.display = 'inline-flex';
        nodeInfo.btnBukti.dataset.orderid = externalId || ('local-' + Date.now() + '-' + i);
        nodeInfo.btnBukti.dataset.service = serviceName;
        nodeInfo.btnBukti.dataset.target = rawLine;
        nodeInfo.btnBukti.dataset.qty = String(qty);
        nodeInfo.btnBukti.dataset.username = (window.__me && window.__me.username) ? window.__me.username : '-';

        if (body.me && typeof body.me.wallet !== 'undefined') {
          window.__me = body.me;
          try {
            let w = String(window.__me.wallet || '0').replace(/[^\d\-]/g,'') || '0';
            if (ddSaldo) ddSaldo.textContent = 'Rp ' + (Number(w)||0).toLocaleString('id-ID');
          } catch(e){}
        }

        if (body.refill && body.refill.status) {
          const rEl = document.createElement('div');
          rEl.style.fontSize = '12px';
          rEl.style.color = '#444';
          rEl.style.marginTop = '6px';
          rEl.textContent = `Refill: ${body.refill.status} • ${body.refill.timestamp || ''}`;
          nodeInfo.wrapper.appendChild(rEl);
        }
      } else {
        nodeInfo.statusEl.className = 'row-status failed';
        const msg = (body && (body.message || body.error || (body.medanpediaResponse && body.medanpediaResponse.msg) || JSON.stringify(body))) || 'Gagal';
        nodeInfo.statusEl.textContent = `Gagal: ${msg}`;
        if (body && body.appendResult && body.appendResult.warning !== 'no_append_method_available') {
          nodeInfo.btnBukti.style.display = 'inline-flex';
          nodeInfo.btnBukti.dataset.orderid = (body.externalId || 'local-' + Date.now() + '-' + i);
          nodeInfo.btnBukti.dataset.service = serviceName;
          nodeInfo.btnBukti.dataset.target = rawLine;
          nodeInfo.btnBukti.dataset.qty = String(qty);
          nodeInfo.btnBukti.dataset.username = (window.__me && window.__me.username) ? window.__me.username : '-';
        }
      }

      // small delay between requests to avoid bursting
      await new Promise(r => setTimeout(r, 250));
    }

    if (btnOrderAll) btnOrderAll.disabled = false;
    setBtnOrderLabel('Order Semua Baris');
    if (globalProgress) globalProgress.style.width = '100%';
    setTimeout(()=>{ if (globalProgress) globalProgress.style.width = '0%'; }, 800);
  }

  if (btnOrderAll) btnOrderAll.addEventListener('click', async function(e){
    e.preventDefault();
    if (!window.__me) {
      const ok = await mustBeAuthenticated();
      if (!ok) { window.location.href = '/login'; return; }
    }
    processBulkOrders();
  });

  /* --------------------------
     RECEIPT / BUKTI generation (canvas)
     -------------------------- */
  const PROTECTED_FONT_URL = '/protected-assets/Consolas.ttf';
  let __consolasFontLoaded = false;
  let __consolasFontLoadingPromise = null;
  const TEXT_OPACITY_PROTECTED = 0.7;

  async function ensureConsolasProtectedLoaded(timeoutMs = 1500){
    if (__consolasFontLoaded) return true;
    if (__consolasFontLoadingPromise) {
      try { await __consolasFontLoadingPromise; return __consolasFontLoaded; } catch(e){ return false; }
    }
    __consolasFontLoadingPromise = (async () => {
      try {
        if (!('FontFace' in window)) {
          await Promise.race([document.fonts.ready, new Promise(r=>setTimeout(r, timeoutMs))]);
          __consolasFontLoaded = false;
          return false;
        }
        const fontName = 'ConsolasProtected';
        const fontFace = new FontFace(fontName, `url(${PROTECTED_FONT_URL})`, { weight: '700', style: 'normal' });
        const loadedFace = await Promise.race([
          fontFace.load(),
          new Promise((_, rej) => setTimeout(() => rej(new Error('font-load-timeout')), timeoutMs))
        ]);
        if (loadedFace && loadedFace.family) {
          document.fonts.add(loadedFace);
          try { await document.fonts.load(`700 28px "${fontName}"`); } catch(e){}
          __consolasFontLoaded = true;
          return true;
        }
        __consolasFontLoaded = false;
        return false;
      } catch (err) {
        console.warn('ensureConsolasProtectedLoaded failed', err);
        __consolasFontLoaded = false;
        return false;
      } finally {
        __consolasFontLoadingPromise = null;
      }
    })();
    try { return await __consolasFontLoadingPromise; } catch(e){ return false; }
  }

  async function generateReceiptImage({ orderid, service, target, qty, username }){
    await ensureConsolasProtectedLoaded(1500).catch(()=>false);

    const imgW = 800;
    const imgH = 420;
    const dpr = Math.max(1, Math.floor((window.devicePixelRatio || 1)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(imgW * dpr);
    canvas.height = Math.round(imgH * dpr);
    canvas.style.width = imgW + 'px';
    canvas.style.height = imgH + 'px';

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bgBlack = '#000000';
    const headerGray = '#A1A1A1';
    const headerGrayRGBA = 'rgba(161,161,161,0.7)';
    const footerGray = headerGray;
    const textWhite = '#ffffff';
    const footerTextColor = '#000000';
    const statusGreen = '#378300';
    const monoFamily = __consolasFontLoaded ? '"ConsolasProtected", Consolas, "Courier New", monospace' : 'Consolas, "Courier New", monospace';
    const textAlpha = __consolasFontLoaded ? TEXT_OPACITY_PROTECTED : 1.0;

    ctx.fillStyle = bgBlack; ctx.fillRect(0, 0, imgW, imgH);
    const headerH = 44;
    ctx.fillStyle = headerGray; ctx.fillRect(0, 0, imgW, headerH);
    const footerH = 64;
    const footerY = imgH - footerH;

    const baseSize = 28;
    const emphSize = 30;
    ctx.textBaseline = 'top';
    const padX = 20;
    const padY = 10;
    const contentX = padX;

    ctx.font = `700 ${Math.max(14, Math.floor(baseSize * 0.7))}px ${monoFamily}`;
    ctx.fillStyle = '#111111';
    ctx.save(); ctx.globalAlpha = textAlpha;
    const userLabel = String(username || 'Username') + ' ~';
    ctx.fillText(userLabel, padX, Math.round((headerH - (baseSize * 0.7)) / 2));
    ctx.restore();

    let curY = headerH + padY;
    ctx.font = `800 ${emphSize}px ${monoFamily}`; ctx.fillStyle = textWhite;
    ctx.save(); ctx.globalAlpha = textAlpha; ctx.fillText(`ID Pesanan: ${orderid}`, contentX, curY); ctx.restore();
    curY += emphSize + 6;

    ctx.font = `700 ${baseSize}px ${monoFamily}`; ctx.save(); ctx.globalAlpha = textAlpha; ctx.fillText(`Layanan: ${service}`, contentX, curY); ctx.restore();
    curY += baseSize + 6;

    ctx.font = `${baseSize}px ${monoFamily}`; ctx.save(); ctx.globalAlpha = textAlpha; ctx.fillText('Target:', contentX, curY); ctx.restore();

    const labelW = ctx.measureText('Target:').width;
    const targetX = contentX + labelW + 10;
    const maxTargetW = imgW - targetX - padX;
    const maxTargetLines = 3;
    const lineHeight = Math.round(baseSize * 1.35);
    const targetLines = wrapTextForCanvas(ctx, String(target || '-'), maxTargetW, baseSize, monoFamily, maxTargetLines);

    ctx.font = `${baseSize}px ${monoFamily}`; ctx.fillStyle = textWhite;
    for (let i = 0; i < targetLines.length; i++) { ctx.save(); ctx.globalAlpha = textAlpha; ctx.fillText(targetLines[i], targetX, curY + (i * lineHeight)); ctx.restore(); }
    curY = curY + Math.max(baseSize, targetLines.length * lineHeight) + 6;

    ctx.font = `800 ${emphSize}px ${monoFamily}`; ctx.fillStyle = textWhite; ctx.save(); ctx.globalAlpha = textAlpha; ctx.fillText(`Jumlah: ${qty}`, contentX, curY); ctx.restore();
    curY += emphSize + 6;

    ctx.font = `${Math.max(12, Math.floor(baseSize * 0.5))}px ${monoFamily}`; ctx.fillStyle = textWhite; ctx.save(); ctx.globalAlpha = textAlpha;
    const dotW = ctx.measureText('.').width || 6;
    const sepRepeat = Math.max(20, Math.floor((imgW - padX * 2) / dotW));
    const sepText = '.'.repeat(sepRepeat);
    ctx.fillText(sepText, contentX, curY);
    ctx.restore();
    const statusY = curY + Math.round(baseSize * 0.6) + 6;

    ctx.fillStyle = statusGreen; ctx.font = `700 ${baseSize}px ${monoFamily}`; ctx.save(); ctx.globalAlpha = textAlpha; ctx.fillText('Proses sedang berlangsung', contentX, statusY); ctx.restore();

    // footer
    ctx.fillStyle = footerGray; ctx.fillRect(0, footerY, imgW, footerH);
    const footerPadX = 20; const footerTextSize = 14; const footerFont = `${footerTextSize}px ${monoFamily}`;
    ctx.font = footerFont; ctx.fillStyle = footerTextColor; ctx.save(); ctx.globalAlpha = textAlpha;
    const leftFooterText = 'Terima kasih — Simpan bukti ini sebagai bukti pembayaran.';
    ctx.fillText(leftFooterText, footerPadX, footerY + Math.round((footerH - footerTextSize)/2));
    ctx.restore();

    const ts = new Date().toLocaleString('id-ID');
    const rightFooterText = `${ts} • ${String(username || '-')}`;
    const rightTextW = ctx.measureText(rightFooterText).width;
    ctx.save(); ctx.globalAlpha = textAlpha; ctx.fillText(rightFooterText, imgW - footerPadX - rightTextW, footerY + Math.round((footerH - footerTextSize)/2)); ctx.restore();

    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (receiptPreviewImg) receiptPreviewImg.src = dataUrl;
      if (downloadReceiptLink) {
        downloadReceiptLink.href = dataUrl;
        downloadReceiptLink.setAttribute('download', `resi-${orderid}.png`);
      }
      openReceiptModal();
    } catch (err) {
      console.warn('toDataURL failed', err);
      const fallbackWin = window.open();
      if (!fallbackWin) { alert('Gagal membuka tab baru untuk preview resi. Silakan periksa pop-up blocker.'); return; }
      const safeHtml = `
        <html><head><title>Resi-${escapeHtml(orderid)}</title>
        <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no">
        <style>
          body{margin:0;background:#000;color:#fff;font-family: Consolas, "Courier New", monospace;display:flex;justify-content:center;padding:0}
          .card{width:100%;max-width:800px;margin:12px}
          .hdr{background:${headerGrayRGBA};padding:10px;color:#111;border-radius:4px 4px 0 0;font-family:Consolas, "Courier New", monospace;font-weight:700}
          .bg{background:#000;padding:14px;color:#fff}
          .footer{background:${headerGray};padding:14px 20px;color:#000000;font-size:14px;display:flex;justify-content:space-between;align-items:center}
          .sep{color:#fff;font-family:Consolas, monospace;margin-top:8px}
          .status{color:${statusGreen};font-weight:700;margin-top:8px;font-family:Consolas, monospace}
          pre{white-space:pre-wrap;color:#fff;font-family:inherit;font-weight:700;font-size:20px;margin:6px 0}
          .meta{font-weight:800;font-size:22px;margin-top:6px}
          .sub{font-weight:700;font-size:20px;margin-top:6px}
        </style></head><body>
        <div class="card">
          <div class="hdr">${escapeHtml(String(username||'Username'))} ~</div>
          <div class="bg">
            <div class="meta">ID Pesanan: ${escapeHtml(orderid)}</div>
            <div class="sub">Layanan: ${escapeHtml(service)}</div>
            <div style="margin-top:8px" class="sub">Target:</div>
            <pre>${escapeHtml(ellipsize(String(target||'-'), 1200))}</pre>
            <div class="meta">Jumlah: ${escapeHtml(String(qty))}</div>
            <div class="sep">${'.'.repeat(80)}</div>
            <div class="status">Proses sedang berlangsung</div>
          </div>
          <div class="footer"><div>Terima kasih — Simpan bukti ini sebagai referensi.</div><div>${escapeHtml(ts + ' • ' + String(username || '-'))}</div></div>
        </div>
        </body></html>`;
      fallbackWin.document.write(safeHtml);
      fallbackWin.document.title = `Resi-${orderid}`;
    }

    function wrapTextForCanvas(ctxLocal, text, maxWidth, sizePx, family, maxLines) {
      if (!text) return ['-'];
      ctxLocal.font = `${sizePx}px ${family}`;
      const words = String(text).split(' ');
      const lines = [];
      let cur = '';
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        const test = cur ? (cur + ' ' + w) : w;
        if (ctxLocal.measureText(test).width > maxWidth) {
          if (cur) { lines.push(cur); }
          if (ctxLocal.measureText(w).width > maxWidth) {
            let piece = '';
            for (const ch of w) {
              const t2 = piece + ch;
              if (ctxLocal.measureText(t2).width > maxWidth) {
                if (piece) lines.push(piece);
                piece = ch;
              } else { piece = t2; }
              if (maxLines && lines.length >= maxLines) break;
            }
            cur = piece;
          } else { cur = w; }
        } else { cur = test; }
        if (maxLines && lines.length >= maxLines) break;
      }
      if (cur && (!maxLines || lines.length < maxLines)) lines.push(cur);
      if (maxLines && lines.length > maxLines) lines.length = maxLines;
      if (maxLines && String(text).trim() !== lines.join(' ') ) {
        const lastIdx = Math.min(lines.length-1, maxLines-1);
        lines[lastIdx] = ellipsize(lines[lastIdx], Math.max(30, Math.floor(maxWidth / (sizePx * 0.6))));
      }
      if (lines.length === 0) return ['-'];
      return lines;
    }

    function ellipsize(s, maxChars) { if (!s) return s; if (s.length <= maxChars) return s; return s.slice(0, Math.max(0, maxChars-3)) + '...'; }
  }

  function openReceiptModal(){
    if (!receiptModalOverlay) return;
    if (receiptModalOverlay && receiptModalOverlay.style) receiptModalOverlay.style.backgroundColor = 'rgba(0,0,0,0.7)';
    receiptModalOverlay.classList.add('active');
    receiptModalOverlay.setAttribute('aria-hidden','false');
  }
  function closeReceiptModal(){
    if (!receiptModalOverlay) return;
    receiptModalOverlay.classList.remove('active');
    receiptModalOverlay.setAttribute('aria-hidden','true');
    if (receiptModalOverlay && receiptModalOverlay.style) receiptModalOverlay.style.backgroundColor = '';
    if (receiptPreviewImg) receiptPreviewImg.src = '';
    if (downloadReceiptLink) { downloadReceiptLink.removeAttribute('href'); downloadReceiptLink.removeAttribute('download'); }
  }

  if (receiptCloseX) receiptCloseX.addEventListener('click', closeReceiptModal);
  if (closeReceiptBtn) closeReceiptBtn.addEventListener('click', closeReceiptModal);
  if (receiptModalOverlay) receiptModalOverlay.addEventListener('click', function(e){ if (e.target === receiptModalOverlay) closeReceiptModal(); });

  document.addEventListener('click', function(e){
    const t = e.target;
    if (t && t.classList && t.classList.contains('btn-bukti-order')) {
      e.preventDefault();
      const orderid = t.dataset.orderid || ('id-' + Date.now());
      const service = t.dataset.service || '-';
      const target = t.dataset.target || '-';
      const qty = t.dataset.qty || '-';
      const username = t.dataset.username || '-';
      generateReceiptImage({ orderid, service, target, qty, username });
    }
  });

  /* --------------------------
     PEMBERITAHUAN loader
     -------------------------- */
  function escapeKeepMarkers(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }
  function extractNumericFromItem(item) {
    const commonKeys = ['row','id','no','index','order','rid','uid','nomor','num'];
    if (item && typeof item === 'object') {
      for (const k of commonKeys) {
        if (Object.prototype.hasOwnProperty.call(item,k)) {
          const v = item[k];
          const n = Number(String(v).replace(/[^\d\-]/g,''));
          if (!Number.isNaN(n) && String(n).trim() !== '') return n;
        }
      }
      let maxFound = null;
      for (const k in item) {
        if (!Object.prototype.hasOwnProperty.call(item,k)) continue;
        const v = item[k];
        if (v === null || v === undefined) continue;
        const s = String(v);
        const matches = s.match(/\d{2,}/g);
        if (matches) {
          for (const m of matches) {
            const num = parseInt(m,10);
            if (!Number.isNaN(num) && (maxFound === null || num > maxFound)) maxFound = num;
          }
        }
      }
      if (maxFound !== null) return maxFound;
    } else if (typeof item === 'string') {
      const matches = item.match(/\d{2,}/g);
      if (matches) {
        const nums = matches.map(s => parseInt(s,10)).filter(n => !Number.isNaN(n));
        if (nums.length) return Math.max(...nums);
      }
    }
    return null;
  }
  function applyMarkers(escaped) {
    if (!escaped) return '';
    escaped = escaped.replace(/\*(.+?)\*/gs, function(_, inner){ return '<strong>' + inner + '</strong>'; });
    escaped = escaped.replace(/'(.+?)'/gs, function(_, inner){ return '<em>' + inner + '</em>'; });
    escaped = escaped.replace(/;(.+?);/gs, function(_, inner){ return '<u>' + inner + '</u>'; });
    escaped = escaped.replace(/\$(.+?)\$/gs, function(_, inner){ return '<small>' + inner + '</small>'; });
    return escaped;
  }

  async function loadPemberitahuan(){
    if (pemberitahuanContent) pemberitahuanContent.innerHTML = '<div class="empty">Memuat pemberitahuan...</div>';
    try {
      const res = await fetch('/api/informasi/pemberitahuan', { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Accept': 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json().catch(()=> null);
      if (!body || !Array.isArray(body.data)) {
        if (pemberitahuanContent) pemberitahuanContent.innerHTML = '<div class="empty">Response pemberitahuan tidak sesuai format.</div>';
        return;
      }
      const rawItems = body.data.filter(Boolean);
      if (rawItems.length === 0) {
        if (pemberitahuanContent) pemberitahuanContent.innerHTML = '<div class="empty">Belum ada pemberitahuan baru saat ini. Silakan cek kembali nanti.</div>';
        return;
      }
      const annotated = rawItems.map((it, idx) => { const num = extractNumericFromItem(it); return { it, idx, num: (num !== null ? num : -Infinity) }; });
      const anyNumeric = annotated.some(a => a.num !== -Infinity);
      if (anyNumeric) {
        annotated.sort((a,b) => { if (b.num !== a.num) return b.num - a.num; return b.idx - a.idx; });
      } else { annotated.sort((a,b) => b.idx - a.idx); }
      const paragraphs = [];
      for (const entry of annotated) {
        const it = entry.it;
        let t = '';
        if (it && typeof it === 'object') {
          t = (typeof it.text === 'string' && it.text.trim() !== '') ? it.text.trim()
            : (typeof it.content === 'string' && it.content.trim() !== '') ? it.content.trim()
            : (typeof it.message === 'string' && it.message.trim() !== '') ? it.message.trim()
            : (typeof it.body === 'string' && it.body.trim() !== '') ? it.body.trim()
            : '';
        } else if (typeof it === 'string') { t = it.trim(); }
        if (!t) continue;
        const escapedKeep = escapeKeepMarkers(t);
        const withMarkers = applyMarkers(escapedKeep);
        paragraphs.push(`<p>${withMarkers}</p>`);
      }
      if (paragraphs.length === 0) {
        if (pemberitahuanContent) pemberitahuanContent.innerHTML = '<div class="empty">Belum ada pemberitahuan (text kosong).</div>';
        return;
      }
      const html = paragraphs.join('<hr class="notif-sep" />');
      if (pemberitahuanContent) pemberitahuanContent.innerHTML = html;
    } catch (err) {
      console.error('Gagal memuat pemberitahuan', err);
      if (pemberitahuanContent) pemberitahuanContent.innerHTML = '<div class="empty">Gagal memuat pemberitahuan. Periksa koneksi.</div>';
    }
  }
  window.reloadPemberitahuan = loadPemberitahuan;

  /* --------------------------
     KEYBOARD / GESTURE PROTECTIONS
     -------------------------- */
  document.addEventListener('keydown', (e)=>{ 
    if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '-' || e.key === '=')) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      closeSidebar(); hideProfileDropdown(); closeReceiptModal(); closeLogoutModal();
      if (serviceModalOverlay) serviceModalOverlay.classList.remove('active');
    }
  });

  // prevent ctrl+wheel zoom (best-effort)
  window.addEventListener('wheel', function(e){ if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false });

  // prevent pinch-to-zoom on touch (best-effort)
  let lastTouchDist = null;
  window.addEventListener('touchstart', function(e){ if (e.touches && e.touches.length > 1) lastTouchDist = getTouchDist(e.touches); }, { passive: false });
  window.addEventListener('touchmove', function(e){ if (e.touches && e.touches.length > 1) { const d = getTouchDist(e.touches); if (lastTouchDist !== null && Math.abs(d - lastTouchDist) > 5) e.preventDefault(); } }, { passive: false });
  function getTouchDist(touches){ const dx = touches[0].clientX - touches[1].clientX; const dy = touches[0].clientY - touches[1].clientY; return Math.sqrt(dx*dx + dy*dy); }

  // more aggressive prevention for gestures/double-tap
  window.addEventListener('keydown', function(e) {
    const key = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    if (!ctrl) return;
    if (key === '+' || key === '-' || key === '=' || key === '0' || key === 'Add' || key === 'Subtract') {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, { passive: false });
  window.addEventListener('wheel', function(e) { if (e.ctrlKey || e.metaKey) { e.preventDefault(); } }, { passive: false });
  window.addEventListener('gesturestart', function(e) { e.preventDefault(); });
  (function(){
    let lastTouch = 0;
    document.addEventListener('touchstart', function(e) {
      if (e.touches && e.touches.length > 1) { e.preventDefault(); return; }
      const now = Date.now();
      if (now - lastTouch <= 300) { e.preventDefault(); }
      lastTouch = now;
    }, { passive: false });
    document.addEventListener('touchmove', function(e) { if (e.touches && e.touches.length > 1) { e.preventDefault(); } }, { passive: false });
    window.addEventListener('gesturechange', function(e) { e.preventDefault(); });
  })();
  window.addEventListener('keypress', function(e){ const ch = String.fromCharCode(e.charCode || e.keyCode); if (ch === '+' || ch === '-') { if (e.ctrlKey || e.metaKey) { e.preventDefault(); } } }, { passive: false });

  /* --------------------------
     INIT on load
     -------------------------- */
  window.addEventListener('load', async ()=> {
    setTimeout(()=>{ closeSidebar(); hideProfileDropdown(); }, 250);
    window.__me = await mustBeAuthenticated();
    if (window.__me) {
      if (ddName) ddName.textContent = window.__me.username || '-';
      if (ddEmail) ddEmail.textContent = window.__me.email || (window.__me.username || '-');
      try {
        let w = String(window.__me.wallet || '0').replace(/[^\d\-]/g,'') || '0';
        if (ddSaldo) ddSaldo.textContent = 'Rp ' + (Number(w)||0).toLocaleString('id-ID');
      } catch(e){}
    }
    if (typeof loadPemberitahuan === 'function') loadPemberitahuan();
    updateEstimasiFromInputs();
  });

  // end IIFE
})();