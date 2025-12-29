// adminsuntik.js
// Full frontend script (IIFE). Includes: dashboard cards, services modal, detail modal with non-editable Deskripsi,
// Medanpedia key & default profit panels, favorites handling, wallet badge, and updated compare-services modal (Berita Bulanan).
// Paste this file to replace the existing adminsuntik.js
(function () {
  // Global default profit (populated from server)
  window.MEDAN_DEFAULT_PROFIT_RAW = window.MEDAN_DEFAULT_PROFIT_RAW || '';

  // Sidebar elements & modal helpers
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebarOverlay');
  const hamburgerArea = document.getElementById('hamburgerArea');
  const hamburgerIcon = document.getElementById('hamburgerIcon');

  const MODAL = {
    backdrop: document.getElementById('renzoModalBackdrop'),
    title: document.getElementById('renzoModalTitle'),
    message: document.getElementById('renzoModalMessage'),
    btnClose: document.getElementById('renzoModalClose'),
    btnOk: document.getElementById('renzoModalOk'),
  };

  function setBodySidebarOpen(open) { if (open) document.body.classList.add('sidebar-open'); else document.body.classList.remove('sidebar-open'); }
  function openSidebar(){ if(!sidebar) return; sidebar.classList.add('active'); overlay && overlay.classList.add('active'); if(overlay) overlay.style.display='block'; sidebar.setAttribute('aria-hidden','false'); hamburgerArea && hamburgerArea.setAttribute('aria-pressed','true'); setBodySidebarOpen(true); if(window.iconify && hamburgerIcon) hamburgerIcon.setAttribute('data-icon','mdi:close'); sidebar.style.transform='translateX(0)'; }
  function closeSidebar(){ if(!sidebar) return; sidebar.classList.remove('active'); overlay && overlay.classList.remove('active'); if(overlay) overlay.style.display='none'; sidebar.setAttribute('aria-hidden','true'); hamburgerArea && hamburgerArea.setAttribute('aria-pressed','false'); setBodySidebarOpen(false); if(window.iconify && hamburgerIcon) hamburgerIcon.setAttribute('data-icon','mdi:menu'); try{ const w=sidebar.getBoundingClientRect().width; sidebar.style.transform=`translateX(-${Math.ceil(w)}px)`; }catch(e){} }
  (function initSidebarHidden(){ try{ if(sidebar){ const w=sidebar.getBoundingClientRect().width; sidebar.style.transform=`translateX(-${Math.ceil(w)}px)`; } }catch(e){} if(window.iconify && hamburgerIcon) hamburgerIcon.setAttribute('data-icon','mdi:menu'); })();
  if (hamburgerArea) {
    hamburgerArea.addEventListener('click', ()=> { if(sidebar && sidebar.classList.contains('active')) closeSidebar(); else openSidebar(); });
    hamburgerArea.addEventListener('keydown',(ev)=>{ if(ev.key==='Enter'||ev.key===' '){ ev.preventDefault(); hamburgerArea.click(); }});
  }
  if (overlay) overlay.addEventListener('click', closeSidebar);
  document.addEventListener('keydown',(ev)=>{ if(ev.key==='Escape'){ if(sidebar && sidebar.classList.contains('active')) closeSidebar(); }});

  function hideModal(){ if (!MODAL.backdrop) return; MODAL.backdrop.style.display='none'; MODAL.backdrop.setAttribute('aria-hidden','true'); if(MODAL.btnClose) MODAL.btnClose.style.display=''; if(MODAL.btnOk) MODAL.btnOk.style.display=''; }
  function showConfirm(title,message,okLabel='OK',cancelLabel='Batal'){ 
    return new Promise((resolve)=>{
      if (!MODAL.backdrop) return resolve(false);
      try {
        MODAL.title.textContent=title;
        MODAL.message.textContent=message;
        MODAL.btnOk.textContent=okLabel||'OK';
        if(!cancelLabel) MODAL.btnClose.style.display='none'; else { MODAL.btnClose.style.display=''; MODAL.btnClose.textContent=cancelLabel || 'Batal'; }
        MODAL.backdrop.style.display='flex';
        MODAL.backdrop.setAttribute('aria-hidden','false');
        function onClose(){cleanup(); hideModal(); resolve(false);}
        function onOk(){cleanup(); hideModal(); resolve(true);}
        function cleanup(){ try{ MODAL.btnClose.removeEventListener('click',onClose); }catch(e){} try{ MODAL.btnOk.removeEventListener('click',onOk); }catch(e){} try{ MODAL.backdrop.removeEventListener('click',onBackdrop); }catch(e){} }
        function onBackdrop(e){ if(e.target===MODAL.backdrop){ cleanup(); hideModal(); resolve(false); } }
        MODAL.btnClose.addEventListener('click',onClose);
        MODAL.btnOk.addEventListener('click',onOk);
        MODAL.backdrop.addEventListener('click',onBackdrop);
      } catch (err) { resolve(false); }
    }); 
  }
  hideModal();

  const logoutLink = document.getElementById('logoutLink');
  if (logoutLink) {
    logoutLink.addEventListener('click', async function (ev) {
      ev.preventDefault();
      const href = logoutLink.getAttribute('href') || '/login';
      if (sidebar && sidebar.classList.contains('active')) closeSidebar();
      const ok = await showConfirm('Konfirmasi Logout', 'Anda yakin ingin logout?', 'Logout', 'Batal');
      if (ok) window.location.href = href;
    });
  }

  /* ==== Services dashboard logic ==== */
  const cartBubble = document.getElementById('cartBubble');
  const cartBadge = document.getElementById('cartBadge');
  const servicesDashboard = document.getElementById('servicesDashboard');
  const servicesHomeBtn = document.getElementById('servicesHomeBubble'); // bubble
  const servicesSearchInput = document.getElementById('servicesSearchInput');
  const servicesRefreshBtn = document.getElementById('servicesRefreshBtn');
  const servicesStatus = document.getElementById('servicesStatus');
  const servicesTableBody = document.getElementById('servicesTableBody');
  const addedServicesContainer = document.getElementById('addedServices');

  const addedServiceIds = new Set(); // IDs currently shown as cards on main dashboard
  let lastFetchedServices = [];     // services from API (table)
  let savedFavoritesIds = new Set(); // ids present in sheet (saved)

  function refreshBadge(count) { if (!cartBadge) return; cartBadge.textContent = String(count); if (Number(count) > 0) cartBadge.style.display = 'inline-flex'; else cartBadge.style.display = 'none'; }
  refreshBadge(0);

  function formatRupiah(n) { try{ const num = Number(n || 0); if (!isFinite(num)) return String(n); return num.toLocaleString('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }); }catch(e){ return String(n); } }
  function sanitizeText(t) { return String(t === undefined || t === null ? '' : t); }

  // show/hide bubbles based on services dashboard visibility
  function updateBubbleVisibility() {
    try {
      if (!cartBubble) return;
      if (servicesDashboard && servicesDashboard.classList.contains('active')) {
        cartBubble.style.display = 'none';
      } else {
        cartBubble.style.display = ''; // fall back to CSS
      }
    } catch (e) {
      // ignore
    }
  }

  // helper: compute numeric profit from profitRaw string (e.g. "10%" or "5000")
  function computeProfitFromRaw(profitRaw, basePrice) {
    try {
      const s = String(profitRaw || '').trim();
      if (!s) return Math.round(Number(basePrice || 0) * 0.10); // default 10%
      const pctMatch = s.match(/^(-?\d+(?:\.\d+)?)\s*%$/);
      if (pctMatch) {
        const pct = Number(pctMatch[1]) || 0;
        return Math.round((Number(basePrice || 0) * pct) / 100);
      }
      // otherwise parse numeric
      const cleaned = s.replace(/[^0-9\.\-]/g,'');
      const n = Number(cleaned);
      if (!isFinite(n)) return Math.round(Number(basePrice || 0) * 0.10);
      return Math.round(n);
    } catch (e) {
      return Math.round(Number(basePrice || 0) * 0.10);
    }
  }

  /* Create card layout for dashboard (responsive). Ensures Deskripsi sits directly under Profit. */
  function addServiceToDashboard(svc) {
    if (!addedServicesContainer) return;
    const sid = String(svc.id || svc.service || svc.service_id || svc.rowNumber || '');
    if (!sid) return;
    if (addedServiceIds.has(sid)) return;

    const wrapper = document.createElement('div');
    wrapper.className = 'svc-dash-card';
    wrapper.dataset.svcId = sid;
    // store rowNumber if available (used for updates)
    if (svc.rowNumber) wrapper.dataset.rowNumber = String(svc.rowNumber);

    // Responsive branch: mobile if width <= 720
    const isMobile = (typeof window !== 'undefined') ? (window.innerWidth <= 720) : true;

    // apply base spacing (CSS fallback)
    wrapper.style.minWidth = '0';

    // LEFT col: id + title
    const colLeft = document.createElement('div');
    colLeft.className = 'svc-col-left';
    const idEl = document.createElement('div'); idEl.className = 'svc-card-id'; idEl.textContent = '#' + sid;
    const titleTextNode = document.createElement('div');
    titleTextNode.className = 'svc-card-title';
    titleTextNode.textContent = svc.name || svc.title || 'Layanan';
    colLeft.appendChild(idEl);
    colLeft.appendChild(titleTextNode);

    // NAME
    const colMidName = document.createElement('div');
    colMidName.className = 'svc-col-mid-name';
    const nameLabel = document.createElement('div'); nameLabel.className = 'svc-label'; nameLabel.textContent = 'Nama';
    const nameWrap = document.createElement('div'); nameWrap.className = 'svc-input';
    const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.placeholder = 'Nama'; nameInput.value = svc.name || '';
    const nameBtn = document.createElement('button'); nameBtn.type='button'; nameBtn.className='svc-inline-btn small'; nameBtn.textContent='Ganti';
    nameWrap.appendChild(nameInput);
    nameWrap.appendChild(nameBtn);
    colMidName.appendChild(nameLabel);
    colMidName.appendChild(nameWrap);

    nameBtn.addEventListener('click', async () => {
      const nv = String(nameInput.value || '').trim();
      if (!nv) { nameInput.focus(); nameInput.style.borderColor = '#ff3b30'; setTimeout(()=> nameInput.style.borderColor = '', 900); return; }
      const prev = titleTextNode.textContent;
      titleTextNode.textContent = nv;
      nameBtn.textContent = 'Menyimpan...'; nameBtn.disabled = true;
      try {
        const rr = wrapper.dataset.rowNumber;
        if (!rr) {
          nameBtn.textContent = 'Tersimpan';
          setTimeout(()=>{ nameBtn.textContent='Ganti'; nameBtn.disabled=false; }, 900);
          return;
        }
        const resp = await fetch('/api/medanpedia/services/' + encodeURIComponent(rr) + '/update', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nv })
        });
        const j = await resp.json().catch(()=>null);
        if (!resp.ok || !j || !j.ok) {
          titleTextNode.textContent = prev;
          alert('Gagal menyimpan nama: ' + (j && (j.message || j.error) || resp.statusText));
        } else {
          nameBtn.textContent = 'Tersimpan';
          setTimeout(()=>{ nameBtn.textContent='Ganti'; nameBtn.disabled=false; }, 900);
        }
      } catch (err) {
        nameBtn.textContent = 'Ganti'; nameBtn.disabled = false; titleTextNode.textContent = svc.name || '';
        alert('Gagal menyimpan nama: ' + (err && err.message || err));
      }
    });

    // PROFIT
    const colMidProfit = document.createElement('div');
    colMidProfit.className = 'svc-col-mid-profit';
    const profitLabel = document.createElement('div'); profitLabel.className = 'svc-label'; profitLabel.textContent = 'Profit';
    const profitWrap = document.createElement('div'); profitWrap.className = 'svc-input';
    const profitInput = document.createElement('input'); profitInput.type = 'text';
    const localDefault = (window.MEDAN_DEFAULT_PROFIT_RAW || '');
    if (svc.profitRaw) profitInput.value = String(svc.profitRaw);
    else if (localDefault) profitInput.placeholder = localDefault;
    else profitInput.placeholder = '10%';
    const profitBtn = document.createElement('button'); profitBtn.type='button'; profitBtn.className='svc-inline-btn small'; profitBtn.textContent='Ganti';
    profitWrap.appendChild(profitInput);
    profitWrap.appendChild(profitBtn);
    colMidProfit.appendChild(profitLabel);
    colMidProfit.appendChild(profitWrap);

    // DESKRIPSI (box tepat di bawah Profit)
    const colMidDesc = document.createElement('div');
    colMidDesc.className = 'svc-col-mid-desc';
    const descLabel = document.createElement('div'); descLabel.className = 'svc-label'; descLabel.textContent = 'Deskripsi';
    const descTextarea = document.createElement('textarea');
    descTextarea.placeholder = 'Deskripsi layanan...';
    descTextarea.style.minHeight = '74px';
    descTextarea.style.resize = 'vertical';
    descTextarea.style.padding = '8px';
    descTextarea.style.borderRadius = '8px';
    descTextarea.style.border = '1px solid rgba(147,94,178,0.12)';
    descTextarea.style.fontWeight = '700';
    descTextarea.style.fontSize = '13px';
    descTextarea.style.width = '100%';
    descTextarea.style.boxSizing = 'border-box';

    // initialize description from many sources
    let descInit = (svc.description || svc.long_description || '') || '';
    if (!descInit && svc.rawJson && typeof svc.rawJson === 'string') {
      try { const p = JSON.parse(svc.rawJson); if (p && p.description) descInit = p.description; } catch(e) {}
    }
    if (!descInit && svc.rawRow && Array.isArray(svc.rawRow)) {
      // try common indices (kolom G previously used to contain JSON)
      const maybe = svc.rawRow[6] || svc.rawRow[12] || svc.rawRow[7] || '';
      if (typeof maybe === 'string' && maybe.trim()) descInit = maybe;
      else if (typeof maybe === 'object' && maybe.description) descInit = maybe.description;
    }
    descTextarea.value = descInit || '';

    const descFooter = document.createElement('div');
    descFooter.style.display = 'flex';
    descFooter.style.justifyContent = 'flex-end';
    const descSaveBtn = document.createElement('button'); descSaveBtn.type='button'; descSaveBtn.className='svc-inline-btn small'; descSaveBtn.textContent='Simpan';
    descFooter.appendChild(descSaveBtn);
    colMidDesc.appendChild(descLabel);
    colMidDesc.appendChild(descTextarea);
    colMidDesc.appendChild(descFooter);

    // RIGHT prices (Original + Total)
    const colRightPrices = document.createElement('div');
    colRightPrices.className = 'svc-col-right-prices';
    colRightPrices.style.display = 'flex';
    colRightPrices.style.gap = '8px';
    colRightPrices.style.alignItems = 'center';

    const basePriceNum = Number(String(svc.price || svc.harga || 0).replace(/[^\d\-\.]/g,'')) || 0;
    const originalWrap = document.createElement('div');
    originalWrap.className = 'svc-price-block';
    const originalLabel = document.createElement('div'); originalLabel.className = 'label-small'; originalLabel.textContent = 'Original:';
    const originalNumber = document.createElement('div'); originalNumber.className = 'price-num';
    originalNumber.textContent = formatRupiah(basePriceNum);
    originalWrap.appendChild(originalLabel);
    originalWrap.appendChild(originalNumber);

    const totalWrap = document.createElement('div');
    totalWrap.className = 'svc-price-block';
    const totalLabel = document.createElement('div'); totalLabel.className = 'label-small'; totalLabel.textContent = 'Total:';
    const totalNumberNode = document.createElement('div'); totalNumberNode.className = 'price-num';
    const initialProfitRaw = (svc.profitRaw !== undefined && svc.profitRaw !== null) ? String(svc.profitRaw) : ( (svc.profit !== undefined && svc.profit !== null) ? String(svc.profit) : '' );
    const computedProfitNum = computeProfitFromRaw(initialProfitRaw, basePriceNum);
    totalNumberNode.textContent = formatRupiah(basePriceNum + computedProfitNum);
    totalWrap.appendChild(totalLabel);
    totalWrap.appendChild(totalNumberNode);

    colRightPrices.appendChild(originalWrap);
    colRightPrices.appendChild(totalWrap);

    // SIDE detail (row) — placed last
    const colSideDetail = document.createElement('div');
    colSideDetail.className = 'svc-col-side-detail';
    const detailBtn = document.createElement('button');
    detailBtn.type = 'button';
    detailBtn.className = 'svc-inline-btn small';
    detailBtn.textContent = 'Detail';
    detailBtn.addEventListener('click', () => showServiceDetailModal(svc, { editedName: wrapper._name, editedProfit: wrapper._profit }));
    colSideDetail.appendChild(detailBtn);

    // layout append depending on mobile/desktop
    if (isMobile) {
      // Stack: header (id+title), name, profit, description, bottom row (prices + detail)
      const topHeader = document.createElement('div');
      topHeader.style.display = 'flex';
      topHeader.style.gap = '12px';
      topHeader.style.alignItems = 'center';
      topHeader.appendChild(colLeft);

      wrapper.appendChild(topHeader);
      wrapper.appendChild(colMidName);
      wrapper.appendChild(colMidProfit);
      wrapper.appendChild(colMidDesc);

      const bottomRow = document.createElement('div');
      bottomRow.style.display = 'flex';
      bottomRow.style.justifyContent = 'space-between';
      bottomRow.style.alignItems = 'center';
      bottomRow.style.gap = '12px';
      bottomRow.appendChild(colRightPrices);
      bottomRow.appendChild(colSideDetail);
      wrapper.appendChild(bottomRow);
    } else {
      // Desktop: grid columns, ensure desc is under profit (col 2 row 3)
      colLeft.style.gridColumn = '1 / 2';
      colLeft.style.gridRow = '1 / 4';
      colMidName.style.gridColumn = '2 / 3';
      colMidName.style.gridRow = '1 / 2';
      colMidProfit.style.gridColumn = '2 / 3';
      colMidProfit.style.gridRow = '2 / 3';
      colMidDesc.style.gridColumn = '2 / 3';
      colMidDesc.style.gridRow = '3 / 4';
      colRightPrices.style.gridColumn = '3 / 4';
      colRightPrices.style.gridRow = '3 / 4';
      colSideDetail.style.gridColumn = '4 / 5';
      colSideDetail.style.gridRow = '3 / 4';

      wrapper.appendChild(colLeft);
      wrapper.appendChild(colMidName);
      wrapper.appendChild(colMidProfit);
      wrapper.appendChild(colMidDesc);
      wrapper.appendChild(colRightPrices);
      wrapper.appendChild(colSideDetail);
    }

    // insert into DOM at top
    addedServicesContainer.insertBefore(wrapper, addedServicesContainer.firstChild);

    // profit save logic (same as before)
    profitBtn.addEventListener('click', async () => {
      const raw = String(profitInput.value || profitInput.placeholder || '').trim();
      if (!raw) { profitInput.focus(); profitInput.style.borderColor = '#ff3b30'; setTimeout(()=> profitInput.style.borderColor = '', 900); return; }
      const newProfitNum = computeProfitFromRaw(raw, basePriceNum);
      const prevTotal = totalNumberNode.textContent;
      totalNumberNode.textContent = formatRupiah(basePriceNum + newProfitNum);
      profitBtn.textContent = 'Menyimpan...'; profitBtn.disabled = true;
      try {
        const rr = wrapper.dataset.rowNumber;
        if (!rr) { profitBtn.textContent = 'Tersimpan'; setTimeout(()=>{ profitBtn.textContent='Ganti'; profitBtn.disabled=false; }, 900); return; }
        const resp = await fetch('/api/medanpedia/services/' + encodeURIComponent(rr) + '/update', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profit: raw })
        });
        const j = await resp.json().catch(()=>null);
        if (!resp.ok || !j || !j.ok) { totalNumberNode.textContent = prevTotal; alert('Gagal menyimpan profit: ' + (j && (j.message || j.error) || resp.statusText)); }
        else { profitBtn.textContent = 'Tersimpan'; setTimeout(()=>{ profitBtn.textContent='Ganti'; profitBtn.disabled=false; }, 900); }
      } catch (err) {
        totalNumberNode.textContent = formatRupiah(basePriceNum + computedProfitNum);
        profitBtn.textContent = 'Ganti';
        profitBtn.disabled = false;
        alert('Gagal menyimpan profit: ' + (err && err.message || err));
      }
    });

    // description save logic
    descSaveBtn.addEventListener('click', async () => {
      const newDesc = String(descTextarea.value || '').trim();
      if (newDesc.length > 5000) { await showConfirm('Panjang Deskripsi', 'Deskripsi terlalu panjang (maks 5000 karakter).', 'OK', ''); return; }
      const rr = wrapper.dataset.rowNumber;
      if (!rr) {
        wrapper.dataset.description = newDesc;
        await showConfirm('Tersimpan Lokal', 'Deskripsi disimpan lokal (belum tersimpan ke sheet).', 'OK', '');
        return;
      }
      descSaveBtn.disabled = true; const prevTxt = descSaveBtn.textContent; descSaveBtn.textContent = 'Menyimpan...';
      try {
        const resp = await fetch(`/api/medanpedia/service/${encodeURIComponent(rr)}/description`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ description: newDesc })
        });
        const j = await resp.json().catch(()=>null);
        if (!resp.ok || !j || !j.ok) throw new Error((j && (j.message || j.error)) || 'Gagal menyimpan');
        wrapper.dataset.description = newDesc;
        descSaveBtn.textContent = 'Tersimpan';
        setTimeout(()=>{ descSaveBtn.textContent = prevTxt; descSaveBtn.disabled = false; }, 900);
      } catch (err) {
        await showConfirm('Gagal', 'Gagal menyimpan deskripsi: ' + (err && err.message ? err.message : err), 'OK', '');
        descSaveBtn.textContent = prevTxt; descSaveBtn.disabled = false;
      }
    });

    // finalize
    addedServiceIds.add(sid);
    if (svc.rowNumber) savedFavoritesIds.add(sid);
    refreshBadge(addedServiceIds.size);
  }

  function removeServiceFromDashboardById(sid) {
    const el = addedServicesContainer && addedServicesContainer.querySelector(`.svc-dash-card[data-svc-id="${sid}"]`);
    if (el && el.parentElement) el.parentElement.removeChild(el);
    addedServiceIds.delete(sid);
    refreshBadge(addedServiceIds.size);
  }

  // fetch services (from Medanpedia API) and render into dashboard table (modal)
  async function fetchServicesForDashboard() {
    if (!servicesTableBody || !servicesStatus) return;
    servicesTableBody.innerHTML = '';
    servicesStatus.textContent = 'Memuat layanan...';
    try {
      const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const signal = controller ? controller.signal : undefined;
      const timeoutMs = 15000;
      let t = null;
      if (controller) t = setTimeout(() => controller.abort(), timeoutMs);

      const resp = await fetch('/api/medanpedia/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service_fav: 0 }),
        signal
      });
      if (t) clearTimeout(t);
      const proxyJson = await resp.json().catch(()=>null);
      if (!proxyJson || proxyJson.status === undefined) {
        const msg = (proxyJson && proxyJson.message) ? proxyJson.message : 'Gagal memuat layanan dari server.';
        servicesStatus.textContent = 'Gagal: ' + msg;
        lastFetchedServices = [];
        return;
      }
      if (proxyJson.status === false) {
        servicesStatus.textContent = 'Gagal: ' + (proxyJson.msg || 'Kredensial tidak valid.');
        lastFetchedServices = [];
        return;
      }
      if (!Array.isArray(proxyJson.data)) {
        servicesStatus.textContent = 'Format respon tidak sesuai.';
        lastFetchedServices = [];
        return;
      }
      lastFetchedServices = proxyJson.data;
      servicesStatus.textContent = `Menemukan ${lastFetchedServices.length} layanan. Ketik untuk mencari...`;
      renderServicesInDashboard('');
    } catch (err) {
      if (err && err.name === 'AbortError') servicesStatus.textContent = 'Permintaan timeout.';
      else servicesStatus.textContent = 'Gagal menghubungi server: ' + (err && err.message || err);
      lastFetchedServices = [];
    }
  }

  // load saved services from sheet and render them as cards on main dashboard
  async function loadMainDashboardServices() {
    if (!addedServicesContainer) return;
    // clear existing cards
    addedServicesContainer.innerHTML = '';
    addedServiceIds.clear();
    refreshBadge(0);

    try {
      const resp = await fetch('/api/medanpedia/services/saved', { method: 'GET', cache: 'no-store' });
      if (!resp.ok) {
        // if endpoint missing, don't break UI; show notice
        console.warn('Gagal memuat services saved:', resp.status, resp.statusText);
        return;
      }
      const j = await resp.json().catch(()=>null);
      if (!j || !Array.isArray(j.data)) {
        console.warn('Format data saved services tidak sesuai', j);
        return;
      }

      // normalize and render cards (we show newest first)
      const list = Array.from(j.data);
      for (const it of list) {
        const normalized = {
          id: (it.id !== undefined && it.id !== null) ? it.id : (it.service || it.service_id || it.rowNumber || ''),
          rowNumber: it.rowNumber || it.row || null,
          name: it.name || it.title || it.service_name || it.nama || '',
          price: (it.price !== undefined && it.price !== null) ? it.price : (it.harga || 0),
          profitRaw: (it.profitRaw !== undefined && it.profitRaw !== null) ? it.profitRaw : (it._admin_profit || it.profit || ''),
          profit: (typeof it.profit === 'number') ? it.profit : 0,
          min: it.min || it.min_order || '',
          max: it.max || it.max_order || '',
          raw: it,
          rawRow: it.rawRow || null,
          rawJson: it.rawJson || null,
          description: it.description || ''
        };
        const sid = String(normalized.id || normalized.rowNumber || '');
        if (sid) savedFavoritesIds.add(sid); // mark as saved
        addServiceToDashboard(normalized);
      }
    } catch (e) {
      console.warn('loadMainDashboardServices error:', e && (e.message || e));
    }
  }

  async function loadSavedFavorites() {
    savedFavoritesIds = new Set();
    try {
      const resp = await fetch('/api/medanpedia/services/saved', { method: 'GET', cache: 'no-store' });
      if (!resp.ok) return; // endpoint mungkin tidak tersedia
      const j = await resp.json().catch(()=>null);
      if (!j || !Array.isArray(j.data)) return;
      for (const r of j.data) {
        const id = String((r.id !== undefined && r.id !== null) ? r.id : (r.rowNumber || r.row || '')).trim();
        if (id) savedFavoritesIds.add(id);
      }
    } catch (e) {
      // ignore: endpoint optional
    }
  }

  function renderServicesInDashboard(filter = '') {
    if (!servicesTableBody) return;
    servicesTableBody.innerHTML = '';
    const q = String(filter || '').trim().toLowerCase();
    const filtered = q ? lastFetchedServices.filter(s => ((String(s.name||'') + ' ' + String(s.category||'')).toLowerCase().includes(q))) : lastFetchedServices;
    if (!filtered || filtered.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'no-services';
      td.textContent = 'Tidak ada layanan yang cocok.';
      tr.appendChild(td);
      servicesTableBody.appendChild(tr);
      return;
    }
    filtered.forEach(svc => {
      const sid = String(svc.id || svc.service || svc.service_id || '');
      const tr = document.createElement('tr');

      // Fav cell (heart)
      const tdFav = document.createElement('td');
      const heartBtn = document.createElement('button');
      heartBtn.type = 'button';
      heartBtn.className = 'svc-heart-btn';
      heartBtn.setAttribute('data-heart-id', sid);
      heartBtn.setAttribute('aria-pressed', String(addedServiceIds.has(sid) || savedFavoritesIds.has(sid)));
      const iconEl = document.createElement('span');
      iconEl.className = 'iconify';
      const isActiveInitial = (addedServiceIds.has(sid) || savedFavoritesIds.has(sid));
      iconEl.setAttribute('data-icon', isActiveInitial ? 'mdi:heart' : 'mdi:heart-outline');
      heartBtn.appendChild(iconEl);
      if (isActiveInitial) heartBtn.classList.add('heart-active');

      heartBtn.addEventListener('click', async () => {
        const isActive = heartBtn.classList.contains('heart-active');
        if (!isActive) {
          heartBtn.classList.add('heart-active');
          heartBtn.setAttribute('aria-pressed', 'true');
          try { if (window.iconify) iconEl.setAttribute('data-icon', 'mdi:heart'); } catch(e) {}
          const loader = document.createElement('span'); loader.className = 'loader-inline';
          heartBtn.appendChild(loader);
          try {
            const body = { service: svc };
            const resp = await fetch('/api/medanpedia/services/favorite', {
              method: 'POST',
              headers: { 'Content-Type':'application/json' },
              body: JSON.stringify(body)
            });
            const j = await resp.json().catch(()=>null);
            if (!resp.ok || !j || !j.ok) {
              heartBtn.classList.remove('heart-active');
              heartBtn.setAttribute('aria-pressed', 'false');
              try { if (window.iconify) iconEl.setAttribute('data-icon', 'mdi:heart-outline'); } catch(e) {}
              alert('Gagal menyimpan favorite: ' + (j && (j.message || j.error) || resp.statusText));
              return;
            }
            const savedId = String((j.rowNumber) || svc.id || svc.service || svc.service_id || '');
            if (savedId) savedFavoritesIds.add(savedId);
            await loadMainDashboardServices();
          } catch (err) {
            heartBtn.classList.remove('heart-active');
            heartBtn.setAttribute('aria-pressed', 'false');
            try { if (window.iconify) iconEl.setAttribute('data-icon', 'mdi:heart-outline'); } catch(e) {}
            alert('Gagal terhubung ke server: ' + (err && err.message || err));
          } finally {
            try { if (heartBtn.contains(loader)) heartBtn.removeChild(loader); } catch(e){}
          }
        } else {
          heartBtn.disabled = true;
          const loader = document.createElement('span'); loader.className = 'loader-inline';
          heartBtn.appendChild(loader);
          const deleteId = (svc && (svc.rowNumber || svc.id || svc.service || svc.service_id)) ? String(svc.rowNumber || svc.id || svc.service || svc.service_id) : sid;
          try {
            const resp = await fetch('/api/medanpedia/services/' + encodeURIComponent(deleteId), { method: 'DELETE', headers: { 'Accept': 'application/json' } });
            const j = await resp.json().catch(()=>null);
            if (!resp.ok || !j || !j.ok) {
              heartBtn.classList.add('heart-active');
              heartBtn.setAttribute('aria-pressed', 'true');
              try { if (window.iconify) iconEl.setAttribute('data-icon', 'mdi:heart'); } catch(e){}
              const statusMsg = (resp.status === 403) ? 'Anda tidak berhak menghapus layanan ini.' : (j && (j.message || j.error) || 'Gagal menghapus layanan di server.');
              alert(statusMsg);
            } else {
              savedFavoritesIds.delete(sid);
              removeServiceFromDashboardById(sid);
            }
          } catch (err) {
            heartBtn.classList.add('heart-active');
            heartBtn.setAttribute('aria-pressed', 'true');
            try { if (window.iconify) iconEl.setAttribute('data-icon', 'mdi:heart'); } catch(e){}
            alert('Gagal terhubung ke server. Periksa koneksi Anda.');
            console.error('Unfavorite network error', err && (err.message || err));
          } finally {
            heartBtn.disabled = false;
            try { if (heartBtn.contains(loader)) heartBtn.removeChild(loader); } catch(e){}
          }
        }
      });

      tdFav.appendChild(heartBtn);
      tr.appendChild(tdFav);

      // ID
      const tdId = document.createElement('td'); tdId.textContent = sid; tr.appendChild(tdId);
      // Name
      const tdName = document.createElement('td'); tdName.textContent = sanitizeText(svc.name || svc.title || ''); tr.appendChild(tdName);
      // Price
      const priceCell = (typeof svc.price !== 'undefined' && svc.price !== null) ? formatRupiah(Number(String(svc.price).replace(/[^\d\-\.]/g,''))) : (svc.harga || '-');
      const tdPrice = document.createElement('td'); tdPrice.textContent = priceCell; tr.appendChild(tdPrice);
      // Min / Max
      const tdMin = document.createElement('td'); tdMin.textContent = sanitizeText(svc.min || svc.min_order || svc.minimum || 0); tr.appendChild(tdMin);
      const tdMax = document.createElement('td'); tdMax.textContent = sanitizeText(svc.max || svc.max_order || svc.maximum || 0); tr.appendChild(tdMax);

      // Actions (Detail + Salin ID)
      const tdActions = document.createElement('td'); tdActions.style.display = 'flex'; tdActions.style.gap = '8px'; tdActions.style.alignItems = 'center';
      const detailBtn = document.createElement('button'); detailBtn.type = 'button'; detailBtn.className = 'svc-inline-btn small'; detailBtn.textContent = 'Detail';
      detailBtn.addEventListener('click', () => showServiceDetailModal(svc));
      const copyBtn = document.createElement('button'); copyBtn.type = 'button'; copyBtn.className = 'svc-inline-btn small'; copyBtn.textContent = 'Salin ID';
      copyBtn.addEventListener('click', () => { if (navigator.clipboard) navigator.clipboard.writeText(sid).catch(()=>{}); });
      tdActions.appendChild(detailBtn); tdActions.appendChild(copyBtn);
      tr.appendChild(tdActions);

      servicesTableBody.appendChild(tr);
    });
  }

  // open/close services dashboard
  async function openServicesDashboard() {
    if (!servicesDashboard) return;
    servicesDashboard.classList.add('active');
    servicesDashboard.setAttribute('aria-hidden', 'false');
    // try load saved favorites (optional endpoint)
    await loadSavedFavorites();
    fetchServicesForDashboard();
    setTimeout(()=> { servicesSearchInput && servicesSearchInput.focus(); }, 200);
    document.body.style.overflow = 'hidden';
    updateBubbleVisibility(); // hide cart bubble
  }
  function closeServicesDashboard() {
    if (!servicesDashboard) return;
    servicesDashboard.classList.remove('active');
    servicesDashboard.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    updateBubbleVisibility(); // restore cart bubble
  }

  if (cartBubble) {
    cartBubble.addEventListener('click', (ev) => {
      ev.preventDefault();
      openServicesDashboard();
    });
  }
  if (servicesHomeBtn) servicesHomeBtn.addEventListener('click', closeServicesDashboard);
  if (servicesRefreshBtn) servicesRefreshBtn.addEventListener('click', fetchServicesForDashboard);
  if (servicesSearchInput) {
    let debounce = null;
    servicesSearchInput.addEventListener('input', (e) => {
      clearTimeout(debounce);
      const v = e.target.value || '';
      debounce = setTimeout(()=> renderServicesInDashboard(v), 160);
    });
  }

  // Hide cart bubble initially if services dashboard is already active (edge-case)
  updateBubbleVisibility();

  // ===== Helpers to clean & extract metadata from raw JSON (kolom G) =====
  function decodeHtmlEntities(str) {
    if (!str && str !== 0) return '';
    try {
      const txt = document.createElement('textarea');
      txt.innerHTML = String(str);
      return txt.value;
    } catch (e) {
      return String(str)
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'");
    }
  }

  function cleanHtmlToText(s) {
    if (!s && s !== 0) return '';
    let t = String(s);

    // Normalize CR/LF to spaces first (some values contain \r\n in the string)
    t = t.replace(/\\r\\n/g, '\n'); // escaped sequences
    t = t.replace(/\\n/g, '\n');
    t = t.replace(/\r\n/g, '\n');
    t = t.replace(/\r/g, '\n');

    // Replace HTML <br> variants with newline
    t = t.replace(/<\s*br\s*\/?\s*>/gi, '\n');

    // Remove any remaining HTML tags but keep the text
    t = t.replace(/<\/?[^>]+(>|$)/g, '');

    // Decode HTML entities
    t = decodeHtmlEntities(t);

    // Normalize whitespace: collapse multiple spaces, and trim
    t = t.replace(/\t+/g, ' ');
    t = t.replace(/[ \u00A0]+/g, ' ');
    t = t.replace(/\n{3,}/g, '\n\n');
    t = t.trim();

    return t;
  }

  function extractMetaFromSvc(svc) {
    // returns { description: '', average_time: '' }
    const out = { description: '', average_time: '' };
    if (!svc) return out;

    // 1) prefer direct fields
    if (svc.description && String(svc.description).trim() !== '') out.description = String(svc.description);
    if (svc.average_time && String(svc.average_time).trim() !== '') out.average_time = String(svc.average_time);

    // 2) try svc.rawJson
    if ((!out.description || !out.average_time) && svc.rawJson) {
      try {
        const parsed = (typeof svc.rawJson === 'string') ? JSON.parse(svc.rawJson) : svc.rawJson;
        if (parsed) {
          if (!out.description && parsed.description) out.description = String(parsed.description);
          if (!out.average_time && (parsed.average_time || parsed.averageTime)) out.average_time = String(parsed.average_time || parsed.averageTime);
        }
      } catch (e) { /* ignore parse error */ }
    }

    // 3) try svc.rawRow[6] (kolom G)
    if ((!out.description || !out.average_time) && Array.isArray(svc.rawRow)) {
      const possible = svc.rawRow[6];
      if (possible) {
        let parsed = null;
        if (typeof possible === 'string') {
          try { parsed = JSON.parse(possible); } catch (e) { parsed = null; }
        } else if (typeof possible === 'object') {
          parsed = possible;
        }
        if (parsed) {
          if (!out.description && parsed.description) out.description = String(parsed.description);
          if (!out.average_time && (parsed.average_time || parsed.averageTime)) out.average_time = String(parsed.average_time || parsed.averageTime);
        } else {
          if (!out.description && typeof possible === 'string') out.description = String(possible);
        }
      }
    }

    if ((!out.description || out.description.trim() === '') && svc.long_description) out.description = String(svc.long_description);
    if ((!out.average_time || out.average_time.trim() === '') && svc.average_time_text) out.average_time = String(svc.average_time_text);

    return out;
  }

  // ===== UPDATED Service detail modal (description NOT editable inline; removed 'Ganti' edit logic) =====
  function showServiceDetailModal(svc, opts = {}) {
    function normalizeText(t){
      let s = sanitizeText(t || '');
      s = s.replace(/<br\s*\/?>/gi, '\n');
      return s;
    }

    function parseAverageTime(avgRaw) {
      const out = { raw: '', orderCount: '', processTime: '', other: '' };
      if (!avgRaw) return out;
      const s = String(avgRaw || '').trim();
      out.raw = s;
      const parts = s.split(/[\.\n]+/).map(p => p.trim()).filter(Boolean);
      for (const p of parts) {
        const lower = p.toLowerCase();
        if (lower.includes('jumlah') || lower.includes('order') || lower.includes('pesan')) { out.orderCount = p; continue; }
        if (lower.includes('waktu') || lower.includes('proses') || lower.includes('hari') || lower.includes('jam') || lower.includes('menit') || lower.includes('detik')) { out.processTime = p; continue; }
        if (!out.other) out.other = p; else out.other += (out.other ? '. ' : '') + p;
      }
      if (!out.orderCount && !out.processTime && parts.length === 1) {
        const alt = parts[0].split(/[-|,]/).map(x => x.trim()).filter(Boolean);
        if (alt.length >= 2) { out.processTime = alt.slice(1).join(', '); out.orderCount = alt[0]; }
      }
      return out;
    }

    let backdrop = document.getElementById('svcDetailBackdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'svcDetailBackdrop';
      backdrop.style.display = 'none';
      backdrop.style.position = 'fixed';
      backdrop.style.inset = '0';
      backdrop.style.background = 'rgba(0,0,0,0.4)';
      backdrop.style.zIndex = '2000';
      backdrop.style.alignItems = 'center';
      backdrop.style.justifyContent = 'center';
      document.body.appendChild(backdrop);
    }

    const modal = backdrop.querySelector('.svc-detail-modal') || (function(){
      const d = document.createElement('div');
      d.className = 'svc-detail-modal';
      d.style.maxWidth = '600px';
      d.style.width = '92%';
      d.style.background = '#fff';
      d.style.borderRadius = '12px';
      d.style.padding = '12px';
      d.style.maxHeight = '90vh';
      d.style.overflowY = 'auto';
      d.style.boxShadow = '0 12px 30px rgba(0,0,0,0.18)';
      backdrop.appendChild(d);
      return d;
    })();
    modal.innerHTML = '';

    function row(labelText, valueEl, band = false) {
      const r = document.createElement('div');
      r.className = 'svc-detail-row' + (band ? ' band' : '');
      r.style.display = 'flex';
      r.style.gap = '10px';
      r.style.padding = '8px 0';
      if (band) r.style.background = 'var(--purple-light)';
      const lbl = document.createElement('div'); lbl.className = 'label'; lbl.textContent = labelText;
      lbl.style.minWidth = '110px';
      lbl.style.fontSize = '12px';
      lbl.style.color = '#6a2f79';
      lbl.style.fontWeight = '800';
      const val = document.createElement('div'); val.className = 'value';
      val.style.flex = '1';
      val.style.fontSize = '13px';
      val.style.color = '#3d2350';
      val.style.whiteSpace = 'pre-wrap';
      val.style.fontWeight = '700';
      if (typeof valueEl === 'string' || typeof valueEl === 'number') val.textContent = valueEl || '-';
      else if (valueEl instanceof Node) val.appendChild(valueEl);
      else val.textContent = '-';
      r.appendChild(lbl); r.appendChild(val);
      return r;
    }

    const idText = sanitizeText(svc.id || svc.service || svc.service_id || svc.rowNumber || '');
    const nameText = sanitizeText(opts.editedName || svc.name || svc.title || svc.service_name || '');

    const meta = extractMetaFromSvc(svc);
    let descClean = cleanHtmlToText(meta.description || svc.description || svc.long_description || '');
    if (!descClean) descClean = '';
    let avgRaw = cleanHtmlToText(meta.average_time || svc.average_time || svc.average_time_text || '');
    const descText = descClean ? descClean : '-';

    const priceRaw = (typeof svc.price !== 'undefined' && svc.price !== null) ? svc.price : (svc.harga || '-');
    let priceDisplay = '';
    if (priceRaw === '' || priceRaw === null) priceDisplay = '-';
    else {
      const pnum = Number(priceRaw);
      if (!isNaN(pnum) && isFinite(pnum)) priceDisplay = formatRupiah(pnum);
      else priceDisplay = sanitizeText(priceRaw);
    }

    const profitShown = Number(opts.editedProfit || svc._admin_profit || svc.profit || 0) || 0;
    const totalShown = (Number(svc.price || svc.harga || 0) || 0) + profitShown;

    const avgParsed = parseAverageTime(avgRaw);
    const orderCountText = avgParsed.orderCount || '';
    const avgTimeText = avgParsed.processTime || '';
    const avgOther = avgParsed.other || '';

    const header = document.createElement('div');
    header.style.display='flex'; header.style.justifyContent='space-between'; header.style.alignItems='center'; header.style.marginBottom='8px';
    const headerTitle = document.createElement('div');
    headerTitle.innerHTML = `<div style="font-weight:900; font-size:16px; color:#3d2350">${sanitizeText(nameText)}</div><div style="font-size:12px; color:var(--muted)">#${sanitizeText(idText)}</div>`;
    const headerActions = document.createElement('div');
    

    // Deskripsi section in detail modal, NOT editable inline. (edit button removed)
    const descContainer = document.createElement('div');
    descContainer.style.position = 'relative';
    const descValueNode = document.createElement('div');
    descValueNode.id = 'svcDescText';
    descValueNode.style.whiteSpace = 'pre-wrap';
    descValueNode.textContent = descClean || '-';
    descContainer.appendChild(descValueNode);

    modal.appendChild(row('Deskripsi:', descContainer, true));

    if (orderCountText) modal.appendChild(row('Jumlah Pesan Rata-rata:', normalizeText(orderCountText), false));
    if (avgTimeText) modal.appendChild(row('Waktu Proses Rata-rata:', normalizeText(avgTimeText), true));
    if (!orderCountText && !avgTimeText && avgOther) {
      modal.appendChild(row('Info Waktu:', normalizeText(avgOther), false));
    }
    if (!orderCountText && !avgTimeText && !avgOther) {
      if (avgRaw && String(avgRaw).trim() !== '') {
        modal.appendChild(row('Waktu Rata-Rata:', normalizeText(avgRaw), true));
      } else {
        modal.appendChild(row('Waktu Rata-Rata:', '-', true));
      }
    }

    modal.appendChild(row('Harga (Original):', priceDisplay, false));
    modal.appendChild(row('Profit (Admin):', formatRupiah(profitShown), true));
    modal.appendChild(row('Total (Final):', formatRupiah(totalShown), false));

    const minText = sanitizeText(svc.min || svc.min_order || svc.minimum || svc.min_qty || '-');
    const maxText = sanitizeText(svc.max || svc.max_order || svc.maximum || svc.max_qty || '-');
    modal.appendChild(row('Min:', minText, true));
    modal.appendChild(row('Max:', maxText, false));

    const footer = document.createElement('div'); footer.style.display='flex'; footer.style.justifyContent='flex-end'; footer.style.gap='8px'; footer.style.marginTop='12px';
    const okBtn = document.createElement('button'); okBtn.type = 'button'; okBtn.className = 'svc-inline-btn'; okBtn.textContent = 'Selesai';
    okBtn.addEventListener('click', hideDetail);
    footer.appendChild(okBtn);
    modal.appendChild(footer);

    backdrop.style.display = 'flex';
    backdrop.classList.add('active');

    function hideDetail() {
      if (!backdrop) return;
      backdrop.classList.remove('active');
      backdrop.style.display = 'none';
      document.removeEventListener('keydown', onKey);
    }

    backdrop.addEventListener('click', function onBackdrop(e) {
      if (e.target === backdrop) hideDetail();
    });

    function onKey(e) { if (e.key === 'Escape') hideDetail(); }
    document.addEventListener('keydown', onKey);

    const obs = new MutationObserver(() => {
      if (!backdrop.classList.contains('active') && backdrop.style.display === 'none') {
        document.removeEventListener('keydown', onKey);
        obs.disconnect();
      }
    });
    obs.observe(backdrop, { attributes: true, attributeFilter: ['style', 'class'] });
  }
  // ===== END detail modal =====

  // Medanpedia Key panel logic
  (function medanKeyPanelLogic() {
    const keyInput = document.getElementById('medanKeyInput');
    const apiIdInput = document.getElementById('medanApiIdInput');
    const saveBtn = document.getElementById('medanKeySaveBtn');
    if (!keyInput || !saveBtn || !apiIdInput) return;

    async function showInfo(title, message) {
      await showConfirm(title, message, 'OK', '');
    }

    (async function loadKey() {
      try {
        const resp = await fetch('/admin/medanpedia-key', { method: 'GET', cache: 'no-store' });
        if (!resp.ok) return;
        const j = await resp.json().catch(()=>null);
        if (j) {
          if (typeof j.api_id !== 'undefined') apiIdInput.value = j.api_id || '';
          else if (typeof j.apiId !== 'undefined') apiIdInput.value = j.apiId || '';
          else apiIdInput.value = (j.api_id || j.apiId || '');

          if (j.api_key) keyInput.value = j.api_key;
          else if (j.key) keyInput.value = j.key;
          else keyInput.value = j.api_key_masked || '';
        }
      } catch (e) {
        // ignore
      }
    })();

    saveBtn.addEventListener('click', async function () {
      const api_id = String(apiIdInput.value || '').trim();
      const val = String(keyInput.value || '').trim();
      if (!api_id || !val) {
        const okDelete = (!api_id && !val) ? confirm('Kamu ingin menghapus kredensial yang tersimpan?') : false;
        if (!okDelete && (!api_id || !val)) {
          await showInfo('Gagal', 'API ID dan API Key harus diisi untuk menyimpan. Kosongkan kedua input untuk menghapus.');
          return;
        }
      }
      const confirmMsg = (api_id && val) ? 'Simpan Medanpedia API ID & Key?' : 'Kosongkan untuk menghapus API key yang tersimpan. Lanjutkan?';
      const ok = await showConfirm('Simpan API Key', confirmMsg, 'Simpan', 'Batal');
      if (!ok) return;
      saveBtn.disabled = true;
      const prevText = saveBtn.textContent;
      saveBtn.textContent = 'Menyimpan...';
      try {
        const resp = await fetch('/admin/medanpedia-key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_id: api_id, api_key: val }),
        });
        let body = null;
        try { body = await resp.json(); } catch (e) { body = null; }
        if (resp.ok) {
          await showInfo('Berhasil', (body && body.message) ? body.message : 'API key berhasil disimpan.');
        } else {
          const msg = (body && body.message) ? body.message : (resp.statusText || 'Gagal menyimpan API key.');
          await showInfo('Gagal', msg);
        }
      } catch (err) {
        await showInfo('Gagal', 'Tidak dapat menyimpan API key: ' + (err && err.message ? err.message : err));
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = prevText;
      }
    });

    document.addEventListener('keydown', (e) => {
      const k = e.key && e.key.toLowerCase && e.key.toLowerCase();
      if ((e.altKey || e.metaKey) && k === 'm') {
        e.preventDefault();
        keyInput.focus();
        keyInput.select && keyInput.select();
      }
    });
  })();

  // --- Medanpedia default profit UI (server-backed via /admin/medanpedia-profit) ---
  (function medanDefaultProfitUI() {
    const input = document.getElementById('medanDefaultProfitInput');
    const btn = document.getElementById('medanDefaultProfitSaveBtn');
    const note = document.getElementById('medanDefaultProfitNote');

    async function showInfo(title, message) {
      await showConfirm(title, message, 'OK', '');
    }

    async function loadFromServer() {
      try {
        const resp = await fetch('/admin/medanpedia-profit', { method: 'GET', cache: 'no-store' });
        if (!resp.ok) return '';
        const j = await resp.json().catch(()=>null);
        if (j && typeof j.profit_default !== 'undefined') {
          window.MEDAN_DEFAULT_PROFIT_RAW = String(j.profit_default || '').trim();
          return window.MEDAN_DEFAULT_PROFIT_RAW;
        }
      } catch (e) {}
      return '';
    }

    async function saveToServer(v) {
      try {
        const resp = await fetch('/admin/medanpedia-profit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profit_default: String(v || '') })
        });
        const j = await resp.json().catch(()=>null);
        if (!resp.ok || !j || !j.ok) {
          const msg = (j && (j.message || j.error)) || resp.statusText || 'Gagal menyimpan.';
          throw new Error(msg);
        }
        window.MEDAN_DEFAULT_PROFIT_RAW = String(j.profit_default || v || '').trim();
        return window.MEDAN_DEFAULT_PROFIT_RAW;
      } catch (err) { throw err; }
    }

    function applyDefaultToCards() {
      const def = window.MEDAN_DEFAULT_PROFIT_RAW || '10%';
      document.querySelectorAll('.svc-dash-card').forEach(card => {
        const pIn = card.querySelector('.svc-col-mid-profit input');
        if (pIn && (!pIn.value || pIn.value.trim() === '')) pIn.placeholder = def;
      });
    }

    (async function init() {
      const serverVal = await loadFromServer();
      if (input) input.value = serverVal || '';
      if (note) note.textContent = serverVal ? `Default profit: ${serverVal}` : '(Kosong => 10%)';
      applyDefaultToCards();
    })();

    if (!btn || !input) return;

    btn.addEventListener('click', async () => {
      const v = String(input.value || '').trim();
      const confirmMsg = v ? 'Simpan default profit ke server (medanpedia_key.json)?' : 'Kosongkan default profit di server (hapus)?';
      const ok = await showConfirm('Simpan Default Profit', confirmMsg, 'Simpan', 'Batal');
      if (!ok) return;

      btn.disabled = true;
      const prevText = btn.textContent;
      btn.textContent = 'Menyimpan...';
      try {
        const newVal = await saveToServer(v);
        note.textContent = newVal ? `Default profit: ${newVal}` : '(Kosong => 10%)';
        btn.textContent = 'Tersimpan';
        applyDefaultToCards();
        setTimeout(()=>{ btn.disabled = false; btn.textContent = prevText; }, 900);
      } catch (err) {
        const msg = err && err.message ? err.message : 'Gagal menyimpan default profit.';
        await showInfo('Gagal', msg);
        btn.disabled = false;
        btn.textContent = prevText;
      }
    });

    document.addEventListener('keydown', (e) => {
      const k = e.key && e.key.toLowerCase && e.key.toLowerCase();
      if ((e.altKey || e.metaKey) && k === 'm') {
        e.preventDefault();
        input && input.focus();
        input && input.select && input.select();
      }
    });
  })();

  // --- init: load main dashboard cards from saved sheet ---
  window.addEventListener('DOMContentLoaded', () => {
    loadMainDashboardServices();
    loadSavedFavorites();
  });

  // Optional: update layout on resize for cards already rendered (simple approach: reflow by re-rendering)
  // We will only reflow if width crosses the mobile breakpoint to avoid expensive rerenders.
  (function addResizeReflow() {
    let lastIsMobile = (window.innerWidth <= 720);
    window.addEventListener('resize', () => {
      const nowMobile = (window.innerWidth <= 720);
      if (nowMobile === lastIsMobile) return;
      lastIsMobile = nowMobile;
      // re-render cards: preserve a copy of current services and re-add
      // Simple approach: reload saved services (server-backed) which will re-render correctly
      // This avoids complicated DOM transform.
      setTimeout(() => { loadMainDashboardServices(); }, 160);
    });
  })();

  // ---------- Compare-services modal (Berita Bulanan) — redesigned per request ----------
  (function compareServicesModal() {
    const seenKeys = new Set();

    // inject styles once
    (function injectStyles() {
      if (document.getElementById('compareModalStyles')) return;
      const s = document.createElement('style');
      s.id = 'compareModalStyles';
      s.textContent = `
/* Modal exact visual similar to provided image */
@font-face{
  font-family: 'SFProCustom';
  /* Note: SF Pro is proprietary. We reference common names and fallback to system fonts.
     If you have SF Pro hosted or available, adjust src accordingly. */
  src: local('SF Pro Text'), local('SF Pro Display'), local('San Francisco'), local('Helvetica Neue'), local('Arial');
  font-weight: 600;
  font-style: normal;
}
#compareBackdrop { position: fixed; inset: 0; background: rgba(0,0,0,0.25); z-index: 5000; display: none; align-items: center; justify-content: center; padding: 18px; }
#compareModal { width: 680px; max-width: 96%; max-height: 88vh; border-radius: 18px; background: #f3f2f6; box-shadow: 0 18px 36px rgba(0,0,0,0.18); overflow: hidden; font-family: 'SFProCustom', 'SF Pro Text', 'SF Pro Display', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
#compareModalHeader { display:flex; flex-direction:column; align-items:center; gap:8px; padding:22px 20px 6px 20px; background: transparent; }
#compareModalHeader .iconify { font-size:28px; color:#7b4fbd; }
#compareModalHeader h2 { margin:0; font-size:20px; color:#6b2f78; font-weight:600; letter-spacing:0.2px; }
#compareModalBody { padding: 16px; overflow:auto; max-height: calc(88vh - 140px); display:flex; flex-direction:column; gap:14px; align-items:stretch; }
.compare-card { background: #fff; border-radius: 10px; padding: 14px; box-shadow: 0 6px 18px rgba(0,0,0,0.04); border: 1px solid rgba(61,35,80,0.04); }
.compare-pill { display:inline-block; padding:8px 14px; border-radius: 12px; background: linear-gradient(180deg,#8f58d0,#6f33a8); color:#fff; font-weight:700; font-size:13px; margin-bottom:10px; font-family: 'SFProCustom', 'SF Pro Text', -apple-system, BlinkMacSystemFont, Roboto, Arial; }
.compare-row { margin:6px 0; font-weight:600; color:#222; font-size:15px; font-family: 'SFProCustom', 'SF Pro Text', -apple-system, BlinkMacSystemFont, Roboto, Arial; }
.compare-sub { font-weight:600; color:#444; font-size:13px; margin-top:8px; white-space:pre-wrap; font-family: 'SFProCustom', 'SF Pro Text', -apple-system, BlinkMacSystemFont, Roboto, Arial; }
#compareModalFooter { display:flex; justify-content:center; gap:8px; padding:14px 18px; border-top:1px solid rgba(61,35,80,0.04); background: transparent; }
.button-selesai { background: linear-gradient(180deg,#7b4fbd,#6b36a8); color: #fff; border: none; padding:10px 18px; border-radius: 12px; font-weight:700; cursor:pointer; font-family: 'SFProCustom', 'SF Pro Text', -apple-system, BlinkMacSystemFont, Roboto, Arial; }
@media (max-width:720px){ #compareModal { width: 96%; } }
      `;
      document.head.appendChild(s);
    })();

    function ensureElements() {
      let backdrop = document.getElementById('compareBackdrop');
      if (backdrop) return backdrop;
      backdrop = document.createElement('div');
      backdrop.id = 'compareBackdrop';
      backdrop.setAttribute('aria-hidden','true');
      backdrop.style.display = 'none';

      const modal = document.createElement('div');
      modal.id = 'compareModal';

      // Header centered with Iconify icon and title
      const header = document.createElement('div');
      header.id = 'compareModalHeader';
      const iconSpan = document.createElement('span');
      iconSpan.className = 'iconify';
      // choose a newspaper-like icon; ensure Iconify script is included in page (expected)
      iconSpan.setAttribute('data-icon','mdi:newspaper-variant-outline');
      iconSpan.setAttribute('data-inline','false');
      const title = document.createElement('h2');
      title.textContent = 'Berita Bulanan';
      header.appendChild(iconSpan);
      header.appendChild(title);

      const body = document.createElement('div');
      body.id = 'compareModalBody';

      const footer = document.createElement('div');
      footer.id = 'compareModalFooter';
      const doneBtn = document.createElement('button');
      doneBtn.className = 'button-selesai';
      doneBtn.textContent = 'Selesai';
      doneBtn.addEventListener('click', () => { hideModal(); });
      footer.appendChild(doneBtn);

      modal.appendChild(header);
      modal.appendChild(body);
      modal.appendChild(footer);
      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);

      // close when clicking outside modal
      backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) hideModal(); });
      // ESC to close
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideModal(); });

      // trigger Iconify rendering if available
      if (window.Iconify && typeof window.Iconify.scan === 'function') {
        try { window.Iconify.scan(); } catch(e) {}
      } else if (window.iconify && typeof window.iconify.scan === 'function') {
        try { window.iconify.scan(); } catch(e) {}
      }

      return backdrop;
    }

    function hideModal() {
      const b = document.getElementById('compareBackdrop');
      if (!b) return;
      b.style.display = 'none';
      b.setAttribute('aria-hidden','true');
    }

    function openModal() {
      const b = ensureElements();
      b.style.display = 'flex';
      b.setAttribute('aria-hidden','false');
      const body = document.getElementById('compareModalBody');
      if (body) body.scrollTop = 0;
    }

    function makeInfoCard(text) {
      const c = document.createElement('div');
      c.className = 'compare-card';
      const pill = document.createElement('div');
      pill.className = 'compare-pill';
      const p = document.createElement('div');
      p.className = 'compare-sub';
      c.appendChild(p);
      return c;
    }

    function makeUpdateCard(item, kind) {
      const c = document.createElement('div');
      c.className = 'compare-card';
      const pill = document.createElement('div');
      pill.className = 'compare-pill';
      pill.textContent = 'Pembaruan';
      c.appendChild(pill);

      const idRow = document.createElement('div');
      idRow.className = 'compare-row';
      idRow.textContent = `ID Layanan: ${item.id || item.rowNumber || '-'}`;
      c.appendChild(idRow);

      const nameRow = document.createElement('div');
      nameRow.className = 'compare-row';
      nameRow.textContent = `Nama Layanan: ${item.name || item.title || '-'}`;
      c.appendChild(nameRow);

      const keterangan = document.createElement('div');
      keterangan.className = 'compare-sub';

      if (kind === 'price') {
        keterangan.textContent = `Keterangan: Harga berubah ${formatRupiah(item.local)} menjadi ${formatRupiah(item.api)}`;
      } else if (kind === 'min') {
        keterangan.textContent = `Keterangan: Minimum order berubah ${item.local} menjadi ${item.api}`;
      } else if (kind === 'max') {
        keterangan.textContent = `Keterangan: Maksimum order berubah ${item.local} menjadi ${item.api}`;
      } else if (kind === 'deactivated') {
        keterangan.textContent = `Keterangan: Layanan dihapus/dinonaktifkan di API.`;
      } else if (kind === 'status') {
        keterangan.textContent = `Keterangan: Perbedaan status — API: ${item.apiStatus || '-'}`;
      } else {
        keterangan.textContent = `Keterangan: Perubahan: ${JSON.stringify(item).slice(0,150)}`;
      }

      c.appendChild(keterangan);
      return c;
    }

    function populateAndOpen(data) {
      const b = ensureElements();
      const body = document.getElementById('compareModalBody');
      if (!body) return;
      body.innerHTML = '';

      // show summary/info card first
      if (data.summary) {
        const infoText = `Kami sedang memberi ringkasan pembaruan.\nTotal API: ${data.summary.apiTotal || 0}\nTotal Lokal (rawJson): ${data.summary.localTotal || 0}\nPerubahan: +${(data.summary.price_increase||0)} / -${(data.summary.price_decrease||0)} / min:${(data.summary.min_changed||0)} / max:${(data.summary.max_changed||0)} / hilang:${(data.summary.deactivated||0)}`;
        body.appendChild(makeInfoCard(infoText));
      } else {
        body.appendChild(makeInfoCard('Ditemukan pembaruan layanan.'));
      }

      // helper to push cards (avoid dupes)
      function pushIfNew(it, kind) {
        const key = `${kind}:${it.id||it.rowNumber||it.name||Math.random()}:${it.local||''}:${it.api||''}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        body.appendChild(makeUpdateCard(it, kind));
      }

      (data.price_increase || []).forEach(it => pushIfNew(it, 'price'));
      (data.price_decrease || []).forEach(it => pushIfNew(it, 'price'));
      (data.min_changed || []).forEach(it => pushIfNew(it, 'min'));
      (data.max_changed || []).forEach(it => pushIfNew(it, 'max'));
      (data.deactivated || []).forEach(it => pushIfNew(it, 'deactivated'));
      (data.others || []).forEach(it => pushIfNew(it, it.type === 'status_mismatch' ? 'status' : 'other'));

      const hasUpdates = ((data.price_increase && data.price_increase.length) || (data.price_decrease && data.price_decrease.length) || (data.min_changed && data.min_changed.length) || (data.max_changed && data.max_changed.length) || (data.deactivated && data.deactivated.length) || (data.others && data.others.length));
      if (hasUpdates) openModal();
    }

    async function fetchAndShow() {
      try {
        const resp = await fetch('/api/medanpedia/compare-services', { method:'GET', cache:'no-store' });
        if (!resp || !resp.ok) return;
        const j = await resp.json().catch(()=>null);
        if (!j || !j.status) return;
        populateAndOpen(j);
      } catch (e) {
        // ignore network errors silently
        console.warn('compare fetch failed', e && (e.message || e));
      }
    }

    // run on page load and when window gets focus (so on tab switch)
    window.addEventListener('DOMContentLoaded', () => { setTimeout(fetchAndShow, 700); });
    window.addEventListener('focus', () => { setTimeout(fetchAndShow, 400); });

  })();

  // ===== NEW: Search cards by ID (debounced) =====
  (function setupCardSearch() {
    const searchInput = document.getElementById('cardSearchInput');
    const clearBtn = document.getElementById('cardSearchClearBtn');
    const containerSelector = '#addedServices';
    if (!searchInput) return;

    // debounce helper
    let timer = null;
    const DEBOUNCE_MS = 300;

    function filterCardsById() {
      const q = String(searchInput.value || '').trim().toLowerCase();
      const container = document.querySelector(containerSelector);
      if (!container) return;
      const cards = Array.from(container.querySelectorAll('.svc-dash-card'));
      if (!q) {
        // show all
        cards.forEach(c => { c.style.display = ''; });
        // restore badge to total visible saved cards (or all cards)
        try { if (typeof refreshBadge === 'function') refreshBadge(cards.length); } catch(e){}
        return;
      }

      let visible = 0;
      cards.forEach(c => {
        const sid = String(c.dataset.svcId || '').toLowerCase();
        if (sid.includes(q)) {
          c.style.display = '';
          visible++;
        } else {
          c.style.display = 'none';
        }
      });
      try { if (typeof refreshBadge === 'function') refreshBadge(visible); } catch(e){}
    }

    searchInput.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(filterCardsById, DEBOUNCE_MS);
    });

    // clear button
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        searchInput.value = '';
        clearTimeout(timer);
        filterCardsById();
        searchInput.focus();
      });
    }

    // also filter after initial load (in case cards already present)
    window.addEventListener('DOMContentLoaded', () => {
      setTimeout(filterCardsById, 120);
    });
  })();

})();