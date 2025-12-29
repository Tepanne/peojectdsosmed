// nokosorder.js
// Export: function registerNokosOrder(app, deps)
module.exports = function registerNokosOrder(app, deps = {}) {
  const {
    requireAuth,
    checkSheetsReady,
    readAdaOtpKey,
    fetchFunc,
    ADA_BASE,
    getAllLayanan,
    getLayananByRowNumber,
    findLayananRowByIdAndService,
    updateLayananRowByRowNumber,
    appendLayananRow,
    appendOrderRow,
    findUserById,
    updateUserById,
    consoleLogger = console
  } = deps;

  if (!app) throw new Error('nokosorder: app (express) instance is required');

  const log = (...args) => { try { consoleLogger.log('[nokosorder]', ...args); } catch (e) { console.log('[nokosorder]', ...args); } };
  const warn = (...args) => { try { consoleLogger.warn('[nokosorder]', ...args); } catch (e) { console.warn('[nokosorder]', ...args); } };
  const error = (...args) => { try { consoleLogger.error('[nokosorder]', ...args); } catch (e) { console.error('[nokosorder]', ...args); } };

  // GET /api/services (user-facing) - same as previous behavior
  app.get('/api/services', requireAuth, async (req, res) => {
    try {
      if (typeof checkSheetsReady === 'function' && !checkSheetsReady()) {
        return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      }
      if (typeof getAllLayanan !== 'function') {
        return res.status(500).json({ ok: false, error: 'missing_dependency', message: 'getAllLayanan dependency tidak tersedia.' });
      }

      let layanan = await getAllLayanan();
      const adaKey = (typeof readAdaOtpKey === 'function') ? readAdaOtpKey() : '';

      // if no ADA key or fetch, return sheet data as-is
      if (!adaKey || !fetchFunc) {
        const services = layanan.map(s => ({
          rowNumber: s.rowNumber,
          service_id: s.service_id || '',
          id_country: s.id_country || '',
          country: s.country || '',
          name: s.name || '',
          price: s.price || 0,
          total: s.total || 0,
          stock: s.stock,
          available: !!s.available,
          icon: s.icon || ''
        }));
        return res.json({ ok: true, services });
      }

      // with ADA key, try update per-service (best-effort)
      for (const s of layanan) {
        try {
          if (!s.service_id) continue;
          const url = `${ADA_BASE.replace(/\[|\]*/g,'')}/services/${encodeURIComponent(s.service_id)}/countries?apikey=${encodeURIComponent(adaKey)}`;
          const adaRes = await fetchFunc(url, { method: 'GET' }).catch(e => ({ ok:false, error:e }));
          if (!adaRes || (adaRes.status && adaRes.status >= 400)) {
            warn(`ADA API failed for service ${s.service_id} (status ${adaRes && adaRes.status})`);
            continue;
          }
          const adaJson = await adaRes.json().catch(()=>null);
          if (!adaJson || !adaJson.data || !Array.isArray(adaJson.data.countries)) continue;

          const countries = adaJson.data.countries || [];
          const sCountryNormalized = String(s.country || '').trim().toLowerCase();
          let matched = null;
          if (sCountryNormalized) {
            matched = countries.find(c => {
              if (!c) return false;
              const cname = String(c.name || '').trim().toLowerCase();
              const cis = String(c.iso || '').trim().toLowerCase();
              return cname === sCountryNormalized || cis === sCountryNormalized || cname.includes(sCountryNormalized) || sCountryNormalized.includes(cname);
            });
          }
          if (!matched && countries.length) matched = countries[0];
          if (!matched) continue;

          const priceNum = Number(matched.price) || 0;
          const availableFlag = !!matched.available;
          const stockNum = (matched.stock === undefined || matched.stock === null) ? '' : Number(matched.stock);

          const raw = Array.isArray(s.rawRow) ? s.rawRow.slice(0,10) : new Array(10).fill('');
          while (raw.length < 10) raw.push('');
          const profitRaw = raw[5] || '0';
          const profitNum = Number(String(profitRaw).replace(/[^\d\-\.]/g,'')) || 0;
          const totalNum = Number(priceNum) + Number(profitNum);

          raw[4] = String(priceNum);
          raw[6] = String(totalNum);
          raw[7] = (stockNum === '' ? '' : String(stockNum));
          raw[9] = availableFlag ? 'true' : 'false';

          try {
            if (typeof updateLayananRowByRowNumber === 'function') {
              await updateLayananRowByRowNumber(s.rowNumber, raw);
            } else {
              warn('updateLayananRowByRowNumber dependency missing - skip updating sheet for', s.rowNumber);
            }
          } catch (errUpdate) {
            warn(`updateLayananRowByRowNumber failed for row ${s.rowNumber}:`, errUpdate && (errUpdate.message || errUpdate));
          }

        } catch (errInner) {
          warn('Error while fetching ADA for service', s.service_id, errInner && (errInner.message || errInner));
          continue;
        }
      }

      // refresh list
      layanan = await getAllLayanan();
      const services = layanan.map(s => ({
        rowNumber: s.rowNumber,
        service_id: s.service_id || '',
        id_country: s.id_country || '',
        country: s.country || '',
        name: s.name || '',
        price: s.price || 0,
        total: s.total || 0,
        stock: s.stock,
        available: !!s.available,
        icon: s.icon || ''
      }));

      return res.json({ ok: true, services });

    } catch (err) {
      error('/api/services error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
    }
  });

  // POST /api/order-nokos
  // Flow:
  //  - service_row required
  //  - must have ADA key (we need ADA to produce target)
  //  - call ADA: POST /orders?apikey=...&country=...&service_id=...
  //  - parse response -> get order id & number.value
  //  - deduct wallet, decrement stock, append order row (A..F): [userId, username, orderId, number_value, service_id, name]
  app.post('/api/order-nokos', requireAuth, async (req, res) => {
    try {
      if (typeof checkSheetsReady === 'function' && !checkSheetsReady()) {
        return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      }

      const userId = req.session && req.session.userId;
      if (!userId) return res.status(401).json({ ok: false, error: 'unauthenticated', message: 'Belum login.' });

      log('POST /api/order-nokos body:', req.body);

      const { service_row } = req.body || {};
      const serviceRowNum = (typeof service_row === 'number') ? service_row : (service_row ? Number(String(service_row).trim()) : NaN);

      if (!serviceRowNum || isNaN(serviceRowNum) || serviceRowNum <= 0) {
        return res.status(400).json({ ok: false, error: 'missing_params', message: 'Parameter service_row wajib dan harus nomor baris yang valid.' });
      }

      if (typeof getLayananByRowNumber !== 'function') {
        return res.status(500).json({ ok: false, error: 'missing_dependency', message: 'getLayananByRowNumber dependency tidak tersedia.' });
      }

      // fetch service from sheet
      let svc = await getLayananByRowNumber(Number(serviceRowNum));
      if (!svc) return res.status(404).json({ ok: false, error: 'service_not_found', message: 'Layanan tidak ditemukan.' });

      // ADA key required because we rely on ADA to return the target (number.value)
      const adaKey = (typeof readAdaOtpKey === 'function') ? readAdaOtpKey() : '';
      if (!adaKey) {
        return res.status(500).json({ ok: false, error: 'missing_ada_key', message: 'API key ADA belum diset. Tidak bisa membuat order karena target harus diambil dari provider.' });
      }
      if (!fetchFunc) {
        return res.status(500).json({ ok: false, error: 'fetch_unavailable', message: 'Fungsi fetch tidak tersedia pada server.' });
      }

      // Optional: refresh single service info via ADA (best-effort)
      if (svc.service_id) {
        try {
          const urlInfo = `${ADA_BASE.replace(/\[|\]*/g,'')}/services/${encodeURIComponent(svc.service_id)}/countries?apikey=${encodeURIComponent(adaKey)}`;
          const adaInfoRes = await fetchFunc(urlInfo, { method: 'GET' }).catch(e => ({ ok:false, error:e }));
          if (adaInfoRes && adaInfoRes.status && adaInfoRes.status < 400) {
            const adaInfoJson = await adaInfoRes.json().catch(()=>null);
            if (adaInfoJson && adaInfoJson.data && Array.isArray(adaInfoJson.data.countries)) {
              const countries = adaInfoJson.data.countries || [];
              const sCountryNormalized = String(svc.country || '').trim().toLowerCase();
              let matched = null;
              if (sCountryNormalized) {
                matched = countries.find(c => {
                  if (!c) return false;
                  const cname = String(c.name || '').trim().toLowerCase();
                  const cis = String(c.iso || '').trim().toLowerCase();
                  return cname === sCountryNormalized || cis === sCountryNormalized || cname.includes(sCountryNormalized) || sCountryNormalized.includes(cname);
                });
              }
              if (!matched && countries.length) matched = countries[0];
              if (matched) {
                const priceNum = Number(matched.price) || 0;
                const availableFlag = !!matched.available;
                const stockNum = (matched.stock === undefined || matched.stock === null) ? '' : Number(matched.stock);

                const raw = Array.isArray(svc.rawRow) ? svc.rawRow.slice(0,10) : new Array(10).fill('');
                while (raw.length < 10) raw.push('');
                const profitRaw = raw[5] || '0';
                const profitNum = Number(String(profitRaw).replace(/[^\d\-\.]/g,'')) || 0;
                const totalNum = Number(priceNum) + Number(profitNum);

                raw[4] = String(priceNum);
                raw[6] = String(totalNum);
                raw[7] = (stockNum === '' ? '' : String(stockNum));
                raw[9] = availableFlag ? 'true' : 'false';

                try {
                  if (typeof updateLayananRowByRowNumber === 'function') {
                    await updateLayananRowByRowNumber(svc.rowNumber, raw);
                  }
                } catch (errUpd) {
                  warn('Failed update single service row before ordering:', errUpd && errUpd.message);
                }
              }
            }
          }
        } catch (err) {
          warn('Error fetching ADA for single service before order:', err && (err.message || err));
        }
      }

      // re-fetch svc after refresh
      svc = await getLayananByRowNumber(Number(serviceRowNum));
      if (!svc) return res.status(404).json({ ok: false, error: 'service_not_found_after_refresh', message: 'Layanan tidak ditemukan setelah update.' });

      // check availability
      if (!svc.available) {
        return res.status(400).json({ ok:false, error:'not_available', message:'Layanan sedang tidak tersedia.' });
      }

      const price = Number(svc.price) || 0;

      // fetch user and check wallet
      if (typeof findUserById !== 'function') {
        return res.status(500).json({ ok: false, error: 'missing_dependency', message: 'findUserById dependency tidak tersedia.' });
      }
      const foundUser = await findUserById(userId);
      if (!foundUser) return res.status(404).json({ ok: false, error: 'user_not_found', message: 'Pengguna tidak ditemukan.' });
      const user = foundUser.user;
      let walletNum = Number(String(user.wallet || '0').replace(/[^\d\-\.]/g, '')) || 0;

      if (walletNum < price) {
        return res.status(400).json({ ok:false, error:'insufficient_balance', message:'Saldo tidak mencukupi.' });
      }

      // --- CALL ADA to create order (provider will return number/value we need) ---
      let adaJson = null;
      try {
        const adaUrl = `${ADA_BASE.replace(/\[|\]*/g,'')}/orders?apikey=${encodeURIComponent(adaKey)}&country=${encodeURIComponent(svc.id_country)}&service_id=${encodeURIComponent(svc.service_id)}`;
        // ADA example uses application/x-www-form-urlencoded with empty body
        const adaRes = await fetchFunc(adaUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams().toString()
        });

        const text = await adaRes.text().catch(()=>null);
        try {
          adaJson = text ? JSON.parse(text) : {};
        } catch (e) {
          adaJson = { raw: text };
        }

        if (!adaRes.ok) {
          const status = adaRes.status;
          const msg = (adaJson && adaJson.message) ? adaJson.message : `Provider ADA responded with status ${status}`;
          return res.status(status === 422 ? 400 : 502).json({ ok:false, message: msg, raw: adaJson });
        }

      } catch (errAda) {
        warn('ADA order call error', errAda && (errAda.message || errAda));
        return res.status(502).json({ ok:false, error:'ada_call_error', message:'Gagal memanggil provider ADA.' });
      }

      // parse ada response structure
      // expected: { success: true, data: { results: [ { success: true, message: 'Order created', order: { id: ..., number: { value: '...' }, expires_at: '...' } } ] } }
      const resultEntry = adaJson && adaJson.data && Array.isArray(adaJson.data.results) && adaJson.data.results[0] ? adaJson.data.results[0] : null;
      if (!resultEntry || !resultEntry.success) {
        return res.status(400).json({ ok:false, error:'ada_rejected', message: adaJson && adaJson.message ? adaJson.message : (resultEntry && resultEntry.message) || 'Provider ADA gagal membuat order', raw: adaJson });
      }

      const orderObj = resultEntry.order || resultEntry;
      const adaOrderId = (orderObj && (orderObj.id || orderObj.order_id)) ? String(orderObj.id || orderObj.order_id) : '';
      const phone = (orderObj && orderObj.number && (orderObj.number.value || orderObj.number.formatted)) || orderObj.phone || '';
      const expiresAt = (orderObj && orderObj.expires_at) || '';

      if (!adaOrderId) {
        // ADA returned success but no order id? treat as error
        warn('ADA returned success but no order id', adaJson);
        return res.status(502).json({ ok:false, error:'ada_no_order_id', message:'Provider ADA tidak mengembalikan order id.', raw: adaJson });
      }
      if (!phone) {
        // ADA returned order id but no number; maybe provider returns later — reject for now
        warn('ADA returned order id but no phone/value', adaJson);
        return res.status(502).json({ ok:false, error:'ada_no_phone', message:'Provider ADA tidak mengembalikan nomor/target (number.value).', raw: adaJson });
      }

      // ADA success -> proceed: deduct wallet, update stock, append order
      const newWallet = walletNum - price;
      if (typeof updateUserById === 'function') {
        try {
          await updateUserById(userId, { wallet: String(newWallet) });
        } catch (err) {
          error('Failed updateUserById while deducting wallet:', err && (err.message || err));
          // continue anyway
        }
      } else {
        warn('updateUserById dependency missing - wallet not updated in sheet');
      }

      // decrement stock if numeric
      if (svc.stock !== '' && !isNaN(svc.stock)) {
        const newStock = Number(svc.stock) - 1;
        const rowVals = Array.isArray(svc.rawRow) ? svc.rawRow.slice(0,10) : new Array(10).fill('');
        while (rowVals.length < 10) rowVals.push('');
        rowVals[7] = String(newStock); // kolom H
        try {
          if (typeof updateLayananRowByRowNumber === 'function') {
            await updateLayananRowByRowNumber(svc.rowNumber, rowVals);
          }
        } catch (errUp) {
          warn('Failed to decrement stock after order:', errUp && (errUp.message || errUp));
        }
      }

      // append order ke sheet orders: mapping A..F => id pengguna, username, id (order id), number_value, service_id, name
      try {
        if (typeof appendOrderRow === 'function') {
          await appendOrderRow([ String(userId || ''), String(user.username || ''), String(adaOrderId), String(phone || ''), String(svc.service_id || ''), String(svc.name || '') ]);
        } else {
          warn('appendOrderRow dependency missing - order not logged to sheet');
        }
      } catch (errAppend) {
        warn('appendOrderRow failed (non-fatal):', errAppend && (errAppend.message || errAppend));
      }

      // return success to client including ADA order id and phone
      return res.json({
        ok: true,
        message: resultEntry.message || 'Pesanan berhasil dibuat.',
        order_id: adaOrderId,
        phone,
        expires_at: expiresAt,
        raw: adaJson
      });

    } catch (err) {
      error('/api/order-nokos error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
    }
  });

  log('nokosorder routes registered (/api/services, /api/order-nokos)');
};