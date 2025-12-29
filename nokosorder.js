// nokosorder.js
// Register routes: /api/services (read-only from Sheets), /api/order-nokos (single-service refresh + order)
// Usage: registerNokosOrder(app, deps)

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

  //
  // Helper: create ADA order using form-urlencoded body and query params (matches curl example)
  //
  async function createAdaOrderFetch({ adaBase = ADA_BASE, adaKey, serviceId, country, phone, timeoutMs = 15000, maxRetries = 1 }) {
    if (!adaKey) throw new Error('missing_ada_key');
    if (!fetchFunc) throw new Error('fetch_not_available');

    const base = (adaBase || 'https://adaotp.com/api/v1').replace(/\/$/, '');
    const url = `${base}/orders?apikey=${encodeURIComponent(adaKey)}&country=${encodeURIComponent(String(country||''))}&service_id=${encodeURIComponent(String(serviceId||''))}`;

    const form = new URLSearchParams();
    if (phone) form.set('phone', String(phone));

    let attempt = 0;
    let lastErr = null;

    while (attempt <= maxRetries) {
      attempt++;
      // AbortController may not be available in older node-fetch versions; try/catch defensively
      let controller;
      let idTimeout;
      try {
        controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        if (controller) idTimeout = setTimeout(() => controller.abort(), timeoutMs);
      } catch (e) { controller = null; }

      try {
        const opts = {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString()
        };
        if (controller) opts.signal = controller.signal;

        const resp = await fetchFunc(url, opts).catch(e => { throw e; });
        if (idTimeout) clearTimeout(idTimeout);

        // try parse JSON
        let json = null;
        try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ json = null; }

        return { ok: Boolean(resp && resp.ok), status: resp && resp.status, json, raw: json };
      } catch (err) {
        if (idTimeout) clearTimeout(idTimeout);
        lastErr = err;
        // Normalize timeout error
        if (err && err.name === 'AbortError') {
          const e = new Error('timeout');
          e.code = 'ETIMEOUT';
          lastErr = e;
        }
        // retry only for network/timeouts
        if (attempt > maxRetries) break;
        // small backoff
        await new Promise(r => setTimeout(r, 400 * attempt));
      }
    }

    throw lastErr || new Error('createAdaOrderFetch_failed');
  }

  //
  // Helper: parse ADA response defensively to extract order id and phone
  //
  function parseAdaOrderResponse(adaJson) {
    const out = { orderId: '', phone: '' };
    if (!adaJson || typeof adaJson !== 'object') return out;
    try {
      // common format: adaJson.data.orders = [ { id, number, sms... } ]
      if (adaJson.data && Array.isArray(adaJson.data.orders) && adaJson.data.orders.length > 0) {
        const first = adaJson.data.orders[0];
        if (first) {
          if (first.id !== undefined && first.id !== null) out.orderId = String(first.id);
          if (first.number) out.phone = typeof first.number === 'string' ? first.number : (first.number.value || first.number.formatted || '');
        }
      }

      // alternative: adaJson.data.results = [ { order: { id, number } } ]
      if ((!out.orderId || !out.phone) && adaJson.data && Array.isArray(adaJson.data.results) && adaJson.data.results.length > 0) {
        const r = adaJson.data.results[0];
        if (r) {
          if (!out.orderId) {
            if (r.order && (r.order.id !== undefined && r.order.id !== null)) out.orderId = String(r.order.id);
            else if (r.id !== undefined && r.id !== null) out.orderId = String(r.id);
          }
          if (!out.phone) {
            const n = (r.order && r.order.number) || r.number;
            if (n) out.phone = typeof n === 'string' ? n : (n.value || n.formatted || '');
          }
        }
      }

      // alternative: adaJson.order or adaJson.data.order
      if ((!out.orderId || !out.phone) && adaJson.order) {
        if (!out.orderId && adaJson.order.id !== undefined && adaJson.order.id !== null) out.orderId = String(adaJson.order.id);
        if (!out.phone && adaJson.order.number) {
          const n = adaJson.order.number;
          out.phone = typeof n === 'string' ? n : (n.value || n.formatted || '');
        }
      }
      if ((!out.orderId || !out.phone) && adaJson.data && adaJson.data.order) {
        if (!out.orderId && adaJson.data.order.id !== undefined && adaJson.data.order.id !== null) out.orderId = String(adaJson.data.order.id);
        if (!out.phone && adaJson.data.order.number) {
          const n = adaJson.data.order.number;
          out.phone = typeof n === 'string' ? n : (n.value || n.formatted || '');
        }
      }

      // top-level fallback
      if (!out.orderId && adaJson.id !== undefined && adaJson.id !== null) out.orderId = String(adaJson.id);
      if (!out.phone && adaJson.number) out.phone = typeof adaJson.number === 'string' ? adaJson.number : (adaJson.number.value || adaJson.number.formatted || '');

      // fallback: adaJson.data as single order object
      if ((!out.orderId || !out.phone) && adaJson.data && typeof adaJson.data === 'object' && !Array.isArray(adaJson.data)) {
        if (!out.orderId && adaJson.data.id !== undefined && adaJson.data.id !== null) out.orderId = String(adaJson.data.id);
        if (!out.phone && adaJson.data.number) out.phone = typeof adaJson.data.number === 'string' ? adaJson.data.number : (adaJson.data.number.value || adaJson.data.number.formatted || '');
      }
    } catch (e) { /* ignore parse errors */ }
    return out;
  }

  // ------------------ routes ------------------

  // GET /api/services - ONLY read from Sheets, NO ADA API calls here
  app.get('/api/services', requireAuth, async (req, res) => {
    try {
      if (typeof checkSheetsReady === 'function' && !checkSheetsReady()) {
        return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      }
      if (typeof getAllLayanan !== 'function') {
        return res.status(500).json({ ok: false, error: 'missing_dependency', message: 'getAllLayanan dependency tidak tersedia.' });
      }

      const layanan = await getAllLayanan();
      const services = layanan.map(s => {
        const raw = Array.isArray(s.rawRow) ? s.rawRow : [];
        return {
          rowNumber: s.rowNumber,
          service_id: raw[1] || '',
          id_country: raw[0] || '',
          country: raw[2] || '',
          name: raw[3] || '',
          price: raw[4] || 0,
          total: raw[6] || 0,
          stock: raw[7] || '',
          available: (raw[9] === 'true'),
          icon: raw[8] || ''
        };
      });

      return res.json({ ok: true, services });
    } catch (err) {
      error('/api/services error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
    }
  });

  // POST /api/order-nokos
  app.post('/api/order-nokos', requireAuth, async (req, res) => {
    try {
      if (typeof checkSheetsReady === 'function' && !checkSheetsReady()) {
        return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      }

      const userId = req.session && req.session.userId;
      if (!userId) return res.status(401).json({ ok: false, error: 'unauthenticated', message: 'Belum login.' });

      log('POST /api/order-nokos body:', req.body);

      // Accept service_row prefered; fallback to service_id/country
      const { service_row, service_id, country, target } = req.body || {};
      const idempotencyKey = req.get('Idempotency-Key') || (req.body && req.body.idempotency_key) || '';

      const serviceRowNum = (typeof service_row === 'number') ? service_row : (service_row ? Number(String(service_row).trim()) : NaN);

      if ((!serviceRowNum || isNaN(serviceRowNum) || serviceRowNum <= 0) && (!service_id || !country)) {
        return res.status(400).json({ ok: false, error: 'missing_params', message: 'service_row atau kombinasi service_id+country wajib.' });
      }

      if (typeof getLayananByRowNumber !== 'function') {
        return res.status(500).json({ ok: false, error: 'missing_dependency', message: 'getLayananByRowNumber dependency tidak tersedia.' });
      }

      // load service row (either by row or attempt to find by service_id)
      let svc = null;
      if (serviceRowNum && !isNaN(serviceRowNum) && serviceRowNum > 0) {
        svc = await getLayananByRowNumber(Number(serviceRowNum));
      } else {
        // try to find layanan by id if dependency provided (best-effort)
        if (typeof findLayananRowByIdAndService === 'function') {
          try {
            svc = await findLayananRowByIdAndService(String(service_id || ''), String(country || ''));
          } catch(e) { svc = null; }
        }
      }

      if (!svc) {
        return res.status(404).json({ ok: false, error: 'service_not_found', message: 'Layanan tidak ditemukan.' });
      }

      const raw = Array.isArray(svc.rawRow) ? svc.rawRow.slice(0, 20) : new Array(20).fill('');

      // optional: refresh single service info via ADA (allowed) -- keep existing behavior
      const adaKey = (typeof readAdaOtpKey === 'function') ? readAdaOtpKey() : '';
      if (adaKey && fetchFunc && raw[1]) {
        try {
          const adaBaseClean = (ADA_BASE || 'https://adaotp.com/api/v1').replace(/\/$/, '');
          const url = `${adaBaseClean}/services/${encodeURIComponent(raw[1])}/countries?apikey=${encodeURIComponent(adaKey)}`;
          try {
            const adaRes = await fetchFunc(url, { method: 'GET' });
            if (adaRes && adaRes.status && adaRes.status < 400) {
              const adaJson = await adaRes.json().catch(()=>null);
              if (adaJson && adaJson.data && Array.isArray(adaJson.data.countries)) {
                const countries = adaJson.data.countries || [];
                const sCountryNormalized = String(raw[2] || '').trim().toLowerCase();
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
                    } else {
                      warn('updateLayananRowByRowNumber missing - cannot update single service row before order');
                    }
                  } catch (errUpd) {
                    warn('Failed update single service row before ordering:', errUpd && errUpd.message);
                  }
                }
              }
            } else {
              warn('ADA single-service fetch failed before order, status:', adaRes && adaRes.status);
            }
          } catch (errFetchSingle) {
            warn('Error fetching ADA for single service before order:', errFetchSingle && (errFetchSingle.message || errFetchSingle));
          }
        } catch (e) {
          // ignore
        }
      }

      // re-read svc after potential refresh
      svc = await getLayananByRowNumber(Number(svc.rowNumber));
      if (!svc) return res.status(404).json({ ok: false, error: 'service_not_found_after_refresh', message: 'Layanan tidak ditemukan setelah update.' });

      const finalRaw = Array.isArray(svc.rawRow) ? svc.rawRow : [];

      // check available
      const availableFlag = (finalRaw[9] === 'true');
      if (!availableFlag) {
        return res.status(400).json({
          ok: false,
          error: 'not_available',
          message: 'Maaf, layanan sedang tidak tersedia saat ini. Silakan coba layanan lain atau cek kembali nanti.'
        });
      }

      const price = Number(finalRaw[4]) || 0;

      // find user & check wallet
      if (typeof findUserById !== 'function') {
        return res.status(500).json({ ok: false, error: 'missing_dependency', message: 'findUserById dependency tidak tersedia.' });
      }
      const foundUser = await findUserById(userId);
      if (!foundUser) return res.status(404).json({ ok: false, error: 'user_not_found', message: 'Pengguna tidak ditemukan.' });
      const user = foundUser.user;
      let walletNum = Number(String(user.wallet || '0').replace(/[^\d\-\.]/g, '')) || 0;

      if (walletNum < price) {
        return res.status(400).json({
          ok: false,
          error: 'insufficient_balance',
          message: 'Saldo tidak mencukupi. Silakan isi deposit terlebih dahulu.'
        });
      }

// === call ADA to create order (form-urlencoded with query params) ===
      let adaResponse = null;
      let adaRespStatus = null;
      let adaRawForSheet = null;
      try {
        if (adaKey && fetchFunc && finalRaw[1]) {
          try {
            const phoneParam = (typeof target !== 'undefined' && target !== null && String(target).trim() !== '') ? String(target).trim() : '';
            const adaRes = await createAdaOrderFetch({
              adaBase: ADA_BASE,
              adaKey,
              serviceId: finalRaw[1],
              country: finalRaw[0],
              phone: phoneParam,
              timeoutMs: 15000,
              maxRetries: 1
            }).catch(e => ({ ok:false, error: e && (e.message || String(e)) }));
            adaResponse = adaRes && adaRes.json ? adaRes.json : adaRes;
            adaRespStatus = adaRes && adaRes.status ? adaRes.status : (adaRes && adaRes.ok ? 200 : null);
            adaRawForSheet = (adaResponse && typeof adaResponse === 'object') ? adaResponse : adaRes;
          } catch (e) {
            warn('createAdaOrderFetch threw', e && (e.message || e));
            adaResponse = { ok:false, error: e && (e.message || String(e)) };
            adaRawForSheet = adaResponse;
          }
        } else {
          adaResponse = { ok:false, error: 'no_ada_key_or_serviceid' };
          adaRawForSheet = adaResponse;
        }
      } catch (e) {
        warn('ADA order attempt failed (ignored):', e && (e.message || e));
        adaResponse = { ok:false, error: 'ada_call_failed', detail: e && (e.message || String(e)) };
        adaRawForSheet = adaResponse;
      }

      // === decide ADA success strictly ===
      let adaSuccess = false;
      let adaMessage = '';
      try {
        if (adaResponse && typeof adaResponse === 'object') {
          // explicit success flag
          if (adaResponse.success === true) adaSuccess = true;
          else if (adaResponse.success === false) adaSuccess = false;

          // message
          adaMessage = adaResponse.message || (adaResponse.data && adaResponse.data.message) || adaResponse.error || '';

          // more heuristics for success when no top-level success flag:
          if (!adaSuccess) {
            if (adaResponse.data) {
              if (Array.isArray(adaResponse.data.orders) && adaResponse.data.orders.length > 0) adaSuccess = true;
              else if (Array.isArray(adaResponse.data.results) && adaResponse.data.results.some(r => (r && (r.success === true || r.order)))) adaSuccess = true;
              else if (adaResponse.data.order) adaSuccess = true;
            }
            if (!adaSuccess && adaResponse.order) adaSuccess = true;
            // fallback: some providers wrap JSON as string (we try to parse)
            if (!adaSuccess && typeof adaResponse === 'string') {
              try {
                const parsed = JSON.parse(adaResponse);
                if (parsed && (parsed.success === true || (parsed.data && Array.isArray(parsed.data.orders) && parsed.data.orders.length>0))) {
                  adaSuccess = true;
                  adaMessage = parsed.message || adaMessage;
                  adaRawForSheet = parsed;
                  adaResponse = parsed;
                }
              } catch (e) { /* ignore */ }
            }
          }
        }
      } catch (e) {
        warn('Error determining ADA success:', e && e.message);
      }

      // If ADA says failure (explicit success:false OR we could not detect success), treat as failed order.
      if (!adaSuccess) {
        // Append a failed order row so operator can inspect (optional but helpful).
        try {
          if (typeof appendOrderRow === 'function') {
            const adaRawStrFail = (adaRawForSheet && typeof adaRawForSheet === 'object') ? JSON.stringify(adaRawForSheet) : String(adaRawForSheet || '');
            const rowToAppendFail = [
              userId,                                // A
              (user && user.username) ? user.username : '', // B
              '',                                    // C (no external order id)
              String(target || ''),                  // D (phone/target if any)
              String(finalRaw[1] || ''),             // E service id (raw)
              finalRaw[3] || '',                     // F service name
              String(priceAfterProfit || ''),       // G
              countryFromService || '',              // H
              'failed',                              // I status
              '',                                    // J (sms/otp) keep empty
              idempotencyKey || '',                  // K idempotency
              adaRawStrFail                          // L ada_raw (moved here)
            ];
            await appendOrderRow(rowToAppendFail);
          }
        } catch (errAppFail) {
          warn('appendOrderRow for failed order failed:', errAppFail && errAppFail.message);
        }

        // Return error to client with ADA message (if available)
        const clientMsg = adaMessage || (adaResponse && (adaResponse.error || adaResponse.message)) || 'Pesanan gagal (ADA).';
        return res.status(400).json({
          ok: false,
          error: 'ada_order_failed',
          message: clientMsg,
          ada: adaResponse,
          adaResponseStatus: adaRespStatus || undefined,
          idempotency_key: idempotencyKey || undefined
        });
      }

      // === ADA success path: proceed to deduct wallet and update stock ===
      // Deduct wallet
      const newWallet = walletNum - price;
      if (typeof updateUserById === 'function') {
        try {
          await updateUserById(userId, { wallet: String(newWallet) });
          // try update session wallet if possible
          try { if (req && req.session) req.session.wallet = String(newWallet); } catch(e){}
        } catch (err) {
          error('Failed updateUserById while deducting wallet:', err && (err.message || err));
          // continue, but note failure in logs
        }
      } else {
        warn('updateUserById dependency missing - wallet not updated in sheet');
      }

      // Decrement stock (if numeric)
      try {
        const stockVal = finalRaw[7];
        if (stockVal !== '' && !isNaN(stockVal)) {
          const newStock = Number(stockVal) - 1;
          const rowVals = Array.isArray(finalRaw) ? finalRaw.slice(0,10) : new Array(10).fill('');
          while (rowVals.length < 10) rowVals.push('');
          rowVals[7] = String(newStock);
          try {
            if (typeof updateLayananRowByRowNumber === 'function') {
              await updateLayananRowByRowNumber(svc.rowNumber, rowVals);
            } else {
              warn('updateLayananRowByRowNumber missing - cannot decrement stock');
            }
          } catch (errUp) {
            warn('Failed to decrement stock after order:', errUp && (errUp.message || errUp));
          }
        }
      } catch (e) { /* ignore */ }

      // === parse ADA response for order id and phone ===
      let extractedOrderId = '';
      let phoneNumber = '';
      try {
        const parsed = parseAdaOrderResponse(adaResponse || {});
        extractedOrderId = parsed.orderId || '';
        phoneNumber = parsed.phone || '';
      } catch (e) {
        warn('Error parsing adaResponse for order id / phone:', e && (e.message || e));
      }

      // fallback: phone from request
      if (!phoneNumber && target) phoneNumber = String(target || '');

      // fallback: if ada didn't return order id, create temp id
      if (!extractedOrderId) extractedOrderId = String(Date.now());

      // sanitize service id for storage (remove ORD prefix)
      const sanitizedServiceId = String(finalRaw[1] || '').replace(/^ORD/i, '');

      // compute priceAfterProfit (kolom G)
      let priceAfterProfit = '';
      try {
        if (finalRaw[6] !== undefined && finalRaw[6] !== null && finalRaw[6] !== '') {
          const t = Number(finalRaw[6]);
          if (!isNaN(t)) priceAfterProfit = String(t);
        }
        if (!priceAfterProfit) {
          const p = Number(finalRaw[4]) || 0;
          const pf = Number(finalRaw[5]) || 0;
          priceAfterProfit = String(p + pf);
        }
      } catch (e) {
        priceAfterProfit = String(price || 0);
      }

      const countryFromService = (finalRaw[2] || '').toString();

      // === append successful order row to sheet (place ada_raw in column L, keep J for SMS/OTP only) ===
      try {
        if (typeof appendOrderRow === 'function') {
          const adaRawStr = (adaRawForSheet && typeof adaRawForSheet === 'object') ? JSON.stringify(adaRawForSheet) : String(adaRawForSheet || '');
          // Columns: A..I original fields, J = SMS/OTP (empty now), K = idempotency, L = ada_raw
          const rowToAppend = [
            userId,                         // A
            (user && user.username) ? user.username : '', // B
            extractedOrderId,               // C
            String(phoneNumber || ''),      // D
            sanitizedServiceId,             // E
            finalRaw[3] || '',              // F (service name)
            String(priceAfterProfit || ''), // G
            countryFromService || '',       // H
            '',                             // I (status placeholder)
            '',                             // J (sms/otp) - keep empty so polling will fill it
            idempotencyKey || '',           // K (idempotency key, if provided)
            adaRawStr                       // L (ada_raw moved here)
          ];
          await appendOrderRow(rowToAppend);
        } else {
          warn('appendOrderRow dependency missing - order not logged to sheet');
        }
      } catch (err) {
        warn('appendOrderRow failed (non-fatal):', err && (err.message || err));
      }

      // === final response to client ===
      return res.json({
        ok: true,
        order_id: extractedOrderId,
        message: `Pesanan berhasil dibuat. ID: ${extractedOrderId}`,
        price,
        new_wallet: newWallet,
        ada: adaResponse || undefined,
        adaSuccess: Boolean(adaSuccess),
        adaResponseStatus: adaRespStatus || undefined,
        idempotency_key: idempotencyKey || undefined
      });
    } catch (err) {
      error('/api/order-nokos error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
    }
  });

  log('nokosorder routes registered (/api/services, /api/order-nokos)');
};