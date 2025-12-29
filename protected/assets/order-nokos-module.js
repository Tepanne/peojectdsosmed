// order-nokos.app.js
// App code (UI rendering, fetch services, order flow).
// Depends on window.Nokos (order-nokos.core.js). Load core first.

(function () {
  'use strict';

  if (!window.Nokos) {
    console.error('Nokos core missing. Please include order-nokos.core.js first.');
    return;
  }
  const { showLoading, hideLoading, showNotify, hideNotify, showResult, fetchWithTimeout } = window.Nokos;

  // DOM refs
  const serviceGrid = document.getElementById('serviceGrid');
  const countryModal = document.getElementById('countryModal');
  const countryModalTitle = document.getElementById('countryModalTitle');
  const countryList = document.getElementById('countryList');

  // small helpers
  function formatRupiah(n) {
    const v = Number(n) || 0;
    return 'Rp ' + v.toLocaleString('id-ID');
  }

  /* ---------- Wallet helpers (NEW) ---------- */
  // Parse teks "Rp 12.345" -> Number 12345
  function parseRpToNumber(txt) {
    if (!txt) return 0;
    try {
      const num = String(txt).replace(/[^\d-]/g, '') || '0';
      return Number(num) || 0;
    } catch (e) { return 0; }
  }

  // Best-effort current wallet shown to user (DOM element #ddSaldo)
  function getWalletFromUI() {
    const el = document.getElementById('ddSaldo');
    if (!el) return 0;
    return parseRpToNumber(el.textContent || el.innerText || '');
  }

  // Try read wallet from server /api/me (returns Number or null)
  async function getWalletFromServer(timeout = 5000) {
    try {
      const r = await fetchWithTimeout('/api/me', { credentials: 'same-origin' }, timeout);
      if (!r || !r.ok) return null;
      const j = await r.json().catch(() => null);
      if (!j) return null;
      if (typeof j.wallet !== 'undefined') return Number(j.wallet) || 0;
      if (typeof j.balance !== 'undefined') return Number(j.balance) || 0;
      if (j.user && typeof j.user.wallet !== 'undefined') return Number(j.user.wallet) || 0;
      return null;
    } catch (e) {
      return null;
    }
  }

  const FALLBACK_SERVICES = [
    { rowNumber: 2, service_id: '1213', name: 'WhatsApp', country: 'Indonesia', price: 4330, total: 4330, stock: 30, available: true, icon: '', id_country: '145525' },
    { rowNumber: 3, service_id: '1214', name: 'WhatsApp', country: 'Malaysia', price: 4330, total: 4330, stock: 12, available: true, icon: '', id_country: '145526' }
  ];

  function createImg(src) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = src || '';
    img.onerror = function () { this.src = ''; };
    return img;
  }

  function groupServices(list) {
    const groups = {};
    list.forEach(s => {
      const key = s.service_id || (s.name || '').toLowerCase();
      if (!groups[key]) groups[key] = { service_id: s.service_id || key, name: s.name || key, icon: s.icon || '', items: [] };
      groups[key].items.push(s);
    });
    return groups;
  }

  function renderServiceList(list) {
    if (!serviceGrid) return;
    serviceGrid.innerHTML = '';
    const groups = groupServices(list);
    const keys = Object.keys(groups);
    if (!keys.length) {
      serviceGrid.innerHTML = 'Belum ada layanan tersedia.';
      return;
    }

    keys.forEach(k => {
      const g = groups[k];
      const totals = g.items.map(x => Number(x.total || x.price || 0));
      const minPrice = Math.min.apply(null, totals);
      const countriesCount = g.items.length;
      const anyAvailable = g.items.some(x => x.available && (x.stock === '' || Number(x.stock) > 0));

      const item = document.createElement('div');
      item.className = 'service-item';
      item.setAttribute('role', 'button');
      item.tabIndex = 0;
      item.style.cursor = 'pointer';

      const meta = document.createElement('div');
      meta.className = 'service-meta';

      const thumb = document.createElement('div');
      thumb.className = 'service-thumb';
      const img = createImg(g.icon || '');
      thumb.appendChild(img);

      const textWrap = document.createElement('div');
      textWrap.style.display = 'flex';
      textWrap.style.flexDirection = 'column';

      const nameEl = document.createElement('div');
      nameEl.className = 'service-name';
      nameEl.textContent = g.name || '-';

      const subEl = document.createElement('div');
      subEl.className = 'service-country';
      subEl.textContent = `${countriesCount} negara • Mulai ${formatRupiah(minPrice)}`;
      if (!anyAvailable) subEl.textContent += ' • Semua tidak tersedia';

      textWrap.appendChild(nameEl);
      textWrap.appendChild(subEl);

      meta.appendChild(thumb);
      meta.appendChild(textWrap);

      const bottom = document.createElement('div');
      bottom.style.display = 'flex';
      bottom.style.justifyContent = 'space-between';
      bottom.style.alignItems = 'center';
      bottom.style.marginTop = '6px';

      const priceEl = document.createElement('div');
      priceEl.className = 'service-price';
      priceEl.textContent = formatRupiah(minPrice);

      const actions = document.createElement('div');
      actions.className = 'order-row';

      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.style.padding = '8px 10px';
      btn.style.borderRadius = '8px';
      btn.style.fontWeight = '700';
      btn.textContent = 'Lihat Negara';
      btn.style.background = anyAvailable ? 'var(--primary)' : '#ddd';
      btn.style.color = anyAvailable ? '#fff' : '#888';
      if (!anyAvailable) btn.disabled = true;

      function openGroup(e) {
        if (e && e.stopPropagation) e.stopPropagation();
        showCountryModal(g);
      }

      btn.addEventListener('click', openGroup);
      item.addEventListener('click', openGroup);
      item.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openGroup();
        }
      });

      actions.appendChild(btn);
      bottom.appendChild(priceEl);
      bottom.appendChild(actions);
      item.appendChild(meta);
      item.appendChild(bottom);
      serviceGrid.appendChild(item);
    });
  }

  /* ---------- Country modal ---------- */
  function showCountryModal(group) {
    if (!countryModal) {
      // fallback: alert show group data
      alert(JSON.stringify(group, null, 2));
      return;
    }
    countryModalTitle.textContent = `${group.name} — Pilih Negara (${group.items.length})`;
    countryList.innerHTML = '';

    const sorted = group.items.slice().sort((a, b) => {
      const aa = (a.available && (a.stock === '' || Number(a.stock) > 0)) ? 0 : 1;
      const bb = (b.available && (b.stock === '' || Number(b.stock) > 0)) ? 0 : 1;
      if (aa !== bb) return aa - bb;
      return String(a.country || '').localeCompare(String(b.country || ''));
    });

    sorted.forEach(s => {
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.gap = '12px';
      row.style.padding = '8px';
      row.style.borderRadius = '8px';
      row.style.marginBottom = '8px';
      row.style.background = '#fafafa';
      row.style.border = '1px solid #f0f0f3';

      const left = document.createElement('div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '10px';

      const thumb = document.createElement('div');
      thumb.className = 'service-thumb';
      const img = createImg(s.icon || '');
      img.style.width = '44px';
      img.style.height = '44px';
      thumb.appendChild(img);

      const info = document.createElement('div');
      info.style.display = 'flex';
      info.style.flexDirection = 'column';

      const cn = document.createElement('div');
      cn.style.fontWeight = '700';
      cn.textContent = s.country || '-';

      const meta = document.createElement('div');
      meta.style.fontSize = '13px';
      meta.style.color = '#666';
      meta.textContent = `Harga: ${formatRupiah(s.total)} • Stok: ${s.stock === '' ? '–' : s.stock} ${s.available ? '' : '• Tidak tersedia'}`;

      info.appendChild(cn);
      info.appendChild(meta);

      left.appendChild(thumb);
      left.appendChild(info);

      const right = document.createElement('div');
      right.style.display = 'flex';
      right.style.flexDirection = 'column';
      right.style.alignItems = 'flex-end';
      right.style.gap = '6px';

      const priceEl = document.createElement('div');
      priceEl.className = 'service-price';
      priceEl.style.padding = '6px 8px';
      priceEl.textContent = formatRupiah(s.total);

      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.style.padding = '6px 10px';
      btn.style.borderRadius = '8px';
      btn.style.fontWeight = '700';
      btn.textContent = (s.available && (s.stock === '' || Number(s.stock) > 0)) ? 'Order' : 'Tidak tersedia';

      if (s.available && (s.stock === '' || Number(s.stock) > 0)) {
        btn.style.background = 'var(--primary)';
        btn.style.color = '#fff';
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          // disable button while processing
          btn.disabled = true;
          btn.setAttribute('data-was-disabled', '1');
          orderNokosInteractive({
            rowNumber: s.rowNumber,
            service_id: s.service_id,
            name: s.name,
            countryName: s.country,
            price: s.total,
            total: s.total,
            stock: s.stock,
            available: s.available,
            id_country: s.id_country
          }).finally(() => {
            btn.disabled = false;
            btn.removeAttribute('data-was-disabled');
          });
        });
      } else {
        btn.disabled = true;
        btn.style.background = '#ddd';
        btn.style.color = '#888';
        btn.style.cursor = 'not-allowed';
      }

      right.appendChild(priceEl);
      right.appendChild(btn);

      row.appendChild(left);
      row.appendChild(right);

      countryList.appendChild(row);
    });

    countryModal.classList.add('active');
    countryModal.setAttribute('aria-hidden', 'false');
  }

  function closeCountryModal() {
    if (!countryModal) return;
    countryModal.classList.remove('active');
    countryModal.setAttribute('aria-hidden', 'true');
  }
  window.closeCountryModal = closeCountryModal;

  /* ---------- utils untuk merge virtusim sheet ---------- */
  function normalizeName(s) {
    if (!s) return '';
    return String(s).toLowerCase().trim().replace(/\s+/g, ' ').replace(/[^a-z0-9\u00C0-\u024F\s]/g, '');
  }
  function namesMatch(a, b) {
    if (!a || !b) return false;
    const na = normalizeName(a);
    const nb = normalizeName(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const wa = na.split(' ').filter(Boolean);
    const wb = nb.split(' ').filter(Boolean);
    const common = wa.filter(x => wb.includes(x));
    if (common.length >= 1 && (common.length >= Math.min(2, Math.min(wa.length, wb.length)))) return true;
    if (na.length >= 4 && nb.includes(na)) return true;
    if (nb.length >= 4 && na.includes(nb)) return true;
    return false;
  }

  /* ---------- fetch services ---------- */
  async function fetchServices() {
    // Fetch Ada services (primary source)
    let adaList = null;
    try {
      const r = await fetchWithTimeout('/api/services', { credentials: 'same-origin' }, 15000);
      if (!r.ok) throw new Error('fetch_services_failed:' + r.status);
      const j = await r.json();
      if (!j || !j.ok || !Array.isArray(j.services)) throw new Error('invalid_services_payload');
      adaList = j.services.map(s => ({
        rowNumber: s.rowNumber,
        service_id: String(s.service_id || ''),
        name: s.name || '',
        country: s.country || '',
        price: Number(s.total) || Number(s.price) || 0,
        total: Number(s.total) || Number(s.price) || 0,
        stock: (typeof s.stock !== 'undefined') ? s.stock : '',
        available: !!s.available,
        icon: s.icon || '',
        id_country: String(s.id_country || s.country || '')
      }));
    } catch (err) {
      console.warn('fetchServices failed, fallback to FALLBACK_SERVICES', err);
      adaList = FALLBACK_SERVICES.slice();
    }

    // Try fetch virtusim sheet and map to same item shape
    let virtList = [];
    try {
      const resp = await fetchWithTimeout('/api/virtusim/services-sheet', { credentials: 'same-origin' }, 12000);
      if (resp && resp.ok) {
        const data = await resp.json().catch(() => null);
        // expected { ok:true, data: [...] } or array
        let arr = [];
        if (data && data.ok && Array.isArray(data.data)) arr = data.data;
        else if (Array.isArray(data)) arr = data;
        else arr = [];
        virtList = arr.map((v, idx) => {
          // v expected shape: { rowIndex, service_id, name, country, price, profit, logo, rawRow }
          const priceVal = (v && (v.price || v.harga || v.rate)) ? Number(v.price || v.harga || v.rate) : 0;
          return {
            // use a synthetic rowNumber prefix so it won't collide with ada sheet rows
            rowNumber: (v && (v.rowIndex)) ? ('virt-' + v.rowIndex) : ('virt-' + (idx + 1)),
            service_id: String((v && (v.service_id || v.id)) || '').trim(), // might be empty
            name: (v && (v.name || v.service || '')) || '',
            country: (v && (v.country || v.country_name || '')) || '',
            price: priceVal,
            total: priceVal,
            stock: '',
            available: true,
            icon: (v && (v.logo || '')) || '',
            id_country: String((v && v.country) || '')
          };
        });
      }
    } catch (e) {
      console.warn('failed to fetch virtusim services-sheet', e && e.message);
      virtList = [];
    }

    // Merge virtList into adaList where names match (so they appear under same service_id group)
    // We'll clone adaList to avoid mutating fallback consts
    const merged = adaList.slice();

    // For matching we prefer to attach virt entry as a new country item under the ada service's service_id.
    virtList.forEach(v => {
      // try find ada service with matching name
      let matchedIndex = -1;
      if (v.name) {
        matchedIndex = merged.findIndex(a => namesMatch(a.name, v.name));
      }
      if (matchedIndex !== -1) {
        // attach as another country item but keep ada service_id so grouping works visually
        const base = merged[matchedIndex];
        const newItem = {
          rowNumber: v.rowNumber,
          service_id: base.service_id || base.name || v.service_id || ('virt-' + Math.random().toString(36).slice(2,8)),
          name: base.name || v.name,
          country: v.country || '',
          price: v.price || v.total || 0,
          total: v.price || v.total || 0,
          stock: v.stock || '',
          available: !!v.available,
          icon: base.icon || v.icon || '',
          id_country: v.id_country || v.country || ''
        };
        merged.push(newItem);
      } else {
        // no match -> push as its own top-level entry
        const newSelf = {
          rowNumber: v.rowNumber,
          service_id: v.service_id || ('virt-' + Math.random().toString(36).slice(2,8)),
          name: v.name || v.service_id || 'Layanan Virtusim',
          country: v.country || '',
          price: v.price || v.total || 0,
          total: v.price || v.total || 0,
          stock: v.stock || '',
          available: !!v.available,
          icon: v.icon || '',
          id_country: v.id_country || v.country || ''
        };
        merged.push(newSelf);
      }
    });

    // Ensure some minimal normalization (numbers etc.)
    return merged.map(s => {
      return {
        rowNumber: s.rowNumber,
        service_id: String(s.service_id || ''),
        name: s.name || '',
        country: s.country || '',
        price: Number(s.total) || Number(s.price) || 0,
        total: Number(s.total) || Number(s.price) || 0,
        stock: (typeof s.stock !== 'undefined') ? s.stock : '',
        available: !!s.available,
        icon: s.icon || '',
        id_country: String(s.id_country || s.country || '')
      };
    });
  }

  async function renderServices() {
    if (!serviceGrid) return;
    serviceGrid.innerHTML = 'Memuat layanan... Mohon tunggu';
    const list = await fetchServices();
    renderServiceList(list);
  }

  /* ---------- ORDER FLOW (robust cleanup + timeout) ---------- */
  async function orderNokosInteractive(service) {
    if (!service) {
      showResult('error', 'Pesanan gagal', 'Data layanan tidak lengkap.');
      return;
    }

    // Detect Virtusim entries (we prefix rowNumber with 'virt-')
    const svcRowNumberStr = String(service.rowNumber || '');
    const isVirtusim = svcRowNumberStr.startsWith('virt-');

    // If not virtusim, validate ADA fields (existing behavior)
    const idCountry = String(service.id_country || '').trim();
    const svcId = String(service.service_id || '').trim();
    if (!isVirtusim) {
      if (!idCountry || !/^\d+$/.test(idCountry)) {
        showResult('error', 'Pesanan gagal', 'id_country layanan tidak valid. Hubungi admin.');
        return;
      }
      if (!svcId || !/^\d+$/.test(svcId)) {
        showResult('error', 'Pesanan gagal', 'service_id layanan tidak valid. Hubungi admin.');
        return;
      }
    }

    // Buttons disabling strategy: if entrance element exists, disable to prevent double click
    const activeEl = document.activeElement;
    let wasBtn = false;
    if (activeEl && activeEl.tagName === 'BUTTON') {
      wasBtn = true;
      activeEl.disabled = true;
    }

    // === WALLET CHECK (NEW) ===
    try {
      const priceRequired = Number(service.total || service.price || 0);
      // Quick UI check
      const uiWallet = getWalletFromUI();
      if (uiWallet > 0 && uiWallet < priceRequired) {
        // try confirm with server to avoid false-negative (slow)
        const srv = await getWalletFromServer().catch(() => null);
        const actual = (srv !== null) ? srv : uiWallet;
        if (actual < priceRequired) {
          showResult('error', 'Saldo tidak cukup', `Saldo Anda ${formatRupiah(actual)} — diperlukan ${formatRupiah(priceRequired)}. Silakan isi saldo.`, { showClose: true });
          if (wasBtn && activeEl) activeEl.disabled = false;
          return;
        }
      } else if (uiWallet === 0) {
        // no UI info -> fallback try server
        const srv = await getWalletFromServer().catch(() => null);
        if (srv !== null && srv < priceRequired) {
          showResult('error', 'Saldo tidak cukup', `Saldo Anda ${formatRupiah(srv)} — diperlukan ${formatRupiah(priceRequired)}. Silakan isi saldo.`, { showClose: true });
          if (wasBtn && activeEl) activeEl.disabled = false;
          return;
        }
        // if srv === null -> can't confirm, continue and let server enforce
      }
    } catch (e) {
      // if wallet check fails (network), we continue and let server enforce; but don't block the UI silently
      console.warn('wallet check error (continuing):', e);
    }
    // === END WALLET CHECK ===

    // Always ensure cleanup in finally
    try {
      showNotify('loading', `Memesan ${service.name} — ${service.countryName || service.country || ''}... Menghubungi server...`);
      showLoading(`Memesan ${service.name} — ${service.countryName || service.country || ''}...`);

      // Virtusim branch
      if (isVirtusim) {
        // try to extract numeric rowIndex from "virt-<n>"
        let rowIndex = null;
        try {
          const parts = svcRowNumberStr.split('-');
          if (parts.length >= 2) rowIndex = Number(parts[1]);
          if (isNaN(rowIndex)) rowIndex = null;
        } catch (e) { rowIndex = null; }

        // If rowIndex couldn't be parsed, fallback to sending serviceId if available
        const virtPayload = {};
        if (rowIndex) virtPayload.rowIndex = rowIndex;
        else if (svcId) virtPayload.serviceId = svcId;
        else {
          showResult('error', 'Pesanan gagal', 'Tidak dapat menentukan identitas layanan Virtusim (rowIndex/serviceId hilang).');
          return;
        }

        // call our Virtusim order endpoint
        let res;
        try {
          res = await fetchWithTimeout('/api/virtusim/order', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(virtPayload)
          }, 20000);
        } catch (err) {
          if (err && err.code === 'ETIMEOUT') {
            showResult('error', 'Pesanan gagal', 'Permintaan ke server timeout. Silakan coba lagi.', { showClose: true });
            return;
          }
          console.error('virtusim order error:', err);
          showResult('error', 'Pesanan gagal', (err && err.message) ? err.message : 'Terjadi kesalahan jaringan saat memesan Virtusim.', { showClose: true });
          return;
        }

        let j = null;
        try {
          j = await res.json().catch(() => ({}));
        } catch (e) {
          j = {};
        }

        if (!res.ok) {
          // try to present provider reason if available
          let errMsg = `Gagal memesan (status ${res.status})`;
          try {
            if (j && (j.message || j.error)) errMsg = j.message || j.error;
            else if (j && j.provider) {
              const p = j.provider;
              if (p && (p.msg || (p.data && p.data.msg))) errMsg = p.msg || (p.data && p.data.msg);
            }
          } catch (ex) { /* ignore */ }
          showResult('error', 'Pesanan gagal', String(errMsg || 'Gagal memesan'), { showClose: true });
          return;
        }

        // j.ok === true (server handled append). But we must check provider.status to decide UI
        const provider = (j && j.provider) ? j.provider : null;

        // If provider present, use its status to display modal
        if (provider && (provider.status === true || provider.status === 'true')) {
          // Success according to Virtusim
          // get order id to optionally redirect
          const pdata = provider.data || null;
          const providerOrderId = pdata && (pdata.id || pdata.order_id) ? (pdata.id || pdata.order_id) : (j.order_id || '');
          const redirectBase = '/otp-nokos';
          let target = redirectBase;
          if (providerOrderId) target += (target.includes('?') ? '&' : '?') + 'order=' + encodeURIComponent(String(providerOrderId));

          // update wallet if server returned me
          if (j.me && typeof j.me.wallet !== 'undefined') {
            const ddSaldo = document.getElementById('ddSaldo');
            if (ddSaldo) ddSaldo.textContent = 'Rp ' + (Number(j.me.wallet) || 0).toLocaleString('id-ID');
          }

          closeCountryModal();
          showResult('success', 'Pesanan Anda berhasil', 'Pesanan berhasil dibuat. Anda akan dialihkan...', { redirect: target, redirectDelay: 5000 });
          setTimeout(renderServices, 900);
          return;
        }

        // If provider exists but status === false -> show provider reason (from provider or fallback)
        if (provider && (provider.status === false || provider.status === 'false')) {
          let reason = '';
          if (typeof provider.msg === 'string' && provider.msg.trim()) reason = provider.msg.trim();
          else if (provider.data && typeof provider.data.msg === 'string' && provider.data.msg.trim()) reason = provider.data.msg.trim();
          else if (j && typeof j.message === 'string' && j.message.trim()) reason = j.message.trim();
          else if (j && typeof j.error === 'string' && j.error.trim()) reason = j.error.trim();

          // special case mapping (if provider returned "Insufficient balance", we may want to show "stock sedang habis")
          const low = String(reason || '').toLowerCase();
          if (low.includes('insufficient balance') || (low.includes('insufficient') && low.includes('balance'))) {
            reason = 'Stock sedang habis';
          }
          reason = reason || 'Pesanan gagal — periksa admin';

          closeCountryModal();
          showResult('error', 'Pesanan gagal', reason, { showClose: true });
          setTimeout(renderServices, 900);
          return;
        }

        // If provider missing or ambiguous, fall back to server-level success or message
        if (j && j.ok) {
          // server considered it ok (wrote to sheet). But provider info missing — show neutral success
          closeCountryModal();
          showResult('success', 'Pesanan diproses', 'Pesanan dikirim ke provider. Cek riwayat untuk detail.', { showClose: true, autoHideMs: 5000 });
          setTimeout(renderServices, 900);
          return;
        }

        // fallback generic failure
        closeCountryModal();
        showResult('error', 'Pesanan gagal', (j && j.message) ? j.message : 'Pesanan gagal — periksa admin', { showClose: true });
        setTimeout(renderServices, 900);
        return;
      }

      // === ADA flow (existing) ===
      const payload = { country: Number(idCountry), service_id: Number(svcId), service_row: service.rowNumber || null };
      const deduction = Number(service.total || service.price || 0);

      // Use fetchWithTimeout with 20s
      const res = await fetchWithTimeout('/api/order-nokos', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, 20000);

      if (!res.ok) {
        // try parse message
        let text = await res.text().catch(() => null);
        try { text = text ? JSON.parse(text) : text; } catch (e) { /* ignore parse */ }
        const errMsg = (text && text.message) ? text.message : `Gagal memesan (status ${res.status})`;
        showResult('error', 'Pesanan gagal', errMsg, { showClose: true });
        return;
      }

      const j = await res.json().catch(() => ({}));
      if (j && j.ok) {
        // update UI saldo if provided
        let serverBalance = null;
        if (typeof j.wallet !== 'undefined' && j.wallet !== null) serverBalance = Number(j.wallet);
        else if (typeof j.new_wallet !== 'undefined' && j.new_wallet !== null) serverBalance = Number(j.new_wallet);
        else if (typeof j.balance !== 'undefined' && j.balance !== null) serverBalance = Number(j.balance);
        else if (j.user && typeof j.user.wallet !== 'undefined' && j.user.wallet !== null) serverBalance = Number(j.user.wallet);

        if (!isNaN(serverBalance) && serverBalance !== null) {
          const ddSaldo = document.getElementById('ddSaldo');
          if (ddSaldo) ddSaldo.textContent = 'Rp ' + Number(serverBalance).toLocaleString('id-ID');
        } else {
          // best-effort local deduction, then refresh
          try {
            const ddSaldo = document.getElementById('ddSaldo');
            if (ddSaldo) {
              const cur = String(ddSaldo.textContent || '0').replace(/[^\d-]/g, '') || '0';
              const next = Math.max(0, Number(cur) - deduction);
              ddSaldo.textContent = 'Rp ' + Number(next).toLocaleString('id-ID');
            }
            // background refresh (no blocking)
            fetch('/api/me', { credentials: 'same-origin' })
              .then(r => r.ok ? r.json() : null)
              .then(me => {
                if (me && typeof me.wallet !== 'undefined') {
                  const ddSaldo = document.getElementById('ddSaldo');
                  if (ddSaldo) ddSaldo.textContent = 'Rp ' + (Number(me.wallet) || 0).toLocaleString('id-ID');
                }
              }).catch(() => { /* ignore */ });
          } catch (e) { /* ignore */ }
        }

        // success -> redirect to otp page with visible countdown
        const orderId = j.order_id || (j.ada && j.ada.data && j.ada.data.orders && j.ada.data.orders[0] && j.ada.data.orders[0].id) || '';
        const redirectBase = '/otp-nokos';
        let target = redirectBase;
        if (orderId) target += (target.includes('?') ? '&' : '?') + 'order=' + encodeURIComponent(String(orderId));

        closeCountryModal();
        showResult('success', 'Pesanan Anda berhasil', 'Anda akan dialihkan ke layanan OTP...', { redirect: target, redirectDelay: 5000 });
        // re-render services shortly
        setTimeout(renderServices, 900);
      } else {
        const err = (j && (j.message || j.error)) ? (j.message || j.error) : 'Pesanan gagal.';
        showResult('error', 'Pesanan gagal', String(err || 'Terjadi kesalahan.'), { showClose: true });
      }
    } catch (err) {
      // treat timeout specially
      if (err && err.code === 'ETIMEOUT') {
        showResult('error', 'Pesanan gagal', 'Permintaan ke server timeout. Silakan coba lagi.', { showClose: true });
      } else {
        console.error('order flow error', err);
        showResult('error', 'Pesanan gagal', (err && err.message) ? err.message : 'Terjadi kesalahan jaringan.', { showClose: true });
      }
    } finally {
      // ALWAYS cleanup UI state
      hideLoading();
      hideNotify();
      if (activeEl && activeEl.tagName === 'BUTTON') activeEl.disabled = false;
    }
  }

  // Expose order function for back-compat
  window.orderNokos = function (serviceId, country, price) {
    (async () => {
      const list = await fetchServices();
      const svc = list.find(s => s.service_id === serviceId) || list[0];
      orderNokosInteractive(svc);
    })();
  };

  /* ---------- startup ---------- */
  window.addEventListener('load', () => {
    setTimeout(() => {
      // UI ready quick tidy
      const sidebar = document.getElementById('sidebar');
      if (sidebar) sidebar.classList.remove('active');
    }, 200);
    renderServices();
  });

})();