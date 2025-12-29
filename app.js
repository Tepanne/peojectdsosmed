// app.js
// Node.js + Express server menggunakan Google Sheets sebagai "database"
// Save as app.js and run with: node app.js
// Requirements: credentials.json (service account key) in project root.
// Share the spreadsheet (SPREADSHEET_ID) with the service account email as Editor.

const express = require('express');
const path = require('path');
const fs = require('fs');
const bodyParser = require('body-parser');
const cookieSession = require('cookie-session');
const { google } = require('googleapis');
require('dotenv').config();

// optional modules (adminnokos, adminservices, nokosorder, cronprice)
let registerAdminNokos = null;
let registerAdminServices = null;
let registerNokosOrder = null;
let cronPriceModule = null;

try { registerAdminNokos = require('./nokosservices'); } catch (e) { /* optional */ }
try { registerAdminServices = require('./adminservices'); } catch (e) { /* optional */ }
try { registerNokosOrder = require('./nokosorder'); } catch (e) { /* optional */ }
try { cronPriceModule = require('./cronprice'); } catch (e) { /* optional */ }

const app = express();
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

const PORT = process.env.PORT || 3000;
const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '1ydNNNywG1LsqxjQdORepikzZM0ZzHBvYWuhuNiM4wCk';
const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');
const ADAOTP_KEY_PATH = path.join(__dirname, 'adaotp_key.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PROTECTED_DIR = path.join(__dirname, 'protected');
const PROTECTED_ASSETS_DIR = path.join(PROTECTED_DIR, 'assets');

// Users sheet range (Sheet3 A2:E -> id,username,password,role,wallet)
const USERS_SHEET_RANGE = 'Sheet3!A2:E';

// session keys (hardcoded; ganti untuk production)
const SESSION_KEYS = [process.env.SESSION_KEY_1 || 'kunci_rahasia_1', process.env.SESSION_KEY_2 || 'kunci_rahasia_2'];

app.use(cookieSession({
  name: 'session',
  keys: SESSION_KEYS,
  maxAge: 24 * 60 * 60 * 1000 // 1 hari
}));

// ------------------ globals untuk Sheets ------------------
let sheets = null;
let authClient = null;
let SHEETS_READY = false;
let SERVICE_ACCOUNT_EMAIL = null;

// ------------------ helper fatal ------------------
function fatal(msg, err) {
  console.error('\n=== FATAL: Google Sheets initialization failed ===');
  console.error('Reason:', msg);
  if (err) console.error('Error details:', err && (err.message || err));
  console.error('Action: Periksa credentials.json, share spreadsheet ke service account email, dan pastikan SPREADSHEET_ID benar.');
  console.error('Process will exit with code 1.\n');
  process.exit(1);
}

// ------------------ Init Google Sheets (wajib sukses) ------------------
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
    const gauth = new google.auth.GoogleAuth({
      keyFile: CREDENTIALS_PATH,
      scopes: ['https://www.googleapis.com/auth/spreadsheets']
    });
    authClient = await gauth.getClient();
    sheets = google.sheets({ version: 'v4', auth: authClient });

    // Quick check
    try {
      await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: 'Sheet3!A2:A2'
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

// ------------------ Sheet helpers ------------------
// USERS helpers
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
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: USERS_SHEET_RANGE });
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
    range: 'Sheet3!A:E',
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
  const targetRange = `Sheet3!A${found.rowIndexAbsolute}:E${found.rowIndexAbsolute}`;
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: targetRange,
    valueInputOption: 'RAW',
    requestBody: { values: [merged] }
  });
  return true;
}

// ------------------ protected assets ------------------
const protectedAssetsStatic = express.static(PROTECTED_ASSETS_DIR, { extensions: ['js','css','png','jpg','svg','ico'] });
app.use('/protected-assets', (req, res, next) => {
  if (req.session && req.session.user) return protectedAssetsStatic(req, res, next);
  if (req.accepts('json')) return res.status(401).json({ error: 'unauthenticated' });
  return res.redirect('/login?needLogin=1');
});

// public files
app.use('/', express.static(PUBLIC_DIR, { extensions: ['html'] }));

// ------------------ auth middleware ------------------
function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  if (req.accepts('json')) return res.status(401).json({ error: 'unauthenticated' });
  const nextPath = encodeURIComponent(req.originalUrl || '/');
  return res.redirect('/login?needLogin=1&next=' + nextPath);
}
function requireAdmin(req, res, next) {
  if (req.session && req.session.user && req.session.role === 'admin') return next();
  if (req.accepts('json')) return res.status(403).json({ error: 'forbidden' });
  return res.status(403).send('Forbidden - admin only');
}

// ------------------ auth endpoints ------------------
app.get('/login', (req, res) => {
  if (req.session && req.session.user) {
    if (req.session.role === 'admin') return res.redirect('/admin');
    return res.redirect('/user');
  }
  const f = path.join(PUBLIC_DIR, 'login.html');
  if (fs.existsSync(f)) return res.sendFile(f);
  return res.send(`<h1>Login</h1><p>Buat file public/login.html</p>`);
});

app.post('/login', async (req, res) => {
  try {
    if (!SHEETS_READY) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
    const { username, password, next } = req.body;
    if (!username || !password) return res.json({ ok: false, error: 'empty', message: 'Username dan password wajib diisi.' });

    const found = await findUserByUsername(username);
    if (!found) return res.json({ ok: false, error: 'not_found', message: 'Pengguna tidak ditemukan.' });

    if (found.user.password === password) {
      req.session.user = found.user.username;
      req.session.role = found.user.role;
      req.session.userId = found.user.id;
      req.session.wallet = found.user.wallet || '0';
      const redirectTo = next || ((found.user.role === 'admin') ? '/admin' : '/user');
      return res.json({ ok: true, role: found.user.role, redirect: redirectTo });
    } else {
      return res.json({ ok: false, error: 'invalid_credentials', message: 'Password salah.' });
    }
  } catch (err) {
    console.error('Login failed:', err && (err.message || err));
    return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
  }
});

app.post('/register', async (req, res) => {
  try {
    if (!SHEETS_READY) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
    const { username, password, password2, role } = req.body;
    if (!username || !password) return res.json({ ok: false, error: 'empty', message: 'Username dan password wajib diisi.' });
    if (password.length < 6) return res.json({ ok: false, error: 'short_password', message: 'Password minimal 6 karakter.' });
    const maybe = await findUserByUsername(username);
    if (maybe) return res.json({ ok: false, error: 'exists', message: 'Username sudah dipakai.' });

    const id = Date.now().toString();
    const r = role || 'user';
    const wallet = '0';
    await appendUserRow({ id, username, password, role: r, wallet });
    const verify = await findUserById(id);
    if (!verify) {
      return res.status(500).json({ ok: false, error: 'write_failed', message: 'Gagal menulis user ke database.' });
    }
    return res.json({ ok: true, id, message: 'Pendaftaran berhasil.' });
  } catch (err) {
    console.error('Register failed:', err && (err.message || err));
    return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
  }
});

app.post('/logout', (req, res) => {
  req.session = null;
  return res.json({ ok: true, redirect: '/login', message: 'Anda telah keluar.' });
});

// ------------------ /api/me yang selalu ambil data terbaru dari Sheets ------------------
app.get('/api/me', async (req, res) => {
  try {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ error: 'unauthenticated', message: 'Belum login.' });
    }

    // Jika Sheets belum siap, fallback ke session agar tetap responsif
    if (!SHEETS_READY) {
      console.warn('/api/me: SHEETS_NOT_READY - mengembalikan data dari session.');
      return res.json({
        username: req.session.user,
        role: req.session.role,
        wallet: req.session.wallet || '0',
        id: req.session.userId
      });
    }

    const uid = String(req.session.userId || '');
    if (!uid) {
      console.warn('/api/me: session.userId kosong. Mengembalikan data session sebagai fallback.');
      return res.json({
        username: req.session.user,
        role: req.session.role,
        wallet: req.session.wallet || '0',
        id: req.session.userId || ''
      });
    }

    // Ambil data terbaru dari Sheets
    let found;
    try {
      found = await findUserById(uid);
    } catch (errFind) {
      console.error('/api/me: findUserById error', errFind && (errFind.message || errFind));
      // fallback ke session
      return res.json({
        username: req.session.user,
        role: req.session.role,
        wallet: req.session.wallet || '0',
        id: req.session.userId
      });
    }

    if (!found || !found.user) {
      console.warn(`/api/me: userId ${uid} tidak ditemukan di Sheets. Memaksa logout di client.`);
      return res.status(401).json({ error: 'unauthenticated', message: 'Pengguna tidak ditemukan.' });
    }

    // Sinkronkan session.wallet ke yang terbaru dari Sheets (agar konsisten)
    try { req.session.wallet = String(found.user.wallet || '0'); } catch (e) { /* ignore */ }

    return res.json({
      username: found.user.username || req.session.user,
      role: found.user.role || req.session.role,
      wallet: found.user.wallet || '0',
      id: found.user.id || req.session.userId
    });
  } catch (err) {
    console.error('/api/me error', err && (err.message || err));
    return res.status(500).json({ error: 'server', message: 'Gagal mendapatkan data user.' });
  }
});

// ------------------ USER PAGES ------------------
const USER_PAGES = [
  'user','suntik-sosmed','order-suntik-sosmed','riwayat-suntik-sosmed','panduan-suntik-sosmed',
  'order-nokos','otp-nokos','riwayat-nokos','panduan-nokos',
  'deposit','riwayat-deposit'
];
USER_PAGES.forEach(p => {
  app.get('/' + p, requireAuth, (req, res) => {
    const file = path.join(PROTECTED_DIR, p + '.html');
    if (fs.existsSync(file)) return res.sendFile(file);
    return res.status(404).send(`<h1>404</h1><p>Halaman ${p} belum tersedia. Buat file protected/${p}.html</p>`);
  });
});

// ------------------ adaotp key read/write ------------------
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

// ------------------ global fetch or node-fetch fallback ------------------
let fetchFunc = null;
if (typeof fetch !== 'undefined') fetchFunc = fetch;
else {
  try { fetchFunc = require('node-fetch'); } catch (e) {
    console.warn('node-fetch not available and global fetch not found. ADA integration will be disabled.');
  }
}
const ADA_BASE = process.env.ADA_BASE || 'https://adaotp.com/api/v1';

// ------------------ LAYANAN sheet helpers (LayananAdaotp A..J) ------------------
const LAYANAN_SHEET_RANGE_A2_J = 'LayananAdaotp!A2:J';
const LAYANAN_SHEET_RANGE_A_J = 'LayananAdaotp!A:J';

async function findLayananRowByIdAndService(id_country, service_id) {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  const range = LAYANAN_SHEET_RANGE_A2_J;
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
  for (let i = 0; i < Math.min(valuesArrayAtoJ.length, 10); i++)
    newRow[i] = valuesArrayAtoJ[i] !== undefined ? valuesArrayAtoJ[i] : '';
  const targetRange = `LayananAdaotp!A${rowNumber}:J${rowNumber}`;
  await sheets.spreadsheets.values.update({ spreadsheetId: SPREADSHEET_ID, range: targetRange, valueInputOption: 'RAW', requestBody: { values: [newRow] } });
  return true;
}

async function appendLayananRow(valuesArrayAtoJ) {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  let inputArr;
  if (Array.isArray(valuesArrayAtoJ)) {
    inputArr = valuesArrayAtoJ;
  } else if (arguments.length > 1) {
    inputArr = Array.from(arguments);
  } else if (valuesArrayAtoJ && typeof valuesArrayAtoJ === 'object') {
    const numericKeys = [];
    for (let i = 0; i < 10; i++) {
      if (Object.prototype.hasOwnProperty.call(valuesArrayAtoJ, String(i))) {
        numericKeys.push(String(valuesArrayAtoJ[String(i)]));
      }
    }
    if (numericKeys.length > 0) {
      inputArr = numericKeys;
    } else {
      inputArr = Object.values(valuesArrayAtoJ);
    }
  } else {
    inputArr = [ valuesArrayAtoJ === undefined || valuesArrayAtoJ === null ? '' : String(valuesArrayAtoJ) ];
  }

  const colsCount = 10;
  const newRow = new Array(colsCount).fill('');
  for (let i = 0; i < Math.min(inputArr.length, colsCount); i++) {
    const v = inputArr[i];
    newRow[i] = (v === undefined || v === null) ? '' : String(v);
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: LAYANAN_SHEET_RANGE_A_J,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [ newRow ] }
  });
  return true;
}

const findLayananAdaOtpRowByIdAndService = findLayananRowByIdAndService;
const updateLayananAdaOtpRowByRowNumber = updateLayananRowByRowNumber;
const appendLayananAdaOtpRow = appendLayananRow;

// ------------------ orders helpers (append now 9 columns A..I, kolom H=country, kolom I=status) ------------------
async function appendOrderRow(valuesArray) {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');

  const colsCount = 9; // A..I
  const cols = new Array(colsCount).fill('');
  for (let i = 0; i < colsCount; i++) {
    if (typeof valuesArray[i] !== 'undefined' && valuesArray[i] !== null) cols[i] = String(valuesArray[i]);
    else cols[i] = '';
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: 'orders!A:I',
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [cols] }
  });
  return true;
}

async function getAllOrdersRaw() {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: 'orders!A2:Z' });
  return res.data.values || [];
}

async function getActiveOtpOrders() {
  const rows = await getAllOrdersRaw();
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const orderid = (r[2] || '').toString();
    const nomor = (r[3] || '').toString();
    const nama_layanan = (r[5] || '').toString();
    const status = (r[8] || '').toString(); // kolom I index 8
    const country = (r[7] || '').toString(); // kolom H index 7
    const rowNumber = i + 2;
    const s = String(status || '').trim().toLowerCase();
    if (s === 'pending' || s === 'processing' || s === '') {
      out.push({ rowNumber, orderid, nomor, nama_layanan, status, country });
    }
  }
  return out;
}

async function updateOrderStatusByRow(rowNumber, newStatus) {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  const targetRange = `orders!I${rowNumber}`; // kolom I (status)
  await sheets.spreadsheets.values.update({ spreadsheetId: SPREADSHEET_ID, range: targetRange, valueInputOption: 'RAW', requestBody: { values: [[String(newStatus || '')]] } });
  return true;
}

async function getOrderByRowNumber(rowNumber) {
  const rows = await getAllOrdersRaw();
  const idx = rowNumber - 2;
  if (idx < 0 || idx >= rows.length) return null;
  const r = rows[idx];
  return {
    rowNumber,
    orderid: (r[2] || '').toString(),
    nomor: (r[3] || '').toString(),
    nama_layanan: (r[5] || '').toString(),
    country: (r[7] || '').toString(),
    status: (r[8] || '').toString(),
    rawRow: r
  };
}

// ------------------ helper: set timestamp (kolom K) ------------------
async function setOrderTimestampByRow(rowNumber, tsString) {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  const targetRange = `orders!K${rowNumber}`; // kolom K
  await sheets.spreadsheets.values.update({ spreadsheetId: SPREADSHEET_ID, range: targetRange, valueInputOption: 'RAW', requestBody: { values: [[ String(tsString || '') ]] } });
  return true;
}

// ------------------ simple LAYANAN helpers used by optional modules ------------------
async function getAllLayanan() {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: LAYANAN_SHEET_RANGE_A2_J });
  const rows = res.data.values || [];
  return rows.map((r, i) => ({ rowNumber: i + 2, rawRow: r }));
}
async function getLayananByRowNumber(rowNumber) {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `LayananAdaotp!A${rowNumber}:J${rowNumber}` });
  const rows = res.data.values || [];
  if (!rows || rows.length === 0) return null;
  return { rowNumber, rawRow: rows[0] };
}

// ------------------ register external modules ------------------
if (typeof registerAdminNokos === 'function') {
  try {
    registerAdminNokos(app, { requireAuth, requireAdmin, checkSheetsReady: () => !!SHEETS_READY, readAdaOtpKey, fetchFunc, ADA_BASE, findLayananAdaOtpRowByIdAndService, updateLayananAdaOtpRowByRowNumber, appendLayananAdaOtpRow, consoleLogger: console });
    console.log('adminnokos routes registered.');
  } catch (e) {
    console.warn('adminnokos module failed to register routes:', e && (e.message || e));
  }
} else {
  console.log('nokosservices module not found — skip registering nokos routes.');
}

if (typeof registerAdminServices === 'function') {
  try {
    registerAdminServices(app, { requireAuth, requireAdmin, checkSheetsReady: () => !!SHEETS_READY, getAllUsers, findUserById, updateUserById, readAdaOtpKey, writeAdaOtpKey, fetchFunc, ADA_BASE, PROTECTED_DIR, fs, consoleLogger: console, appendLayananRow, updateLayananRowByRowNumber });
    console.log('adminservices registered.');
  } catch (e) {
    console.warn('adminservices module failed to register routes:', e && (e.message || e));
  }
} else {
  console.log('adminservices module not found — skip registering admin routes. (You can add adminservices.js in root)');
}

// Register nokosorder module (this contains /api/services and /api/order-nokos)
if (typeof registerNokosOrder === 'function') {
  try {
    registerNokosOrder(app, { requireAuth, checkSheetsReady: () => !!SHEETS_READY, readAdaOtpKey, fetchFunc, ADA_BASE, getAllLayanan, getLayananByRowNumber, findLayananRowByIdAndService, updateLayananRowByRowNumber, appendLayananRow, appendOrderRow, findUserById, updateUserById, consoleLogger: console });
    console.log('nokosorder routes registered.');
  } catch (e) {
    console.warn('nokosorder module failed to register routes:', e && (e.message || e));
  }
} else {
  console.log('nokosorder module not found — skip registering nokosorder routes.');
}

// ------------------ admin ADA key endpoints ------------------
app.post('/admin/ada-key', requireAdmin, (req, res) => {
  try {
    const key = (req.body && req.body.key) ? String(req.body.key).trim() : '';
    if (!key) return res.status(400).json({ ok:false, message:'key wajib.' });
    writeAdaOtpKey(key);
    return res.json({ ok:true, message:'API key tersimpan.' });
  } catch (err) {
    console.error('admin/ada-key error', err && err.message);
    return res.status(500).json({ ok:false, message:'Internal server error' });
  }
});
app.get('/admin/ada-key', requireAdmin, (req, res) => {
  try {
    const key = readAdaOtpKey();
    return res.json({ ok:true, key });
  } catch (err) {
    console.error('admin/ada-key get error', err && err.message);
    return res.status(500).json({ ok:false, message:'Internal server error' });
  }
});

// ------------------ OTP NOKOS API (protected) ------------------
// Get active OTP orders (only pending/processing/empty status)
app.get('/api/otp-orders', requireAuth, async (req, res) => {
  try {
    if (!SHEETS_READY) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
    const list = await getActiveOtpOrders();
    const out = list.map(it => ({ rowNumber: it.rowNumber, orderid: it.orderid, nomor: it.nomor, nama_layanan: it.nama_layanan, status: it.status || '', country: it.country || '' }));
    return res.json({ ok: true, data: out });
  } catch (err) {
    console.error('/api/otp-orders error', err && err.message);
    return res.status(500).json({ ok: false, error: 'server', message: err && err.message });
  }
});

// Mark an order as "Siap" (update column I). Body optional: { status: "Siap" }
app.post('/api/otp-orders/:rowNumber/mark-ready', requireAuth, async (req, res) => {
  try {
    if (!SHEETS_READY) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
    const rowNumber = Number(req.params.rowNumber);
    if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok: false, error: 'invalid_row' });
    const status = (req.body && req.body.status) ? String(req.body.status) : 'Siap';
    await updateOrderStatusByRow(rowNumber, status);
    return res.json({ ok: true, rowNumber, status });
  } catch (err) {
    console.error('mark-ready error', err && err.message);
    return res.status(500).json({ ok: false, error: 'server', message: err && err.message });
  }
});

// Fetch single order by rowNumber (useful for refresh)
app.get('/api/otp-orders/:rowNumber', requireAuth, async (req, res) => {
  try {
    if (!SHEETS_READY) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
    const rowNumber = Number(req.params.rowNumber);
    if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok: false, error: 'invalid_row' });
    const data = await getOrderByRowNumber(rowNumber);
    if (!data) return res.status(404).json({ ok: false, error: 'not_found' });
    return res.json({ ok: true, data });
  } catch (err) {
    console.error('get order by row error', err && err.message);
    return res.status(500).json({ ok: false, error: 'server', message: err && err.message });
  }
});

// ------------------ NEW: set timestamp on order (kolom K) ------------------
// Body: { ts: "YYYY-MM-DD HH:mm:ss" } -- frontend sends WIB string
app.post('/api/otp-orders/:rowNumber/set-ts', requireAuth, async (req, res) => {
  try {
    if (!SHEETS_READY) return res.status(500).json({ ok:false, error:'sheets_unavailable' });
    const rowNumber = Number(req.params.rowNumber);
    if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok:false, error:'invalid_row' });
    const ts = (req.body && req.body.ts) ? String(req.body.ts).trim() : '';
    if (!ts) return res.status(400).json({ ok:false, error:'invalid_ts', message:'ts wajib dalam body.' });

    // optional: simple format check (not strict)
    if (!/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(ts)) {
      console.warn('set-ts: incoming ts tidak match pattern YYYY-MM-DD HH:MM:SS:', ts);
      // masih kita simpan, karena UI juga mengirim standar itu — tapi beri peringatan
    }

    await setOrderTimestampByRow(rowNumber, ts);
    return res.json({ ok:true, rowNumber, ts });
  } catch (err) {
    console.error('set-ts error', err && (err.message || err));
    return res.status(500).json({ ok:false, error:'server', message: err && err.message });
  }
});

// ------------------ NEW: cancel order with ADA + refund to Sheet3 kol E (TREAT ADA FAIL AS SUCCESS) ------------------
// will call ADA DELETE /orders/{order_id}?apikey=... but even if ADA fails, we still proceed:
//  - set status 'canceled' in sheet
//  - set timestamp
//  - refund amount from orders col G to Sheet3 kol E (wallet)
//  - sync session and return "me" payload
app.post('/api/otp-orders/:rowNumber/cancel', requireAuth, async (req, res) => {
  try {
    if (!SHEETS_READY) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });

    const rowNumber = Number(req.params.rowNumber);
    if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok:false, error:'invalid_row' });

    const order = await getOrderByRowNumber(rowNumber);
    if (!order) return res.status(404).json({ ok:false, error:'not_found', message:'Order tidak ditemukan.' });

    // external order id from column C (index 2)
    const externalOrderId = String(order.orderid || '').trim();
    if (!externalOrderId) {
      return res.status(400).json({ ok:false, error:'missing_orderid', message:'Order ID tidak ditemukan di spreadsheet (kolom C).' });
    }

    const raw = order.rawRow || [];

    // === 1) Pastikan pemilik order adalah user yang login ===
    const ownerCandidates = [ raw[0], raw[1], raw[4], raw[5] ].filter(Boolean).map(v => String(v).trim());
    const sessionUserId = String(req.session.userId || '').trim();
    const sessionUsername = String(req.session.user || '').trim();

    const isOwner = ownerCandidates.some(c => (c && (c === sessionUserId || c === sessionUsername)));
    if (!isOwner) {
      return res.status(403).json({ ok:false, error:'forbidden', message:'Anda bukan pemilik order ini.' });
    }

    // === 2) Periksa minimal 1 menit sejak order dibuat ===
    const possibleTimestampFields = [ raw[10], raw[9], raw[5], raw[0] ].filter(Boolean).map(s => String(s).trim());
    let parsedCreatedAt = null;
    for (const t of possibleTimestampFields) {
      const norm = t.replace(' ', 'T').replace(/\s+GMT.*$/, '');
      const p = Date.parse(norm);
      if (!isNaN(p)) { parsedCreatedAt = new Date(p); break; }
      const alt = t.replace(/\s+/, 'T');
      const p2 = Date.parse(alt);
      if (!isNaN(p2)) { parsedCreatedAt = new Date(p2); break; }
    }
    if (parsedCreatedAt) {
      const now = Date.now();
      const diffMs = now - parsedCreatedAt.getTime();
      if (diffMs < 60 * 1000) {
        return res.status(400).json({ ok:false, error:'too_early', message:'Order baru — pembatalan hanya diperbolehkan minimal 1 menit setelah pemesanan.' });
      }
    } else {
      // izin lanjut jika timestamp tidak ditemukan, tapi beri peringatan later in response
    }

    // === 3) Panggil ADA API untuk membatalkan order (TRY but do NOT fail the overall flow if ADA fails) ===
    let adaJson = null;
    let adaRespStatus = null;
    let adaSuccess = false;
    let adaErrorNote = null;

    try {
      const adaKey = readAdaOtpKey();
      if (!adaKey) {
        adaErrorNote = 'missing_ada_key';
      } else if (!fetchFunc) {
        adaErrorNote = 'no_fetch';
      } else {
        const adaBaseClean = (ADA_BASE || 'https://adaotp.com/api/v1').replace(/\/$/, '');
        const adaUrl = `${adaBaseClean}/orders/${encodeURIComponent(externalOrderId)}?apikey=${encodeURIComponent(adaKey)}`;
        try {
          const adaResp = await fetchFunc(adaUrl, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
          }).catch(e=>({ ok:false, error: String(e) }));

          // try parse json safely
          try {
            adaJson = (adaResp && typeof adaResp.json === 'function') ? await adaResp.json().catch(()=>null) : adaResp;
          } catch (ejson) {
            adaJson = null;
          }
          adaRespStatus = adaResp && adaResp.status ? adaResp.status : null;

          // interpret success if adaResp.ok or adaJson.success === true or adaJson.data.status contains 'cancel'
          adaSuccess = (adaResp && adaResp.ok) && (adaJson && (adaJson.success === true || (adaJson.data && String(adaJson.data.status || '').toLowerCase().includes('cancel'))));
          if (!adaSuccess) {
            // record reason but DO NOT abort flow
            adaErrorNote = adaErrorNote || 'ada_response_not_successful';
          }
        } catch (e) {
          adaErrorNote = String(e && (e.message || e));
        }
      }
    } catch (outerAdaErr) {
      adaErrorNote = String(outerAdaErr && (outerAdaErr.message || outerAdaErr));
    }

    // NOTE: even if adaSuccess === false, we will continue and treat the cancel as success per requirement.

    // === 4) Update spreadsheet: set status 'canceled' (kolom I) dan set timestamp (kolom K) ===
    try {
      await updateOrderStatusByRow(rowNumber, 'canceled');
    } catch (eUpdateStatus) {
      console.error('Failed to update order status in sheet:', eUpdateStatus && (eUpdateStatus.message || eUpdateStatus));
      return res.status(500).json({ ok:false, error:'update_sheet_failed', message:'Gagal menulis status ke spreadsheet.', detail: eUpdateStatus && (eUpdateStatus.message || String(eUpdateStatus)) });
    }

    function formatJakartaTs(d) {
      const utc = d.getTime() + (d.getTimezoneOffset() * 60000);
      const j = new Date(utc + (7 * 60 * 60000));
      const pad = n => String(n).padStart(2,'0');
      return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
    }
    const nowTs = formatJakartaTs(new Date());
    try {
      await setOrderTimestampByRow(rowNumber, nowTs);
    } catch (eTs) {
      console.warn('Failed to set order timestamp in sheet:', eTs && (eTs.message || eTs));
      // continue even if timestamp write fails
    }

    // === 5) REFUND: ambil harga dari orders kolom G (index 6) dan kembalikan ke Sheet3 kolom E ===
    function parseAmount(v) {
      if (v === undefined || v === null) return 0;
      const s = String(v).trim();
      const cleaned = s.replace(/[^0-9\.\-]/g, '');
      const n = Number(cleaned);
      return (isNaN(n) ? 0 : n);
    }

    const refundRaw = raw[6]; // kolom G -> index 6
    const refundAmount = parseAmount(refundRaw);

    let refundDone = false;
    let refundError = null;

    if (refundAmount > 0) {
      // Cari user di Sheet3 berdasarkan session.userId (kolom A) terlebih dahulu
      let userFound = null;
      if (sessionUserId) {
        try { userFound = await findUserById(sessionUserId); } catch (e) { userFound = null; }
      }

      // Fallback: jika tidak ditemukan dengan id, coba cari berdasarkan username
      if (!userFound && sessionUsername) {
        try { userFound = await findUserByUsername(sessionUsername); } catch (e) { userFound = null; }
      }

      if (!userFound || !userFound.user) {
        refundError = 'user_not_found_in_sheet';
        refundDone = false;
      } else {
        // Ambil current wallet
        const currentWalletRaw = (userFound.user.wallet || '0');
        const currentWalletNum = parseAmount(currentWalletRaw);
        const newWalletNum = currentWalletNum + refundAmount;
        try {
          // updateUserById akan menulis kembali seluruh baris A..E, menyimpan wallet di kolom E
          await updateUserById(userFound.user.id, { wallet: String(newWalletNum) });
          // sinkronkan session
          try { req.session.wallet = String(newWalletNum); } catch (e) { /* ignore */ }
          refundDone = true;
        } catch (e) {
          refundError = e && (e.message || String(e));
          refundDone = false;
        }
      }
    } else {
      // refundAmount == 0 => nothing to refund (anggap sukses tapi note)
      refundDone = true;
    }

    // === 6) Ambil data user terbaru (seolah melakukan /api/me) dan kembalikan ke client ===
    let me = {
      username: req.session.user || '',
      role: req.session.role || '',
      wallet: req.session.wallet || '0',
      id: req.session.userId || ''
    };

    if (SHEETS_READY && req.session && req.session.userId) {
      try {
        const fresh = await findUserById(String(req.session.userId || ''));
        if (fresh && fresh.user) {
          me = {
            username: fresh.user.username || me.username,
            role: fresh.user.role || me.role,
            wallet: String(fresh.user.wallet || me.wallet),
            id: fresh.user.id || me.id
          };
          try { req.session.wallet = String(fresh.user.wallet || me.wallet); } catch (e) { /* ignore */ }
        }
      } catch (e) {
        // ignore; we'll return session-based me
      }
    }

    // === 7) Return SUCCESS (we treat whole flow as success even if ADA cancel failed) ===
    return res.json({
      ok: true,
      rowNumber,
      status: 'canceled',
      ts: nowTs,
      ada: adaJson || undefined,
      adaSuccess: Boolean(adaSuccess),
      adaResponseStatus: adaRespStatus || undefined,
      adaErrorNote: adaErrorNote || undefined,
      refund: {
        amount: refundAmount,
        performed: Boolean(refundDone),
        error: refundError || undefined,
        note: (refundAmount <= 0 ? 'no_refund_amount_found_in_sheet' : undefined)
      },
      me,
      warning: parsedCreatedAt ? undefined : 'created_at_not_found_in_sheet',
      note: 'Cancellation proceeded locally and refund attempted regardless of ADA response.'
    });
  } catch (err) {
    console.error('cancel order error', err && (err.stack || err.message || err));
    return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
  }
});

// ------------------ health & sheets status ------------------
app.get('/health', (req, res) => {
  if (!SHEETS_READY) return res.status(500).send('SHEETS_NOT_READY');
  return res.status(200).send('OK');
});
app.get('/__sheets_status', (req, res) => {
  return res.json({ sheets_ready: !!SHEETS_READY, service_account_email: SERVICE_ACCOUNT_EMAIL, spreadsheet_id: SPREADSHEET_ID, layanan_sheet: 'LayananAdaotp' });
});

// ------------------ error handler ------------------
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err && (err.stack || err.message));
  if (req.accepts('json')) return res.status(500).json({ ok:false, error:'server', detail: (err && err.message) || String(err), message: 'Terjadi kesalahan pada server.' });
  res.status(500).send(' Server error:\n' + (err && err.stack || String(err)) + '');
});

// ------------------ NEW HELPERS: find order row by external id & update SMS (kolom J) ------------------
async function findOrderRowByExternalId(externalOrderId) {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  const rows = await getAllOrdersRaw(); // A2:Z
  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    const existingExternal = (r[2] || ''); // kolom C index 2
    if (String(existingExternal) === String(externalOrderId)) {
      return { rowNumber: idx + 2, rowValues: r };
    }
  }
  return null;
}

async function updateOrderSmsByRow(rowNumber, smsText) {
  if (!SHEETS_READY) throw new Error('sheets_unavailable');
  const targetRange = `orders!J${rowNumber}`; // kolom J
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: targetRange,
    valueInputOption: 'RAW',
    requestBody: { values: [[ String(smsText || '') ]] }
  });
  return true;
}

// ------------------ NEW: Active Orders Polling (every 2 seconds) with detailed startup logs ------------------
function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '****' + key.slice(-4);
  return key.slice(0, 4) + '...' + key.slice(-4);
}

function nowJakarta() {
  const utc = Date.now() + (new Date().getTimezoneOffset() * 60000);
  const j = new Date(utc + (7 * 60 * 60000));
  const pad = n => String(n).padStart(2, '0');
  return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
}

function startActiveOrdersPoll({ intervalMs = 2000 } = {}) {
  let running = false;

  console.log(`[poll] startActiveOrdersPoll scheduled every ${intervalMs}ms`);

  setInterval(async () => {
    if (!SHEETS_READY) {
      // skip until sheets ready
      return;
    }
    if (running) return;
    running = true;
    try {
      const adaKey = readAdaOtpKey();
      if (!adaKey) {
        console.warn(`[poll ${nowJakarta()}] ada key missing, skipping this poll.`);
        return;
      }
      if (!fetchFunc) {
        console.warn(`[poll ${nowJakarta()}] fetch not available, skipping ADA call.`);
        return;
      }

      const adaBaseClean = (ADA_BASE || 'https://adaotp.com/api/v1').replace(/\/$/, '');
      const url = `${adaBaseClean}/orders/active?apikey=${encodeURIComponent(adaKey)}`;

      // detailed startup log before making the request
      console.log(`[poll ${nowJakarta()}] initiating GET ${adaBaseClean}/orders/active`);
      console.log(`[poll ${nowJakarta()}] request details: url=${adaBaseClean}/orders/active?apikey=[API_KEY]`);
      console.log(`[poll ${nowJakarta()}] adaKey=${maskKey(adaKey)} | fetchAvailable=${Boolean(fetchFunc)}`);

      let resp;
      try {
        resp = await fetchFunc(url, { method: 'GET' });
      } catch (e) {
        console.warn(`[poll ${nowJakarta()}] fetch error:`, e && e.message || e);
        return;
      }

      let json = null;
      try {
        json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : resp;
      } catch (e) {
        json = null;
      }

      if (!json || !json.success || !json.data || !Array.isArray(json.data.orders)) {
        console.warn(`[poll ${nowJakarta()}] unexpected response from ADA /orders/active — skipping. success=${Boolean(json && json.success)}`);
        return;
      }

      const orders = json.data.orders;
      console.log(`[poll ${nowJakarta()}] received ${orders.length} active orders from ADA`);

      for (const o of orders) {
        try {
          const externalId = o.id;
          const sms = o.sms; // could be null, string, object, array depending on ADA
          if (!sms) {
            // if sms null => do nothing
            continue;
          }

          // determine smsText in readable form
          let smsText = '';
          if (Array.isArray(sms)) {
            smsText = sms.map(x => {
              if (!x) return '';
              if (typeof x === 'string') return x;
              if (typeof x === 'object') {
                return x.message || x.text || x.body || JSON.stringify(x);
              }
              return String(x);
            }).filter(Boolean).join('\n');
          } else if (typeof sms === 'object') {
            smsText = sms.message || sms.text || sms.body || JSON.stringify(sms);
          } else {
            smsText = String(sms);
          }

          if (!smsText) continue;

          const found = await findOrderRowByExternalId(externalId);
          if (!found) {
            // not in our sheet, skip
            console.log(`[poll ${nowJakarta()}] externalId=${externalId} not found in local sheet — skipping write`);
            continue;
          }

          // write to col J only if SMS not empty
          await updateOrderSmsByRow(found.rowNumber, smsText);
          console.log(`[poll ${nowJakarta()}] wrote SMS to orders!J${found.rowNumber} for externalId=${externalId}`);
        } catch (innerE) {
          console.warn(`[poll ${nowJakarta()}] per-order processing error:`, innerE && (innerE.message || innerE));
        }
      }
    } catch (e) {
      console.error(`[poll ${nowJakarta()}] unexpected error`, e && (e.stack || e.message || e));
    } finally {
      running = false;
    }
  }, intervalMs);
}

// ------------------ start server (init sheets first) ------------------
(async () => {
  try {
    await initGoogleSheetsOrExit();

    // Start Express server
    app.listen(PORT, () => {
      console.log(`Server berjalan di http://localhost:${PORT}`);
      console.log('Catatan: server akan EXIT saat inisialisasi Google Sheets gagal (karena spreadsheet wajib).');
    });

    // --- Start cronprice AFTER sheets ready and after nokosorder registered ---
    if (cronPriceModule && typeof cronPriceModule.startCron === 'function') {
      try {
        const cronHandle = cronPriceModule.startCron({
          getAllLayanan,
          updateLayananRowByRowNumber,
          readAdaOtpKey,
          fetchFunc,
          ADA_BASE,
          consoleLogger: console,
          schedule: process.env.CRON_SCHEDULE || '* * * * *', // every minute default
          maxRequestsPerMinute: Number(process.env.CRON_MAX_REQUESTS) || 70,
          chunkSize: Number(process.env.CRON_CHUNK_SIZE) || 5,
          delayBetweenChunksMs: Number(process.env.CRON_DELAY_BETWEEN_CHUNKS_MS) || 1000
        });
        if (cronHandle && cronHandle.started) {
          console.log('[app] cronprice started.');
        } else {
          console.warn('[app] cronprice returned not-started:', cronHandle && cronHandle.reason);
        }
      } catch (e) {
        console.error('[app] cronprice start error:', e && (e.message || e));
      }
    } else {
      console.log('[app] cronprice module not available or startCron not a function; cron will not run.');
    }

    // --- START active orders poll (every 2 seconds) ---
    try {
      startActiveOrdersPoll({ intervalMs: 2000 });
      console.log('[app] active orders polling started (every 2s).');
    } catch (e) {
      console.warn('[app] failed to start active orders poll:', e && (e.message || e));
    }

  } catch (e) {
    console.error('Inisialisasi gagal:', e && (e.message || e));
    process.exit(1);
  }
  
  // GET /api/orders-all
// Mengembalikan semua orders (menggunakan getAllOrdersRaw())
app.get('/api/orders-all', requireAuth, async (req, res) => {
  try {
    if (!SHEETS_READY) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });

    const rows = await getAllOrdersRaw(); // returns array of arrays (A2:Z)
    // Map setiap row (array) ke object yang jelas:
    // Kolom asumsi (index):
    // 0:A => ownerId / createdBy (opsional)
    // 1:B => ownerUsername (opsional)
    // 2:C => externalOrderId (orderid)
    // 3:D => nomor
    // 4:E => (opsional)
    // 5:F => nama_layanan
    // 6:G => harga
    // 7:H => country
    // 8:I => status
    // 9:J => sms
    // 10:K => timestamp
    const mapped = rows.map((r, i) => ({
      rowNumber: i + 2,
      ownerId: String(r[0] || ''),
      ownerUsername: String(r[1] || ''),
      orderid: String(r[2] || ''),
      nomor: String(r[3] || ''),
      extraE: String(r[4] || ''),
      nama_layanan: String(r[5] || ''),
      harga: String(r[6] || ''),
      country: String(r[7] || ''),
      status: String(r[8] || ''),
      sms: (r[9] === undefined || r[9] === null) ? '' : String(r[9]),
      timestamp: String(r[10] || '')
    }));

    return res.json({ ok: true, data: mapped });
  } catch (err) {
    console.error('/api/orders-all error', err && (err.stack || err.message || err));
    return res.status(500).json({ ok: false, error: 'server', message: err && err.message || String(err) });
  }
});
// --- BEGIN virtusim key helpers & endpoints ---
const VIRTUSIM_KEY_PATH = path.join(__dirname, 'virtusim_key.json');

function readVirtusimKey() {
  try {
    if (!fs.existsSync(VIRTUSIM_KEY_PATH)) return '';
    const raw = fs.readFileSync(VIRTUSIM_KEY_PATH, 'utf8');
    const j = raw ? JSON.parse(raw) : {};
    return j.key || '';
  } catch (err) {
    console.error('readVirtusimKey error', err && err.message);
    return '';
  }
}
function writeVirtusimKey(key) {
  try {
    // if empty string => remove file to "delete" the key
    if (!key) {
      if (fs.existsSync(VIRTUSIM_KEY_PATH)) fs.unlinkSync(VIRTUSIM_KEY_PATH);
      return true;
    }
    fs.writeFileSync(VIRTUSIM_KEY_PATH, JSON.stringify({ key: String(key || '') }, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('writeVirtusimKey error', err && err.message);
    throw err;
  }
}

// Admin-only: save/get virtusim key
app.post('/admin/virtusim-key', requireAdmin, (req, res) => {
  try {
    const key = (req.body && typeof req.body.key !== 'undefined') ? String(req.body.key).trim() : null;
    if (key === null) return res.status(400).json({ ok:false, message:'key wajib (berikan string, kosong untuk menghapus).' });
    writeVirtusimKey(key);
    if (!key) {
      return res.json({ ok:true, message:'Virtusim API key dihapus.' });
    }
    return res.json({ ok:true, message:'Virtusim API key tersimpan.' });
  } catch (err) {
    console.error('admin/virtusim-key error', err && err.message);
    return res.status(500).json({ ok:false, message:'Internal server error' });
  }
});
app.get('/admin/virtusim-key', requireAdmin, (req, res) => {
  try {
    const key = readVirtusimKey();
    return res.json({ ok:true, key });
  } catch (err) {
    console.error('admin/virtusim-key get error', err && err.message);
    return res.status(500).json({ ok:false, message:'Internal server error' });
  }
});

// Public admin endpoint: fetch services from Virtusim and return simplified data
// Example: /api/virtusim/services?service=Whatsapp&country=
app.get('/api/virtusim/services', requireAdmin, async (req, res) => {
  try {
    if (!fetchFunc) return res.status(500).json({ ok:false, error:'no_fetch', message:'Fetch not available on server.' });
    const key = readVirtusimKey();
    if (!key) return res.status(400).json({ ok:false, error:'missing_key', message:'Virtusim API key not configured.' });

    const serviceParam = (req.query.service || '').trim(); // optional
    const countryParam = (req.query.country || '').trim(); // optional

    const base = 'https://virtusim.com/api/v2/json.php';
    const q = new URLSearchParams({ api_key: key, action: 'services' });
    if (countryParam) q.set('country', countryParam);
    if (serviceParam) q.set('service', serviceParam);

    const url = `${base}?${q.toString()}`;

    let resp;
    try {
      resp = await fetchFunc(url, { method: 'GET' });
    } catch (e) {
      console.error('/api/virtusim/services fetch error', e && (e.message || e));
      return res.status(502).json({ ok:false, error:'fetch_failed', message:'Gagal menghubungi Virtusim.' });
    }

    let j = null;
    try { j = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ j = null; }

    if (!j) return res.status(502).json({ ok:false, error:'invalid_response', message:'Empty or invalid JSON from Virtusim.' });

    // Kembalikan response Virtusim apa adanya (wrapper ok:true)
    return res.json({ ok:true, data: j });
  } catch (e) {
    console.error('/api/virtusim/services error', e && (e.stack || e.message || e));
    return res.status(500).json({ ok:false, error:'server', message: e && e.message || String(e) });
  }
});
// --- END virtusim key helpers & endpoints ---
})();