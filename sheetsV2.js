// sheetsV2.js
// createSheets({ google, fs, console, SPREADSHEET_ID, CREDENTIALS_PATH, ADAOTP_KEY_PATH, MEDANPEDIA_KEY_PATH, ... })
// Exports helper functions used by app.js

module.exports = function createSheets(opts = {}) {
  const google = opts.google || require('googleapis').google;
  const fs = opts.fs || require('fs');
  const path = require('path');
  const consoleLogger = opts.console || console;

  const SPREADSHEET_ID = opts.SPREADSHEET_ID || process.env.SPREADSHEET_ID;
  const CREDENTIALS_PATH = opts.CREDENTIALS_PATH || path.join(__dirname, 'credentials.json');

  const MEDANPEDIA_KEY_PATH = opts.MEDANPEDIA_KEY_PATH || path.join(__dirname, 'medanpedia_key.json');

  // Sheet name defaults (can override via opts)
  const LAYANAN_SHEET_NAME = opts.LAYANAN_SHEET_NAME || '1Layanan';
  const MEDANPEDIA_SERVICES_SHEET = opts.MEDANPEDIA_SERVICES_SHEET || 'Suntik1';
  const ORDERS_SHEET_NAME = opts.ORDERS_SHEET_NAME || '1ORDERS';
  const ORDERSSUNTIK1_SHEET_NAME = opts.ORDERSSUNTIK1_SHEET_NAME || 'ORDERSSUNTIK1';

  // INFORMASI sheet defaults
  const INFORMASI_SHEET_NAME = opts.INFORMASI_SHEET_NAME || 'INFORMASI';

  // default profit percent (env override)
  const DEFAULT_PROFIT_PERCENT = Number(process.env.DEFAULT_PROFIT_PERCENT || 10);

  let authClient = null;
  let sheets = null;
  let SHEETS_READY = false;
  let SERVICE_ACCOUNT_EMAIL = '';

  function fatal(msg, err) {
    consoleLogger.error('\n=== FATAL: Google Sheets initialization failed ===');
    consoleLogger.error('Reason:', msg);
    if (err) consoleLogger.error('Error details:', err && (err.message || err));
    consoleLogger.error('Action: Periksa credentials.json, share spreadsheet ke service account email, dan pastikan SPREADSHEET_ID benar.');
    process.exit(1);
  }

  async function initGoogleSheetsOrExit() {
    try {
      if (!fs.existsSync(CREDENTIALS_PATH)) {
        return fatal(`File credentials.json tidak ditemukan di: ${CREDENTIALS_PATH}`);
      }
      const raw = fs.readFileSync(CREDENTIALS_PATH, 'utf8');
      const creds = raw ? JSON.parse(raw) : {};
      SERVICE_ACCOUNT_EMAIL = creds.client_email || '';
      if (!SERVICE_ACCOUNT_EMAIL) return fatal('credentials.json bukan service account key yang valid (tidak ditemukan "client_email").');

      const auth = new google.auth.GoogleAuth({
        keyFile: CREDENTIALS_PATH,
        scopes: ['https://www.googleapis.com/auth/spreadsheets'],
      });
      const client = await auth.getClient();
      sheets = google.sheets({ version: 'v4', auth: client });

      // quick check read on AKUN!A2:A2 (sheet must exist)
      try {
        await sheets.spreadsheets.values.get({
          spreadsheetId: SPREADSHEET_ID,
          range: 'AKUN!A2:A2'
        });
        SHEETS_READY = true;
        consoleLogger.log('Google Sheets OK — akses ke SPREADSHEET_ID berhasil.');
        consoleLogger.log('Service account email:', SERVICE_ACCOUNT_EMAIL);
        consoleLogger.log('Using layanan sheet:', LAYANAN_SHEET_NAME);

        // Try fill default profit column J (best-effort)
        try {
          await fillDefaultProfitColumnJ();
          consoleLogger.log(`fillDefaultProfitColumnJ: selesai (default % = ${DEFAULT_PROFIT_PERCENT}%).`);
        } catch (efp) {
          consoleLogger.warn('fillDefaultProfitColumnJ gagal:', efp && (efp.message || efp));
        }

      } catch (errRange) {
        if (errRange && errRange.code) {
          if (errRange.code === 403) fatal('Akses ditolak (403). Pastikan spreadsheet dibagikan ke service account (Editor).', errRange);
          else if (errRange.code === 404) fatal('Spreadsheet tidak ditemukan (404). Periksa SPREADSHEET_ID Anda.', errRange);
        }
        fatal('Gagal mengakses spreadsheet. Lihat error detail.', errRange);
      }
    } catch (e) {
      fatal('Google auth/init gagal (credentials salah / environment tidak mendukung).', e);
    }
  }

  function checkSheetsReady() { return !!SHEETS_READY; }
  function getServiceAccountEmail() { return SERVICE_ACCOUNT_EMAIL || ''; }

  // --- helpers for safe string coercion
  function safeCellValue(v) {
    if (v === undefined || v === null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    try { return typeof v === 'object' ? JSON.stringify(v) : String(v); } catch (e) { return String(v); }
  }

  // ---------- Sheet range constants ----------
  const USERS_SHEET_RANGE = 'AKUN!A2:E';
  const LAYANAN_SHEET_RANGE_A2_J = `${LAYANAN_SHEET_NAME}!A2:J`;
  const LAYANAN_SHEET_RANGE_A_J = `${LAYANAN_SHEET_NAME}!A:J`;
  const ORDERS_RANGE_A_K = `${ORDERS_SHEET_NAME}!A:K`;
  const ORDERS_RANGE_A2_K = `${ORDERS_SHEET_NAME}!A2:K`;
  const ORDERSSUNTIK1_RANGE_A_M = `${ORDERSSUNTIK1_SHEET_NAME}!A:M`;
  const ORDERSSUNTIK1_RANGE_A2_M = `${ORDERSSUNTIK1_SHEET_NAME}!A2:M`;
  const MEDANPEDIA_RANGE_A2_L = `${MEDANPEDIA_SERVICES_SHEET}!A2:L`;
  const MEDANPEDIA_RANGE_A_L = `${MEDANPEDIA_SERVICES_SHEET}!A:L`;

  // INFORMASI ranges (A..I)
  const INFORMASI_RANGE_A2_I = `${INFORMASI_SHEET_NAME}!A2:I`;
  const INFORMASI_RANGE_A_I = `${INFORMASI_SHEET_NAME}!A:I`;

  // RIWAYATDEPO ranges (A..H)
  const RIWAYATDEPO_SHEET_NAME = 'RIWAYATDEPO';
  const RIWAYATDEPO_RANGE_A2_H = `${RIWAYATDEPO_SHEET_NAME}!A2:H`;
  const RIWAYATDEPO_RANGE_A_H = `${RIWAYATDEPO_SHEET_NAME}!A:H`;

  // ---------- function: fillDefaultProfitColumnJ ----------
  async function fillDefaultProfitColumnJ() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    try {
      const res = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: LAYANAN_SHEET_RANGE_A2_J
      });
      const rows = (res && res.data && res.data.values) || [];
      if (!rows || rows.length === 0) return { updated: 0 };

      let updatedCount = 0;
      const updates = [];
      for (let idx = 0; idx < rows.length; idx++) {
        const r = rows[idx] || [];
        const priceRaw = (typeof r[4] !== 'undefined') ? r[4] : '';
        const profitRaw = (typeof r[9] !== 'undefined') ? r[9] : ''; // kolom J
        const rowNumber = idx + 2; // because A2 is row 2

        const priceNum = Number(String(priceRaw).replace(/[^\d\.\-]/g,'')) || 0;
        if (profitRaw !== undefined && String(profitRaw).trim() !== '') continue;

        const defaultProfit = Math.round((priceNum * DEFAULT_PROFIT_PERCENT) / 100);
        const targetRange = `${LAYANAN_SHEET_NAME}!J${rowNumber}:J${rowNumber}`;
        updates.push({ range: targetRange, values: [ [ String(defaultProfit) ] ] });
        updatedCount++;
      }

      if (updates.length === 0) return { updated: 0 };

      const resource = {
        valueInputOption: 'RAW',
        data: updates.map(u => ({ range: u.range, values: u.values }))
      };
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: SPREADSHEET_ID,
        requestBody: resource
      });

      return { updated: updatedCount };
    } catch (e) {
      consoleLogger.warn('fillDefaultProfitColumnJ error', e && (e.message || e));
      throw e;
    }
  }

  // ---------- Users ----------
  async function getAllUsers() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: USERS_SHEET_RANGE });
    const rows = res.data.values || [];
    return rows.map(r => ({ id: r[0] || '', username: r[1] || '', password: r[2] || '', role: (r[3] || 'user').toLowerCase(), wallet: r[4] || '0' }));
  }

  async function findUserByUsername(username) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: USERS_SHEET_RANGE });
    const rows = res.data.values || [];
    for (let idx=0; idx<rows.length; idx++) {
      const r = rows[idx];
      const uname = r[1] || '';
      if (uname === username) {
        const user = { id: r[0] || '', username: uname, password: r[2] || '', role: (r[3] || 'user').toLowerCase(), wallet: r[4] || '0' };
        return { user, rowIndexAbsolute: idx+2, rowValues: r };
      }
    }
    return null;
  }

  async function findUserById(id) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: USERS_SHEET_RANGE });
    const rows = res.data.values || [];
    for (let idx=0; idx<rows.length; idx++) {
      const r = rows[idx];
      const rid = r[0] || '';
      if (String(rid) === String(id)) {
        const user = { id: rid, username: r[1] || '', password: r[2] || '', role: (r[3] || 'user').toLowerCase(), wallet: r[4] || '0' };
        return { user, rowIndexAbsolute: idx+2, rowValues: r };
      }
    }
    return null;
  }

  async function appendUserRow({ id, username, password, role='user', wallet='0' }) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const row = [ safeCellValue(id), safeCellValue(username), safeCellValue(password), safeCellValue(role), safeCellValue(wallet) ];
    const res = await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: 'AKUN!A:E',
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [row] }
    });
    return res.data;
  }

  async function updateUserById(id, updates = {}) {
    const found = await findUserById(id);
    if (!found) throw new Error('not_found');
    const existing = found.rowValues || [];
    const merged = [
      safeCellValue(existing[0] || updates.id || ''),
      safeCellValue((updates.username !== undefined) ? updates.username : (existing[1] || '')),
      safeCellValue((updates.password !== undefined) ? updates.password : (existing[2] || '')),
      safeCellValue((updates.role !== undefined) ? updates.role : (existing[3] || '')),
      safeCellValue((updates.wallet !== undefined) ? updates.wallet : (existing[4] || ''))
    ];
    const targetRange = `AKUN!A${found.rowIndexAbsolute}:E${found.rowIndexAbsolute}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: [merged] }
    });
    return true;
  }

  // ---------- Layanan (A..J) ----------
  async function findLayananRowByIdAndService(id_country, service_id) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const range = LAYANAN_SHEET_RANGE_A2_J;
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range });
    const rows = res.data.values || [];
    for (let idx=0; idx<rows.length; idx++) {
      const r = rows[idx];
      const existing_id_country = (r[0] || '');
      const existing_service_id = (r[1] || '');
      if (String(existing_id_country) === String(id_country) && String(existing_service_id) === String(service_id)) {
        return { rowIndexAbsolute: idx+2, rowValues: r };
      }
    }
    return null;
  }

  async function updateLayananRowByRowNumber(rowNumber, valuesArrayAtoJ) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const newRow = new Array(10).fill('');
    for (let i=0; i<10; i++) {
      newRow[i] = safeCellValue(valuesArrayAtoJ && typeof valuesArrayAtoJ[i] !== 'undefined' ? valuesArrayAtoJ[i] : '');
    }
    const targetRange = `${LAYANAN_SHEET_NAME}!A${rowNumber}:J${rowNumber}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: [newRow] }
    });
    return true;
  }

  async function appendLayananRow(valuesArrayAtoJ) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const vals = [ (valuesArrayAtoJ || new Array(10).fill('')).slice(0,10).map(v => safeCellValue(v)) ];
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: LAYANAN_SHEET_RANGE_A_J,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: vals }
    });
    return true;
  }

  async function getAllLayanan() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const range = LAYANAN_SHEET_RANGE_A2_J;
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range });
    const rows = res.data.values || [];
    try { consoleLogger && consoleLogger.log && consoleLogger.log('getAllLayanan: rows found =', rows.length); } catch (e) {}
    return rows.map((r, idx) => {
      const id_country = r[0] || '';
      const service_id = r[1] || '';
      const country = r[2] || '';
      const name = r[3] || '';
      const price_raw = r[4] !== undefined ? r[4] : '';
      const profit_raw = r[9] !== undefined ? r[9] : '';
      const total_raw = r[6] !== undefined ? r[6] : '';
      const stock_raw = r[7] !== undefined ? r[7] : '';
      const icon = r[8] || '';
      const availableRaw = r[5];
      const priceNum = Number(String(price_raw).replace(/[^\d\-\.]/g,'')) || 0;
      let profitNum = 0;
      if (profit_raw !== '' && profit_raw !== undefined && profit_raw !== null) {
        const pr = String(profit_raw).trim();
        const pctMatch = pr.match(/^(-?\d+(?:\.\d+)?)\s*%$/);
        if (pctMatch) {
          const pct = Number(pctMatch[1]) || 0;
          profitNum = Math.round((priceNum * pct) / 100);
        } else {
          profitNum = Number(String(pr).replace(/[^\d\-\.]/g,'')) || 0;
        }
      } else {
        profitNum = Math.round((priceNum * DEFAULT_PROFIT_PERCENT) / 100);
      }
      const totalNum = Number(String(total_raw).replace(/[^\d\-\.]/g,'')) || (priceNum + profitNum);
      const stockNum = (stock_raw === '' ? '' : Number(String(stock_raw).replace(/[^\d\-\.]/g,'')));
      const available = String(availableRaw || '').trim().toLowerCase() === 'true';
      return {
        rowNumber: idx+2,
        id_country, service_id, country, name,
        price: priceNum, profit: profitNum, total: totalNum,
        stock: stock_raw === '' ? '' : stockNum,
        available, icon, rawRow: r
      };
    });
  }

  async function getLayananByRowNumber(rowNumber) {
    const list = await getAllLayanan();
    return list.find(x => Number(x.rowNumber) === Number(rowNumber)) || null;
  }

  // ---------- Orders (A..K) - legacy for 1ORDERS ----------
  async function appendOrderRow(valuesArray) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const colsCount = Math.max(6, (valuesArray && valuesArray.length) || 6);
    const cols = new Array(colsCount).fill('');
    for (let i=0; i<colsCount; i++) cols[i] = safeCellValue(valuesArray[i]);
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: ORDERS_RANGE_A_K,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [cols] }
    });
    return true;
  }

  async function getAllOrdersRaw() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const range = ORDERS_RANGE_A2_K;
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range });
    return res.data.values || [];
  }

  async function getOrderByRowNumber(rowNumber) {
    const rows = await getAllOrdersRaw();
    const idx = Number(rowNumber) - 2;
    if (idx < 0 || idx >= rows.length) return null;
    const r = rows[idx];
    return {
      rowNumber: Number(rowNumber),
      rawRow: r,
      ownerId: String(r[0]||''),
      ownerUsername: String(r[1]||''),
      orderid: String(r[2]||''),
      nomor: String(r[3]||''),
      extraE: String(r[4]||''),
      nama_layanan: String(r[5]||''),
      harga: String(r[6]||''),
      country: String(r[7]||''),
      status: String(r[8]||''),
      sms: (r[9] === undefined || r[9] === null) ? '' : String(r[9]),
      timestamp: String(r[10]||'')
    };
  }

  async function findOrderRowByExternalId(externalId) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const rows = await getAllOrdersRaw();
    for (let idx=0; idx<rows.length; idx++) {
      const r = rows[idx];
      const oid = r[2] || '';
      if (String(oid) === String(externalId)) {
        return { rowNumber: idx+2, rowValues: r };
      }
    }
    return null;
  }

  async function updateOrderStatusByRow(rowNumber, status) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${ORDERS_SHEET_NAME}!I${rowNumber}:I${rowNumber}`; // I
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: [[ safeCellValue(status) ]] }
    });
    return true;
  }

  async function setOrderTimestampByRow(rowNumber, ts) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${ORDERS_SHEET_NAME}!K${rowNumber}:K${rowNumber}`; // K
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: [[ safeCellValue(ts) ]] }
    });
    return true;
  }

  async function updateOrderSmsByRow(rowNumber, smsText) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${ORDERS_SHEET_NAME}!J${rowNumber}:J${rowNumber}`; // J
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: [[ safeCellValue(smsText) ]] }
    });
    return true;
  }

  async function getActiveOtpOrders() {
    const rows = await getAllOrdersRaw();
    const out = [];
    for (let idx=0; idx<rows.length; idx++) {
      const r = rows[idx];
      const status = String(r[8] || '').toLowerCase();
      if (!status || status === '' || status === 'pending' || status === 'processing') {
        out.push({
          rowNumber: idx+2,
          rawRow: r,
          orderid: String(r[2]||''),
          nomor: String(r[3]||''),
          nama_layanan: String(r[5]||''),
          status: String(r[8]||''),
          country: String(r[7]||'')
        });
      }
    }
    return out;
  }

  // ---------- ORDERSSUNTIK1 helpers (A..M) ----------
  async function appendOrderSuntik1(valuesArrayAtoM) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const colsCount = Math.max(13, (valuesArrayAtoM && valuesArrayAtoM.length) || 13);
    const cols = new Array(colsCount).fill('');
    for (let i=0; i<colsCount; i++) cols[i] = safeCellValue(valuesArrayAtoM[i]);
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: ORDERSSUNTIK1_RANGE_A_M,
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [cols] }
    });
    return true;
  }

  async function getAllOrdersSuntik1() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const range = ORDERSSUNTIK1_RANGE_A2_M;
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range });
    return res.data.values || [];
  }

  async function findOrderSuntik1ByExternalId(externalId) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const rows = await getAllOrdersSuntik1();
    for (let idx=0; idx<rows.length; idx++) {
      const r = rows[idx];
      const oid = r[2] || '';
      if (String(oid) === String(externalId)) {
        return { rowNumber: idx+2, rowValues: r };
      }
    }
    return null;
  }

  async function updateOrderSuntik1StatusByRow(rowNumber, status) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${ORDERSSUNTIK1_SHEET_NAME}!F${rowNumber}:F${rowNumber}`; // F is status
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: [[ safeCellValue(status) ]] }
    });
    return true;
  }

  async function updateOrderSuntik1RefillAndTimestampByRow(rowNumber, refillText, timestampText) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const rangeH = `${ORDERSSUNTIK1_SHEET_NAME}!H${rowNumber}:H${rowNumber}`; // H
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: rangeH,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[ safeCellValue(timestampText) ]] }
    });
    const rangeK = `${ORDERSSUNTIK1_SHEET_NAME}!K${rowNumber}:K${rowNumber}`; // K
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: rangeK,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[ safeCellValue(refillText) ]] }
    });
    return true;
  }

  async function updateOrderSuntik1StatusAndRemainsByRow(rowNumber, statusValue, remainsValue) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const resource = {
      valueInputOption: 'USER_ENTERED',
      data: [
        { range: `${ORDERSSUNTIK1_SHEET_NAME}!F${rowNumber}:F${rowNumber}`, values: [[ safeCellValue(statusValue) ]] },
        { range: `${ORDERSSUNTIK1_SHEET_NAME}!M${rowNumber}:M${rowNumber}`, values: [[ safeCellValue(remainsValue) ]] }
      ]
    };
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: resource
    });
    return true;
  }

  async function updateOrderSuntik1ColsIAndJByRow(rowNumber, colIValue, colJValue) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${ORDERSSUNTIK1_SHEET_NAME}!I${rowNumber}:J${rowNumber}`; // I and J
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[ safeCellValue(colIValue), safeCellValue(colJValue) ]] }
    });
    return true;
  }

  async function updateOrderSuntik1RemainsByRow(rowNumber, remainsValue) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${ORDERSSUNTIK1_SHEET_NAME}!M${rowNumber}:M${rowNumber}`; // M
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[ safeCellValue(remainsValue) ]] }
    });
    return true;
  }

  async function updateOrderSuntik1ColLByRow(rowNumber, statusText) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${ORDERSSUNTIK1_SHEET_NAME}!L${rowNumber}:L${rowNumber}`; // L
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[ safeCellValue(statusText) ]] }
    });
    return true;
  }

  async function updateOrderSuntik1WriteFGHByRow(rowNumber, { status, refillText, timestamp } = {}) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const data = [];
    if (typeof status !== 'undefined') {
      data.push({ range: `${ORDERSSUNTIK1_SHEET_NAME}!F${rowNumber}:F${rowNumber}`, values: [[ safeCellValue(status) ]] });
    }
    if (typeof timestamp !== 'undefined') {
      data.push({ range: `${ORDERSSUNTIK1_SHEET_NAME}!H${rowNumber}:H${rowNumber}`, values: [[ safeCellValue(timestamp) ]] });
    }
    if (typeof refillText !== 'undefined') {
      data.push({ range: `${ORDERSSUNTIK1_SHEET_NAME}!K${rowNumber}:K${rowNumber}`, values: [[ safeCellValue(refillText) ]] });
    }
    if (data.length === 0) return true;
    const resource = { valueInputOption: 'USER_ENTERED', data };
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: resource
    });
    return true;
  }

  // ---------- ADA key file ----------
  const ADAOTP_KEY_PATH = opts.ADAOTP_KEY_PATH || path.join(__dirname, 'adaotp_key.json');
  function readAdaOtpKey() {
    try {
      if (!fs.existsSync(ADAOTP_KEY_PATH)) return '';
      const raw = fs.readFileSync(ADAOTP_KEY_PATH, 'utf8');
      const j = raw ? JSON.parse(raw) : {};
      return j.key || '';
    } catch (err) {
      consoleLogger.error('readAdaOtpKey error', err && err.message);
      return '';
    }
  }
  function writeAdaOtpKey(key) {
    try {
      fs.writeFileSync(ADAOTP_KEY_PATH, JSON.stringify({ key: String(key || '') }, null, 2), 'utf8');
      return true;
    } catch (err) {
      consoleLogger.error('writeAdaOtpKey error', err && err.message);
      throw err;
    }
  }

  // ---------- Medanpedia credential helper (read only) ----------
  function readMedanpediaCredsFile() {
    try {
      if (!fs.existsSync(MEDANPEDIA_KEY_PATH)) return { api_id:'', api_key:'', profit_default:'' };
      const raw = fs.readFileSync(MEDANPEDIA_KEY_PATH, 'utf8');
      const j = raw ? JSON.parse(raw) : {};
      return { api_id: String(j.api_id || ''), api_key: String(j.api_key || ''), profit_default: String(j.profit_default || '') };
    } catch (e) {
      consoleLogger.warn('readMedanpediaCredsFile error', e && (e.message || e));
      return { api_id:'', api_key:'', profit_default:'' };
    }
  }

  // ---------- Medanpedia Services helpers (A..L) ----------
  async function findMedanpediaServiceRowById(id) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const range = MEDANPEDIA_RANGE_A2_L;
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range });
    const rows = res.data.values || [];
    for (let idx=0; idx<rows.length; idx++) {
      const r = rows[idx];
      const existingId = r[0] || '';
      if (String(existingId) === String(id)) {
        return { rowIndexAbsolute: idx+2, rowValues: r };
      }
    }
    return null;
  }

  async function appendMedanpediaService({ id, name, price, category, min, max, rawJson, added_by, added_at, profitRaw, type }) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const SHEET_NAME = MEDANPEDIA_SERVICES_SHEET;
    const priceNum = Number(String(price || '').replace(/[^\d\-\.]/g,'')) || 0;

    let profitRawToUse = (profitRaw !== undefined && profitRaw !== null) ? String(profitRaw).trim() : '';
    if (!profitRawToUse) {
      const creds = readMedanpediaCredsFile();
      if (creds && creds.profit_default) profitRawToUse = String(creds.profit_default).trim();
    }

    let profitNum = 0;
    if (profitRawToUse) {
      const pr = profitRawToUse;
      const pctMatch = pr.match(/^(-?\d+(?:\.\d+)?)\s*%$/);
      if (pctMatch) {
        const pct = Number(pctMatch[1]) || 0;
        profitNum = Math.round((priceNum * pct) / 100);
      } else {
        const cleaned = pr.replace(/[^0-9\.\-]/g,'');
        profitNum = Number(cleaned) || 0;
      }
    } else {
      profitNum = Math.round((priceNum * DEFAULT_PROFIT_PERCENT) / 100);
      profitRawToUse = `${DEFAULT_PROFIT_PERCENT}%`;
    }

    const total = priceNum + profitNum;
    const typeVal = (typeof type !== 'undefined' && type !== null) ? String(type) : '';

    const values = [
      [
        safeCellValue(id || ''),            // A
        safeCellValue(name || ''),          // B
        safeCellValue(price || ''),         // C
        safeCellValue(category || ''),      // D
        safeCellValue(min || ''),           // E
        safeCellValue(max || ''),           // F
        safeCellValue(rawJson || ''),       // G
        safeCellValue(added_by || ''),      // H
        safeCellValue(added_at || ''),      // I
        safeCellValue(profitRawToUse || ''),// J
        safeCellValue(String(total || 0)),  // K
        safeCellValue(typeVal || '')        // L (new)
      ]
    ];
    const resource = { values };
    try {
      const resp = await sheets.spreadsheets.values.append({
        spreadsheetId: SPREADSHEET_ID,
        range: `${SHEET_NAME}!A:A`,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: resource
      });
      const updatedRange = (resp && resp.data && resp.data.updates && resp.data.updates.updatedRange) || null;
      let rowNumber = null;
      if (updatedRange) {
        const m = updatedRange.match(/!A(\d+):/);
        if (m && m[1]) rowNumber = Number(m[1]);
      }
      return { ok:true, rowNumber };
    } catch (err) {
      consoleLogger.error('appendMedanpediaService error', err && (err.message || err));
      throw err;
    }
  }

  async function getAllMedanpediaServices() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const SHEET_NAME = MEDANPEDIA_SERVICES_SHEET;
    try {
      const resp = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: MEDANPEDIA_RANGE_A2_L
      });
      const rows = (resp && resp.data && resp.data.values) || [];
      const mapped = rows.map((r, i) => {
        const priceRaw = r[2] || '';
        const profitRaw = r[9] || ''; // J
        const totalRaw = r[10] || ''; // K
        const typeRaw = r[11] || ''; // L (new)
        const priceNum = Number(String(priceRaw).replace(/[^\d\-\.]/g,'')) || 0;

        let profitNum = 0;
        if (profitRaw !== '' && profitRaw !== undefined && profitRaw !== null) {
          const pr = String(profitRaw).trim();
          const pctMatch = pr.match(/^(-?\d+(?:\.\d+)?)\s*%$/);
          if (pctMatch) {
            const pct = Number(pctMatch[1]) || 0;
            profitNum = Math.round((priceNum * pct) / 100);
          } else {
            profitNum = Number(String(pr).replace(/[^\d\-\.]/g,'')) || 0;
          }
        } else {
          profitNum = Math.round((priceNum * DEFAULT_PROFIT_PERCENT) / 100);
        }

        const totalNum = Number(String(totalRaw).replace(/[^\d\-\.]/g,'')) || (priceNum + profitNum);

        return {
          rowNumber: i + 2,
          id: r[0] || '',
          name: r[1] || '',
          price: priceNum,
          category: r[3] || '',
          min: r[4] || '',
          max: r[5] || '',
          rawJson: r[6] || '',
          added_by: r[7] || '',
          added_at: r[8] || '',
          profitRaw: profitRaw || '',
          profit: profitNum,
          total: totalNum,
          type: typeRaw || '',
          rawRow: r
        };
      });
      return mapped;
    } catch (err) {
      consoleLogger.error('getAllMedanpediaServices error', err && (err.message || err));
      throw err;
    }
  }

  async function deleteMedanpediaServiceById(id) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    if (!id) return { deletedCount: 0 };
    const found = await findMedanpediaServiceRowById(id);
    if (!found) return { deletedCount: 0 };
    const rowNum = found.rowIndexAbsolute;
    const targetRange = `${MEDANPEDIA_SERVICES_SHEET}!A${rowNum}:L${rowNum}`;
    const emptyRow = new Array(12).fill('');
    try {
      await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: targetRange,
        valueInputOption: 'RAW',
        requestBody: { values: [ emptyRow ] }
      });
      return { deletedCount: 1, rowNumber: rowNum };
    } catch (err) {
      consoleLogger.error('deleteMedanpediaServiceById error', err && (err.message || err));
      throw err;
    }
  }

  async function updateMedanpediaRowByRowNumber(rowNumber, valuesArrayAtoL) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    if (!rowNumber || rowNumber < 2) throw new Error('invalid_rowNumber');

    const arr = (valuesArrayAtoL || []).slice(0, 12);
    const newRow = new Array(12).fill('');
    for (let i=0;i<12;i++) {
      newRow[i] = safeCellValue(typeof arr[i] !== 'undefined' ? arr[i] : '');
    }

    const priceRaw = newRow[2] || '';
    const profitRaw = newRow[9] || '';
    const priceNum = Number(String(priceRaw).replace(/[^\d\-\.]/g,'')) || 0;
    let profitNum = 0;
    if (profitRaw && String(profitRaw).trim() !== '') {
      const pr = String(profitRaw).trim();
      const pctMatch = pr.match(/^(-?\d+(?:\.\d+)?)\s*%$/);
      if (pctMatch) {
        profitNum = Math.round((priceNum * Number(pctMatch[1])) / 100);
      } else {
        profitNum = Number(String(profitRaw).replace(/[^\d\-\.]/g,'')) || 0;
      }
    } else {
      profitNum = Math.round((priceNum * DEFAULT_PROFIT_PERCENT) / 100);
    }

    if (!newRow[10] || String(newRow[10]).trim() === '') {
      newRow[10] = String(priceNum + profitNum);
    }

    const targetRange = `${MEDANPEDIA_SERVICES_SHEET}!A${rowNumber}:L${rowNumber}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: [ newRow ] }
    });
    return true;
  }

  // ---------- INFORMASI sheet helpers ----------
  // INFORMASI layout:
  // A: suntik.title, B: suntik.text, C: suntik.informasi
  // D: nokos.title,  E: nokos.text,  F: nokos.informasi
  // G: pemberitahuan.title, H: pemberitahuan.text
  // I: reserved (kosong / cadangan)

  /**
   * Read all INFORMASI rows as array of objects
   */
  async function getAllInformasiRows() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    try {
      const resp = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: INFORMASI_RANGE_A2_I
      });
      const rows = (resp && resp.data && resp.data.values) || [];
      return rows.map((r, i) => {
        const pad = new Array(9).fill('');
        for (let k=0; k<Math.min(r.length,9); k++) pad[k] = r[k];
        return {
          rowNumber: i + 2,
          suntik: { title: pad[0] || '', text: pad[1] || '', informasi: pad[2] || '' },
          nokos:  { title: pad[3] || '', text: pad[4] || '', informasi: pad[5] || '' },
          pemberitahuan: { title: pad[6] || '', text: pad[7] || '' },
          rawRow: pad
        };
      });
    } catch (e) {
      consoleLogger && consoleLogger.error && consoleLogger.error('getAllInformasiRows error', e && (e.message || e));
      throw e;
    }
  }

  /**
   * Find row by section and title (case-insensitive trim)
   * returns { rowNumber, rowValues } or null
   */
  async function findInformasiRowBySectionAndTitle(section, title) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    section = String(section || '').toLowerCase();
    title = String(title || '').trim().toLowerCase();
    if (!title) return null;
    const rows = await getAllInformasiRows();
    for (const r of rows) {
      if (section === 'suntik') {
        const t = String(r.suntik.title || '').trim().toLowerCase();
        if (t && t === title) return { rowNumber: r.rowNumber, rowValues: r.rawRow.slice() };
      } else if (section === 'nokos') {
        const t = String(r.nokos.title || '').trim().toLowerCase();
        if (t && t === title) return { rowNumber: r.rowNumber, rowValues: r.rawRow.slice() };
      } else if (section === 'pemberitahuan') {
        const t = String(r.pemberitahuan.title || '').trim().toLowerCase();
        if (t && t === title) return { rowNumber: r.rowNumber, rowValues: r.rawRow.slice() };
      }
    }
    return null;
  }

  /**
   * Upsert an item into INFORMASI.
   * - For `pemberitahuan`: title required (same as before).
   * - For `suntik`/`nokos`: title optional.
   *   If title provided -> update by title.
   *   If title empty but `informasi` provided -> write to first available informasi cell (don't overwrite titles/texts).
   *   If no available informasi cell -> append new row and set informasi column only.
   *
   * payload:
   *   section: 'suntik'|'nokos'|'pemberitahuan'
   *   title, text, informasi (informasi used only for suntik/nokos)
   */
  async function upsertInformasiItem(section, { title = '', text = '', informasi = '' } = {}) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    section = String(section || '').toLowerCase();
    title = String(title || '').trim();
    text = String(text || '').trim();
    informasi = String(informasi || '').trim();

    // validation:
    if (section === 'pemberitahuan') {
      if (!title) throw new Error('title_required');
    } else {
      // nokos/suntik: require at least one of title/text/informasi
      if (!title && !text && !informasi) throw new Error('nothing_to_save');
    }

    // column index mapping (0-based)
    // A:0 B:1 C:2 | D:3 E:4 F:5 | G:6 H:7 I:8
    const sectionCols = {
      'suntik': { idxs: [0,1,2], checkIdx: 0 },      // checkIdx used for fallback "first empty title slot"
      'nokos':  { idxs: [3,4,5], checkIdx: 3 },
      'pemberitahuan': { idxs: [6,7], checkIdx: 6 }
    };
    const cols = sectionCols[section];
    if (!cols) throw new Error('invalid_section');

    consoleLogger.log(`[upsertInformasiItem] section=${section} title="${title}" informasi="${String(informasi).slice(0,50)}"`);

    // If title provided -> behave as previous (update if exists by title)
    if (title) {
      const found = await findInformasiRowBySectionAndTitle(section, title);
      if (found) {
        consoleLogger.log(`[upsertInformasiItem] found existing at row ${found.rowNumber}, updating`);
        const row = (found.rowValues || new Array(9).fill('')).slice();
        while (row.length < 9) row.push('');
        if (section === 'pemberitahuan') {
          row[cols.idxs[0]] = safeCellValue(title);
          row[cols.idxs[1]] = safeCellValue(text);
        } else {
          // update title/text/informasi on that row (title may be provided)
          row[cols.idxs[0]] = safeCellValue(title);
          row[cols.idxs[1]] = safeCellValue(text);
          row[cols.idxs[2]] = safeCellValue(informasi);
        }
        const targetRange = `${INFORMASI_SHEET_NAME}!A${found.rowNumber}:I${found.rowNumber}`;
        await sheets.spreadsheets.values.update({
          spreadsheetId: SPREADSHEET_ID,
          range: targetRange,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [ row ] }
        });
        consoleLogger.log(`[upsertInformasiItem] updated row ${found.rowNumber}`);
        return { ok:true, rowNumber: found.rowNumber, updated: true };
      }
      // else fallthrough to write into empty slot / append (so title-provided but not found still writes)
    }

    // If title empty but informasi present for suntik/nokos => write to first available informasi cell (don't overwrite titles)
    if (!title && informasi && (section === 'suntik' || section === 'nokos')) {
      // Read all rows A2:I
      const respAll = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: INFORMASI_RANGE_A2_I
      });
      const allRows = (respAll && respAll.data && respAll.data.values) || [];

      // pad to 9 columns
      for (let i=0;i<allRows.length;i++) {
        while (allRows[i].length < 9) allRows[i].push('');
      }

      // informasi column index in row array
      const informasiColIdx = cols.idxs[2]; // 2 for suntik (C), 5 for nokos (F)

      // try find first row where informasi column for section is empty
      let targetIndex = -1;
      for (let i=0;i<allRows.length;i++) {
        const val = String(allRows[i][informasiColIdx] || '').trim();
        if (val === '') { targetIndex = i; break; }
      }

      if (targetIndex === -1) {
        // no empty informasi cell found -> append new row
        const newRow = new Array(9).fill('');
        newRow[informasiColIdx] = safeCellValue(informasi);
        // append via update to the next row number
        const sheetRowNumber = allRows.length + 2;
        const targetRange = `${INFORMASI_SHEET_NAME}!A${sheetRowNumber}:I${sheetRowNumber}`;
        await sheets.spreadsheets.values.update({
          spreadsheetId: SPREADSHEET_ID,
          range: targetRange,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [ newRow ] }
        });
        consoleLogger.log(`[upsertInformasiItem] appended informasi to new row ${sheetRowNumber} for section ${section}`);
        return { ok:true, rowNumber: sheetRowNumber, appended: true };
      } else {
        // write only informasi column for that existing row, preserving title/text present there
        const sheetRowNumber = targetIndex + 2;
        // read full row (to avoid clobber other columns)
        const respRow = await sheets.spreadsheets.values.get({
          spreadsheetId: SPREADSHEET_ID,
          range: `${INFORMASI_SHEET_NAME}!A${sheetRowNumber}:I${sheetRowNumber}`
        });
        const rowVals = (respRow && respRow.data && respRow.data.values && respRow.data.values[0]) ? respRow.data.values[0].slice() : new Array(9).fill('');
        while (rowVals.length < 9) rowVals.push('');
        rowVals[informasiColIdx] = safeCellValue(informasi); // set only informasi
        const targetRange = `${INFORMASI_SHEET_NAME}!A${sheetRowNumber}:I${sheetRowNumber}`;
        await sheets.spreadsheets.values.update({
          spreadsheetId: SPREADSHEET_ID,
          range: targetRange,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [ rowVals ] }
        });
        consoleLogger.log(`[upsertInformasiItem] wrote informasi to existing row ${sheetRowNumber} for section ${section}`);
        return { ok:true, rowNumber: sheetRowNumber, updated: true, note: 'wrote_informasi_only' };
      }
    }

    // Fallback: original behavior (title empty or other cases) -> find first empty slot for the section or append
    const respAll2 = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: INFORMASI_RANGE_A2_I
    });
    const allRows2 = (respAll2 && respAll2.data && respAll2.data.values) || [];
    for (let i=0;i<allRows2.length;i++) while (allRows2[i].length < 9) allRows2[i].push('');

    const checkIdx = cols.checkIdx; // this points to title column for section (0 or 3 or 6)
    let targetIndex2 = -1;
    for (let i=0;i<allRows2.length;i++) {
      if (String(allRows2[i][checkIdx] || '').trim() === '') {
        targetIndex2 = i;
        break;
      }
    }

    const sheetRowNumber2 = (targetIndex2 === -1) ? (allRows2.length + 2) : (targetIndex2 + 2);
    const writeRow = (targetIndex2 === -1) ? new Array(9).fill('') : allRows2[targetIndex2].slice();
    if (writeRow.length < 9) while (writeRow.length < 9) writeRow.push('');

    if (section === 'pemberitahuan') {
      writeRow[6] = safeCellValue(title);
      writeRow[7] = safeCellValue(text);
    } else {
      writeRow[cols.idxs[0]] = safeCellValue(title || '');
      writeRow[cols.idxs[1]] = safeCellValue(text || '');
      writeRow[cols.idxs[2]] = safeCellValue(informasi || '');
    }

    const targetRangeFinal = `${INFORMASI_SHEET_NAME}!A${sheetRowNumber2}:I${sheetRowNumber2}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRangeFinal,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [ writeRow ] }
    });

    consoleLogger.log(`[upsertInformasiItem] wrote section=${section} title="${title}" to row ${sheetRowNumber2}`);
    return { ok:true, rowNumber: sheetRowNumber2, appended: (targetIndex2 === -1) };
  }

  /**
   * Delete (clear) a section item by title.
   * Behavior: find the matching row for the section, then SHIFT UP all rows BELOW it
   * for the section's columns so there is no gap. The last row's section columns are cleared.
   * Other sections' columns are preserved.
   */
  async function deleteInformasiItemBySectionAndTitle(section, title) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    section = String(section || '').toLowerCase();
    title = String(title || '').trim();
    if (!title) throw new Error('title_required');

    // mapping kolom untuk tiap section (0-based)
    const colsMap = {
      'suntik': [0,1,2],
      'nokos': [3,4,5],
      'pemberitahuan': [6,7]
    };
    const colsToShift = colsMap[section];
    if (!colsToShift) throw new Error('invalid_section');

    // Ambil semua baris A2:I
    const respAll = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: INFORMASI_RANGE_A2_I
    });
    const allRows = (respAll && respAll.data && respAll.data.values) || [];

    // pad setiap row ke panjang 9
    for (let i=0;i<allRows.length;i++) {
      while (allRows[i].length < 9) allRows[i].push('');
    }

    // cari baris yang cocok (case-insensitive) untuk section
    let foundIndex = -1;
    const normalizedTitle = title.trim().toLowerCase();
    for (let i=0;i<allRows.length;i++) {
      const r = allRows[i];
      let t = '';
      if (section === 'suntik') t = String(r[0] || '').trim().toLowerCase();
      else if (section === 'nokos') t = String(r[3] || '').trim().toLowerCase();
      else if (section === 'pemberitahuan') t = String(r[6] || '').trim().toLowerCase();
      if (t === normalizedTitle) { foundIndex = i; break; }
    }

    if (foundIndex === -1) return { ok:false, msg:'not_found' };

    const originalRowNumber = foundIndex + 2; // because array index 0 -> sheet row 2

    // If only one row in sheet: just clear the section columns in that row and write back
    if (allRows.length === 1) {
      for (const c of colsToShift) allRows[0][c] = '';
      await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_NAME,
        range: `${INFORMASI_SHEET_NAME}!A2:I2`,
        valueInputOption: 'RAW',
        requestBody: { values: [ allRows[0] ] }
      });
      const allEmpty = allRows[0].every(v => String(v || '').trim() === '');
      return { ok:true, rowNumber: originalRowNumber, shifted: false, rowDeleted: allEmpty };
    }

    // lakukan shift: untuk i = foundIndex .. len-2 => allRows[i][cols] = allRows[i+1][cols]
    for (let i = foundIndex; i < allRows.length - 1; i++) {
      for (const c of colsToShift) {
        allRows[i][c] = (allRows[i+1] && typeof allRows[i+1][c] !== 'undefined') ? allRows[i+1][c] : '';
      }
    }
    // kosongkan kolom section di baris terakhir
    const lastIdx = allRows.length - 1;
    for (const c of colsToShift) allRows[lastIdx][c] = '';

    // tulis kembali seluruh blok A2:I{2+allRows.length-1}
    const targetRange = `${INFORMASI_SHEET_NAME}!A2:I${2 + allRows.length - 1}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: allRows }
    });

    return { ok:true, rowNumber: originalRowNumber, shifted: true, rowDeleted: true };
  }

  /**
   * Delete (clear) a section item by rowNumber.
   * Behavior: clear the section columns in the given row, then shift subsequent rows up for that section
   * (so no gaps remain). Preserves other sections' columns.
   */
  async function deleteInformasiItemBySectionAndRow(section, rowNumber) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    section = String(section || '').toLowerCase();
    rowNumber = Number(rowNumber) || 0;
    if (rowNumber < 2) throw new Error('invalid_rowNumber');

    const colsMap = {
      'suntik': [0,1,2],
      'nokos': [3,4,5],
      'pemberitahuan': [6,7]
    };
    const colsToShift = colsMap[section];
    if (!colsToShift) throw new Error('invalid_section');

    // Read all rows once
    const respAll = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: INFORMASI_RANGE_A2_I
    });
    const allRows = (respAll && respAll.data && respAll.data.values) || [];
    // pad
    for (let i=0;i<allRows.length;i++) while (allRows[i].length < 9) allRows[i].push('');

    const idx = rowNumber - 2;
    if (idx < 0 || idx >= allRows.length) return { ok:false, msg:'row_not_found' };

    // shift up from idx .. len-2
    for (let i = idx; i < allRows.length - 1; i++) {
      for (const c of colsToShift) {
        allRows[i][c] = (allRows[i+1] && typeof allRows[i+1][c] !== 'undefined') ? allRows[i+1][c] : '';
      }
    }
    // clear last row's section cols
    const lastIdx = allRows.length - 1;
    for (const c of colsToShift) allRows[lastIdx][c] = '';

    // write back whole block
    const targetRange = `${INFORMASI_SHEET_NAME}!A2:I${2 + allRows.length - 1}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: allRows }
    });

    return { ok:true, rowNumber, shifted:true };
  }

  /**
   * Delete entire A:I row by rowNumber (clear all columns in that row),
   * then compact each section to remove gaps (calls compactInformasiSection for each).
   * Use with caution — this clears all sections stored in that row.
   */
  async function deleteInformasiItemByRowNumber(rowNumber) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    rowNumber = Number(rowNumber) || 0;
    if (rowNumber < 2) throw new Error('invalid_rowNumber');

    // clear A{row}:I{row}
    const emptyRow = new Array(9).fill('');
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${INFORMASI_SHEET_NAME}!A${rowNumber}:I${rowNumber}`,
      valueInputOption: 'RAW',
      requestBody: { values: [ emptyRow ] }
    });

    // compact each section to remove gaps
    await compactInformasiSection('suntik');
    await compactInformasiSection('nokos');
    await compactInformasiSection('pemberitahuan');

    return { ok:true, rowNumber };
  }

  /**
   * Get items for a section (flattened list)
   * NOTE: for nokos/suntik we include rows where title is empty but informasi is present.
   */
  async function getInformasiForSection(section) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const rows = await getAllInformasiRows();
    const out = [];
    section = String(section || '').toLowerCase();
    for (const r of rows) {
      if (section === 'suntik') {
        // include when title OR informasi non-empty
        const titleNonEmpty = String(r.suntik.title || '').trim() !== '';
        const informasiNonEmpty = String(r.suntik.informasi || '').trim() !== '';
        if (titleNonEmpty || informasiNonEmpty) {
          out.push({ title: r.suntik.title, text: r.suntik.text, informasi: r.suntik.informasi, rowNumber: r.rowNumber });
        }
      } else if (section === 'nokos') {
        const titleNonEmpty = String(r.nokos.title || '').trim() !== '';
        const informasiNonEmpty = String(r.nokos.informasi || '').trim() !== '';
        if (titleNonEmpty || informasiNonEmpty) {
          out.push({ title: r.nokos.title, text: r.nokos.text, informasi: r.nokos.informasi, rowNumber: r.rowNumber });
        }
      } else if (section === 'pemberitahuan') {
        if (r.pemberitahuan && String(r.pemberitahuan.title || '').trim() !== '') {
          out.push({ title: r.pemberitahuan.title, text: r.pemberitahuan.text, rowNumber: r.rowNumber });
        }
      }
    }
    return out;
  }

  /**
   * Compact/normalize entries for one section:
   * - collects all non-empty section entries and places them from top (A2..)
   * - preserves other columns as-is (but section columns will be overwritten)
   */
  async function compactInformasiSection(section) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    section = String(section || '').toLowerCase();
    const colsMap = {
      'suntik': [0,1,2],
      'nokos': [3,4,5],
      'pemberitahuan': [6,7]
    };
    const cols = colsMap[section];
    if (!cols) throw new Error('invalid_section');

    // get all rows
    const resp = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: INFORMASI_RANGE_A2_I
    });
    const rows = (resp && resp.data && resp.data.values) || [];
    // pad to 9
    for (let i=0;i<rows.length;i++) while (rows[i].length < 9) rows[i].push('');

    // collect non-empty tuples for the section
    const collected = [];
    for (let i=0;i<rows.length;i++) {
      const r = rows[i];
      if (String(r[cols[0]] || '').trim() !== '' || (cols[2] !== undefined && String(r[cols[2]] || '').trim() !== '')) {
        // include if title non-empty or informasi (for suntik/nokos) non-empty
        const item = cols.map(ci => r[ci] || '');
        collected.push(item);
      }
    }

    // build new rows: we keep other columns as-is; for rows that will receive compacted entries,
    // we replace only the section columns with collected items in order.
    const outRows = [];
    let ci = 0;
    const totalRowsNeeded = Math.max(rows.length, collected.length);
    for (let i=0;i<totalRowsNeeded;i++) {
      const base = (rows[i] ? rows[i].slice() : new Array(9).fill(''));
      while (base.length < 9) base.push('');
      if (ci < collected.length) {
        for (let k=0;k<cols.length;k++) {
          base[cols[k]] = safeCellValue(collected[ci][k]);
        }
        ci++;
      } else {
        // clear remaining section columns
        for (let k=0;k<cols.length;k++) base[cols[k]] = '';
      }
      outRows.push(base);
    }

    // write back A2:I{2+outRows.length-1}
    const targetRange = `${INFORMASI_SHEET_NAME}!A2:I${1 + outRows.length}`;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'RAW',
      requestBody: { values: outRows }
    });
    return { ok:true, writtenRows: outRows.length };
  }

  // ---------- RIWAYATDEPO helpers (A..H) ----------
  // Layout expected:
  // A: userId, B: username, C: payment_id, D: merchant_order_id, E: total_amount, F: qr_code, G: created_at, H: status

  async function appendRiwayatDepoRow({ userId='', username='', payment_id='', merchant_order_id='', total_amount='', qr_code='', created_at='', status='' } = {}) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const row = [
      safeCellValue(userId),
      safeCellValue(username),
      safeCellValue(payment_id),
      safeCellValue(merchant_order_id),
      safeCellValue(total_amount),
      safeCellValue(qr_code),
      safeCellValue(created_at),
      safeCellValue(status)
    ];
    try {
      const resp = await sheets.spreadsheets.values.append({
        spreadsheetId: SPREADSHEET_ID,
        range: RIWAYATDEPO_RANGE_A_H,
        valueInputOption: 'USER_ENTERED',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [row] }
      });
      const updatedRange = (resp && resp.data && resp.data.updates && resp.data.updates.updatedRange) || null;
      let rowNumber = null;
      if (updatedRange) {
        const m = updatedRange.match(/!A(\d+):/);
        if (m && m[1]) rowNumber = Number(m[1]);
      }
      return { ok:true, rowNumber };
    } catch (err) {
      consoleLogger.error('appendRiwayatDepoRow error', err && (err.message || err));
      throw err;
    }
  }

  async function getAllRiwayatDepoRaw() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: RIWAYATDEPO_RANGE_A2_H });
    return res.data.values || [];
  }

  async function findRiwayatDepoByMerchantOrderId(merchant_order_id) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const rows = await getAllRiwayatDepoRaw();
    for (let idx=0; idx<rows.length; idx++) {
      const r = rows[idx];
      const mid = r[3] || ''; // D is merchant_order_id (0-based index 3)
      if (String(mid) === String(merchant_order_id)) {
        return { rowNumber: idx+2, rowValues: r };
      }
    }
    return null;
  }

  async function updateRiwayatDepoStatusByRow(rowNumber, statusValue) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${RIWAYATDEPO_SHEET_NAME}!H${rowNumber}:H${rowNumber}`; // H
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[ safeCellValue(statusValue) ]] }
    });
    return true;
  }

  async function updateRiwayatDepoColEByRow(rowNumber, colEValue) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const targetRange = `${RIWAYATDEPO_SHEET_NAME}!E${rowNumber}:E${rowNumber}`; // E
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: targetRange,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[ safeCellValue(colEValue) ]] }
    });
    return true;
  }

  // ---------- Exports ----------
  return {
    initGoogleSheetsOrExit,
    checkSheetsReady,
    getAllUsers,
    findUserByUsername,
    findUserById,
    appendUserRow,
    updateUserById,
    findLayananRowByIdAndService,
    updateLayananRowByRowNumber,
    appendLayananRow,
    getAllLayanan,
    getLayananByRowNumber,
    appendOrderRow,
    getAllOrdersRaw,
    getActiveOtpOrders,
    updateOrderStatusByRow,
    getOrderByRowNumber,
    setOrderTimestampByRow,
    findOrderRowByExternalId,
    updateOrderSmsByRow,
    readAdaOtpKey,
    writeAdaOtpKey,
    getServiceAccountEmail,
    // Medanpedia services API
    appendMedanpediaService,
    getAllMedanpediaServices,
    findMedanpediaServiceRowById,
    deleteMedanpediaServiceById,
    updateMedanpediaRowByRowNumber,
    // ORDERSSUNTIK1 specific APIs (A..M)
    appendOrderSuntik1,
    getAllOrdersSuntik1,
    findOrderSuntik1ByExternalId,
    updateOrderSuntik1StatusByRow,
    updateOrderSuntik1RefillAndTimestampByRow,
    updateOrderSuntik1ColsIAndJByRow,
    updateOrderSuntik1RemainsByRow,
    updateOrderSuntik1StatusAndRemainsByRow,
    updateOrderSuntik1ColLByRow,
    updateOrderSuntik1WriteFGHByRow,
    // INFORMASI
    getAllInformasiRows,
    findInformasiRowBySectionAndTitle,
    upsertInformasiItem,
    deleteInformasiItemBySectionAndTitle,
    // NEW: delete by row and delete by section+row
    deleteInformasiItemBySectionAndRow,
    deleteInformasiItemByRowNumber,
    getInformasiForSection,
    compactInformasiSection,
    // RIWAYATDEPO
    appendRiwayatDepoRow,
    getAllRiwayatDepoRaw,
    findRiwayatDepoByMerchantOrderId,
    updateRiwayatDepoStatusByRow,
    updateRiwayatDepoColEByRow,
    // convenience getters
    get serviceAccountEmail() { return getServiceAccountEmail(); },
    get spreadsheetId() { return SPREADSHEET_ID; }
  };
};