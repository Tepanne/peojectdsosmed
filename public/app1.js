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

// ------------------ Iskapay config (prefer env, fallback to hardcoded if present) ------------------
// Disarankan set process.env.ISKAPAY_API_KEY dan process.env.ISKAPAY_URL di .env
const ISKAPAY_API_KEY = String(process.env.ISKAPAY_API_KEY || 'isk_hPIQ5z9bdN4XPtVe7wTsCjBav6fCViTO').trim();
const ISKAPAY_URL = (process.env.ISKAPAY_URL || 'https://wallet.iskapay.com/api/gateway/payments').replace(/\/+$/,'');

// Optional modules (may not exist) - load safely
let registerAdminNokos = null;
let registerAdminServices = null;
let registerNokosOrder = null;
let cronPriceModule = null;

try { registerAdminNokos = require('./nokosservices'); } catch (e) { /* optional */ }
try { registerAdminServices = require('./adminservices'); } catch (e) { /* optional */ }
try { registerNokosOrder = require('./nokosorder'); } catch (e) { /* optional */ }
try { cronPriceModule = require('./cronprice'); } catch (e) { /* optional */ }

// VIRTUSIM module (separate file)
let registerVirtusim = null;
try { registerVirtusim = require('./virtusimlogic'); } catch (e) { /* optional if file missing */ }

// pollingV1 (Medanpedia polls moved here)
let registerPollingV1 = null;
try { registerPollingV1 = require('./pollingV1'); } catch (e) { /* optional */ }

// config & paths
const app = express();
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

const PORT = process.env.PORT || 3000;
const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '1ydNNNywG1LsqxjQdORepikzZM0ZzHBvYWuhuNiM4wCk';
const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');
const ADAOTP_KEY_PATH = path.join(__dirname, 'adaotp_key.json');
const MEDANPEDIA_KEY_PATH = path.join(__dirname, 'medanpedia_key.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PROTECTED_DIR = path.join(__dirname, 'protected');
const PROTECTED_ASSETS_DIR = path.join(PROTECTED_DIR, 'assets');

// Ensure logs dir exists for poll logs
const LOGS_DIR = path.join(__dirname, 'logs');
try { fs.mkdirSync(LOGS_DIR, { recursive: true }); } catch (e) { /* ignore */ }
const MEDANPEDIA_LOG_FILE = path.join(LOGS_DIR, 'medanpedia-poll.log');

// session keys (hardcoded; ganti untuk production)
const SESSION_KEYS = [process.env.SESSION_KEY_1 || 'kunci_rahasia_1', process.env.SESSION_KEY_2 || 'kunci_rahasia_2'];

app.use(cookieSession({ name: 'session', keys: SESSION_KEYS, maxAge: 24 * 60 * 60 * 1000 })); // 1 hari

// ------------------ Normalisasi session.user middleware ------------------
// Jika session.user disimpan sebagai string/array/objek dengan nama tak standar,
// middleware ini merapikannya jadi objek { id, username } agar kode lain konsisten.
app.use((req, res, next) => {
  try {
    const raw = req.session && req.session.user;
    if (!raw) return next();
    if (typeof raw === 'string') {
      req.session.user = { username: raw };
      return next();
    }
    if (Array.isArray(raw)) {
      req.session.user = { id: raw[0] || '', username: raw[1] || '' };
      return next();
    }
    if (typeof raw === 'object') {
      const r = raw;
      req.session.user = {
        id: r.id || r.userId || r.user_id || r.uid || r._id || '',
        username: r.username || r.user || r.name || r.email || r.uname || ''
      };
      return next();
    }
  } catch (e) {
    // ignore normalization errors
  }
  return next();
});

// ------------- Sheets (injected module) -------------
const createSheets = require('./sheetsV2'); // pastikan file sheetsV2.js ada di root
const sheetsV2 = createSheets({ google, fs, console, SPREADSHEET_ID, CREDENTIALS_PATH, ADAOTP_KEY_PATH, MEDANPEDIA_KEY_PATH });

// helper to check sheets ready
function checkSheetsReady() {
  try { return !!sheetsV2.checkSheetsReady(); } catch (e) { return false; }
}

// ------------------ global fetch or node-fetch fallback ------------------
let fetchFunc = null;
if (typeof fetch !== 'undefined') fetchFunc = fetch;
else {
  try {
    fetchFunc = require('node-fetch');
  } catch (e) {
    console.warn('node-fetch not available and global fetch not found. ADA/Medanpedia integration will be disabled.');
  }
}
const ADA_BASE = process.env.ADA_BASE || 'https://adaotp.com/api/v1';

// ------------------ protected assets static ------------------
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

// ------------------ Medanpedia credentials (api_id + api_key + profit_default) read/write ------------------
function readMedanpediaCreds() {
  try {
    if (!fs.existsSync(MEDANPEDIA_KEY_PATH)) return { api_id: '', api_key: '', profit_default: '' };
    const raw = fs.readFileSync(MEDANPEDIA_KEY_PATH, 'utf8');
    const j = raw ? JSON.parse(raw) : {};
    return {
      api_id: String(j.api_id || ''),
      api_key: String(j.api_key || ''),
      profit_default: String(j.profit_default || '')
    };
  } catch (err) {
    console.error('readMedanpediaCreds error', err && err.message);
    return { api_id: '', api_key: '', profit_default: '' };
  }
}

function writeMedanpediaCreds(api_id, api_key, profit_default) {
  try {
    const a = String(api_id || '').trim();
    const k = String(api_key || '').trim();
    const p = String(profit_default || '').trim();
    if (!a && !k && !p) {
      if (fs.existsSync(MEDANPEDIA_KEY_PATH)) fs.unlinkSync(MEDANPEDIA_KEY_PATH);
      return true;
    }
    fs.writeFileSync(MEDANPEDIA_KEY_PATH, JSON.stringify({ api_id: a, api_key: k, profit_default: p }, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('writeMedanpediaCreds error', err && err.message);
    throw err;
  }
}

// ------------------ LAYANAN & ORDERS helpers done via sheetsV2 (we call directly in endpoints) ------------------
// helper aliases for convenience (optional)
const getAllUsers = (...args) => sheetsV2.getAllUsers && sheetsV2.getAllUsers(...args);
const findUserByUsername = (...args) => sheetsV2.findUserByUsername && sheetsV2.findUserByUsername(...args);
const findUserById = (...args) => sheetsV2.findUserById && sheetsV2.findUserById(...args);
const appendUserRow = (...args) => sheetsV2.appendUserRow && sheetsV2.appendUserRow(...args);
const updateUserById = (...args) => sheetsV2.updateUserById && sheetsV2.updateUserById(...args);

const findLayananAdaOtpRowByIdAndService = (...args) => sheetsV2.findLayananRowByIdAndService && sheetsV2.findLayananRowByIdAndService(...args);
const updateLayananRowByRowNumber = (...args) => sheetsV2.updateLayananRowByRowNumber && sheetsV2.updateLayananRowByRowNumber(...args);
const appendLayananRow = (...args) => sheetsV2.appendLayananRow && sheetsV2.appendLayananRow(...args);
const getAllLayanan = (...args) => sheetsV2.getAllLayanan && sheetsV2.getAllLayanan(...args);
const getLayananByRowNumber = (...args) => sheetsV2.getLayananByRowNumber && sheetsV2.getLayananByRowNumber(...args);

const appendOrderRow = (...args) => sheetsV2.appendOrderRow && sheetsV2.appendOrderRow(...args);
const getAllOrdersRaw = (...args) => sheetsV2.getAllOrdersRaw && sheetsV2.getAllOrdersRaw(...args);
const getActiveOtpOrders = (...args) => sheetsV2.getActiveOtpOrders && sheetsV2.getActiveOtpOrders(...args);
const updateOrderStatusByRow = (...args) => sheetsV2.updateOrderStatusByRow && sheetsV2.updateOrderStatusByRow(...args);
const getOrderByRowNumber = (...args) => sheetsV2.getOrderByRowNumber && sheetsV2.getOrderByRowNumber(...args);
const setOrderTimestampByRow = (...args) => sheetsV2.setOrderTimestampByRow && sheetsV2.setOrderTimestampByRow(...args);
const findOrderRowByExternalId = (...args) => sheetsV2.findOrderRowByExternalId && sheetsV2.findOrderRowByExternalId(...args);
const updateOrderSmsByRow = (...args) => sheetsV2.updateOrderSmsByRow && sheetsV2.updateOrderSmsByRow(...args);

// Medanpedia helpers (from sheetsV2)
const appendMedanpediaService = (...args) => sheetsV2.appendMedanpediaService && sheetsV2.appendMedanpediaService(...args);
const getAllMedanpediaServices = (...args) => sheetsV2.getAllMedanpediaServices && sheetsV2.getAllMedanpediaServices(...args);
const findMedanpediaServiceRowById = (...args) => sheetsV2.findMedanpediaServiceRowById && sheetsV2.findMedanpediaServiceRowById(...args);
const deleteMedanpediaServiceById = (...args) => sheetsV2.deleteMedanpediaServiceById && sheetsV2.deleteMedanpediaServiceById(...args);
const updateMedanpediaRowByRowNumber = (...args) => sheetsV2.updateMedanpediaRowByRowNumber && sheetsV2.updateMedanpediaRowByRowNumber(...args);

// ORDERSSUNTIK1 specific APIs
const appendOrderSuntik1 = (...args) => sheetsV2.appendOrderSuntik1 && sheetsV2.appendOrderSuntik1(...args);
const getAllOrdersSuntik1 = (...args) => sheetsV2.getAllOrdersSuntik1 && sheetsV2.getAllOrdersSuntik1(...args);
const findOrderSuntik1ByExternalId = (...args) => sheetsV2.findOrderSuntik1ByExternalId && sheetsV2.findOrderSuntik1ByExternalId(...args);
const updateOrderSuntik1StatusByRow = (...args) => sheetsV2.updateOrderSuntik1StatusByRow && sheetsV2.updateOrderSuntik1StatusByRow(...args);
const updateOrderSuntik1RefillAndTimestampByRow = (...args) => sheetsV2.updateOrderSuntik1RefillAndTimestampByRow && sheetsV2.updateOrderSuntik1RefillAndTimestampByRow(...args);
const updateOrderSuntik1ColsIAndJByRow = (...args) => sheetsV2.updateOrderSuntik1ColsIAndJByRow && sheetsV2.updateOrderSuntik1ColsIAndJByRow(...args);
const updateOrderSuntik1RemainsByRow = (...args) => sheetsV2.updateOrderSuntik1RemainsByRow && sheetsV2.updateOrderSuntik1RemainsByRow(...args);
const updateOrderSuntik1StatusAndRemainsByRow = (...args) => sheetsV2.updateOrderSuntik1StatusAndRemainsByRow && sheetsV2.updateOrderSuntik1StatusAndRemainsByRow(...args);

// NEW aliases for refill-status writer & atomic writer
const updateOrderSuntik1ColLByRow = (...args) => sheetsV2.updateOrderSuntik1ColLByRow && sheetsV2.updateOrderSuntik1ColLByRow(...args);
const updateOrderSuntik1WriteFGHByRow = (...args) => sheetsV2.updateOrderSuntik1WriteFGHByRow && sheetsV2.updateOrderSuntik1WriteFGHByRow(...args);

// Also re-exported convenience helpers
const readAdaKeyFromSheets = (...args) => sheetsV2.readAdaOtpKey && sheetsV2.readAdaOtpKey(...args);

// --------------- Logging helpers for Medanpedia poll ---------------
function nowJakartaForLog() {
  const utc = Date.now() + (new Date().getTimezoneOffset() * 60000);
  const j = new Date(utc + (7 * 60 * 60000));
  const pad = n => String(n).padStart(2, '0');
  return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
}

function pollLogConsoleAndFile(line) {
  // line should be WITHOUT timestamp; we prefix timestamp here
  const prefix = `[medanpedia-poll ${nowJakartaForLog()}] `;
  const full = prefix + line;
  try { console.log(full); } catch(e){/*ignore*/}
  try {
    fs.appendFile(MEDANPEDIA_LOG_FILE, full + '\n', (err) => {
      if (err) console.error('[medanpedia-poll] failed to append log file:', err && err.message);
    });
  } catch (e) { /* ignore */ }
}

// --------------------------------------------------
// Helpers to update RIWAYATDEPO status column
// - We will try to use sheetsV2 helper if provided; otherwise use Google Sheets API directly.
// - We try to detect RIWAYATDEPO rowNumber from append result where possible and store it in pending map.
// --------------------------------------------------
async function updateRiwayatDepoStatusByRow(rowNumber, newStatus) {
  if (!rowNumber) throw new Error('rowNumber required');
  const col = 'G'; // status column
  const range = `RIWAYATDEPO!${col}${rowNumber}:${col}${rowNumber}`;
  if (typeof sheetsV2.updateRiwayatDepoStatusByRow === 'function') {
    try {
      await sheetsV2.updateRiwayatDepoStatusByRow(rowNumber, String(newStatus));
      return true;
    } catch (e) {
      console.warn('[riwayat] sheetsV2.updateRiwayatDepoStatusByRow failed', e && e.message);
    }
  }
  // fallback to direct Google Sheets API
  try {
    const GoogleAuth = new google.auth.GoogleAuth({
      keyFile: CREDENTIALS_PATH,
      scopes: ['https://www.googleapis.com/auth/spreadsheets']
    });
    const authClient = await GoogleAuth.getClient();
    const sheetsApi = google.sheets({ version: 'v4', auth: authClient });
    await sheetsApi.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: range,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[String(newStatus)]] }
    });
    return true;
  } catch (e) {
    console.error('[riwayat] direct sheets update failed', e && e.message);
    return false;
  }
}

// Find RIWAYATDEPO row by paymentId or merchantOrderId (scans RIWAYATDEPO!A:G)
async function findRiwayatRowByPaymentOrMerchant({ paymentId, merchantOrderId } = {}) {
  try {
    const GoogleAuth = new google.auth.GoogleAuth({
      keyFile: CREDENTIALS_PATH,
      scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly']
    });
    const authClient = await GoogleAuth.getClient();
    const sheetsApi = google.sheets({ version: 'v4', auth: authClient });
    const resp = await sheetsApi.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: 'RIWAYATDEPO!A:G',
      majorDimension: 'ROWS'
    });
    const rows = (resp && resp.data && resp.data.values) ? resp.data.values : [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      // columns: 0=A user id,1=B username,2=C payment_id,3=D total_amount,4=E qr_code,5=F created_at,6=G status
      const cPaymentId = (row[2] || '').toString();
      const cQrOrExtra = (row[4] || '').toString();
      const cAny = row.map(cell => (cell || '').toString()).join(' | ');
      const sheetRowNumber = i + 1; // rows are 1-indexed in Sheets API
      if (paymentId && String(cPaymentId) === String(paymentId)) {
        return { rowNumber: sheetRowNumber, rowValues: row };
      }
      // merchantOrderId might be stored in qr_code or other cell if previously appended; try fuzzy match
      if (merchantOrderId && (String(cQrOrExtra).includes(merchantOrderId) || cAny.includes(merchantOrderId))) {
        return { rowNumber: sheetRowNumber, rowValues: row };
      }
    }
    return null;
  } catch (e) {
    console.error('[riwayat] findRiwayatRowByPaymentOrMerchant error', e && e.message);
    return null;
  }
}

// --------------------------------------------------
// Iskapay pending store & single-check helper (file-backed)
// - saves per merchant_order_id an entry that may include paymentId and riwayatRowNumber if known
// - polling is no longer automatic — it's triggered via endpoints
// --------------------------------------------------
const ISKAPAY_PENDING_FILE = path.join(__dirname, 'iskapay-pending.json');
function safeJsonRead(filePath) {
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw) return {};
    return JSON.parse(raw);
  } catch (e) {
    console.warn('[iskapay] safeJsonRead parse error', e && e.message);
    return {};
  }
}
function safeJsonWrite(filePath, obj) {
  try {
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
    return true;
  } catch (e) {
    console.error('[iskapay] safeJsonWrite error', e && e.message);
    return false;
  }
}

let iskapayPending = safeJsonRead(ISKAPAY_PENDING_FILE) || {};
if (typeof iskapayPending !== 'object' || Array.isArray(iskapayPending)) iskapayPending = {};
function persistIskapayPending() {
  try { safeJsonWrite(ISKAPAY_PENDING_FILE, iskapayPending); } catch (e) { console.error('[iskapay] persist error', e && e.message); }
}

const ISKAPAY_CONCURRENCY = Number(process.env.ISKAPAY_CONCURRENCY || 5);
let iskapayInFlight = 0;

async function addPendingIskapayOrder(merchant_order_id, meta = {}) {
  if (!merchant_order_id) throw new Error('merchant_order_id required');
  const id = String(merchant_order_id);
  const now = new Date().toISOString();
  const existing = iskapayPending[id] || {};
  iskapayPending[id] = Object.assign({}, existing, {
    merchant_order_id: id,
    paymentId: existing.paymentId || null, // to be filled if available
    riwayatRowNumber: existing.riwayatRowNumber || null,
    addedAt: existing.addedAt || now,
    lastCheckedAt: existing.lastCheckedAt || null,
    lastKnownStatus: existing.lastKnownStatus || 'pending',
    lastWrittenStatus: existing.lastWrittenStatus || null,
    tries: existing.tries || 0,
    meta: Object.assign({}, existing.meta || {}, meta || {})
  });
  persistIskapayPending();
  console.log('[iskapay] addPending', id);
  return iskapayPending[id];
}

function getIskapayPending() { return Object.assign({}, iskapayPending); }

// Check single merchant_order_id ON DEMAND.
// This function updates iskapayPending entry and returns the updated entry.
async function checkIskapayOne(id) {
  if (!id || !iskapayPending[id]) {
    return { ok: false, msg: 'unknown_id', merchant_order_id: id || null };
  }
  if (!fetchFunc) {
    console.warn('[iskapay] no fetch available, skipping check');
    return { ok: false, msg: 'no_fetch' };
  }
  if (iskapayInFlight >= ISKAPAY_CONCURRENCY) {
    // Respect concurrency limit; caller can retry later
    return { ok: false, msg: 'concurrency_limit', inFlight: iskapayInFlight };
  }
  iskapayInFlight++;
  try {
    const url = `${ISKAPAY_URL}/${encodeURIComponent(id)}`;
    let resp;
    try {
      resp = await fetchFunc(url, {
        method: 'GET',
        headers: { 'X-API-Key': ISKAPAY_API_KEY, 'Accept': 'application/json' }
      });
    } catch (e) {
      console.error('[iskapay] fetch error for', id, e && (e.message || e));
      return { ok: false, msg: 'fetch_error', error: String(e && (e.message || e)), merchant_order_id: id };
    }

    let json = null;
    try { json = resp && typeof resp.json === 'function' ? await resp.json().catch(()=>null) : null; } catch(e){ json = null; }

    const now = new Date().toISOString();
    const entry = iskapayPending[id] || {};
    entry.lastCheckedAt = now;
    entry.tries = (entry.tries || 0) + 1;
    entry.lastResponse = json;

    let newStatus = null;
    if (json && (json.success === true || json.success === 'true') && json.data && typeof json.data.status !== 'undefined') {
      newStatus = String(json.data.status).toLowerCase();
      // capture payment_id when available
      if (json.data.payment_id) entry.paymentId = String(json.data.payment_id);
    } else if (json && typeof json.status !== 'undefined') {
      newStatus = String(json.status).toLowerCase();
    }

    if (newStatus) entry.lastKnownStatus = newStatus;
    iskapayPending[id] = entry;
    persistIskapayPending();

    console.log(`[iskapay] checked ${id} -> ${newStatus || '(unknown)'}`);

    const writeTargets = new Set(['expired','failed']);
    const terminalStatuses = new Set(['completed','expired','failed','canceled','cancelled']);

    let wroteToSheet = false;

    if (newStatus && writeTargets.has(newStatus)) {
      // if we already know riwayatRowNumber, try to update directly
      if (entry.riwayatRowNumber) {
        try {
          const ok = await updateRiwayatDepoStatusByRow(entry.riwayatRowNumber, newStatus);
          if (ok) {
            wroteToSheet = true;
            console.log(`[iskapay] updated RIWAYATDEPO row ${entry.riwayatRowNumber} -> ${newStatus}`);
            entry.lastWrittenStatus = newStatus;
            entry.lastWrittenAt = new Date().toISOString();
            iskapayPending[id] = entry;
            persistIskapayPending();
          }
        } catch (e) {
          console.warn('[iskapay] failed to update riwayat by known row', e && e.message);
        }
      }

      // fallback: try to find row by paymentId or merchantOrderId
      if (!wroteToSheet) {
        try {
          const found = await findRiwayatRowByPaymentOrMerchant({ paymentId: entry.paymentId, merchantOrderId: id });
          if (found && found.rowNumber) {
            const ok = await updateRiwayatDepoStatusByRow(found.rowNumber, newStatus);
            if (ok) {
              wroteToSheet = true;
              entry.riwayatRowNumber = found.rowNumber;
              entry.lastWrittenStatus = newStatus;
              entry.lastWrittenAt = new Date().toISOString();
              iskapayPending[id] = entry;
              persistIskapayPending();
              console.log(`[iskapay] updated RIWAYATDEPO row ${found.rowNumber} -> ${newStatus} (found by search)`);
            }
          } else {
            console.warn(`[iskapay] could not find RIWAYATDEPO row for ${id} (paymentId=${entry.paymentId})`);
          }
        } catch (e) {
          console.error('[iskapay] error while searching/updating RIWAYATDEPO', e && e.message);
        }
      }

      if (!wroteToSheet) {
        console.warn(`[iskapay] did not write to RIWAYATDEPO for ${id} -> ${newStatus} (no row found / write failed)`);
      }
    }

    if (newStatus && terminalStatuses.has(newStatus)) {
      entry.terminal = true;
      entry.terminalAt = now;
      iskapayPending[id] = entry;
      persistIskapayPending();
    }

    return { ok: true, merchant_order_id: id, entry };
  } catch (err) {
    console.error('[iskapay] checkOne error for', id, err && (err.stack || err.message));
    return { ok: false, msg: 'internal_error', error: String(err && (err.message || err)), merchant_order_id: id };
  } finally {
    iskapayInFlight = Math.max(0, iskapayInFlight - 1);
  }
}

// ------------------ Endpoints for Iskapay (now endpoint-triggered checks) ------------------

// endpoint to add pending order (unchanged)
app.post('/api/iskapay/pending', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const merchant_order_id = String(body.merchant_order_id || body.orderId || body.order_id || '').trim();
    if (!merchant_order_id) return res.status(400).json({ status:false, msg:'merchant_order_id required' });
    await addPendingIskapayOrder(merchant_order_id, { addedBy: (req.session && req.session.user && req.session.user.username) || 'unknown' });
    // previously auto-started poller; now we only persist and wait for manual check endpoint
    return res.json({ status:true, msg:'added to pending (manual check required)', merchant_order_id });
  } catch (e) {
    console.error('/api/iskapay/pending error', e && (e.stack || e.message));
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});

// optional: endpoint to list pending (admin)
app.get('/api/iskapay/pending', requireAuth, async (req, res) => {
  try {
    const data = getIskapayPending();
    return res.json({ status:true, data });
  } catch (e) {
    console.error('/api/iskapay/pending GET error', e && e.message);
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});

/*
  New endpoint(s) to trigger Iskapay checks on demand:

  POST /api/iskapay/check
    body:
      { merchant_order_id: "abc123" } => checks single id and returns result
      { merchant_order_id: "all" } OR { all: true } => checks all non-terminal pending entries (sequentially)
    requireAuth: yes
*/

app.post('/api/iskapay/check', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const requestedId = String(body.merchant_order_id || body.order_id || body.orderId || '').trim();
    const checkAll = Boolean(body.all || (requestedId && requestedId.toLowerCase() === 'all'));

    if (!fetchFunc) return res.status(500).json({ status:false, msg:'Fetch tidak tersedia di server.' });
    if (!ISKAPAY_API_KEY) return res.status(500).json({ status:false, msg:'API key Iskapay belum diset di environment.' });

    if (checkAll) {
      // iterate pending entries and run checkIskapayOne for non-terminal ones
      const ids = Object.keys(iskapayPending).filter(id => !iskapayPending[id].terminal);
      const results = [];
      for (const id of ids) {
        try {
          // simple throttle: wait if concurrency limit reached
          while (iskapayInFlight >= ISKAPAY_CONCURRENCY) {
            await new Promise(r => setTimeout(r, 100));
          }
          const r = await checkIskapayOne(id);
          results.push({ merchant_order_id: id, result: r });
        } catch (e) {
          results.push({ merchant_order_id: id, error: String(e && (e.message || e)) });
        }
      }
      return res.json({ status:true, msg:`checked ${results.length} pending entries`, results });
    } else {
      if (!requestedId) return res.status(400).json({ status:false, msg:'merchant_order_id required (or set all=true)' });
      // ensure entry exists in pending store (if not, still allow a one-off check by adding placeholder)
      if (!iskapayPending[requestedId]) {
        try {
          await addPendingIskapayOrder(requestedId, { addedBy: (req.session && req.session.user && req.session.user.username) || 'manual-check' });
        } catch (e) {
          // ignore add error, proceed if possible
        }
      }
      // wait if concurrency at limit (small backoff)
      while (iskapayInFlight >= ISKAPAY_CONCURRENCY) {
        await new Promise(r => setTimeout(r, 100));
      }
      const result = await checkIskapayOne(requestedId);
      return res.json({ status: true, merchant_order_id: requestedId, result });
    }
  } catch (e) {
    console.error('/api/iskapay/check error', e && (e.stack || e.message));
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});

// ------------------ start server (init sheets first) ------------------
(async () => {
  try {
    await sheetsV2.initGoogleSheetsOrExit();

    // Start Express server
    app.listen(PORT, () => {
      console.log(`Server berjalan di http://localhost:${PORT}`);
      console.log('Catatan: Iskapay polling sekarang berjalan hanya ketika di-request melalui endpoint /api/iskapay/check.');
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

    // --- START active orders poll (every 5 seconds) ---
    try {
      startActiveOrdersPoll({ intervalMs: 5000 });
      console.log('[app] active orders polling started (every 5s).');
    } catch (e) {
      console.warn('[app] failed to start active orders poll:', e && (e.message || e));
    }

    // --- START virtusim active order poll (if module provided) ---
    try {
      if (registerVirtusim && typeof registerVirtusim === 'function') {
        virtusim = registerVirtusim(app, {
          requireAuth,
          requireAdmin,
          sheetsV2,
          fetchFunc,
          google,
          fs,
          console,
          SPREADSHEET_ID,
          CREDENTIALS_PATH
        });
        console.log('virtusimlogic registered.');
      }
    } catch (e) {
      console.warn('virtusimlogic failed to register:', e && (e.message || e));
    }

    // --- START Medanpedia polls via pollingV1 (status & refill) ---
    try {
      if (registerPollingV1 && typeof registerPollingV1 === 'function') {
        const polling = registerPollingV1({
          getAllOrdersSuntik1,
          readMedanpediaCreds,
          fetchFunc,
          findUserById,
          updateUserById,
          updateOrderSuntik1StatusAndRemainsByRow,
          updateOrderSuntik1StatusByRow,
          updateOrderSuntik1RemainsByRow,
          updateOrderSuntik1ColLByRow,
          fs,
          MEDANPEDIA_LOG_FILE,
          console
        });

        polling.startAllPolling({
          MEDANPEDIA_POLL_MS: Number(process.env.MEDANPEDIA_POLL_MS) || (10 * 60 * 1000),
          MEDANPEDIA_REFILL_POLL_MS: Number(process.env.MEDANPEDIA_REFILL_POLL_MS) || (10 * 60 * 1000),
          MEDANPEDIA_REFILL_DELAY_MS: Number(process.env.MEDANPEDIA_REFILL_DELAY_MS) || 250
        });

        console.log('[app] pollingV1 (Medanpedia status & refill) started.');
      } else {
        console.log('[app] pollingV1 module not available; skipping Medanpedia polls.');
      }
    } catch (e) {
      console.warn('[app] failed to start pollingV1:', e && (e.message || e));
    }

  } catch (e) {
    console.error('Inisialisasi gagal:', e && (e.message || e));
    process.exit(1);
  }

})();

// ------------------ Active Orders Polling (every intervalMs) ------------------
function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '****' + key.slice(-4);
  return key.slice(0, 4) + '...' + key.slice(-4);
}

function startActiveOrdersPoll({ intervalMs = 5000 } = {}) {
  let running = false;
  pollLogConsoleAndFile(`startActiveOrdersPoll scheduled every ${intervalMs}ms`);

  setInterval(async () => {
    if (!sheetsV2.checkSheetsReady()) { // skip until sheets ready
      pollLogConsoleAndFile('startActiveOrdersPoll: sheets not ready — skipping iteration.');
      return;
    }
    if (running) {
      pollLogConsoleAndFile('startActiveOrdersPoll: previous run still running — skipping iteration.');
      return;
    }
    running = true;
    const runId = Date.now();
    pollLogConsoleAndFile(`startActiveOrdersPoll RUN ${runId} === START`);
    try {
      const adaKey = readAdaOtpKey();
      if (!adaKey) {
        pollLogConsoleAndFile('startActiveOrdersPoll: ada key missing — skipping this poll.');
        return;
      }
      if (!fetchFunc) {
        pollLogConsoleAndFile('startActiveOrdersPoll: fetch not available — skipping ADA call.');
        return;
      }

      const adaBaseClean = (ADA_BASE || 'https://adaotp.com/api/v1').replace(/\/$/, '');
      const url = `${adaBaseClean}/orders/active?apikey=${encodeURIComponent(adaKey)}`;

      pollLogConsoleAndFile(`startActiveOrdersPoll: initiating GET ${adaBaseClean}/orders/active (maskedKey=${maskKey(adaKey)})`);

      let resp;
      try {
        resp = await fetchFunc(url, { method: 'GET' });
      } catch (e) {
        pollLogConsoleAndFile(`startActiveOrdersPoll: fetch error: ${String(e && (e.message || e))}`);
        return;
      }

      let json = null;
      try {
        json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : resp;
      } catch (e) { json = null; }

      if (!json || !json.success || !json.data || !Array.isArray(json.data.orders)) {
        pollLogConsoleAndFile(`startActiveOrdersPoll: unexpected response from ADA /orders/active — skipping. success=${Boolean(json && json.success)} msg=${String(json && json.msg || '')}`);
        return;
      }

      const orders = json.data.orders;
      pollLogConsoleAndFile(`startActiveOrdersPoll: received ${orders.length} active orders from ADA`);

      let processed = 0;
      for (const o of orders) {
        const externalId = o && o.id;
        try {
          if (!externalId) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: skipping order with missing id (raw=${JSON.stringify(o)})`);
            continue;
          }
          const sms = o.sms;
          if (!sms) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: order ${externalId} has no sms -> skipping`);
            continue;
          }

          // build smsText
          let smsText = '';
          if (Array.isArray(sms)) {
            smsText = sms.map(x => {
              if (!x) return '';
              if (typeof x === 'string') return x;
              if (typeof x === 'object') return x.message || x.text || x.body || JSON.stringify(x);
              return String(x);
            }).filter(Boolean).join('\n');
          } else if (typeof sms === 'object') {
            smsText = sms.message || sms.text || sms.body || JSON.stringify(sms);
          } else {
            smsText = String(sms);
          }

          if (!smsText) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: order ${externalId} sms parsed empty -> skipping`);
            continue;
          }

          pollLogConsoleAndFile(`startActiveOrdersPoll: processing order ${externalId} (sms length ${smsText.length})`);

          const found = await findOrderRowByExternalId(externalId);
          if (!found) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: externalId=${externalId} not found in local sheet — skipping write`);
            continue;
          }

          // write SMS
          try {
            await updateOrderSmsByRow(found.rowNumber, smsText);
            pollLogConsoleAndFile(`startActiveOrdersPoll: wrote SMS to orders!J${found.rowNumber} for externalId=${externalId}`);
            processed++;
          } catch (we) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: failed to write SMS for externalId=${externalId} row=${found.rowNumber}: ${String(we && (we.message || we))}`);
          }

        } catch (innerE) {
          pollLogConsoleAndFile(`startActiveOrdersPoll: per-order processing error for externalId=${externalId}: ${String(innerE && (innerE.message || innerE))}`);
        }
      }

      pollLogConsoleAndFile(`startActiveOrdersPoll RUN ${runId} === END — processed ${processed}/${orders.length} orders`);
    } catch (err) {
      pollLogConsoleAndFile(`startActiveOrdersPoll unexpected error: ${String(err && (err.stack || err.message || err))}`);
    } finally {
      running = false;
    }
  }, intervalMs);
}

// ------------------ error handler (app-level) ------------------
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err && (err.stack || err.message));
  if (req.accepts('json')) return res.status(500).json({ ok:false, error:'server', detail: (err && err.message) || String(err), message: 'Terjadi kesalahan pada server.' });
  res.status(500).send(' Server error:\n' + (err && err.stack || String(err)) + '');
});

// --- INFORMASI routes ---
// GET (tidak berubah)
app.get('/api/informasi/:section', requireAuth, async (req, res) => {
  try {
    const section = String(req.params.section || '').toLowerCase();
    if (!['suntik','nokos','pemberitahuan'].includes(section)) {
      return res.status(400).json({ status:false, msg:'invalid_section' });
    }
    const items = await sheetsV2.getInformasiForSection(section);
    return res.json({ status:true, data: items });
  } catch (e) {
    console.error('/api/informasi/:section error', e && (e.stack || e.message));
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});

// POST (diperbarui: untuk nokos/suntik, informasi boleh tanpa title)
app.post('/api/informasi/:section', requireAuth, async (req, res) => {
  try {
    const section = String(req.params.section || '').toLowerCase();
    if (!['suntik','nokos','pemberitahuan'].includes(section)) {
      return res.status(400).json({ status:false, msg:'invalid_section' });
    }
    const body = req.body || {};
    const title = String(body.title || '').trim();
    const text = String(body.text || '').trim();
    const informasi = String(body.informasi || '').trim(); // only for suntik/nokos

    // validation:
    if (section === 'pemberitahuan') {
      // pemberitahuan still requires a title or text
      if (!title && !text) return res.status(400).json({ status:false, msg:'title_required' });
    } else {
      // nokos/suntik: allow saving informasi-only (no title)
      // but require at least one of title/text/informasi
      if (!title && !text && !informasi) {
        return res.status(400).json({ status:false, msg:'nothing_to_save' });
      }
    }

    // Build payload to pass to sheetsV2
    // Keep keys consistent: upsertInformasiItem(section, { title, text, informasi })
    const payload = { title: title || '', text: text || '', informasi: informasi || '' };

    const result = await sheetsV2.upsertInformasiItem(section, payload);
    return res.json({ status:true, msg:'saved', data: result });
  } catch (e) {
    console.error('POST /api/informasi error', e && (e.stack || e.message));
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});

// DELETE (diperbarui: terima title OR rowNumber (body.rowNumber / query.row))
app.delete('/api/informasi/:section', requireAuth, async (req, res) => {
  try {
    const section = String(req.params.section || '').toLowerCase();
    if (!['suntik','nokos','pemberitahuan'].includes(section)) {
      return res.status(400).json({ status:false, msg:'invalid_section' });
    }

    // Try row-based delete first (body.rowNumber or query.row)
    const rowNumber = (req.body && req.body.rowNumber) || req.query.row || req.body.row || null;
    const title = String((req.body && req.body.title) || req.query.title || '').trim();

    if (rowNumber) {
      // Prefer a dedicated sheetsV2 delete-by-row function if available
      if (typeof sheetsV2.deleteInformasiItemBySectionAndRow === 'function') {
        const r = await sheetsV2.deleteInformasiItemBySectionAndRow(section, String(rowNumber));
        if (!r || !r.ok) return res.status(404).json({ status:false, msg:'not_found' });
        return res.json({ status:true, msg:'deleted', data: r });
      }
      // fallback: some implementations may export deleteInformasiItemByRowNumber
      if (typeof sheetsV2.deleteInformasiItemByRowNumber === 'function') {
        const r = await sheetsV2.deleteInformasiItemByRowNumber(String(rowNumber));
        if (!r || !r.ok) return res.status(404).json({ status:false, msg:'not_found' });
        return res.json({ status:true, msg:'deleted', data: r });
      }
      // if not supported, inform client
      return res.status(501).json({ status:false, msg:'delete_by_row_not_supported_on_server' });
    }

    // If no rowNumber, fallback to title-based deletion
    if (!title) {
      return res.status(400).json({ status:false, msg:'title_required' });
    }

    const result = await sheetsV2.deleteInformasiItemBySectionAndTitle(section, title);
    if (!result || !result.ok) return res.status(404).json({ status:false, msg:'not_found' });
    return res.json({ status:true, msg:'deleted', data: result });
  } catch (e) {
    console.error('DELETE /api/informasi error', e && (e.stack || e.message));
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});

// === PAYMENT SECTION START ===
// POST /api/wallet/payments
// Body minimal: { amount: 50000, customerName: "John Doe" }
// NOTE: API key diambil dari ENV (preferred) atau fallback konstanta ISKAPAY_API_KEY
app.post('/api/wallet/payments', requireAuth, async (req, res) => {
  try {
    if (!fetchFunc) return res.status(500).json({ status:false, msg:'Fetch tidak tersedia di server.' });
    const body = req.body || {};

    // Terima berbagai nama field untuk compatibility
    const amount = Number(body.amount || body.nominal || 0);
    const customerName = String(body.customerName || body.customer_name || '').trim();
    const apiKey = String(process.env.ISKAPAY_API_KEY || ISKAPAY_API_KEY || '').trim();
    const iskapayUrl = String(process.env.ISKAPAY_URL || ISKAPAY_URL || '').trim();

    if (!amount || isNaN(amount) || amount <= 0) {
      return res.status(400).json({ status:false, msg:'amount wajib dan harus > 0' });
    }
    if (!customerName) {
      return res.status(400).json({ status:false, msg:'customerName wajib' });
    }
    if (!apiKey) {
      return res.status(500).json({ status:false, msg:'API key Iskapay belum diset di environment.' });
    }
    if (!iskapayUrl) {
      return res.status(500).json({ status:false, msg:'ISKAPAY_URL belum diset di environment.' });
    }

    // Optional idempotency header support
    const idempotencyKey = req.get('Idempotency-Key') || body.idempotency_key || null;

    const payload = { amount: Number(amount), customer_name: customerName };

    let resp;
    try {
      resp = await fetchFunc(iskapayUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': apiKey,
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      console.error('[iskapay] fetch error:', err && (err.message || err));
      return res.status(502).json({ status:false, msg:'Gagal menghubungi Iskapay (network error).' });
    }

    let json = null;
    try {
      json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null;
    } catch (e) { json = null; }

    if (!json) {
      return res.status(502).json({ status:false, msg:'Respon dari Iskapay tidak valid.' });
    }

    // normalize success check (sesuaikan dengan spec Iskapay jika beda)
    const isError = json && (json.success === false || json.success === 'false' || json.status === 'error');
    if (isError) {
      const msg = json.message || json.msg || 'Iskapay mengembalikan error.';
      return res.status(400).json({ status:false, msg, raw: json });
    }

    const data = json.data || {};
    const orderId = (data.merchant_order_id || data.order_id || data.merchant_order || null);

    // Build minimal savedRow object (dipakai untuk appendOrderRow jika tersedia)
    const rowObj = {
      external_id: orderId ? String(orderId) : '',
      payment_id: data.payment_id ? String(data.payment_id) : '',
      amount: Number(data.amount || amount),
      total_amount: Number(data.total_amount || data.amount || amount),
      unique_amount: data.unique_amount || null,
      status: data.status || data.payment_status || 'pending',
      payment_method: data.payment_method || data.method || '',
      payment_url: data.payment_url || '',
      qr_code: data.qr_code || '',
      callback_url: data.callback_url || '',
      expired_at: data.expired_at || '',
      created_at: data.created_at || '',
      user_id: (req.session && req.session.user && (req.session.user.id || req.session.user.username)) || ''
    };

    // Simpan ke sheet orders (opsional) - coba appendOrderRow jika ada
    let saved = false;
    let savedResult = null;
    if (typeof appendOrderRow === 'function') {
      try {
        try {
          savedResult = await appendOrderRow(rowObj);
        } catch (e1) {
          // fallback older signature
          savedResult = await appendOrderRow(
            rowObj.external_id,
            rowObj.payment_id,
            rowObj.amount,
            rowObj.total_amount,
            rowObj.status,
            rowObj.payment_method,
            rowObj.payment_url,
            rowObj.user_id
          );
        }
        saved = true;
      } catch (eSave) {
        console.warn('[iskapay] gagal menyimpan ke sheet via appendOrderRow:', eSave && (eSave.message || eSave));
        saved = false;
        savedResult = { error: String(eSave && (eSave.message || eSave)) };
      }
    }

    // =========================
    // TULIS KE SHEET RIWAYATDEPO
    // Penanda: AWAL bagian penulisan RIWAYATDEPO
    // Kolom:
    // A = user id (dari sheet AKUN kolom A)
    // B = username (dari sheet AKUN kolom B)
    // C = payment_id
    // D = total_amount (truncate -> tanpa angka di belakang titik)
    // E = qr_code
    // F = created_at
    // G = status (set "pending" setelah memesan)
    // Note: we will attempt to capture the appended row number (if available) and store mapping in iskapayPending.
    // =========================
    try {
      const iskapayData = data || {};
      const paymentId = iskapayData.payment_id ? String(iskapayData.payment_id) : '';
      // ambil total_amount (prefers total_amount then amount) -> lalu HAPUS angka di belakang titik (truncate)
      const totalAmountRaw = (typeof iskapayData.total_amount !== 'undefined' && iskapayData.total_amount !== null && String(iskapayData.total_amount) !== '') ? Number(iskapayData.total_amount)
        : (typeof iskapayData.amount !== 'undefined' && iskapayData.amount !== null && String(iskapayData.amount) !== '' ? Number(iskapayData.amount) : Number(amount));
      const totalAmountStr = Number.isFinite(totalAmountRaw) ? String(Math.trunc(totalAmountRaw)) : String(Math.trunc(Number(amount)));
      const qrCode = iskapayData.qr_code || iskapayData.payment_url || '';
      const createdAt = iskapayData.created_at || new Date().toISOString();
      const statusValue = 'pending';
      const merchantOrderId = iskapayData.merchant_order_id || '';

      // Ambil user id & username DARI SHEET AKUN (kolom A,B)
      let colA_userId = '';
      let colB_username = '';
      try {
        console.log('[payments] sess before lookup:', req.session && req.session.user);

        const raw = req.session && req.session.user;
        let sess = null;

        // normalize raw session value into { id, username }
        if (!raw) {
          sess = null;
        } else if (typeof raw === 'string') {
          // old code stored just username string
          sess = { username: raw };
        } else if (Array.isArray(raw)) {
          // sometimes session stored as array [id, username]
          sess = { id: raw[0] || '', username: raw[1] || '' };
        } else if (typeof raw === 'object') {
          // object: try common key names
          sess = {
            id: raw.id || raw.userId || raw.user_id || raw.uid || raw._id || '',
            username: raw.username || raw.user || raw.name || raw.email || raw.uname || ''
          };
        } else {
          // fallback stringify
          sess = { username: String(raw) };
        }

        // take direct values if present
        if (sess) {
          if (sess.id) colA_userId = String(sess.id);
          if (sess.username) colB_username = String(sess.username);
        }

        // If still empty but raw was a simple string, use it as username
        if ((!colA_userId || !colB_username) && typeof raw === 'string') {
          colB_username = colB_username || raw;
        }

        // Try lookup by id if we have one
        if ((!colA_userId || !colB_username) && sess && sess.id && typeof findUserById === 'function') {
          try {
            const found = await findUserById(sess.id);
            console.log('[payments] findUserById returned:', found);
            let rv = null;
            if (found && found.rowValues) rv = found.rowValues;
            else if (Array.isArray(found)) rv = found;
            else if (found && Array.isArray(found.values)) rv = found.values;
            else if (found && found.values && Array.isArray(found.values[0])) rv = found.values[0];

            if (rv) {
              if (!colA_userId && typeof rv[0] !== 'undefined') colA_userId = String(rv[0] || '');
              if (!colB_username && typeof rv[1] !== 'undefined') colB_username = String(rv[1] || '');
            }
          } catch (e) {
            console.warn('[payments] findUserById error', e && (e.message || e));
          }
        }

        // Try lookup by username if still missing
        if ((!colA_userId || !colB_username) && sess && sess.username && typeof findUserByUsername === 'function') {
          try {
            const found2 = await findUserByUsername(sess.username);
            console.log('[payments] findUserByUsername returned:', found2);
            let rv2 = null;
            if (found2 && found2.rowValues) rv2 = found2.rowValues;
            else if (Array.isArray(found2)) rv2 = found2;
            else if (found2 && Array.isArray(found2.values)) rv2 = found2.values;
            else if (found2 && found2.values && Array.isArray(found2.values[0])) rv2 = found2.values[0];

            if (rv2) {
              if (!colA_userId && typeof rv2[0] !== 'undefined') colA_userId = String(rv2[0] || '');
              if (!colB_username && typeof rv2[1] !== 'undefined') colB_username = String(rv2[1] || '');
            }
          } catch (e) {
            console.warn('[payments] findUserByUsername error', e && (e.message || e));
          }
        }

        // final fallback: use whatever username we have
        if (!colB_username && sess && sess.username) colB_username = String(sess.username);

        console.log('[payments] resolved user id/username:', { colA_userId, colB_username });
      } catch (e) {
        console.warn('[payments] gagal ambil user dari sheet AKUN:', e && (e.message || e));
      }

      // Note: kita tidak mengharuskan header baris 1 — append akan menambahkan baris baru langsung
      const rowToWrite = [
        colA_userId || '',
        colB_username || '',
        paymentId || '',
        totalAmountStr || '',
        qrCode || '',
        createdAt || '',
        statusValue // kolom G = status ("pending")
      ];

      let writeResult = null;
      let wrote = false;
      let appendedRowNumber = null;

      console.log('[payments] trying to write RIWAYATDEPO row:', rowToWrite);

      // Upsert ke RIWAYATDEPO -> target range A:G
      if (typeof sheetsV2.appendPaymentRow === 'function') {
        try {
          writeResult = await sheetsV2.appendPaymentRow(rowToWrite);
          wrote = true;
        } catch (e) {
          console.warn('[payments] appendPaymentRow failed:', e && (e.message || e));
          wrote = false;
        }
      } else if (typeof sheetsV2.rawAppend === 'function') {
        try {
          writeResult = await sheetsV2.rawAppend('RIWAYATDEPO', rowToWrite);
          wrote = true;
        } catch (e) {
          console.warn('[payments] rawAppend RIWAYATDEPO failed:', e && (e.message || e));
          wrote = false;
        }
      } else if (typeof sheetsV2.appendRow === 'function') {
        try {
          writeResult = await sheetsV2.appendRow('RIWAYATDEPO', rowToWrite);
          wrote = true;
        } catch (e) {
          try {
            writeResult = await sheetsV2.appendRow({ sheet: 'RIWAYATDEPO', values: rowToWrite });
            wrote = true;
          } catch (e2) {
            console.warn('[payments] appendRow RIWAYATDEPO failed:', e2 && (e2.message || e));
            wrote = false;
          }
        }
      } else {
        // fallback: langsung Google Sheets API
        try {
          const GoogleAuth = new google.auth.GoogleAuth({
            keyFile: CREDENTIALS_PATH,
            scopes: ['https://www.googleapis.com/auth/spreadsheets']
          });
          const authClient = await GoogleAuth.getClient();
          const sheetsApi = google.sheets({ version: 'v4', auth: authClient });
          const resp = await sheetsApi.spreadsheets.values.append({
            spreadsheetId: SPREADSHEET_ID,
            range: 'RIWAYATDEPO!A:G',
            valueInputOption: 'USER_ENTERED',
            insertDataOption: 'INSERT_ROWS',
            requestBody: {
              values: [ rowToWrite ]
            }
          });
          writeResult = resp.data;
          wrote = true;
        } catch (e) {
          console.error('[payments] fallback google sheets append failed:', e && (e.message || e));
          wrote = false;
        }
      }

      // try to detect appended row number from writeResult
      try {
        // common patterns:
        // writeResult.updates.updatedRange => 'RIWAYATDEPO!A4:G4'
        // writeResult.updatedRange => 'RIWAYATDEPO!A4:G4'
        const maybe = writeResult || savedResult;
        let rangeText = null;
        if (maybe && maybe.updates && maybe.updates.updatedRange) rangeText = maybe.updates.updatedRange;
        else if (maybe && maybe.updatedRange) rangeText = maybe.updatedRange;
        else if (maybe && maybe.tableRange) rangeText = maybe.tableRange;
        if (rangeText && typeof rangeText === 'string') {
          const m = rangeText.match(/!A(\d+):G(\d+)/);
          if (m && m[1]) {
            appendedRowNumber = parseInt(m[1], 10);
          } else {
            const m2 = rangeText.match(/!A(\d+):/);
            if (m2 && m2[1]) appendedRowNumber = parseInt(m2[1], 10);
          }
        }
      } catch (e) {
        // ignore parse errors
      }

      if (!appendedRowNumber && wrote && paymentId) {
        // as fallback, try to find row by paymentId
        try {
          const found = await findRiwayatRowByPaymentOrMerchant({ paymentId, merchantOrderId });
          if (found && found.rowNumber) appendedRowNumber = found.rowNumber;
        } catch (e) {
          // ignore
        }
      }

      if (appendedRowNumber) {
        // store mapping into pending store if merchant order present
        if (merchantOrderId) {
          try {
            await addPendingIskapayOrder(merchantOrderId, { createdBy: (req.session && req.session.user && req.session.user.username) || 'unknown' });
            // ensure paymentId stored
            iskapayPending[merchantOrderId].paymentId = paymentId || null;
            iskapayPending[merchantOrderId].riwayatRowNumber = appendedRowNumber;
            persistIskapayPending();
          } catch (e) {
            console.warn('[payments] failed to add pending mapping after append', e && e.message);
          }
        }
      } else {
        // if appendedRowNumber couldn't be determined but we have merchantOrderId, still add pending entry
        if (merchantOrderId) {
          try {
            await addPendingIskapayOrder(merchantOrderId, { createdBy: (req.session && req.session.user && req.session.user.username) || 'unknown' });
            iskapayPending[merchantOrderId].paymentId = paymentId || null;
            persistIskapayPending();
          } catch (e) {
            console.warn('[payments] failed to add pending mapping (no row number)', e && e.message);
          }
        }
      }

      if (wrote) {
        console.log('[payments] wrote to RIWAYATDEPO', { merchantOrderId, paymentId, totalAmount: totalAmountStr, status: statusValue, user: colA_userId, username: colB_username, result: writeResult, appendedRowNumber });
      } else {
        console.warn('[payments] could not write to RIWAYATDEPO (no append helper available or write failed). Row prepared:', rowToWrite);
      }
    } catch (err) {
      console.error('[payments] unexpected error while writing RIWAYATDEPO:', err && (err.stack || err.message));
    }
    // Penanda: AKHIR bagian penulisan RIWAYATDEPO
    // =========================

    return res.json({
      status: true,
      msg: 'Payment request processed.',
      data: {
        merchant_order_id: orderId ? String(orderId) : null,
        original_amount: amount,
        unique_amount: data.unique_amount || null,
        total_amount: data.total_amount || data.amount || null,
        iskapay: json
      },
      saved,
      savedResult
    });

  } catch (err) {
    console.error('[wallet/payments] unexpected error:', err && (err.stack || err.message || err));
    return res.status(500).json({ status:false, msg:'Server error saat memproses payment.' });
  }
});
// === PAYMENT SECTION END ===
// Polling pembatalan pesanan (dijalankan setiap 1 menit)
function startCancelPolling({ intervalMs = 60000 } = {}) {
  let running = false;
  const logger = console;

  logger && logger.log(`[cancel-polling] Polling dimulai, interval: ${intervalMs}ms`);

  setInterval(async () => {
    if (running) return; // Jangan menjalankan polling jika sebelumnya masih berjalan
    running = true;

    try {
      // Ambil semua baris pesanan dari spreadsheet (kolom K untuk timestamp, kolom M untuk status)
      const rows = await getAllVirtusimOrdersRaw();
      const now = Date.now();
      logger && logger.log(`[cancel-polling] Mengecek ${rows.length} pesanan untuk pembatalan...`);

      // Cek setiap baris pesanan
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const timestampStr = row[10]; // Kolom K (timestamp)
        const statusStr = row[12]; // Kolom M (status)

        // Pastikan ada timestamp di kolom K
        if (!timestampStr) continue;

        // Parse timestamp dari format Jakarta
        const timestamp = parseJakartaTsToEpochMs(timestampStr);
        if (!timestamp) continue;

        // Cek apakah lebih dari 19 menit
        const age = now - timestamp;
        if (age < 19 * 60 * 1000) continue; // Jika belum 19 menit, lanjutkan ke baris berikutnya

        // Cek status (kolom M)
        if (statusStr === '1') { // Status '1' berarti 'ready'
          const externalId = row[2]; // Kolom C (order ID)
          logger && logger.log(`[cancel-polling] Order ${externalId} sudah lebih dari 19 menit. Status saat ini: ${statusStr}.`);

          // Lakukan permintaan pembatalan ke Virtusim
          const cancelResult = await cancelOrderInVirtusim(externalId);

          if (cancelResult.success) {
            // Jika pembatalan berhasil, update status ke '2' (canceled) di spreadsheet
            await updateVirtusimOrdersCell(i + 2, 13, '2'); // Kolom M = 2 (canceled)
            await updateVirtusimOrdersCell(i + 2, 11, nowJakarta()); // Update timestamp kolom K
            logger && logger.log(`[cancel-polling] Pembatalan berhasil untuk order ${externalId}, status diubah menjadi 2.`);
          } else {
            logger && logger.warn(`[cancel-polling] Pembatalan gagal untuk order ${externalId}: ${cancelResult.error}`);
          }
        }
      }
    } catch (e) {
      logger && logger.error(`[cancel-polling] Error saat menjalankan polling: ${e.message}`);
    } finally {
      running = false;
    }
  }, intervalMs);
}

// Fungsi untuk mengirimkan permintaan pembatalan ke Virtusim
async function cancelOrderInVirtusim(externalId) {
  const key = readVirtusimKey();
  if (!key) return { success: false, error: 'Virtusim API key tidak ditemukan.' };

  const url = `https://virtusim.com/api/v2/json.php?api_key=${key}&action=set_status&id=${externalId}&status=2`; // Status 2 = canceled
  try {
    console.log(`[cancelOrderInVirtusim] Mengirim permintaan pembatalan untuk order ID: ${externalId}`);
    const response = await fetch(url, { method: 'GET' });
    const result = await response.json();
    if (result.status === 'success') {
      console.log(`[cancelOrderInVirtusim] Pembatalan order ID ${externalId} berhasil.`);
      return { success: true };
    } else {
      console.log(`[cancelOrderInVirtusim] Pembatalan order ID ${externalId} gagal: ${result.msg || 'Tidak ada pesan'}.`);
      return { success: false, error: result.msg || 'Gagal membatalkan pesanan di Virtusim.' };
    }
  } catch (e) {
    console.error(`[cancelOrderInVirtusim] Error saat menghubungi Virtusim untuk order ID ${externalId}: ${e.message}`);
    return { success: false, error: `Error saat menghubungi Virtusim: ${e.message}` };
  }
}

// Helper untuk parsing timestamp Jakarta ke Epoch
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
  return null;
}

// Helper untuk update status di spreadsheet (update kolom M dengan status baru)
async function updateVirtusimOrdersCell(rowNumber, colIndex, value) {
  const sheets = await getSheetsClientCached();
  const colLetter = colIndexToLetter(colIndex);
  const range = `2ORDERS!${colLetter}${rowNumber}:${colLetter}${rowNumber}`;
  console.log(`[updateVirtusimOrdersCell] Update status di baris ${rowNumber} kolom ${colLetter} ke ${value}`);
  const res = await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [[String(value)]] }
  });
  return res.data;
}

// Helper untuk mengambil data pesanan dari spreadsheet
async function getAllVirtusimOrdersRaw() {
  const sheets = await getSheetsClientCached();
  const RANGE = '2ORDERS!A2:M';
  const resp = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: RANGE });
  console.log(`[getAllVirtusimOrdersRaw] Mengambil ${resp.data.values.length} baris data pesanan dari spreadsheet.`);
  return Array.isArray(resp.data.values) ? resp.data.values : [];
}
module.exports = app;