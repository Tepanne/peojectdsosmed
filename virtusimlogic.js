// virtusimlogic.js
// All Virtusim-related routes, helpers, sheets client cache, and polls.
// Usage: const register = require('./virtusimlogic'); const virt = register(app, opts);
// opts: { requireAuth, requireAdmin, sheetsV2, fetchFunc, google, fs, console, SPREADSHEET_ID, CREDENTIALS_PATH }

'use strict';

const { GoogleAuth } = require('google-auth-library');
const path = require('path');

module.exports = function registerVirtusim(app, opts = {}) {
  if (!app) throw new Error('app (express instance) required');
  const {
    requireAuth,
    requireAdmin,
    sheetsV2,
    fetchFunc,
    google,
    fs,
    console: logger,
    SPREADSHEET_ID,
    CREDENTIALS_PATH
  } = Object.assign({}, opts);

  if (!fs) throw new Error('fs required in opts');
  if (!google) throw new Error('google required in opts');

  // virtusim key helpers (file-based)
  const VIRTUSIM_KEY_PATH = path.join(__dirname, 'virtusim_key.json');
  function readVirtusimKey() {
    try {
      if (!fs.existsSync(VIRTUSIM_KEY_PATH)) return '';
      const raw = fs.readFileSync(VIRTUSIM_KEY_PATH, 'utf8');
      const j = raw ? JSON.parse(raw) : {};
      return j.key || '';
    } catch (err) {
      logger && logger.error('readVirtusimKey error', err && err.message);
      return '';
    }
  }
  function writeVirtusimKey(key) {
    try {
      if (!key) { if (fs.existsSync(VIRTUSIM_KEY_PATH)) fs.unlinkSync(VIRTUSIM_KEY_PATH); return true; }
      fs.writeFileSync(VIRTUSIM_KEY_PATH, JSON.stringify({ key: String(key || '') }, null, 2), 'utf8');
      return true;
    } catch (err) {
      logger && logger.error('writeVirtusimKey error', err && err.message);
      throw err;
    }
  }

  // convenience: column index -> letter
  function colIndexToLetter(index) {
    // 1 -> A
    let col = '';
    let num = index;
    while (num > 0) {
      const rem = (num - 1) % 26;
      col = String.fromCharCode(65 + rem) + col;
      num = Math.floor((num - 1) / 26);
    }
    return col;
  }

  // cache auth + sheets client to avoid re-reading credentials each request
  let _sheetsClientCache = {
    authClient: null,
    sheets: null,
    lastLoaded: 0
  };

  async function getSheetsClientCached() {
    // refresh every 10 minutes to be safe
    const RELOAD_MS = 10 * 60 * 1000;
    if (_sheetsClientCache.sheets && (Date.now() - _sheetsClientCache.lastLoaded) < RELOAD_MS) {
      return _sheetsClientCache.sheets;
    }

    // read credentials file
    let credsRaw;
    try {
      if (!fs.existsSync(CREDENTIALS_PATH)) {
        throw new Error(`credentials.json not found at ${CREDENTIALS_PATH}`);
      }
      credsRaw = fs.readFileSync(CREDENTIALS_PATH, 'utf8');
    } catch (e) {
      throw new Error('Failed reading credentials.json: ' + (e && e.message));
    }

    let creds;
    try {
      creds = JSON.parse(credsRaw);
    } catch (e) {
      throw new Error('credentials.json is not valid JSON: ' + (e && e.message));
    }

    // create auth client
    const auth = new GoogleAuth({
      credentials: creds,
      scopes: ['https://www.googleapis.com/auth/spreadsheets']
    });

    const authClient = await auth.getClient();
    const sheets = google.sheets({ version: 'v4', auth: authClient });

    _sheetsClientCache = {
      authClient,
      sheets,
      lastLoaded: Date.now()
    };

    return sheets;
  }

  // helper: append to 2ORDERS sheet (robust padding -> always A..M)
  async function appendToVirtusimOrders(rowArray) {
    if (!Array.isArray(rowArray)) throw new Error('rowArray must be array');

    const COL_COUNT = 13; // A..M
    const normalized = rowArray.slice(0, COL_COUNT).concat(
      Array(Math.max(0, COL_COUNT - rowArray.length)).fill('')
    );

    logger && logger.log('[virtusim] appendToVirtusimOrders -> normalized length=%d', normalized.length);

    const sheets = await getSheetsClientCached();
    const range = '2ORDERS!A1';
    const res = await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range,
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: {
        values: [ normalized ]
      }
    });

    try {
      const updatedRange = res && res.data && (res.data.updates && res.data.updates.updatedRange || res.data.updatedRange);
      if (updatedRange) {
        const m = updatedRange.match(/!(?:[A-Z]+)(\d+):(?:[A-Z]+)(\d+)$/);
        if (m) {
          const rowNum = Number(m[2]);
          return { rawResponse: res.data, rowNumber: rowNum, normalized };
        }
        const m2 = updatedRange.match(/!(?:[A-Z]+)(\d+)$/);
        if (m2) return { rawResponse: res.data, rowNumber: Number(m2[1]), normalized };
      }
    } catch (e) {
      // ignore parse errors
    }

    return { rawResponse: res.data, normalized };
  }

  // helper: get all 2ORDERS (A2:M)
  async function getAllVirtusimOrdersRaw() {
    const sheets = await getSheetsClientCached();
    const RANGE = '2ORDERS!A2:M';
    const resp = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: RANGE });
    const rows = Array.isArray(resp.data.values) ? resp.data.values : [];
    return rows; // array of arrays
  }

  // helper: find 2ORDERS row by external id (col C => index 2)
  async function findVirtusimOrderRowByExternalId(externalId) {
    if (!externalId) return null;
    const rows = await getAllVirtusimOrdersRaw();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || [];
      const val = (r[2] === undefined || r[2] === null) ? '' : String(r[2]);
      if (String(val) === String(externalId)) {
        return { rowNumber: i + 2, rawRow: r };
      }
    }
    return null;
  }

  // helper: update single cell in 2ORDERS by rowNumber and colIndex (1-based)
  async function updateVirtusimOrdersCell(rowNumber, colIndex, value) {
    if (!rowNumber || rowNumber < 2) throw new Error('invalid rowNumber');
    const sheets = await getSheetsClientCached();
    const colLetter = colIndexToLetter(colIndex);
    const range = `2ORDERS!${colLetter}${rowNumber}:${colLetter}${rowNumber}`;
    const res = await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [ [ value === undefined || value === null ? '' : String(value) ] ] }
    });
    return res && res.data ? res.data : null;
  }

  // helper: read 2LAYANAN sheet and get row by rowIndex or serviceId
  async function getVirtusimServiceRowByRowIndexOrServiceId(opts = {}) {
    const sheets = await getSheetsClientCached();
    const RANGE = '2LAYANAN!A:F';
    const resp = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: RANGE });
    const rows = Array.isArray(resp.data.values) ? resp.data.values : [];
    if (typeof opts.rowIndex !== 'undefined' && opts.rowIndex !== null) {
      const idx = Number(opts.rowIndex) - 1;
      if (idx >= 0 && idx < rows.length) {
        const r = rows[idx];
        return { rowIndex: idx + 1, rawRow: r };
      }
    }
    if (opts.serviceId) {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || [];
        const val = String(r[0] || '');
        if (val === String(opts.serviceId)) return { rowIndex: i + 1, rawRow: r };
      }
    }
    return null;
  }

  function nowJakarta() {
    const utc = Date.now() + (new Date().getTimezoneOffset() * 60000);
    const j = new Date(utc + (7 * 60 * 60000));
    const pad = n => String(n).padStart(2, '0');
    return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
  }

  // map provider status string to numeric code per your spec
  function mapProviderStatusToCode(statusStr) {
    if (!statusStr) return null;
    const low = String(statusStr).toLowerCase();
    if (low.includes('pending')) return 1; // Ready
    if (low.includes('ready')) return 1;
    if (low.includes('cancel')) return 2;
    if (low.includes('resend')) return 3;
    if (low.includes('complete') || low.includes('success') || low.includes('completed')) return 4;
    return null;
  }

  // normalize provider "stock" messages to unified message (server-side)
  function mapProviderReasonToStockMsg(raw) {
    if (!raw) return null;
    const s = String(raw).toLowerCase();
    const indicators = ['insufficient balance', 'insufficient', 'restock', 'being restocked', 'out of stock', 'stock habis', 'being restocked', 'sorry, it is being restocked'];
    for (const k of indicators) if (s.includes(k)) return 'Stock habis, gunakan layanan lain';
    return null;
  }

  // tiny parse amount util used both for wallet operations and price parsing
  function parseAmount(v) {
    if (v === undefined || v === null) return 0;
    if (typeof v === 'number') return v;
    const s = String(v).trim();
    const cleaned = s.replace(/[^0-9\.\-]/g, '');
    const n = Number(cleaned);
    return (isNaN(n) ? 0 : n);
  }

  // Simple express.json wrapper to avoid depending on outer app.json body parser here
  function expressJsonMiddleware() {
    const bodyParser = require('body-parser');
    return bodyParser.json();
  }

  /**
   * POST /api/virtusim/order
   * Body: { rowIndex } OR { serviceId }
   */
  app.post('/api/virtusim/order', requireAuth, async (req, res) => {
    try {
      if (!sheetsV2 || !sheetsV2.checkSheetsReady || !sheetsV2.checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });

      const key = readVirtusimKey();
      if (!key) return res.status(400).json({ ok:false, error:'missing_key', message:'Virtusim API key belum dikonfigurasi.' });
      if (!fetchFunc) return res.status(500).json({ ok:false, error:'no_fetch', message:'Fetch tidak tersedia di server.' });

      const { rowIndex, serviceId } = req.body || {};
      if (!rowIndex && !serviceId) return res.status(400).json({ ok:false, error:'missing', message:'rowIndex atau serviceId diperlukan.' });

      const svc = await getVirtusimServiceRowByRowIndexOrServiceId({ rowIndex, serviceId });
      if (!svc) return res.status(404).json({ ok:false, error:'service_not_found', message:'Layanan Virtusim tidak ditemukan di sheet.' });

      // rawRow shape: [ serviceId, name, country, price, profit, logo ]
      const raw = svc.rawRow || [];
      const svcId = String(raw[0] || '').trim();
      const svcName = String(raw[1] || '').trim();
      const svcCountry = String(raw[2] || '').trim();
      const svcPriceRaw = raw[3] || '';
      const svcProfitRaw = raw[4] || '';
      const priceNum = parseAmount(svcPriceRaw) || 0;
      const profitNum = parseAmount(svcProfitRaw) || 0;
      const finalPrice = Math.max(0, priceNum - profitNum);

      if (!svcId) return res.status(400).json({ ok:false, error:'invalid_service_row', message:'serviceId kosong di sheet 2LAYANAN.' });

      // call virtusim order endpoint
      const base = 'https://virtusim.com/api/v2/json.php';
      const q = new URLSearchParams({ api_key: key, action: 'order', service: svcId, operator: 'any' });
      const url = `${base}?${q.toString()}`;

      let providerResp = null;
      try {
        const r = await fetchFunc(url, { method: 'GET' });
        providerResp = (r && typeof r.json === 'function') ? await r.json().catch(()=>null) : null;
      } catch (e) {
        logger && logger.error('virtusim order request failed', e && (e.message || e));
        providerResp = null;
      }

      const rawResponseStr = providerResp ? JSON.stringify(providerResp) : '';

      // parse provider result
      let providerStatus = null;
      let providerMsg = null;
      let pdata = null;
      if (providerResp && typeof providerResp === 'object') {
        providerStatus = (typeof providerResp.status !== 'undefined') ? providerResp.status : null;
        providerMsg = providerResp.msg || (providerResp.data && providerResp.data.msg) || null;
        pdata = providerResp.data || null;
      }

      // external id if available
      const externalId = (pdata && (pdata.id || pdata.order_id)) ? String(pdata.id || pdata.order_id) : (providerResp && providerResp.id ? String(providerResp.id) : '');

      // Build row to append
      const userId = String(req.session.userId || '');
      const username = String(req.session.user || '');
      const numberVal = (pdata && pdata.number) ? String(pdata.number) : '';
      const providerServiceId = (pdata && pdata.service_id) ? String(pdata.service_id) : svcId;
      const providerServiceName = (pdata && pdata.service_name) ? String(pdata.service_name) : svcName;
      const ts = nowJakarta();

      const row = [
        userId,                // A
        username,              // B
        externalId,            // C
        numberVal,             // D
        providerServiceId,     // E
        providerServiceName,   // F
        String(finalPrice),    // G
        svcCountry,            // H
        '',                    // I SMS (empty)
        '',                    // J OTP (empty)
        ts,                    // K timestamp
        rawResponseStr,        // L raw response
        'ready'                // M status default
      ];

      // append and obtain appended row number if possible
      let appendResult;
      try {
        appendResult = await appendToVirtusimOrders(row);
        logger && logger.log('[virtusim] appendResult:', appendResult && appendResult.rowNumber);
      } catch (e) {
        logger && logger.error('Failed to append to 2ORDERS', e && (e.message || e));
        return res.status(500).json({ ok:false, error:'append_failed', message:'Gagal menulis order ke sheet 2ORDERS.', detail: e && e.message || String(e) });
      }

      // --- START: Deduct wallet after append ---
      let walletUpdate = { performed: false, before: 0, after: 0, userId: userId || '', username: username || '', error: null };

      try {
        if (sheetsV2 && typeof sheetsV2.findUserById === 'function' && typeof sheetsV2.updateUserById === 'function') {
          let targetUser = null;
          if (userId) {
            try { targetUser = await sheetsV2.findUserById(String(userId)); } catch (e) { targetUser = null; }
          }
          if ((!targetUser || !targetUser.user) && username) {
            try { targetUser = await sheetsV2.findUserByUsername(String(username)); } catch (e) { targetUser = null; }
          }

          if (targetUser && targetUser.user) {
            const beforeWallet = parseAmount(targetUser.user.wallet || '0');
            const deduct = parseAmount(finalPrice);
            const afterWallet = beforeWallet - deduct;

            await sheetsV2.updateUserById(targetUser.user.id, { wallet: String(afterWallet) });

            try { req.session.wallet = String(afterWallet); } catch (e) { /* ignore */ }

            walletUpdate.performed = true;
            walletUpdate.before = beforeWallet;
            walletUpdate.after = afterWallet;
            walletUpdate.userId = targetUser.user.id;
          } else {
            walletUpdate.error = 'user_not_found_in_sheet';
          }
        } else {
          walletUpdate.error = 'sheetsV2_missing_or_methods_not_available';
        }
      } catch (e) {
        walletUpdate.error = (e && (e.message || String(e))) || 'unknown_error';
      }

      if (appendResult) appendResult.walletUpdate = walletUpdate;
      // --- END: Deduct wallet after append ---

      // If provider gave id, attempt to call set_status to 1
      if (externalId) {
        try {
          const setQ = new URLSearchParams({ api_key: key, action: 'set_status', id: externalId, status: '1' });
          const setUrl = `${base}?${setQ.toString()}`;
          try {
            const sresp = await fetchFunc(setUrl, { method: 'GET' });
            try { const sj = (sresp && typeof sresp.json === 'function') ? await sresp.json().catch(()=>null) : null; logger && logger.log('[virtusim] set_status response', sj); } catch(e){}
          } catch(e){
            logger && logger.warn('[virtusim] set_status fetch error', e && e.message || e);
          }
        } catch (e) {
          logger && logger.warn('set_status request failed', e && (e.message || e));
        }
      }

      // Normalize failure messages to "Stock habis..." when applicable
      let normalizedMessage = null;
      if (providerStatus === false) {
        const rawMsg = providerMsg || (providerResp && providerResp.data && providerResp.data.msg) || '';
        const mapped = mapProviderReasonToStockMsg(rawMsg);
        normalizedMessage = mapped || rawMsg || 'Pesanan gagal dari provider.';
      }

      return res.json({
        ok: true,
        provider: providerResp || null,
        appended: appendResult || null,
        walletUpdate: walletUpdate,
        message: providerStatus === false ? (normalizedMessage || 'Order failed') : (providerStatus === true ? 'Order diterima' : 'Order diproses'),
        providerStatus: providerStatus
      });
    } catch (err) {
      logger && logger.error('/api/virtusim/order error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });
  /**
 * GET /api/virtusim/orders/all
 * requireAuth.
 * Returns ALL orders from sheet 2ORDERS that belong to the current user (any status).
 * Admins receive all orders.
 */
app.get('/api/virtusim/orders/all', requireAuth, async (req, res) => {
  try {
    const rows = await getAllVirtusimOrdersRaw();

    const a = v => (v === undefined || v === null) ? '' : String(v);

    const full = rows.map((r, idx) => {
      return {
        rowNumber: idx + 2,
        ownerId: a(r[0]),
        ownerUsername: a(r[1]),
        orderid: a(r[2]),
        nomor: a(r[3]),
        providerServiceId: a(r[4]),
        nama_layanan: a(r[5]),
        harga: a(r[6]),
        country: a(r[7]),
        sms: a(r[8]),
        otp: a(r[9]),
        timestampRaw: a(r[10]),
        rawResponse: a(r[11]), // expose raw response if you want
        status: a(r[12])
      };
    });

    const sessionUserId = String(req.session.userId || '');
    const sessionUsername = String(req.session.user || '');
    const isAdmin = (String(req.session.role || '') === 'admin');

    let filtered;
    if (isAdmin) {
      filtered = full;
    } else {
      filtered = full.filter(item => {
        const ownerMatch = (item.ownerId && item.ownerId === sessionUserId) || (item.ownerUsername && item.ownerUsername === sessionUsername);
        return ownerMatch;
      });
    }

    return res.json({ ok: true, role: isAdmin ? 'admin' : 'user', count: filtered.length, data: filtered });
  } catch (err) {
    logger && logger.error('/api/virtusim/orders/all error', err && (err.stack || err.message || err));
    return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
  }
});

  // Public admin endpoint: fetch services from Virtusim and return simplified data
  app.get('/api/virtusim/services', requireAdmin, async (req, res) => {
    try {
      if (!fetchFunc) return res.status(500).json({ ok:false, error:'no_fetch', message:'Fetch not available on server.' });
      const key = readVirtusimKey();
      if (!key) return res.status(400).json({ ok:false, error:'missing_key', message:'Virtusim API key not configured.' });

      const serviceParam = (req.query.service || '').trim();
      const countryParam = (req.query.country || '').trim();

      const base = 'https://virtusim.com/api/v2/json.php';
      const q = new URLSearchParams({ api_key: key, action: 'services' });
      if (countryParam) q.set('country', countryParam);
      if (serviceParam) q.set('service', serviceParam);

      const url = `${base}?${q.toString()}`;

      let resp;
      try {
        resp = await fetchFunc(url, { method: 'GET' });
      } catch (e) {
        logger && logger.error('/api/virtusim/services fetch error', e && (e.message || e));
        return res.status(502).json({ ok:false, error:'fetch_failed', message:'Gagal menghubungi Virtusim.' });
      }

      let j = null;
      try { j = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ j = null; }

      if (!j) return res.status(502).json({ ok:false, error:'invalid_response', message:'Empty or invalid JSON from Virtusim.' });

      return res.json({ ok:true, data: j });
    } catch (e) {
      logger && logger.error('/api/virtusim/services error', e && (e.stack || e.message || e));
      return res.status(500).json({ ok:false, error:'server', message: e && e.message || String(e) });
    }
  });

  // Public admin endpoint: list countries proxy
  app.get('/api/virtusim/countries', requireAdmin, async (req, res) => {
    try {
      if (!fetchFunc) return res.status(500).json({ ok:false, error:'no_fetch', message:'Fetch tidak tersedia di server.' });
      const key = readVirtusimKey();
      if (!key) return res.status(400).json({ ok:false, error:'missing_key', message:'Virtusim API key belum dikonfigurasi.' });

      const base = 'https://virtusim.com/api/v2/json.php';
      const q = new URLSearchParams({ api_key: key, action: 'list_country' });
      const url = `${base}?${q.toString()}`;

      let resp;
      try {
        resp = await fetchFunc(url, { method: 'GET' });
      } catch (e) {
        logger && logger.error('/api/virtusim/countries fetch error', e && (e.message || e));
        return res.status(502).json({ ok:false, error:'fetch_failed', message:'Gagal menghubungi Virtusim.' });
      }

      let j = null;
      try { j = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ j = null; }

      if (!j) return res.status(502).json({ ok:false, error:'invalid_response', message:'Empty/invalid JSON dari Virtusim.' });
      if (!j.status || !Array.isArray(j.data)) {
        return res.status(502).json({ ok:false, error:'unexpected_format', message:'Respons Virtusim tidak sesuai format.', raw: j });
      }

      const out = j.data.map(item => ({
        id: String(item.id || ''),
        country_code: String(item.country_code || ''),
        country_name: String(item.country_name || ''),
        img_link: String(item.img_link || '')
      }));

      return res.json({ ok:true, data: out });
    } catch (err) {
      logger && logger.error('/api/virtusim/countries error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // Virtusim services simplified proxy
  app.get('/api/virtusim/services-proxy', requireAdmin, async (req, res) => {
    try {
      if (!fetchFunc) return res.status(500).json({ ok:false, error:'no_fetch', message:'Fetch not available on server.' });
      const key = readVirtusimKey();
      if (!key) return res.status(400).json({ ok:false, error:'missing_key', message:'Virtusim API key not configured.' });

      const countryParam = (req.query.country || '').trim();
      const serviceParam = (req.query.service || '').trim();

      const base = 'https://virtusim.com/api/v2/json.php';
      const q = new URLSearchParams({ api_key: key, action: 'services' });
      if (countryParam) q.set('country', countryParam);
      if (serviceParam) q.set('service', serviceParam);
      const url = `${base}?${q.toString()}`;

      let resp;
      try {
        resp = await fetchFunc(url, { method: 'GET' });
      } catch (e) {
        logger && logger.error('/api/virtusim/services-proxy fetch error', e && e.message || e);
        return res.status(502).json({ ok:false, error:'fetch_failed', message:'Gagal menghubungi Virtusim.' });
      }

      let j = null;
      try { j = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e) { j = null; }

      if (!j) return res.status(502).json({ ok:false, error:'invalid_response', message:'Empty/invalid JSON from Virtusim.' });

      let rawArray = null;
      if (Array.isArray(j.data)) rawArray = j.data;
      else if (j.data && Array.isArray(j.data.services)) rawArray = j.data.services;
      else if (Array.isArray(j.services)) rawArray = j.services;
      else if (Array.isArray(j)) rawArray = j;
      else if (j.data && Array.isArray(j.data.orders)) rawArray = j.data.orders;

      if (!rawArray) {
        return res.status(200).json({ ok:true, data: [], raw: j, note: 'unexpected_format' });
      }

      const out = rawArray.map(item => {
        return {
          id: String(item.id || item.service_id || item[0] || ''),
          name: String(item.name || item.service || item.service_name || item[1] || ''),
          price: String(item.price || item.rate || item.cost || item.harga || ''),
          tersedia: String(item.tersedia || item.available || item.stock || item.count || '')
        };
      });

      return res.json({ ok:true, data: out });
    } catch (err) {
      logger && logger.error('/api/virtusim/services-proxy error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  /**
   * POST /api/virtusim/use-service
   * Body: { countryId, serviceId, name, price }
   * Stores last selected service into session (req.session.lastVirtusimService)
   */
  app.post('/api/virtusim/use-service', requireAuth, expressJsonMiddleware(), async (req, res) => {
    try {
      const { countryId, serviceId, name, price } = req.body || {};
      if (!countryId || !serviceId) return res.status(400).json({ ok:false, error:'missing', message:'countryId and serviceId required' });

      req.session = req.session || {};
      req.session.lastVirtusimService = {
        countryId: String(countryId),
        serviceId: String(serviceId),
        name: String(name || ''),
        price: String(price || '')
      };

      return res.json({ ok:true, selected: req.session.lastVirtusimService });
    } catch (err) {
      logger && logger.error('/api/virtusim/use-service error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // --- START: Direct Google Sheets append for 2LAYANAN (no sheetsV2) ---
  async function appendToVirtusimService(rowArray) {
    if (!Array.isArray(rowArray)) {
      throw new Error('rowArray must be an array');
    }
    const sheets = await getSheetsClientCached();
    const range = '2LAYANAN!A:F';
    const res = await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range,
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: {
        values: [ rowArray ]
      }
    });
    return res && res.data ? res.data : null;
  }

  app.post('/api/virtusim/add-service', requireAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const serviceId = (body.serviceId || '').toString().trim();
      const name = (body.name || '').toString().trim();
      const country = (body.country || '').toString().trim();
      const price = (body.price || '').toString().trim();
      const profit = (body.profit || '').toString().trim();
      const logo = (body.logo || '').toString().trim();

      if (!serviceId) {
        return res.status(400).json({ ok: false, error: 'missing_service_id', message: 'Service ID harus diisi.' });
      }

      const row = [ serviceId, name, country, price, profit, logo ];

      try {
        const writeResult = await appendToVirtusimService(row);
        return res.json({ ok: true, message: 'Layanan tersimpan di spreadsheet 2LAYANAN.', detail: writeResult });
      } catch (writeErr) {
        logger && logger.error('/api/virtusim/add-service: append error', writeErr && (writeErr.stack || writeErr.message || writeErr));
        return res.status(500).json({ ok: false, error: 'append_failed', message: 'Gagal menulis ke spreadsheet.', detail: writeErr && writeErr.message });
      }
    } catch (err) {
      logger && logger.error('/api/virtusim/add-service error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });
  // --- END: Direct Google Sheets append for 2LAYANAN ---

  // GET /api/virtusim/services-sheet
  app.get('/api/virtusim/services-sheet', requireAuth, async (req, res) => {
    try {
      const sheets = await getSheetsClientCached();
      const RANGE = '2LAYANAN!A:F';
      const resp = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: RANGE
      });

      const rows = Array.isArray(resp.data.values) ? resp.data.values : [];
      const out = rows.map((r, idx) => {
        return {
          rowIndex: idx + 1,
          service_id: String(r[0] || '').trim(),
          name: String(r[1] || '').trim(),
          country: String(r[2] || '').trim(),
          price: (r[3] === undefined || r[3] === null) ? '' : String(r[3]),
          profit: (r[4] === undefined || r[4] === null) ? '' : String(r[4]),
          logo: String(r[5] || '').trim(),
          rawRow: r
        };
      });

      return res.json({ ok: true, data: out });
    } catch (err) {
      logger && logger.error('/api/virtusim/services-sheet error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // helper: parse timestamp string that is expected in Jakarta format "YYYY-MM-DD HH:MM:SS"
  function parseJakartaTsToEpochMs(ts) {
    if (!ts) return null;
    const s = String(ts).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})$/);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
      const hh = Number(m[4]), mm = Number(m[5]), ss = Number(m[6]);
      const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;
      return Date.UTC(y, mo - 1, d, hh, mm, ss) - JAKARTA_OFFSET_MS;
    }
    try {
      const alt = s.replace(' ', 'T');
      const p = Date.parse(alt);
      if (!isNaN(p)) return p;
    } catch (e) { /* ignore */ }
    return null;
  }

  // GET /api/virtusim/orders
  // requireAuth only. Returns columns C..M (no rawResponse) BUT only rows whose timestamp (kol K) is within the last 20 minutes.
  app.get('/api/virtusim/orders', requireAuth, async (req, res) => {
    try {
      const rows = await getAllVirtusimOrdersRaw();

      const full = rows.map((r, idx) => {
        const a = v => (v === undefined || v === null) ? '' : String(v);
        return {
          rowNumber: idx + 2,
          ownerId: a(r[0]),
          ownerUsername: a(r[1]),
          orderid: a(r[2]),
          nomor: a(r[3]),
          providerServiceId: a(r[4]),
          nama_layanan: a(r[5]),
          harga: a(r[6]),
          country: a(r[7]),
          sms: a(r[8]),
          otp: a(r[9]),
          timestampRaw: a(r[10]),
          status: a(r[12])
        };
      });

      const sessionUserId = String(req.session.userId || '');
      const sessionUsername = String(req.session.user || '');
      const isAdmin = (String(req.session.role || '') === 'admin');

      const WINDOW_MS = 20 * 60 * 1000;
      const nowMs = Date.now();

      const filtered = full.filter(item => {
        if (!isAdmin) {
          const ownerMatch = (item.ownerId && item.ownerId === sessionUserId) || (item.ownerUsername && item.ownerUsername === sessionUsername);
          if (!ownerMatch) return false;
        }
        const tsEpoch = parseJakartaTsToEpochMs(item.timestampRaw);
        if (!tsEpoch) return false;
        const age = nowMs - tsEpoch;
        if (age < 0) {
          return Math.abs(age) <= (60 * 1000);
        }
        return age <= WINDOW_MS;
      });

      const out = filtered.map(it => ({
        rowNumber: it.rowNumber,
        orderid: it.orderid,
        nomor: it.nomor,
        providerServiceId: it.providerServiceId,
        nama_layanan: it.nama_layanan,
        harga: it.harga,
        country: it.country,
        sms: it.sms,
        otp: it.otp,
        timestamp: it.timestampRaw,
        status: it.status
      }));

      return res.json({ ok: true, role: isAdmin ? 'admin' : 'user', count: out.length, data: out });
    } catch (err) {
      logger && logger.error('/api/virtusim/orders error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // map action -> virtusim status code for set_status
  function actionToVirtStatusCode(action) {
    if (!action) return null;
    action = String(action).toLowerCase();
    if (action === 'cancel') return '2';
    if (action === 'resend') return '3';
    return null;
  }

  /**
   * POST /api/virtusim/orders/:row/action
   * body: { action: 'cancel'|'resend' }
   *
   * Modified behavior:
   *  - Resend: same as before (allowed only if OTP present; call set_status=3 immediately).
   *  - Cancel: NO scheduling. Immediately set local status to '2', refund user immediately, then call Virtusim set_status=2 immediately (if externalId present).
   */
  app.post('/api/virtusim/orders/:row/action', requireAuth, expressJsonMiddleware(), async (req, res) => {
    try {
      const rowParam = req.params.row;
      const rowNumber = Number(rowParam);
      if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok:false, error:'invalid_row', message:'Row number invalid' });

      const body = req.body || {};
      const action = (body.action || '').toString().toLowerCase();
      if (!['cancel','resend'].includes(action)) return res.status(400).json({ ok:false, error:'invalid_action', message:'Action must be cancel or resend' });

      const allRows = await getAllVirtusimOrdersRaw();
      const idx = rowNumber - 2;
      if (idx < 0 || idx >= allRows.length) return res.status(404).json({ ok:false, error:'not_found', message:'Order row not found' });
      const rawRow = allRows[idx] || [];

      const ownerId = (rawRow[0] === undefined || rawRow[0] === null) ? '' : String(rawRow[0]);
      const ownerUsername = (rawRow[1] === undefined || rawRow[1] === null) ? '' : String(rawRow[1]);
      const externalId = (rawRow[2] === undefined || rawRow[2] === null) ? '' : String(rawRow[2]);
      const nomor = (rawRow[3] === undefined || rawRow[3] === null) ? '' : String(rawRow[3]);
      const otpCell = (rawRow[9] === undefined || rawRow[9] === null) ? '' : String(rawRow[9]);
      const timestampRaw = (rawRow[10] === undefined || rawRow[10] === null) ? '' : String(rawRow[10]);
      const statusCell = (rawRow[12] === undefined || rawRow[12] === null) ? '' : String(rawRow[12]);
      const priceStr = (rawRow[6] === undefined || rawRow[6] === null) ? '0' : String(rawRow[6]);
      const priceNum = parseAmount(priceStr);

      const sessionUserId = String(req.session.userId || '');
      const sessionUsername = String(req.session.user || '');
      const isAdmin = (String(req.session.role || '') === 'admin');
      if (!isAdmin) {
        const ownerMatch = (ownerId && ownerId === sessionUserId) || (ownerUsername && ownerUsername === sessionUsername);
        if (!ownerMatch) return res.status(403).json({ ok:false, error:'forbidden', message:'Bukan pemilik order' });
      }

      // RESEND logic (unchanged)
      if (action === 'resend') {
        if (!otpCell) return res.status(400).json({ ok:false, error:'no_otp', message:'Resend hanya dapat dilakukan jika OTP sudah muncul di sheet' });
        if (String(statusCell) === '3' || String(statusCell) === '4') {
          return res.status(409).json({ ok:false, error:'cannot_resend', message:'Order tidak dapat di-resend (status sudah resend/finished)' });
        }
        const key = readVirtusimKey();
        if (!key) return res.status(400).json({ ok:false, error:'missing_key', message:'Virtusim API key belum dikonfigurasi.' });
        if (!externalId) return res.status(400).json({ ok:false, error:'missing_external_id', message:'External order id tidak tersedia' });

        const base = 'https://virtusim.com/api/v2/json.php';
        const q = new URLSearchParams({ api_key: key, action: 'set_status', id: externalId, status: actionToVirtStatusCode('resend') });
        const url = `${base}?${q.toString()}`;

        let virtResp = null;
        try {
          const f = fetchFunc;
          if (!f) throw new Error('fetch not available');
          const r = await f(url, { method: 'GET' });
          try { virtResp = (r && typeof r.json === 'function') ? await r.json().catch(()=>null) : null; } catch(e){ virtResp = null; }
        } catch (e) {
          logger && logger.warn('[virtusim-action] resend fetch failed', e && e.message || e);
        }

        try {
          await updateVirtusimOrdersCell(rowNumber, 13, '3'); // col M = 13
          await updateVirtusimOrdersCell(rowNumber, 11, nowJakarta()); // update timestamp K col 11
        } catch (e) {
          logger && logger.warn('[virtusim-action] failed to update sheet for resend', e && e.message || e);
        }

        return res.json({ ok:true, action:'resend', message:'Perintah resend dikirim (lokal diset ke 3).', virtusim: virtResp || null });
      }

      // CANCEL logic (modified: immediate remote call)
      if (otpCell) {
        return res.status(409).json({ ok:false, error:'already_has_otp', message:'Order sudah memiliki OTP; tidak bisa dibatalkan.' });
      }
      if (String(statusCell) === '3') {
        return res.status(409).json({ ok:false, error:'cannot_cancel_resend', message:'Order bertatus RESEND; tidak dapat dibatalkan.' });
      }
      if (String(statusCell) === '4') {
        return res.status(409).json({ ok:false, error:'already_finished', message:'Order sudah selesai.' });
      }
      if (String(statusCell) === '2') {
        return res.status(409).json({ ok:false, error:'already_canceled', message:'Order sudah dibatalkan.' });
      }

      // Immediately set local sheet status to '2' (cancel) and update timestamp column K
      try {
        await updateVirtusimOrdersCell(rowNumber, 13, '2'); // col M = 13
        await updateVirtusimOrdersCell(rowNumber, 11, nowJakarta()); // col K = 11
      } catch (e) {
        logger && logger.warn('[virtusim-action] failed to update sheet status to cancel', e && e.message || e);
      }

      // perform refund now (attempt)
      let refundResult = { performed:false, before:0, after:0, userId: ownerId || '', username: ownerUsername || '', error: null };
      try {
        if (sheetsV2 && typeof sheetsV2.findUserById === 'function' && typeof sheetsV2.updateUserById === 'function') {
          let targetUser = null;
          if (ownerId) {
            try { targetUser = await sheetsV2.findUserById(String(ownerId)); } catch (e) { targetUser = null; }
          }
          if ((!targetUser || !targetUser.user) && ownerUsername) {
            try { targetUser = await sheetsV2.findUserByUsername(String(ownerUsername)); } catch (e) { targetUser = null; }
          }
          if (targetUser && targetUser.user) {
            const beforeWallet = parseAmount(targetUser.user.wallet || '0');
            const afterWallet = beforeWallet + Number(priceNum || 0);
            await sheetsV2.updateUserById(targetUser.user.id, { wallet: String(afterWallet) });
            refundResult.performed = true;
            refundResult.before = beforeWallet;
            refundResult.after = afterWallet;
            refundResult.userId = targetUser.user.id;
            try { if (String(targetUser.user.id) === String(req.session.userId)) req.session.wallet = String(afterWallet); } catch(e){}
          } else {
            refundResult.error = 'user_not_found_in_sheet';
          }
        } else {
          refundResult.error = 'sheetsV2_missing';
        }
      } catch (e) {
        refundResult.error = (e && (e.message || String(e))) || 'unknown_error';
      }

      // Call Virtusim remote cancel IMMEDIATELY (no scheduling)
      const key = readVirtusimKey();
      const base = 'https://virtusim.com/api/v2/json.php';
      let remoteResponse = null;
      let remoteCalled = false;
      if (!externalId) {
        return res.json({ ok:true, action:'cancel', message:'Order dibatalkan secara lokal (tidak ada external id).', refund: refundResult, remoteCalled:false });
      }

      try {
        if (!fetchFunc) throw new Error('fetch not available');
        const q = new URLSearchParams({ api_key: key, action: 'set_status', id: externalId, status: actionToVirtStatusCode('cancel') });
        const url = `${base}?${q.toString()}`;
        remoteCalled = true;
        const r = await fetchFunc(url, { method: 'GET' });
        try { remoteResponse = (r && typeof r.json === 'function') ? await r.json().catch(()=>null) : null; } catch(e){ remoteResponse = null; }

        // attempt to write remote response & ensure local status reflects remote code (best-effort)
        try {
          await updateVirtusimOrdersCell(rowNumber, 12, JSON.stringify(remoteResponse || {}).slice(0, 1000)); // col L raw response
          await updateVirtusimOrdersCell(rowNumber, 13, '2'); // ensure col M = 2
          await updateVirtusimOrdersCell(rowNumber, 11, nowJakarta()); // timestamp
        } catch (e) {
          logger && logger.warn('[virtusim-action] failed to write remote response/status to sheet', e && e.message || e);
        }
      } catch (e) {
        logger && logger.warn('[virtusim-action] remote cancel immediate failed', e && e.message || e);
        remoteResponse = null;
      }

      return res.json({ ok:true, action:'cancel', message:'Order dibatalkan lokal & remote cancel dikirim (immediate).', refund: refundResult, remoteCalled, remote: remoteResponse });
    } catch (err) {
      logger && logger.error('/api/virtusim/orders/:row/action error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // ------------------ Active Orders Polling (every 2 seconds) ------------------
  function maskKey(key) {
    if (!key) return '';
    if (key.length <= 8) return '****' + key.slice(-4);
    return key.slice(0, 4) + '...' + key.slice(-4);
  }
  function nowJakartaForLog() {
    const utc = Date.now() + (new Date().getTimezoneOffset() * 60000);
    const j = new Date(utc + (7 * 60 * 60000));
    const pad = n => String(n).padStart(2, '0');
    return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
  }

  function startVirtusimActivePoll({ intervalMs = 2000 } = {}) {
    let running = false;
    logger && logger.log(`[virtusim-poll] startVirtusimActivePoll scheduled every ${intervalMs}ms`);

    setInterval(async () => {
      if (!sheetsV2 || !sheetsV2.checkSheetsReady || !sheetsV2.checkSheetsReady()) return;
      if (running) return;
      running = true;
      try {
        const key = readVirtusimKey();
        if (!key) {
          return;
        }
        if (!fetchFunc) {
          logger && logger.warn(`[virtusim-poll ${nowJakartaForLog()}] fetch not available, skipping`);
          return;
        }

        const base = 'https://virtusim.com/api/v2/json.php';
        const url = `${base}?${new URLSearchParams({ api_key: key, action: 'active_order' }).toString()}`;

        let resp;
        try {
          resp = await fetchFunc(url, { method: 'GET' });
        } catch (e) {
          logger && logger.warn(`[virtusim-poll ${nowJakartaForLog()}] fetch error:`, e && e.message || e);
          return;
        }

        let json = null;
        try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ json = null; }

        if (!json) {
          logger && logger.warn(`[virtusim-poll ${nowJakartaForLog()}] empty/invalid JSON from virtusim active_order`);
          return;
        }

        let list = [];
        if (Array.isArray(json)) list = json;
        else if (Array.isArray(json.data)) list = json.data;
        else if (Array.isArray(json.orders)) list = json.orders;
        else if (json && typeof json === 'object' && (json.id || json.orderid)) list = [json];

        if (!Array.isArray(list) || !list.length) return;

        const localRows = await getAllVirtusimOrdersRaw();
        const localMap = new Map();
        for (let i = 0; i < localRows.length; i++) {
          const r = localRows[i] || [];
          const ext = (r[2] === undefined || r[2] === null) ? '' : String(r[2]);
          if (ext) localMap.set(String(ext), { rowNumber: i + 2, rawRow: r });
        }

        function isOtpCandidate(v) {
          if (!v && v !== 0) return false;
          const s = String(v).trim();
          if (!s) return false;
          if (/\d/.test(s)) return true;
          return false;
        }

        for (const item of list) {
          try {
            const externalId = String(item.id || item.orderid || item.order_id || item.ID || '');
            if (!externalId) continue;
            const local = localMap.get(externalId);
            if (!local) continue;

            const rowNumber = local.rowNumber;
            const rawRow = local.rawRow || [];

            const pStatus = item.status || item.state || item.order_status || '';
            const pSms = item.sms || item.sms_text || item.sms_message || '';
            const pOtp = item.otp || item.code || item.pin || '';

            const prevSms = (rawRow[8] === undefined || rawRow[8] === null) ? '' : String(rawRow[8]);
            const prevOtp = (rawRow[9] === undefined || rawRow[9] === null) ? '' : String(rawRow[9]);
            const prevStatusCell = (rawRow[12] === undefined || rawRow[12] === null) ? '' : String(rawRow[12]);

            const mappedCode = mapProviderStatusToCode(pStatus);

            if (pSms && String(pSms) !== String(prevSms)) {
              try {
                await updateVirtusimOrdersCell(rowNumber, 9, String(pSms)); // col I
                await updateVirtusimOrdersCell(rowNumber, 11, nowJakarta()); // col K
                logger && logger.log(`[virtusim-poll ${nowJakartaForLog()}] wrote SMS for row ${rowNumber} (id=${externalId})`);
              } catch (e) {
                logger && logger.warn(`[virtusim-poll] failed to update SMS for ${externalId}`, e && e.message || e);
              }
            }

            if (pOtp && String(pOtp) !== String(prevOtp)) {
              try {
                const otpStr = String(pOtp).trim();
                if (isOtpCandidate(otpStr)) {
                  await updateVirtusimOrdersCell(rowNumber, 10, String(otpStr)); // col J
                  await updateVirtusimOrdersCell(rowNumber, 11, nowJakarta()); // col K
                  logger && logger.log(`[virtusim-poll ${nowJakartaForLog()}] wrote OTP for row ${rowNumber} (id=${externalId}) -> ${otpStr}`);
                } else {
                  logger && logger.log(`[virtusim-poll ${nowJakartaForLog()}] skipping non-numeric OTP for row ${rowNumber} (id=${externalId}) -> "${String(pOtp)}"`);
                }
              } catch (e) {
                logger && logger.warn(`[virtusim-poll] failed to update OTP for ${externalId}`, e && e.message || e);
              }
            }

            if (mappedCode !== null && String(mappedCode) !== String(prevStatusCell)) {
              try {
                await updateVirtusimOrdersCell(rowNumber, 13, String(mappedCode)); // col M
                await updateVirtusimOrdersCell(rowNumber, 11, nowJakarta()); // col K
                logger && logger.log(`[virtusim-poll ${nowJakartaForLog()}] updated status for row ${rowNumber} (id=${externalId}) -> ${mappedCode}`);
              } catch (e) {
                logger && logger.warn(`[virtusim-poll] failed to update status for ${externalId}`, e && e.message || e);
              }
            }

            try {
              const rawResp = JSON.stringify(item);
              await updateVirtusimOrdersCell(rowNumber, 12, rawResp); // col L
            } catch (e) { /* ignore */ }
          } catch (innerE) {
            logger && logger.warn(`[virtusim-poll ${nowJakartaForLog()}] per-item error`, innerE && (innerE.message || innerE));
          }
        }
      } catch (e) {
        logger && logger.error(`[virtusim-poll ${nowJakartaForLog()}] unexpected error`, e && (e.stack || e.message || e));
      } finally {
        running = false;
      }
    }, intervalMs);
  }

  // Export API for app.js
  return {
    readVirtusimKey,
    writeVirtusimKey,
    appendToVirtusimOrders,
    getAllVirtusimOrdersRaw,
    findVirtusimOrderRowByExternalId,
    updateVirtusimOrdersCell,
    getVirtusimServiceRowByRowIndexOrServiceId,
    startVirtusimActivePoll
  };
};