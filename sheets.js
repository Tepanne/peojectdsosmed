// sheets.js
// Ekspor factory function: require('./sheets')({ credentialsPath, spreadsheetId, adaOtpKeyPath })
// Returns object dengan: initGoogleSheetsOrExit(), checkSheetsReady(), dan semua helper yang dipakai modul lain.

const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');

module.exports = function createSheetsModule(opts = {}) {
  const CREDENTIALS_PATH = opts.credentialsPath || path.join(__dirname, 'credentials.json');
  const SPREADSHEET_ID = opts.spreadsheetId || process.env.SPREADSHEET_ID;
  const ADAOTP_KEY_PATH = opts.adaOtpKeyPath || path.join(__dirname, 'adaotp_key.json');

  let sheets = null;
  let authClient = null;
  let SHEETS_READY = false;
  let SERVICE_ACCOUNT_EMAIL = null;

  function fatal(msg, err) {
    console.error('\n=== FATAL: Google Sheets initialization failed ===');
    console.error('Reason:', msg);
    if (err) console.error('Error details:', err && (err.message || err));
    console.error('Action: Periksa credentials.json, share spreadsheet ke service account email, dan pastikan SPREADSHEET_ID benar.');
    console.error('Process will exit with code 1.\n');
    process.exit(1);
  }

  async function initGoogleSheetsOrExit() {
    if (!fs.existsSync(CREDENTIALS_PATH)) {
      fatal(`File credentials.json tidak ditemukan di: ${CREDENTIALS_PATH}`);
    }

    let credsRaw;
    try {
      credsRaw = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
    } catch (e) {
      fatal('Gagal membaca atau mem-parse credentials.json. Pastikan JSON valid.', e);
    }

    SERVICE_ACCOUNT_EMAIL = credsRaw.client_email || null;
    if (!SERVICE_ACCOUNT_EMAIL) {
      fatal('credentials.json bukan service account key yang valid (tidak ditemukan "client_email").');
    }
    console.log('Service account email (share spreadsheet ke alamat ini sebagai Editor):', SERVICE_ACCOUNT_EMAIL);

    try {
      authClient = new google.auth.GoogleAuth({
        keyFile: CREDENTIALS_PATH,
        scopes: ['https://www.googleapis.com/auth/spreadsheets']
      });
      const client = await authClient.getClient();
      sheets = google.sheets({ version: 'v4', auth: client });

      // cek akses dengan satu cell
      try {
        await sheets.spreadsheets.values.get({
          spreadsheetId: SPREADSHEET_ID,
          range: 'AKUN!A2:A2',
        });
        SHEETS_READY = true;
        console.log('Google Sheets OK — akses ke SPREADSHEET_ID berhasil.');
      } catch (errRange) {
        if (errRange && errRange.code) {
          if (errRange.code === 403) {
            fatal('Akses ditolak (403). Pastikan Anda sudah share spreadsheet kepada service account email (Editor).', errRange);
          } else if (errRange.code === 404) {
            fatal('Spreadsheet tidak ditemukan (404). Periksa SPREADSHEET_ID Anda.', errRange);
          } else {
            fatal('Gagal mengakses spreadsheet. Lihat error detail.', errRange);
          }
        } else {
          fatal('Gagal mengakses spreadsheet (unknown error).', errRange);
        }
      }

    } catch (err) {
      fatal('Google auth gagal (credentials salah / environment tidak mendukung).', err);
    }
  }

  // ---------------- sheet helpers (salin logic dari app.js Anda) ----------------

  const USERS_SHEET_RANGE = 'AKUN!A2:E';

  async function getAllUsers() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: USERS_SHEET_RANGE,
    });
    const rows = res.data.values || [];
    return rows.map(r => ({ id: r[0] || '', username: r[1] || '', password: r[2] || '', role: (r[3] || 'user').toLowerCase(), wallet: r[4] || '0' }));
  }

  async function findUserByUsername(username) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: USERS_SHEET_RANGE,
    });
    const rows = res.data.values || [];
    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const uname = r[1] || '';
      if (uname === username) {
        const user = { id: r[0] || '', username: uname, password: r[2] || '', role: (r[3] || 'user').toLowerCase(), wallet: r[4] || '0' };
        return { user, rowIndexAbsolute: idx + 2, rowValues: r };
      }
    }
    return null;
  }

  async function findUserById(id) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: USERS_SHEET_RANGE,
    });
    const rows = res.data.values || [];
    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const rid = r[0] || '';
      if (rid === String(id)) {
        const user = { id: rid, username: r[1] || '', password: r[2] || '', role: (r[3] || 'user').toLowerCase(), wallet: r[4] || '0' };
        return { user, rowIndexAbsolute: idx + 2, rowValues: r };
      }
    }
    return null;
  }

  async function appendUserRow({ id, username, password, role = 'user', wallet = '0' }) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const res = await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: 'AKUN!A:E',
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [[id, username, password, role, wallet]] }
    });
    return res.data;
  }

  async function updateUserById(id, updates = {}) {
    const found = await findUserById(id);
    if (!found) throw new Error('not_found');
    const existing = found.rowValues;
    const merged = [
      existing[0] || (updates.id || ''),
      (updates.username !== undefined) ? updates.username : (existing[1] || ''),
      (updates.password !== undefined) ? updates.password : (existing[2] || ''),
      (updates.role !== undefined) ? updates.role : (existing[3] || ''),
      (updates.wallet !== undefined) ? updates.wallet : (existing[4] || '')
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

  // layanan helpers (A..J)
  async function findLayananRowByIdAndService(id_country, service_id) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const range = 'layanan!A2:J';
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: range });
    const rows = res.data.values || [];
    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const existing_id_country = (r[0] || '');
      const existing_service_id = (r[1] || '');
      if (String(existing_id_country) === String(id_country) && String(existing_service_id) === String(service_id)) {
        return { rowIndexAbsolute: idx + 2, rowValues: r };
      }
    }
    return null;
  }

  async function updateLayananRowByRowNumber(rowNumber, valuesArrayAtoJ) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const newRow = new Array(10).fill('');
    for (let i = 0; i < Math.min(valuesArrayAtoJ.length, 10); i++) newRow[i] = valuesArrayAtoJ[i] !== undefined ? valuesArrayAtoJ[i] : '';
    const targetRange = `layanan!A${rowNumber}:J${rowNumber}`;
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
    const vals = [valuesArrayAtoJ.map(v => (v === undefined ? '' : v))];
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: 'layanan!A:J',
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: vals }
    });
    return true;
  }

  // orders helpers (A..F)
  async function appendOrderRow(valuesArray) {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const colsCount = 6; // A..F inclusive
    const cols = new Array(colsCount).fill('');
    for (let i = 0; i < colsCount; i++) {
      if (typeof valuesArray[i] !== 'undefined' && valuesArray[i] !== null) cols[i] = String(valuesArray[i]);
      else cols[i] = '';
    }

    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: '1ORDERS!A:F',
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [cols] }
    });
    return true;
  }

  async function getAllLayanan() {
    if (!SHEETS_READY) throw new Error('sheets_unavailable');
    const range = 'layanan!A2:J';
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range });
    const rows = res.data.values || [];
    return rows.map((r, idx) => {
      const id_country = r[0] || '';
      const service_id = r[1] || '';
      const country = r[2] || '';
      const name = r[3] || '';
      const price_raw = r[4] !== undefined ? r[4] : '';
      const profit_raw = r[5] !== undefined ? r[5] : '';
      const total_raw = r[6] !== undefined ? r[6] : '';
      const stock_raw = r[7] !== undefined ? r[7] : '';
      const icon = r[8] || '';
      const availableRaw = r[9];
      const priceNum = Number(String(price_raw).replace(/[^\d\-\.]/g,'')) || 0;
      const profitNum = Number(String(profit_raw).replace(/[^\d\-\.]/g,'')) || 0;
      const totalNum = Number(String(total_raw).replace(/[^\d\-\.]/g,'')) || (priceNum + profitNum);
      const stockNum = (stock_raw === '' ? '' : Number(String(stock_raw).replace(/[^\d\-\.]/g,'')));
      const available = String(availableRaw || '').trim().toLowerCase() === 'true';
      return {
        rowNumber: idx + 2,
        id_country,
        service_id,
        country,
        name,
        price: priceNum,
        profit: profitNum,
        total: totalNum,
        stock: stock_raw === '' ? '' : stockNum,
        available,
        icon,
        rawRow: r
      };
    });
  }

  async function getLayananByRowNumber(rowNumber) {
    const list = await getAllLayanan();
    return list.find(x => Number(x.rowNumber) === Number(rowNumber)) || null;
  }

  // ---------------- adaotp key read/write (file) ----------------
  function readAdaOtpKey() {
    try {
      if (!fs.existsSync(ADAOTP_KEY_PATH)) return '';
      const raw = fs.readFileSync(ADAOTP_KEY_PATH, 'utf8');
      const j = raw ? JSON.parse(raw) : {};
      return j.key || '';
    } catch (err) {
      console.error('readAdaOtpKey error', err && err.message);
      return '';
    }
  }
  function writeAdaOtpKey(key) {
    try {
      fs.writeFileSync(ADAOTP_KEY_PATH, JSON.stringify({ key: String(key || '') }, null, 2), 'utf8');
      return true;
    } catch (err) {
      console.error('writeAdaOtpKey error', err && err.message);
      throw err;
    }
  }

  // public API
  return {
    initGoogleSheetsOrExit,
    checkSheetsReady: () => !!SHEETS_READY,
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
    readAdaOtpKey,
    writeAdaOtpKey,
    get serviceAccountEmail() { return SERVICE_ACCOUNT_EMAIL; },
    get spreadsheetId() { return SPREADSHEET_ID; }
  };
};