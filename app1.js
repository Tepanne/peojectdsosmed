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

// ADDED: Telegram library for long polling
const TelegramBot = require('node-telegram-bot-api');

//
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

// Iskapay logic (moved to separate file, injection)
let registerIskapay = null;
try { registerIskapay = require('./iskapaylogic'); } catch (e) { /* optional */ }

// ensure virtusim var declared (avoid accidental global)
let virtusim = null;

// =========================
// HARD-CODED TELEGRAM CONFIG
// Replace the values below with your real bot token and chat ids.
// WARNING: Hardcoding secrets in source code is insecure — use only for local/testing.
const HARD_CODED_TELEGRAM_BOT_TOKEN = '8472434093:AAFMgRcZZKwUJjVcBgLxhaUOyGuf-JkgkAE';
const HARD_CODED_TELEGRAM_CHAT_IDS = [
  '8045222361',        // contoh: chat pribadi Anda
  // '-1001234567890'  // contoh: supergroup / channel id
];
// =========================

// config & paths
const app = express();
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

const PORT = process.env.PORT || 3000;
const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '1ydNNNywG1LsqxjQdORepikzZM0ZzHBvYWuhuNiM4wCk';
const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');
const ADAOTP_KEY_PATH = path.join(__dirname, 'adaotp_key.json');
const MEDANPEDIA_KEY_PATH = path.join(__dirname, 'medanpedia_key.json');
// NOTE: Iskapay-specific file paths moved into iskapaylogic.js

const PUBLIC_DIR = path.join(__dirname, 'public');
const PROTECTED_DIR = path.join(__dirname, 'protected');
const PROTECTED_ASSETS_DIR = path.join(PROTECTED_DIR, 'assets');

// Ensure logs dir exists for poll logs (kept for other uses)
const LOGS_DIR = path.join(__dirname, 'logs');
try { fs.mkdirSync(LOGS_DIR, { recursive: true }); } catch (e) { /* ignore */ }

// ----- CLEANUP OLD/UNWANTED LOG FILES (hapus file raw-debug & medanpedia-poll.log jika ada) -----
try {
  const oldIskapayDebug = path.join(LOGS_DIR, 'iskapay-pending-raw-debug.txt');
  const oldMedanpediaLog = path.join(LOGS_DIR, 'medanpedia-poll.log');
  if (fs.existsSync(oldIskapayDebug)) {
    try { fs.unlinkSync(oldIskapayDebug); console.log('[cleanup] removed', oldIskapayDebug); } catch(e){ console.warn('[cleanup] failed removing', oldIskapayDebug, e && e.message); }
  }
  if (fs.existsSync(oldMedanpediaLog)) {
    try { fs.unlinkSync(oldMedanpediaLog); console.log('[cleanup] removed', oldMedanpediaLog); } catch(e){ console.warn('[cleanup] failed removing', oldMedanpediaLog, e && e.message); }
  }
} catch (e) {
  console.warn('[cleanup] error while removing old logs:', e && e.message);
}

// session keys (hardcoded; ganti untuk production)
const SESSION_KEYS = [process.env.SESSION_KEY_1 || 'kunci_rahasia_1', process.env.SESSION_KEY_2 || 'kunci_rahasia_2'];

app.use(cookieSession({ name: 'session', keys: SESSION_KEYS, maxAge: 24 * 60 * 60 * 1000 })); // 1 hari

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

// --------------- utility logging helpers ---------------
function nowJakartaForLog() {
  const utc = Date.now() + (new Date().getTimezoneOffset() * 60000);
  const j = new Date(utc + (7 * 60 * 60000));
  const pad = n => String(n).padStart(2, '0');
  return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
}

// pollLogConsoleAndFile: only console logging now (we removed the persistent medanpedia log)
function pollLogConsoleAndFile(line, meta = {}) {
  try {
    const ts = nowJakartaForLog();
    const extra = meta && Object.keys(meta).length ? ` | ${JSON.stringify(meta)}` : '';
    console.log(`[POLL ${ts}] ${line}${extra}`);
    // NOTE: We intentionally removed appending to a dedicated Medanpedia log file per request.
  } catch (e) {
    console.log('pollLogConsoleAndFile fallback log:', String(line));
  }
}

// ------------------ ADA / Medanpedia credential helpers (unchanged) ------------------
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

// RIWAYATDEPO helpers (assumes sheetsV2 has these functions implemented)
const appendRiwayatDepoRow = (...args) => sheetsV2.appendRiwayatDepoRow && sheetsV2.appendRiwayatDepoRow(...args);
const getAllRiwayatDepoRaw = (...args) => sheetsV2.getAllRiwayatDepoRaw && sheetsV2.getAllRiwayatDepoRaw(...args);
const findRiwayatDepoByMerchantOrderId = (...args) => sheetsV2.findRiwayatDepoByMerchantOrderId && sheetsV2.findRiwayatDepoByMerchantOrderId(...args);
const updateRiwayatDepoStatusByRow = (...args) => sheetsV2.updateRiwayatDepoStatusByRow && sheetsV2.updateRiwayatDepoStatusByRow(...args);
const updateRiwayatDepoColEByRow = (...args) => sheetsV2.updateRiwayatDepoColEByRow && sheetsV2.updateRiwayatDepoColEByRow(...args);

// Also re-exported convenience helpers
const readAdaKeyFromSheets = (...args) => sheetsV2.readAdaOtpKey && sheetsV2.readAdaOtpKey(...args);

// ------------------ small helper: robust extraction of userId/username ------------------
function extractUserIdAndUsername(req) {
  const s = req.session || {};
  let userId = '';
  let username = '';

  if (s.user) {
    if (typeof s.user === 'object') {
      userId = String(s.user.id || s.user.userId || s.user.user_id || '') ;
      username = String(s.user.username || s.user.name || s.user.user || '');
    } else {
      username = String(s.user);
      userId = String(s.userId || s.userid || s.user_id || '');
    }
  } else {
    userId = String(s.userId || s.userid || s.user_id || '');
    username = String(s.username || s.name || '');
  }

  if (!userId) userId = String((req.body && (req.body.userid || req.body.userId)) || req.headers['x-user-id'] || '') ;
  if (!username) username = String((req.body && (req.body.username || req.body.user)) || req.headers['x-username'] || '') ;

  if (userId === 'undefined' || userId === 'null') userId = '';
  if (username === 'undefined' || username === 'null') username = '';

  return { userId, username };
}

// ------------------ register external modules (these modules may themselves register routes) ------------------
if (typeof registerAdminNokos === 'function') {
  try {
    registerAdminNokos(app, {
      requireAuth,
      requireAdmin,
      checkSheetsReady: () => !!sheetsV2.checkSheetsReady(),
      readAdaOtpKey,
      fetchFunc,
      ADA_BASE,
      findLayananAdaOtpRowByIdAndService,
      updateLayananRowByRowNumber,
      appendLayananRow,
      consoleLogger: console
    });
    console.log('adminnokos routes registered.');
  } catch (e) {
    console.warn('adminnokos module failed to register routes:', e && (e.message || e));
  }
} else {
  console.log('nokosservices module not found — skip registering nokos routes.');
}

if (typeof registerAdminServices === 'function') {
  try {
    registerAdminServices(app, {
      requireAuth,
      requireAdmin,
      checkSheetsReady: () => !!sheetsV2.checkSheetsReady(),
      getAllUsers,
      findUserById,
      updateUserById,
      readAdaOtpKey,
      writeAdaOtpKey,
      fetchFunc,
      ADA_BASE,
      PROTECTED_DIR,
      fs,
      consoleLogger: console,
      appendLayananRow,
      updateLayananRowByRowNumber
    });
    console.log('adminservices registered.');
  } catch (e) {
    console.warn('adminservices module failed to register routes:', e && (e.message || e));
  }
} else {
  console.log('adminservices module not found — skip registering admin routes. (You can add adminservices.js in root)');
}

if (typeof registerNokosOrder === 'function') {
  try {
    registerNokosOrder(app, {
      requireAuth,
      checkSheetsReady: () => !!sheetsV2.checkSheetsReady(),
      readAdaOtpKey,
      fetchFunc,
      ADA_BASE,
      getAllLayanan,
      getLayananByRowNumber,
      findLayananAdaOtpRowByIdAndService,
      updateLayananRowByRowNumber,
      appendLayananRow,
      appendOrderRow,
      findUserById,
      updateUserById,
      consoleLogger: console
    });
    console.log('nokosorder routes registered.');
  } catch (e) {
    console.warn('nokosorder module failed to register routes:', e && (e.message || e));
  }
} else {
  console.log('nokosorder module not found — skip registering nokosorder routes.');
}

// ------------------ IMPORT separated endpoint routes and register via DI ------------------
let registerEndpointRoutes = null;
try {
  registerEndpointRoutes = require('./endpointroutes');
} catch (e) {
  console.error('endpointroutes.js not found or failed to load:', e && (e.message || e));
}

if (typeof registerEndpointRoutes === 'function') {
  registerEndpointRoutes(app, {
    requireAuth,
    requireAdmin,
    sheetsV2,
    readAdaKeyFromSheets,
    writeAdaOtpKey,
    readMedanpediaCreds,
    writeMedanpediaCreds,
    fetchFunc,
    ADA_BASE,
    SPREADSHEET_ID,
    CREDENTIALS_PATH,
    google,
    fs,
    PUBLIC_DIR,
    PROTECTED_DIR,
    // helpers aliases
    getAllUsers, findUserByUsername, findUserById, appendUserRow, updateUserById,
    getAllLayanan, getLayananByRowNumber, findLayananAdaOtpRowByIdAndService, updateLayananRowByRowNumber, appendLayananRow,
    appendOrderRow, getAllOrdersRaw, getActiveOtpOrders, updateOrderStatusByRow, getOrderByRowNumber, setOrderTimestampByRow, findOrderRowByExternalId, updateOrderSmsByRow,
    appendMedanpediaService, getAllMedanpediaServices, findMedanpediaServiceRowById, deleteMedanpediaServiceById, updateMedanpediaRowByRowNumber,
    consoleLogger: console
  });
  console.log('endpointroutes registered via DI.');
} else {
  console.warn('endpointroutes not registered (function missing).');
}

// ==================== NEW HELPERS TO MAKE WALLET REFUND MORE ROBUST ====================
//
// findAndNormalizeUser(ownerId, ownerUsername)
// performWalletRefund(foundObj, ownerId, ownerUsername, amount)
//
// These helpers try multiple shapes returned by sheetsV2 and make best-effort updates.
// ================================================================================

async function findAndNormalizeUser(ownerId, ownerUsername) {
  let found = null;
  // try by id
  if (ownerId && typeof findUserById === 'function') {
    try {
      found = await findUserById(String(ownerId));
    } catch (e) {
      // ignore
      found = null;
    }
  }
  // try by username if not found
  if ((!found || (!found.user && !found.id && !found.rowNumber)) && ownerUsername && typeof findUserByUsername === 'function') {
    try {
      found = await findUserByUsername(String(ownerUsername));
    } catch (e) {
      found = null;
    }
  }

  // normalize user object
  let userObj = null;
  let userIdForUpdate = null;
  if (found) {
    if (found.user && typeof found.user === 'object') {
      userObj = found.user;
      userIdForUpdate = found.user.id || found.user.userId || found.user.user_id || null;
    } else if (found.id || found.wallet || found.username) {
      // maybe sheetsV2 returned raw user object
      userObj = found;
      userIdForUpdate = found.id || found.userId || found.user_id || null;
    } else if (found.rowNumber && Array.isArray(found.rowValues)) {
      // fallback: we only have raw row values and rowNumber
      // We'll return row values as a raw shape so calling code can still read wallet if present in rowValues.
      userObj = { rowNumber: found.rowNumber, rowValues: found.rowValues };
      userIdForUpdate = found.rowNumber; // best-effort id
    } else {
      // unknown shape
      userObj = found;
    }
  }
  return { found, userObj, userIdForUpdate };
}

function parseAmount(v) {
  if (v === undefined || v === null) return 0;
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  const cleaned = s.replace(/[^0-9\.\-]/g, '');
  const n = Number(cleaned);
  return (isNaN(n) ? 0 : n);
}

async function performWalletRefund(found, ownerId, ownerUsername, amount) {
  const res = { performed: false, before: null, after: null, userId: ownerId || ownerUsername || null, username: ownerUsername || null, error: null };
  try {
    const { found: foundRaw, userObj, userIdForUpdate } = await findAndNormalizeUser(ownerId, ownerUsername);
    if (!foundRaw && !userObj) {
      res.error = 'user_not_found';
      return res;
    }

    // Attempt to read current wallet from many possible places
    let beforeWallet = 0;
    try {
      if (userObj) {
        if (typeof userObj.wallet !== 'undefined') beforeWallet = parseAmount(userObj.wallet);
        else if (typeof userObj.balance !== 'undefined') beforeWallet = parseAmount(userObj.balance);
        else if (typeof userObj.saldo !== 'undefined') beforeWallet = parseAmount(userObj.saldo);
        else if (typeof userObj.rowValues !== 'undefined' && Array.isArray(userObj.rowValues)) {
          // try common columns A..: id, username, ..., G=price, H=country, I=sms, J=otp, K=timestamp, L=raw, M=status
          // but for user rows structure varies — this is best-effort and may not be present
          // try to find any numeric cell in rowValues (last resort)
          for (const cell of userObj.rowValues) {
            const n = parseAmount(cell);
            if (n > 0) { beforeWallet = n; break; }
          }
        } else {
          // last resort: inspect foundRaw if it has nested fields
          if (foundRaw && foundRaw.user && typeof foundRaw.user.wallet !== 'undefined') beforeWallet = parseAmount(foundRaw.user.wallet);
        }
      }
    } catch (e) {
      beforeWallet = 0;
    }

    const refundAmount = parseAmount(amount || 0);
    const afterWallet = beforeWallet + refundAmount;

    // prefer to call updateUserById if available and we have an id
    const targetId = (userIdForUpdate || (userObj && (userObj.id || userObj.userId || userObj.user_id)) || ownerId || ownerUsername);
    if (typeof updateUserById === 'function' && targetId) {
      try {
        await updateUserById(String(targetId), { wallet: String(afterWallet) });
        res.performed = true;
        res.before = beforeWallet;
        res.after = afterWallet;
        res.userId = targetId;
        res.username = (userObj && (userObj.username || userObj.user || userObj.name)) || ownerUsername || null;
        return res;
      } catch (e) {
        // fallback to marking error but try other strategies below
        res.error = 'updateUserById_failed:' + (e && (e.message || e));
      }
    }

    // If updateUserById not available or failed, try to use sheetsV2.appendRiwayatDepoRow as last resort or return error
    // But we won't invent any other sheet-specific write. Return error with details.
    if (!res.performed) {
      res.error = res.error || 'no_update_method_available';
    }

    return res;
  } catch (e) {
    return { performed: false, before: null, after: null, userId: ownerId || ownerUsername || null, username: ownerUsername || null, error: (e && (e.message || e)) };
  }
}

// ==================== NEW: Virtusim cancellation poll implementation ====================
//
// Behavior:
//  - On server start: run immediately once (scan & cancel if needed).
//  - Then schedule periodic run every 1 minute.
//  - Each iteration will do exactly ONE read from sheets (getAllVirtusimOrdersRaw).
//  - For each order whose timestamp (kol K) is older than 3 minutes and status is still 1/ready,
//      -> call Virtusim set_status=2 (cancel).
//      -> if remote success: write local sheet status=2 (col M), update timestamp K, write rawResponse to col L, refund wallet.
//  - Skip any order that is older than 30 minutes (no cancel attempt).
//  - Uses virtusim module exports: readVirtusimKey(), getAllVirtusimOrdersRaw(), updateVirtusimOrdersCell()
//    and sheetsV2 functions to refund users.
//
// NOTE: this poll requires `virtusimlogic` to be registered and its return object available as `virtusim`.
// ================================================================================

// small helper: parse Jakarta timestamp "YYYY-MM-DD HH:MM:SS" -> epoch ms (same logic as virtusimlogic)
function parseJakartaTsToEpochMs(ts) {
  if (!ts) return null;
  const s = String(ts).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})$/);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const hh = Number(m[4]), mm = Number(m[5]), ss = Number(m[6]);
    const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;
    // Date.UTC gives ms in UTC for given components; subtract Jakarta offset to get epoch
    return Date.UTC(y, mo - 1, d, hh, mm, ss) - JAKARTA_OFFSET_MS;
  }
  try {
    const alt = s.replace(' ', 'T');
    const p = Date.parse(alt);
    if (!isNaN(p)) return p;
  } catch (e) { /* ignore */ }
  return null;
}

// mask key for logs
function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '****' + key.slice(-4);
  return key.slice(0, 4) + '...' + key.slice(-4);
}

// The cancel poll implementation
function startVirtusimCancelPoll({ intervalMs = 3 * 60 * 60 * 1000, immediateRun = true } = {}) {
  if (!virtusim || typeof virtusim.getAllVirtusimOrdersRaw !== 'function') {
    console.warn('[virtusim-cancel-poll] virtusim module not available; poll will not start.');
    return { started: false, reason: 'virtusim_not_available' };
  }
  if (!fetchFunc) {
    console.warn('[virtusim-cancel-poll] fetch not available; poll will not start.');
    return { started: false, reason: 'fetch_missing' };
  }

  let running = false;

  async function runIteration(runLabel = '') {
    if (!checkSheetsReady()) {
      pollLogConsoleAndFile(`[virtusim-cancel] sheets not ready — skipping iteration. ${runLabel}`);
      return;
    }
    if (running) {
      pollLogConsoleAndFile(`[virtusim-cancel] previous run still running — skipping. ${runLabel}`);
      return;
    }
    running = true;
    const runId = Date.now();
    try {
      pollLogConsoleAndFile(`[virtusim-cancel RUN ${runId}] starting`, { runLabel });

      // 1) READ ONCE: get all virtusim orders (2ORDERS A2:M)
      let rows;
      try {
        rows = await virtusim.getAllVirtusimOrdersRaw();
        if (!Array.isArray(rows)) rows = [];
      } catch (e) {
        pollLogConsoleAndFile(`[virtusim-cancel] failed to read 2ORDERS: ${String(e && e.message || e)}`, { runId });
        return;
      }

      const nowMs = Date.now();
      const candidates = []; // { rowNumber, rawRow, externalId, timestampRaw, statusCell, price }

      for (let i = 0; i < rows.length; i++) {
        try {
          const r = rows[i] || [];
          const rowNumber = i + 2; // A2 -> index 0
          const externalId = (r[2] === undefined || r[2] === null) ? '' : String(r[2]).trim();
          const timestampRaw = (r[10] === undefined || r[10] === null) ? '' : String(r[10]).trim(); // col K
          const statusCell = (r[12] === undefined || r[12] === null) ? '' : String(r[12]).trim(); // col M
          const priceCell = (r[6] === undefined || r[6] === null) ? '0' : String(r[6]).trim(); // col G
          if (!timestampRaw) continue;
          const tsEpoch = parseJakartaTsToEpochMs(timestampRaw);
          if (!tsEpoch) continue;
          const ageMs = nowMs - tsEpoch;
          // if timestamp in future but within 60s allow small clock drift
          if (ageMs < 0 && Math.abs(ageMs) > (60 * 1000)) continue;

          // skip if older than 30 minutes (do not attempt cancel)
          if (ageMs > (30 * 60 * 1000)) {
            pollLogConsoleAndFile(`[virtusim-cancel] skipping row ${rowNumber} externalId=${externalId} because age ${Math.floor(ageMs/1000)}s > 30min`, { runId, rowNumber });
            continue;
          }

          // check older than 18 minutes
          if (ageMs >= (18 * 60 * 1000)) {
            // consider status "ready" if numeric '1' or text contains 'ready' (case-insensitive)
            const st = String(statusCell || '').toLowerCase();
            const isReady = (st === '1' || st.includes('ready') || st === 'ready');
            if (isReady) {
              candidates.push({ rowNumber, rawRow: r, externalId, timestampRaw, statusCell, priceCell });
            }
          }
        } catch (inner) {
          // per-row ignore
        }
      }

      pollLogConsoleAndFile(`[virtusim-cancel RUN ${runId}] found ${candidates.length} candidate(s) to cancel`, { runId });

      // Process candidates sequentially to avoid flooding provider and to simplify rate control
      for (const c of candidates) {
        try {
          const { rowNumber, externalId, rawRow, priceCell } = c;
          pollLogConsoleAndFile(`[virtusim-cancel] attempting cancel for row ${rowNumber} externalId=${externalId}`, { runId });

          const key = (typeof virtusim.readVirtusimKey === 'function') ? String(await virtusim.readVirtusimKey()) : '';
          if (!key) {
            pollLogConsoleAndFile(`[virtusim-cancel] virtusim key missing; cannot call provider for ${externalId}`, { runId, rowNumber });
            continue;
          }

          const base = 'https://virtusim.com/api/v2/json.php';
          const q = new URLSearchParams({ api_key: key, action: 'set_status', id: externalId, status: '2' });
          const url = `${base}?${q.toString()}`;

          let providerResp = null;
          try {
            const r = await fetchFunc(url, { method: 'GET' });
            providerResp = (r && typeof r.json === 'function') ? await r.json().catch(()=>null) : null;
          } catch (e) {
            pollLogConsoleAndFile(`[virtusim-cancel] fetch error for externalId=${externalId}: ${String(e && (e.message || e))}`, { runId, rowNumber });
            providerResp = null;
          }

          // determine success heuristically
          let remoteSuccess = false;
          try {
            if (providerResp) {
              if (providerResp.status === true || providerResp.success === true) remoteSuccess = true;
              const lowMsg = String(providerResp.msg || providerResp.message || '').toLowerCase();
              if (!remoteSuccess && (lowMsg.includes('ok') || lowMsg.includes('success') || lowMsg.includes('berhasil'))) remoteSuccess = true;
              // also accept when providerResp.result or providerResp.code indicates success
              if (!remoteSuccess && (String(providerResp.result || '').toLowerCase().includes('success') || String(providerResp.code || '') === '200')) remoteSuccess = true;
            }
          } catch (e) { remoteSuccess = false; }

          if (!remoteSuccess) {
            pollLogConsoleAndFile(`[virtusim-cancel] provider did not report success for externalId=${externalId}. providerResp=${JSON.stringify(providerResp).slice(0,200)}`, { runId, rowNumber });
            // do NOT update sheet or refund if provider did not accept cancel
            continue;
          }

          // --- provider successful: update sheet & refund wallet ---
          // Write remote raw response (col L = 12), update status col M (13) to '2', update timestamp col K (11)
          const nowTs = nowJakartaForLog();
          try {
            if (typeof virtusim.updateVirtusimOrdersCell === 'function') {
              // col L = 12, col M = 13, col K = 11
              try { await virtusim.updateVirtusimOrdersCell(rowNumber, 12, JSON.stringify(providerResp || {}).slice(0, 1000)); } catch (e) { /* best-effort */ }
              try { await virtusim.updateVirtusimOrdersCell(rowNumber, 13, '2'); } catch (e) { /* best-effort */ }
              try { await virtusim.updateVirtusimOrdersCell(rowNumber, 11, nowTs); } catch (e) { /* best-effort */ }
              pollLogConsoleAndFile(`[virtusim-cancel] wrote status=2 + rawResponse + timestamp to sheet for row ${rowNumber}`, { runId, rowNumber });
            } else {
              pollLogConsoleAndFile('[virtusim-cancel] virtusim.updateVirtusimOrdersCell not available; cannot write status back to sheet', { runId, rowNumber });
            }
          } catch (e) {
            pollLogConsoleAndFile(`[virtusim-cancel] error writing to sheet for row ${rowNumber}: ${String(e && (e.message || e))}`, { runId, rowNumber });
          }

          // Refund user via sheetsV2 (attempt) --- NOW USING ROBUST HELPERS
          try {
            const ownerId = (rawRow[0] === undefined || rawRow[0] === null) ? '' : String(rawRow[0]).trim();
            const ownerUsername = (rawRow[1] === undefined || rawRow[1] === null) ? '' : String(rawRow[1]).trim();
            const refundAmount = parseAmount(priceCell || '0');

            const refundResult = await performWalletRefund(null, ownerId, ownerUsername, refundAmount);
            if (refundResult && refundResult.performed) {
              pollLogConsoleAndFile(`[virtusim-cancel] refund success for row ${rowNumber}: ${refundAmount} (before=${refundResult.before}, after=${refundResult.after}) userId=${refundResult.userId}`, { runId, rowNumber, refundResult });
            } else {
              pollLogConsoleAndFile(`[virtusim-cancel] refund failed for row ${rowNumber}: ownerId=${ownerId} ownerUsername=${ownerUsername} refundAmount=${refundAmount} -> result=${JSON.stringify(refundResult)}`, { runId, rowNumber });
            }
          } catch (e) {
            pollLogConsoleAndFile(`[virtusim-cancel] refund attempt error for row ${rowNumber}: ${String(e && (e.message || e))}`, { runId, rowNumber });
          }

        } catch (innerE) {
          pollLogConsoleAndFile(`[virtusim-cancel] per-candidate error: ${String(innerE && (innerE.message || innerE))}`, { runId });
        }
      } // end for candidates

      pollLogConsoleAndFile(`[virtusim-cancel RUN ${runId}] finished`, { runId });
    } catch (e) {
      pollLogConsoleAndFile(`[virtusim-cancel] unexpected error: ${String(e && (e.stack || e.message || e))}`);
    } finally {
      running = false;
    }
  } // end runIteration

  // immediate run if requested
  if (immediateRun) {
    setImmediate(() => {
      runIteration('initial_immediate');
    });
  }

  // schedule periodic interval
  const handle = setInterval(() => {
    runIteration('periodic');
  }, intervalMs);

  return { started: true, handle };
}

// ================================================================================
//  START server (init sheets first) - unchanged main flow but we insert poll start after virtusim registration
// ================================================================================

(async () => {
  try {
    await sheetsV2.initGoogleSheetsOrExit();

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

    // ===== START virtusim cancel poll right after virtusimlogic registered =====
    try {
      if (virtusim) {
        const cancelPoll = startVirtusimCancelPoll({ intervalMs: Number(process.env.VIRTUSIM_CANCEL_POLL_MS) || (60 * 1000), immediateRun: true });
        if (cancelPoll && cancelPoll.started) {
          console.log('[app] virtusim cancel poll started (immediate run + every 60s).');
        } else {
          console.warn('[app] virtusim cancel poll not started:', cancelPoll && cancelPoll.reason);
        }
      } else {
        console.log('[app] virtusim module not available; skipping virtusim cancel poll.');
      }
    } catch (e) {
      console.warn('[app] failed to start virtusim cancel poll:', e && (e.message || e));
    }
    // ===========================================================================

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
          // NOTE: we removed MEDANPEDIA_LOG_FILE file write; pollingV1 can use console instead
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

    // --- START Iskapay (registered via iskapaylogic.js, if available) ---
    try {
      if (typeof registerIskapay === 'function') {
        const iskapayContainer = registerIskapay(app, {
          requireAuth,
          checkSheetsReady: () => !!sheetsV2.checkSheetsReady(),
          fetchFunc,
          appendRiwayatDepoRow,
          getAllRiwayatDepoRaw,
          findRiwayatDepoByMerchantOrderId,
          updateRiwayatDepoStatusByRow,
          findUserById,
          updateUserById,
          getAllUsers,
          findUserByUsername,
          fs,
          path,
          LOGS_DIR,
          console
        });
        if (iskapayContainer && typeof iskapayContainer.startIskapayPendingPoll === 'function') {
          // start poll with configured interval or env override
          iskapayContainer.startIskapayPendingPoll({ intervalMs: Number(process.env.ISKAPAY_POLL_MS) || 5000 });
          console.log('[app] iskapay pending polling started (every 5s).');
        } else {
          console.log('[app] iskapaylogic registered but no startIskapayPendingPoll exported.');
        }
      } else {
        console.log('[app] iskapaylogic module not available; skipping Iskapay endpoints & polling.');
      }
    } catch (e) {
      console.warn('[app] failed to start iskapay logic:', e && (e.message || e));
    }

    // =========================
    // NEW: Start balance monitor poll for Medanpedia / AdaOTP / Virtusim
    // =========================
    try {
      startBalanceMonitorPoll({ intervalMs: Number(process.env.BALANCE_POLL_MS) || (3*60*60 * 1000) });
      console.log('[app] balance monitor poll started (every 60s).');
    } catch (e) {
      console.warn('[app] failed to start balance monitor poll:', e && (e.message || e));
    }
    // =========================

  } catch (e) {
    console.error('Inisialisasi gagal:', e && (e.message || e));
    process.exit(1);
  }

})();

// POST /api/medanpedia/refill
// Body: { api_id, api_key, id_order }
// requireAuth enforced
app.post('/api/medanpedia/refill', requireAuth, async (req, res) => {
  try {
    if (!checkSheetsReady()) return res.status(503).json({ status:false, msg:'Sheets belum siap.' });

    const body = req.body || {};
    // prefer request body, fallback to stored creds file
    let api_id = body.api_id || '';
    let api_key = body.api_key || '';
    const id_order = (body.id_order || body.id || '').toString();

    if (!id_order) return res.status(400).json({ status: false, msg: 'id_order wajib.' });

    // if api creds not provided, try readMedanpediaCreds()
    if (!api_id || !api_key) {
      try {
        const creds = readMedanpediaCreds();
        if (creds && creds.api_id && creds.api_key) {
          api_id = api_id || creds.api_id;
          api_key = api_key || creds.api_key;
        }
      } catch (e) {
        // ignore, will validate below
      }
    }

    if (!api_id || !api_key) {
      return res.status(400).json({ status: false, msg: 'api_id / api_key tidak ditemukan. Kirim di body atau simpan di medanpedia_key.json.' });
    }

    if (!fetchFunc) return res.status(500).json({ status:false, msg:'Fetch tidak tersedia di server (node-fetch diperlukan).' });

    const apiUrl = 'https://api.medanpedia.co.id/refill';

    const payload = { api_id: Number(api_id), api_key: String(api_key), id_order: String(id_order) };

    // Call external API
    let resp;
    try {
      resp = await fetchFunc(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      console.error('[refill] fetch error:', err && (err.message || err));
      return res.status(502).json({ status:false, msg:'Gagal menghubungi Medanpedia (network error).' });
    }

    let json = null;
    try {
      json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null;
    } catch (e) { json = null; }

    if (!json) {
      return res.status(502).json({ status:false, msg:'Respon dari Medanpedia tidak valid.' });
    }

    if (json && (json.status === false || json.status === 'false' || json.status === 0)) {
      const msg = json.msg || 'Permintaan refill gagal.';
      return res.status(400).json({ status:false, msg });
    }

    const newRefillId = (json.data && (json.data.id_refill || json.data.id)) ? String(json.data.id_refill || json.data.id) : null;
    if (!newRefillId) {
      return res.status(502).json({ status:false, msg:'Medanpedia merespon sukses tetapi tidak mengembalikan id_refill.' });
    }

    if (typeof findOrderSuntik1ByExternalId !== 'function') {
      // fallback: make sure sheetsV2 exports it via alias above
      return res.status(500).json({ status:false, msg:'server misconfig: findOrderSuntik1ByExternalId tidak tersedia.' });
    }

    const found = await findOrderSuntik1ByExternalId(id_order);
    if (!found) {
      return res.status(404).json({ status:false, msg:'Order tidak ditemukan di sheet ORDERSSUNTIK1.' });
    }

    // --- baca existing refill text (kolom K preferensi, fallback kolom G) ---
    const existingRow = found.rowValues || [];
    let existingRefillRaw = '';
    if (typeof existingRow[10] !== 'undefined' && existingRow[10] !== null && String(existingRow[10]).trim() !== '') {
      existingRefillRaw = String(existingRow[10] || '');
    } else if (typeof existingRow[6] !== 'undefined' && existingRow[6] !== null && String(existingRow[6]).trim() !== '') {
      existingRefillRaw = String(existingRow[6] || '');
    } else {
      existingRefillRaw = '';
    }

    // Normalisasi: ubah newline jadi koma, collapse whitespace
    existingRefillRaw = existingRefillRaw.replace(/\r?\n/g, ', ').replace(/\s+/g, ' ').trim();
    existingRefillRaw = existingRefillRaw.replace(/^\s*,\s*|\s*,\s*$/g, '');

    // pecah ke bagian berdasarkan koma
    const parts = existingRefillRaw ? existingRefillRaw.split(/\s*,\s*/).map(p => p.trim()).filter(Boolean) : [];

    // parse parts: allowed formats, else unparsed
    const parsed = []; // { index: number, id: string, raw: string }
    const unparsed = [];
    let maxIndex = 0;
    const existingIds = new Set();

    for (const p of parts) {
      let m = p.match(/Refill\s*(\d+)\s*[:\-]?\s*(\d+)/i);
      if (m && m[1]) {
        const idx = parseInt(m[1], 10);
        const id = String(m[2]).trim();
        if (!isNaN(idx)) {
          parsed.push({ index: idx, id, raw: p });
          existingIds.add(id);
          if (idx > maxIndex) maxIndex = idx;
          continue;
        }
      }
      let m2 = p.match(/id\s*Refill\s*(\d+)\s*[:\-]\s*(.+)$/i);
      if (m2 && m2[1]) {
        const idx = parseInt(m2[1], 10);
        const id = String(m2[2]).trim();
        if (!isNaN(idx)) {
          parsed.push({ index: idx, id, raw: p });
          existingIds.add(id);
          if (idx > maxIndex) maxIndex = idx;
          continue;
        }
      }
      unparsed.push(p);
    }

    const newIdAlreadyExists = existingIds.has(newRefillId);
    const nextIndex = newIdAlreadyExists ? null : (maxIndex + 1 || 1);

    parsed.sort((a,b) => a.index - b.index);
    const canonicalParts = parsed.map(p => `Refill ${p.index}: ${p.id}`);
    for (const up of unparsed) {
      if (!canonicalParts.includes(up)) canonicalParts.push(up);
    }
    if (!newIdAlreadyExists && nextIndex !== null) {
      canonicalParts.push(`Refill ${nextIndex}: ${newRefillId}`);
    }

    const updatedRefillText = canonicalParts.join(', ');
    const ts = nowJakartaForLog();

    try {
      if (typeof updateOrderSuntik1WriteFGHByRow === 'function') {
        await updateOrderSuntik1WriteFGHByRow(found.rowNumber, {
          status: 'pending',
          refillText: updatedRefillText,
          timestamp: ts
        });
      } else {
        if (typeof updateOrderSuntik1StatusByRow !== 'function' || typeof updateOrderSuntik1RefillAndTimestampByRow !== 'function') {
          return res.status(500).json({ status:false, msg:'server misconfig: updateOrderSuntik1 helpers tidak tersedia.' });
        }
        await updateOrderSuntik1StatusByRow(found.rowNumber, 'pending');
        await updateOrderSuntik1RefillAndTimestampByRow(found.rowNumber, updatedRefillText, ts);
      }
    } catch (e) {
      console.error('[refill] sheet update error:', e && (e.message || e));
      return res.status(500).json({ status:false, msg:'Gagal menulis data refill ke sheet.' });
    }

    return res.json({
      status: true,
      msg: `Permintaan refill diterima dan ditulis ke sheet (order row ${found.rowNumber}).`,
      data: {
        id_refill: newRefillId,
        rowNumber: found.rowNumber,
        refillText: updatedRefillText,
        timestamp: ts,
        medanpedia: json,
        note: newIdAlreadyExists ? 'id_refill sudah ada sebelumnya, tidak ditambahkan ulang.' : undefined
      }
    });

  } catch (err) {
    console.error('[refill] unexpected error:', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'Server error saat memproses refill.' });
  }
});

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
    const runId = Date.now();
    pollLogConsoleAndFile(`startActiveOrdersPoll RUN ${runId} === START`, { phase: 'begin' });

    if (!sheetsV2.checkSheetsReady()) {
      pollLogConsoleAndFile('startActiveOrdersPoll: sheets not ready — skipping iteration.', { runId });
      return;
    }

    if (running) {
      pollLogConsoleAndFile('startActiveOrdersPoll: previous run still running — skipping iteration.', { runId });
      return;
    }

    running = true;
    try {
      pollLogConsoleAndFile('startActiveOrdersPoll: checking ADA key and fetch availability', { runId });

      const adaKey = readAdaOtpKey();
      if (!adaKey) {
        pollLogConsoleAndFile('startActiveOrdersPoll: ada key missing — skipping this poll.', { runId });
        return;
      }
      if (!fetchFunc) {
        pollLogConsoleAndFile('startActiveOrdersPoll: fetch not available — skipping ADA call.', { runId });
        return;
      }

      const adaBaseClean = (ADA_BASE || 'https://adaotp.com/api/v1').replace(/\/$/, '');
      const url = `${adaBaseClean}/orders/active?apikey=${encodeURIComponent(adaKey)}`;

      pollLogConsoleAndFile(`startActiveOrdersPoll: initiating GET ${adaBaseClean}/orders/active`, { runId, maskedKey: maskKey(adaKey) });

      let resp;
      try {
        resp = await fetchFunc(url, { method: 'GET' });
        pollLogConsoleAndFile('startActiveOrdersPoll: fetch completed (response received)', { runId, url });
      } catch (e) {
        pollLogConsoleAndFile(`startActiveOrdersPoll: fetch error: ${String(e && (e.message || e))}`, { runId });
        return;
      }

      let json = null;
      try {
        json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : resp;
      } catch (e) { json = null; }

      if (!json || !json.success || !json.data || !Array.isArray(json.data.orders)) {
        pollLogConsoleAndFile(`startActiveOrdersPoll: unexpected response from ADA /orders/active — skipping. success=${Boolean(json && json.success)} msg=${String(json && json.msg || '')}`, { runId });
        return;
      }

      const orders = json.data.orders;
      pollLogConsoleAndFile(`startActiveOrdersPoll: received ${orders.length} active orders from ADA`, { runId, ordersCount: orders.length });

      let processed = 0;
      for (const o of orders) {
        const externalId = o && o.id;
        try {
          if (!externalId) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: skipping order with missing id (raw=${JSON.stringify(o)})`, { runId });
            continue;
          }
          const sms = o.sms;
          if (!sms) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: order ${externalId} has no sms -> skipping`, { runId, externalId });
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
            pollLogConsoleAndFile(`startActiveOrdersPoll: order ${externalId} sms parsed empty -> skipping`, { runId, externalId });
            continue;
          }

          pollLogConsoleAndFile(`startActiveOrdersPoll: processing order ${externalId} (sms length ${smsText.length})`, { runId, externalId });

          const found = await findOrderRowByExternalId(externalId);
          if (!found) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: externalId=${externalId} not found in local sheet — skipping write`, { runId, externalId });
            continue;
          }

          // write SMS
          try {
            await updateOrderSmsByRow(found.rowNumber, smsText);
            pollLogConsoleAndFile(`startActiveOrdersPoll: wrote SMS to orders!J${found.rowNumber} for externalId=${externalId}`, { runId, externalId, row: found.rowNumber });
            processed++;
          } catch (we) {
            pollLogConsoleAndFile(`startActiveOrdersPoll: failed to write SMS for externalId=${externalId} row=${found.rowNumber}: ${String(we && (we.message || we))}`, { runId, externalId, row: found.rowNumber });
          }

        } catch (innerE) {
          pollLogConsoleAndFile(`startActiveOrdersPoll: per-order processing error for externalId=${externalId}: ${String(innerE && (innerE.message || innerE))}`, { runId, externalId });
        }
      }

      pollLogConsoleAndFile(`startActiveOrdersPoll RUN ${runId} === END — processed ${processed}/${orders.length} orders`, { runId, processed, total: orders.length });
    } catch (err) {
      pollLogConsoleAndFile(`startActiveOrdersPoll unexpected error: ${String(err && (err.stack || err.message || err))}`, { runId });
    } finally {
      running = false;
    }
  }, intervalMs);
}

// ------------------ INFORMASI routes (same as before) ------------------
// GET/POST/DELETE /api/informasi/:section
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

    if (section === 'pemberitahuan') {
      if (!title && !text) return res.status(400).json({ status:false, msg:'title_required' });
    } else {
      if (!title && !text && !informasi) {
        return res.status(400).json({ status:false, msg:'nothing_to_save' });
      }
    }

    const payload = { title: title || '', text: text || '', informasi: informasi || '' };

    const result = await sheetsV2.upsertInformasiItem(section, payload);
    return res.json({ status:true, msg:'saved', data: result });
  } catch (e) {
    console.error('POST /api/informasi error', e && (e.stack || e.message));
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});

app.delete('/api/informasi/:section', requireAuth, async (req, res) => {
  try {
    const section = String(req.params.section || '').toLowerCase();
    if (!['suntik','nokos','pemberitahuan'].includes(section)) {
      return res.status(400).json({ status:false, msg:'invalid_section' });
    }

    const rowNumber = (req.body && req.body.rowNumber) || req.query.row || req.body.row || null;
    const title = String((req.body && req.body.title) || req.query.title || '').trim();

    if (rowNumber) {
      if (typeof sheetsV2.deleteInformasiItemBySectionAndRow === 'function') {
        const r = await sheetsV2.deleteInformasiItemBySectionAndRow(section, String(rowNumber));
        if (!r || !r.ok) return res.status(404).json({ status:false, msg:'not_found' });
        return res.json({ status:true, msg:'deleted', data: r });
      }
      if (typeof sheetsV2.deleteInformasiItemByRowNumber === 'function') {
        const r = await sheetsV2.deleteInformasiItemByRowNumber(String(rowNumber));
        if (!r || !r.ok) return res.status(404).json({ status:false, msg:'not_found' });
        return res.json({ status:true, msg:'deleted', data: r });
      }
      return res.status(501).json({ status:false, msg:'delete_by_row_not_supported_on_server' });
    }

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

// ------------------ RIWAYATDEPO endpoints (user-scoped) ------------------
// GET /api/riwayatdepo
app.get('/api/riwayatdepo', requireAuth, async (req, res) => {
  try {
    if (!checkSheetsReady()) return res.status(503).json({ status:false, msg:'Sheets belum siap.' });

    const { userId, username } = extractUserIdAndUsername(req);
    if (!userId && !username) return res.status(403).json({ status:false, msg:'forbidden: missing identity' });

    const q = req.query || {};
    const limit = Math.min(1000, Math.max(1, Number(q.limit || 100)));
    const offset = Math.max(0, Number(q.offset || 0));

    if (typeof getAllRiwayatDepoRaw !== 'function') {
      return res.status(500).json({ status:false, msg:'server misconfig: getAllRiwayatDepoRaw tidak tersedia.' });
    }
    const rows = await getAllRiwayatDepoRaw(); // array of arrays

    const mapped = (rows || []).map((r, idx) => ({
      rowNumber: idx + 2,
      userId: String((r[0] || '')).trim(),
      username: String((r[1] || '')).trim(),
      payment_id: String((r[2] || '')).trim(),
      merchant_order_id: String((r[3] || '')).trim(),
      total_amount: String((r[4] || '')).trim(),
      qr_code: String((r[5] || '')).trim(),
      created_at: String((r[6] || '')).trim(),
      status: String((r[7] || '')).trim()
    }));

    let filtered;
    if (userId) {
      filtered = mapped.filter(x => String(x.userId || '').toLowerCase() === String(userId).toLowerCase());
    } else {
      const unameLower = String(username || '').toLowerCase();
      filtered = mapped.filter(x => String(x.username || '').toLowerCase() === unameLower);
    }

    const total = filtered.length;
    const sliced = filtered.slice(offset, offset + limit);

    return res.json({ status:true, total, offset, limit: sliced.length, data: sliced });

  } catch (e) {
    console.error('/api/riwayatdepo error', e && (e.stack || e.message));
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});

// GET /api/riwayatdepo/:merchant_order_id
app.get('/api/riwayatdepo/:merchant_order_id', requireAuth, async (req, res) => {
  try {
    if (!checkSheetsReady()) return res.status(503).json({ status:false, msg:'Sheets belum siap.' });

    const merchant_order_id = String(req.params.merchant_order_id || '').trim();
    if (!merchant_order_id) return res.status(400).json({ status:false, msg:'merchant_order_id required' });

    const { userId, username } = extractUserIdAndUsername(req);
    if (!userId && !username) return res.status(403).json({ status:false, msg:'forbidden: missing identity' });

    if (typeof findRiwayatDepoByMerchantOrderId !== 'function') {
      return res.status(500).json({ status:false, msg:'server misconfig: findRiwayatDepoByMerchantOrderId tidak tersedia.' });
    }

    const found = await findRiwayatDepoByMerchantOrderId(merchant_order_id);
    if (!found) return res.status(404).json({ status:false, msg:'not_found' });

    const r = found.rowValues || [];
    const obj = {
      rowNumber: found.rowNumber,
      userId: String(r[0] || '').trim(),
      username: String(r[1] || '').trim(),
      payment_id: String(r[2] || '').trim(),
      merchant_order_id: String(r[3] || '').trim(),
      total_amount: String(r[4] || '').trim(),
      qr_code: String(r[5] || '').trim(),
      created_at: String(r[6] || '').trim(),
      status: String(r[7] || '').trim()
    };

    let allowed = false;
    if (userId && obj.userId && String(obj.userId).toLowerCase() === String(userId).toLowerCase()) allowed = true;
    if (!allowed && !userId && username && obj.username && String(obj.username).toLowerCase() === String(username).toLowerCase()) allowed = true;

    if (!allowed) return res.status(403).json({ status:false, msg:'forbidden: not owner of this record' });

    return res.json({ status:true, data: obj });

  } catch (e) {
    console.error('/api/riwayatdepo/:merchant_order_id error', e && (e.stack || e.message));
    return res.status(500).json({ status:false, msg:'server_error' });
  }
});
// SUPPORT CHAT endpoints — secure version
// Directory: protected/support_chats
const SUPPORT_CHAT_DIR = path.join(PROTECTED_DIR, 'support_chats');
try { fs.mkdirSync(SUPPORT_CHAT_DIR, { recursive: true }); } catch (e) { /* ignore */ }
const fsp = fs.promises;

// fallback logging helper if pollLogConsoleAndFile not provided
const pollLog = (typeof pollLogConsoleAndFile === 'function')
  ? pollLogConsoleAndFile
  : function fallbackLog(msg, meta){ console.log('[support-chat]', msg, meta || ''); };

// sanitize username -> filename-safe
function sanitizeUsernameForFilename(name) {
  if (!name) return null;
  // hanya izinkan huruf, angka, underscore dan dash — ganti yang lain jadi '_'
  return String(name).trim().toLowerCase().replace(/[^a-z0-9_\-]/g, '_');
}

// helper: build file path for username
function supportFilePathFor(username) {
  const safe = sanitizeUsernameForFilename(username);
  if (!safe) return null;
  return path.join(SUPPORT_CHAT_DIR, `${safe}.json`);
}

// waktu Jakarta untuk log / timestamp (YYYY-MM-DD HH:mm:ss)
function nowJakartaForLog() {
  const d = new Date();
  const utc = d.getTime() + (d.getTimezoneOffset() * 60000);
  const jakarta = new Date(utc + (7 * 3600000));
  const pad = n => String(n).padStart(2, '0');
  return `${jakarta.getFullYear()}-${pad(jakarta.getMonth()+1)}-${pad(jakarta.getDate())} ${pad(jakarta.getHours())}:${pad(jakarta.getMinutes())}:${pad(jakarta.getSeconds())}`;
}

// helper session helpers (sesuaikan jika struktur sessionmu beda)
function sessionUsername(req) {
  if (!req.session) return null;
  if (typeof req.session.user === 'string') return req.session.user;
  if (req.session.user && typeof req.session.user.username === 'string') return req.session.user.username;
  return null;
}
function isSessionAdmin(req) {
  if (!req.session) return false;
  if (req.session.isAdmin) return true;
  if (req.session.user && (req.session.user.isAdmin || req.session.user.role === 'admin')) return true;
  return false;
}

// max pesan
const MAX_MESSAGE_LENGTH = 2000;

// --- Simple per-file write-queue to avoid race conditions ---
const writeChains = new Map();
async function enqueueWrite(filepath, writeFn) {
  const prev = writeChains.get(filepath) || Promise.resolve();
  const next = prev
    .catch(()=>{}) // ignore previous errors so chain continues
    .then(() => writeFn());
  writeChains.set(filepath, next);
  next.then(() => {
    if (writeChains.get(filepath) === next) writeChains.delete(filepath);
  }).catch(() => {
    if (writeChains.get(filepath) === next) writeChains.delete(filepath);
  });
  return next;
}
// --- end write-queue ---

// -------------------- Endpoints --------------------

// POST /api/support/chat/:username
// Body: { from: 'user'|'admin' (admin-only), message: 'teks pesan' }
// Creates file if not exists or appends message to messages[]
app.post('/api/support/chat/:username', requireAuth, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim();
    if (!username) return res.status(400).json({ status:false, msg:'username required in URL' });

    const body = req.body || {};
    const rawFrom = (typeof body.from === 'string') ? body.from.trim() : '';
    const message = (typeof body.message === 'string') ? body.message.trim() : '';

    if (!message) return res.status(400).json({ status:false, msg:'message required in body' });
    if (message.length > MAX_MESSAGE_LENGTH) return res.status(400).json({ status:false, msg:'message_too_long' });

    const filepath = supportFilePathFor(username);
    if (!filepath) return res.status(400).json({ status:false, msg:'invalid username' });

    const sessionUser = sessionUsername(req);
    const admin = isSessionAdmin(req);

    // Tentukan `from` dengan aman:
    // - jika admin: boleh set rawFrom (fallback ke 'admin' bila kosong)
    // - jika bukan admin: force `from` jadi sessionUser (jika ada) atau 'user'
    let from;
    if (admin) {
      from = rawFrom || 'admin';
    } else {
      from = sessionUser || 'user';
    }

    // use enqueueWrite to prevent race condition
    await enqueueWrite(filepath, async () => {
      // read existing (if any)
      let chat = null;
      try {
        const raw = await fsp.readFile(filepath, 'utf8').catch(()=>null);
        chat = raw ? JSON.parse(raw) : null;
      } catch (e) {
        pollLog('support chat: failed to read existing file (post)', { username, err: e && e.message });
        chat = null;
      }

      if (!chat) {
        chat = {
          username: String(username),
          created_at: nowJakartaForLog(),
          updated_at: nowJakartaForLog(),
          messages: []
        };
      }

      const msgObj = {
        from: String(from),
        text: String(message),
        ts: nowJakartaForLog()
      };
      chat.messages.push(msgObj);
      chat.updated_at = nowJakartaForLog();

      try {
        await fsp.writeFile(filepath, JSON.stringify(chat, null, 2), 'utf8');
        pollLog('support chat: saved message', { username, from, file: path.basename(filepath), by: sessionUser });
      } catch (e) {
        const err = new Error('failed_to_write_file: ' + (e && (e.message || String(e))));
        err._orig = e;
        throw err;
      }
    });

    // success
    const data = { from, text: message, ts: nowJakartaForLog() };
    return res.json({ status:true, msg:'saved', data, file: path.basename(filepath) });

  } catch (err) {
    console.error('/api/support/chat POST error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});

// GET /api/support/chat/:username
// Return the JSON conversation for given username — hanya owner atau admin
app.get('/api/support/chat/:username', requireAuth, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim();
    if (!username) return res.status(400).json({ status:false, msg:'username required in URL' });

    const sessionUser = sessionUsername(req);
    const admin = isSessionAdmin(req);

    if (!admin && (!sessionUser || sessionUser.toLowerCase() !== username.toLowerCase())) {
      return res.status(403).json({ status:false, msg:'forbidden' });
    }

    const filepath = supportFilePathFor(username);
    if (!filepath) return res.status(400).json({ status:false, msg:'invalid username' });

    try {
      const raw = await fsp.readFile(filepath, 'utf8');
      const chat = raw ? JSON.parse(raw) : null;
      if (!chat) return res.status(404).json({ status:false, msg:'not_found' });
      pollLog('support chat: read file', { username, file: path.basename(filepath), by: sessionUser });
      return res.json({ status:true, data: chat });
    } catch (e) {
      return res.status(404).json({ status:false, msg:'not_found', error: e && (e.message || String(e)) });
    }
  } catch (err) {
    console.error('/api/support/chat GET error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});

// GET /api/support/chat/me
// Return the JSON conversation for the current user (no username param)
app.get('/api/support/chat/me', requireAuth, async (req, res) => {
  try {
    const sessionUser = sessionUsername(req);
    if (!sessionUser) return res.status(401).json({ status:false, msg:'not_logged_in' });

    const filepath = supportFilePathFor(sessionUser);
    if (!filepath) return res.status(400).json({ status:false, msg:'invalid_username' });

    try {
      const raw = await fsp.readFile(filepath, 'utf8');
      const chat = raw ? JSON.parse(raw) : null;
      if (!chat) return res.status(404).json({ status:false, msg:'not_found' });
      pollLog('support chat: read file (me)', { username: sessionUser, file: path.basename(filepath) });
      return res.json({ status:true, data: chat });
    } catch (e) {
      return res.status(404).json({ status:false, msg:'not_found', error: e && (e.message || String(e)) });
    }
  } catch (err) {
    console.error('/api/support/chat/me GET error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});

// DELETE /api/support/chat/:username
// Delete the json file for that username (admin-only)
app.delete('/api/support/chat/:username', requireAuth, requireAdmin, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim();
    if (!username) return res.status(400).json({ status:false, msg:'username required in URL' });
    const filepath = supportFilePathFor(username);
    if (!filepath) return res.status(400).json({ status:false, msg:'invalid username' });

    try {
      await fsp.unlink(filepath);
      pollLog('support chat: deleted file', { username, file: path.basename(filepath), by: (req.session && req.session.user) || 'admin' });
      return res.json({ status:true, msg:'deleted', file: path.basename(filepath) });
    } catch (e) {
      return res.status(404).json({ status:false, msg:'not_found_or_delete_failed', error: e && (e.message || String(e)) });
    }
  } catch (err) {
    console.error('/api/support/chat DELETE error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
    
  }
});

// GET /api/support/chats
// List available support chat files (admin-only). Returns array of { filename, username, updated_at }
app.get('/api/support/chats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const files = await fsp.readdir(SUPPORT_CHAT_DIR).catch(()=>[]);
    const out = [];
    for (const fn of files) {
      if (!fn.toLowerCase().endsWith('.json')) continue;
      const fp = path.join(SUPPORT_CHAT_DIR, fn);
      try {
        const raw = await fsp.readFile(fp, 'utf8').catch(()=>null);
        const j = raw ? JSON.parse(raw) : null;
        out.push({
          filename: fn,
          username: (j && j.username) ? j.username : fn.replace(/\.json$/i,''),
          updated_at: (j && j.updated_at) ? j.updated_at : null,
          created_at: (j && j.created_at) ? j.created_at : null,
          messages: Array.isArray(j && j.messages) ? j.messages.length : 0
        });
      } catch (e) {
        out.push({ filename: fn, error: e && e.message });
      }
    }
    pollLog('support chat: listed files', { count: out.length });
    return res.json({ status:true, total: out.length, data: out });
  } catch (err) {
    console.error('/api/support/chats error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});
// POST /api/user/change-password
// Body: { oldPassword: string, newPassword: string }
// Require: user sudah ter-auth (requireAuth middleware)
app.post('/api/user/change-password', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const oldPassword = (body.oldPassword || '').toString();
    const newPassword = (body.newPassword || '').toString();

    if (!oldPassword || !newPassword) {
      return res.status(400).json({ ok: false, error: 'oldPassword and newPassword are required' });
    }

    // Dapatkan identity user dari middleware requireAuth
    // Coba beberapa lokasi umum untuk user id / username agar kompatibel dengan implementasi requireAuth yang berbeda
    const authUser = req.user || {};
    let found = null;

    // Prefer cari by id jika ada
    if (authUser.id) {
      found = await sheetsV2.findUserById(authUser.id);
    }

    // Kalau belum ditemukan tapi ada username di req.user -> cari by username
    if (!found && authUser.username) {
      found = await sheetsV2.findUserByUsername(authUser.username);
    }

    // Jika masih tidak ada, cobalah juga session (jika kamu menyimpan userId di session)
    if (!found && req.session && req.session.userId) {
      found = await sheetsV2.findUserById(req.session.userId);
    }

    if (!found || !found.user) {
      return res.status(401).json({ ok: false, error: 'user_not_found_or_not_authenticated' });
    }

    const currentPasswordOnSheet = String(found.user.password || '');

    // Cocokkan kata sandi lama
    if (currentPasswordOnSheet !== oldPassword) {
      return res.status(400).json({ ok: false, error: 'old_password_incorrect' });
    }

    // Update password (menimpa kolom password)
    await sheetsV2.updateUserById(found.user.id, { password: newPassword });

    return res.json({ ok: true, msg: 'password_changed' });
  } catch (err) {
    console.error('change-password error', err && (err.message || err));
    return res.status(500).json({ ok: false, error: 'internal_error' });
  }
});
// -------------------- Admin endpoints: list latest message & view chosen chat --------------------

// GET /api/support/admin/chats
// Admin-only: list semua chat JSON dengan pesan terakhir (ringkasan)
app.get('/api/support/admin/chats', requireAuth, requireAdmin, async (req, res) => {
  try {
    // pastikan direktori ada
    try { await fsp.access(SUPPORT_CHAT_DIR); } catch (e) {
      return res.json({ status: true, data: [] });
    }

    const files = await fsp.readdir(SUPPORT_CHAT_DIR).catch(()=>[]);
    const jsonFiles = files.filter(f => f.toLowerCase().endsWith('.json'));

    const summaries = await Promise.all(jsonFiles.map(async (file) => {
      const fullpath = path.join(SUPPORT_CHAT_DIR, file);
      try {
        const raw = await fsp.readFile(fullpath, 'utf8').catch(()=>null);
        if (!raw) return null;
        const chat = JSON.parse(raw);
        const lastMsg = (chat.messages && chat.messages.length) ? chat.messages[chat.messages.length - 1] : null;
        return {
          username: chat.username || file.replace(/\.json$/i, ''),
          file: file,
          message_count: (chat.messages && chat.messages.length) || 0,
          last_message: lastMsg ? String(lastMsg.text) : null,
          last_from: lastMsg ? String(lastMsg.from) : null,
          last_ts: lastMsg ? String(lastMsg.ts) : null,
          updated_at: chat.updated_at || null,
          created_at: chat.created_at || null
        };
      } catch (e) {
        pollLog('support admin: failed to read/parse file (list)', { file, err: e && e.message });
        return null;
      }
    }));

    // filter nulls and sort by updated_at desc (newest first)
    const list = summaries.filter(Boolean).sort((a, b) => {
      const ax = a.updated_at || '';
      const bx = b.updated_at || '';
      return bx.localeCompare(ax);
    });

    pollLog('support admin: listed chats', { count: list.length, by: (req.session && req.session.user) || 'admin' });
    return res.json({ status: true, data: list });
  } catch (err) {
    console.error('/api/support/admin/chats GET error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});

// GET /api/support/admin/chat/:username
// Admin-only: baca isi lengkap chat untuk username (sama fungsinya dengan GET /api/support/chat/:username
// tapi eksklusif untuk admin dan berada di route admin)
app.get('/api/support/admin/chat/:username', requireAuth, requireAdmin, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim();
    if (!username) return res.status(400).json({ status:false, msg:'username required in URL' });

    const filepath = supportFilePathFor(username);
    if (!filepath) return res.status(400).json({ status:false, msg:'invalid username' });

    try {
      const raw = await fsp.readFile(filepath, 'utf8');
      const chat = raw ? JSON.parse(raw) : null;
      if (!chat) return res.status(404).json({ status:false, msg:'not_found' });
      pollLog('support admin: read chat file', { username, file: path.basename(filepath), by: (req.session && req.session.user) || 'admin' });
      return res.json({ status:true, data: chat });
    } catch (e) {
      pollLog('support admin: read failed', { username, err: e && e.message });
      return res.status(404).json({ status:false, msg:'not_found', error: e && (e.message || String(e)) });
    }
  } catch (err) {
    console.error('/api/support/admin/chat/:username GET error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});


// GET /api/support/chat/:username
// Return the JSON conversation for given username
app.get('/api/support/chat/:username', requireAuth, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim();
    if (!username) return res.status(400).json({ status:false, msg:'username required in URL' });
    const filepath = supportFilePathFor(username);
    if (!filepath) return res.status(400).json({ status:false, msg:'invalid username' });

    try {
      const raw = await fsp.readFile(filepath, 'utf8');
      const chat = raw ? JSON.parse(raw) : null;
      if (!chat) return res.status(404).json({ status:false, msg:'not_found' });
      pollLogConsoleAndFile('support chat: read file', { username, file: path.basename(filepath) });
      return res.json({ status:true, data: chat });
    } catch (e) {
      return res.status(404).json({ status:false, msg:'not_found', error: e && (e.message || String(e)) });
    }
  } catch (err) {
    console.error('/api/support/chat GET error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});

// DELETE /api/support/chat/:username
// Delete the json file for that username (admin-only)
app.delete('/api/support/chat/:username', requireAuth, requireAdmin, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim();
    if (!username) return res.status(400).json({ status:false, msg:'username required in URL' });
    const filepath = supportFilePathFor(username);
    if (!filepath) return res.status(400).json({ status:false, msg:'invalid username' });

    try {
      await fsp.unlink(filepath);
      pollLogConsoleAndFile('support chat: deleted file', { username, file: path.basename(filepath), by: (req.session && req.session.user) || 'admin' });
      return res.json({ status:true, msg:'deleted', file: path.basename(filepath) });
    } catch (e) {
      return res.status(404).json({ status:false, msg:'not_found_or_delete_failed', error: e && (e.message || String(e)) });
    }
  } catch (err) {
    console.error('/api/support/chat DELETE error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});

// GET /api/support/chats
// List available support chat files (admin-only). Returns array of { filename, username, updated_at }
app.get('/api/support/chats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const files = await fsp.readdir(SUPPORT_CHAT_DIR).catch(()=>[]);
    const out = [];
    for (const fn of files) {
      if (!fn.toLowerCase().endsWith('.json')) continue;
      const fp = path.join(SUPPORT_CHAT_DIR, fn);
      try {
        const raw = await fsp.readFile(fp, 'utf8').catch(()=>null);
        const j = raw ? JSON.parse(raw) : null;
        out.push({
          filename: fn,
          username: (j && j.username) ? j.username : fn.replace(/\.json$/i,''),
          updated_at: (j && j.updated_at) ? j.updated_at : null,
          created_at: (j && j.created_at) ? j.created_at : null,
          messages: Array.isArray(j && j.messages) ? j.messages.length : 0
        });
      } catch (e) {
        out.push({ filename: fn, error: e && e.message });
      }
    }
    pollLogConsoleAndFile('support chat: listed files', { count: out.length });
    return res.json({ status:true, total: out.length, data: out });
  } catch (err) {
    console.error('/api/support/chats error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});
// GET /api/medanpedia/compare-services
app.get('/api/medanpedia/compare-services', requireAuth, async (req, res) => {
  try {
    // readiness
    if (!checkSheetsReady()) return res.status(503).json({ status:false, msg:'Sheets belum siap.' });
    if (!fetchFunc) return res.status(500).json({ status:false, msg:'Fetch tidak tersedia di server.' });

    // ---------- helper: safe int parse ----------
    function safeParseIntVal(v) {
      if (v === undefined || v === null) return null;
      if (typeof v === 'number') return Math.floor(v);
      const s = String(v).trim();
      if (!s) return null;
      const cleaned = s.replace(/[^0-9\-]/g, '');
      if (!cleaned) return null;
      const n = Number(cleaned);
      return (isNaN(n) ? null : Math.floor(n));
    }

    // ---------- load API creds (query override allowed) ----------
    const q = req.query || {};
    const q_api_id = String(q.api_id || '').trim();
    const q_api_key = String(q.api_key || '').trim();

    let creds = {};
    try {
      if (typeof readMedanpediaCredsFile === 'function') creds = readMedanpediaCredsFile() || {};
      else if (typeof readMedanpediaCreds === 'function') creds = readMedanpediaCreds() || {};
      else creds = {};
    } catch (e) { creds = {}; }

    const api_id = q_api_id || String(creds.api_id || '').trim();
    const api_key = q_api_key || String(creds.api_key || '').trim();
    if (!api_id || !api_key) return res.status(400).json({ status:false, msg:'api_id / api_key Medanpedia tidak ditemukan (query atau medanpedia_key.json).' });

    const apiUrl = 'https://api.medanpedia.co.id/services';
    if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile(`compare-services: requesting Medanpedia services ${apiUrl}`, { maskedKey: (typeof maskKey === 'function' ? maskKey(api_key) : '***') });

    // ---------- fetch API (POST preferred, GET fallback) ----------
    let resp = null;
    try {
      resp = await fetchFunc(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_id: Number(api_id), api_key: String(api_key) })
      });
    } catch (postErr) {
      if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile('compare-services: POST failed, trying GET fallback', { err: postErr && (postErr.message || postErr) });
      const qs = new URLSearchParams({ api_id: String(api_id), api_key: String(api_key) });
      resp = await fetchFunc(`${apiUrl}?${qs.toString()}`, { method: 'GET' });
    }

    let json = null;
    try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ json = null; }
    if (!json) {
      if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile('compare-services: invalid response from Medanpedia', {});
      return res.status(502).json({ status:false, msg:'Respon Medanpedia tidak valid.' });
    }

    // extract services array robustly
    let apiServices = null;
    if (Array.isArray(json.data)) apiServices = json.data;
    else if (Array.isArray(json.data && json.data.services)) apiServices = json.data.services;
    else if (Array.isArray(json.services)) apiServices = json.services;
    else if (Array.isArray(json.data && json.data.result)) apiServices = json.data.result;
    else apiServices = Array.isArray(json) ? json : [];

    if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile(`compare-services: Medanpedia returned ${apiServices.length} services`, {});

    // ---------- load local rows (READ-ONLY; ONLY COLUMN G / rawJson) ----------
    let localRowsRaw = [];
    try {
      if (typeof getAllMedanpediaServices === 'function') {
        // getAllMedanpediaServices returns mapped objects which include rawJson (column G)
        localRowsRaw = await getAllMedanpediaServices();
        if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile('compare-services: loaded local rows via getAllMedanpediaServices (read-only)', { count: (localRowsRaw && localRowsRaw.length) || 0 });
      } else {
        // no Medanpedia sheet helper available -> no local raw-json rows
        localRowsRaw = [];
      }
    } catch (e) {
      if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile('compare-services: error loading local rows (read-only)', { err: e && (e.message || e) });
      localRowsRaw = [];
    }

    // ---------- normalize local rows BUT ONLY from kolom G (rawJson) ----------
    // Expectation: getAllMedanpediaServices item has .rawJson (string) and .rowNumber
    const normalizedLocal = [];
    for (let i = 0; i < (localRowsRaw || []).length; i++) {
      const it = localRowsRaw[i];
      if (!it) continue;
      const rowNumber = it.rowNumber || (i + 2);
      const raw = (typeof it.rawJson !== 'undefined' && it.rawJson !== null) ? it.rawJson : (Array.isArray(it.rawRow) ? it.rawRow[6] : undefined);
      if (!raw) continue; // skip rows without rawJson
      // raw may already be an object or a JSON string; try parse safely
      let parsed = null;
      try {
        if (typeof raw === 'object') parsed = raw;
        else parsed = JSON.parse(String(raw));
      } catch (e) {
        // not JSON -> skip because requirement: only use rows with valid raw JSON in column G
        continue;
      }
      if (!parsed) continue;
      // Build minimal normalized entry using parsed raw JSON fields (id/service_id/name/price/min/max)
      const entry = {
        rowNumber,
        rowRawJson: parsed,
        // prefer explicit IDs if available in parsed raw JSON
        id: (parsed.id !== undefined) ? String(parsed.id) : (parsed.service_id !== undefined ? String(parsed.service_id) : ''),
        service_id: (parsed.service_id !== undefined) ? String(parsed.service_id) : ((parsed.id !== undefined) ? String(parsed.id) : ''),
        name: (parsed.service || parsed.name || parsed.title || '') + '',
        price: (parsed.price !== undefined) ? parsed.price : (parsed.harga !== undefined ? parsed.harga : (parsed.rate !== undefined ? parsed.rate : null)),
        min: (parsed.min_order !== undefined) ? parsed.min_order : (parsed.min !== undefined ? parsed.min : (parsed.min_qty !== undefined ? parsed.min_qty : null)),
        max: (parsed.max_order !== undefined) ? parsed.max_order : (parsed.max !== undefined ? parsed.max : (parsed.max_qty !== undefined ? parsed.max_qty : null)),
        status: (parsed.status !== undefined) ? parsed.status : (parsed.active !== undefined ? parsed.active : null),
        // keep original raw text for sample if needed
        rawText: (typeof it.rawJson === 'string') ? it.rawJson : JSON.stringify(it.rawJson)
      };
      normalizedLocal.push(entry);
    }

    // ---------- build lookup map from normalizedLocal (by id/service_id) ----------
    const localById = new Map();
    for (const lr of normalizedLocal) {
      if (!lr) continue;
      if (lr.id) localById.set(String(lr.id).trim(), lr);
      if (lr.service_id) localById.set(String(lr.service_id).trim(), lr);
      // also map name (lowercase) for fallback matching
      if (lr.name) localById.set(String(lr.name).trim().toLowerCase(), lr);
    }

    // ---------- apiId set for deactivated check ----------
    const apiIdSet = new Set();
    for (const a of apiServices) {
      const id = (typeof a.id !== 'undefined') ? String(a.id).trim() : ((typeof a.service_id !== 'undefined') ? String(a.service_id).trim() : null);
      if (id) apiIdSet.add(id);
    }

    // ---------- result buckets ----------
    const price_increase = [];
    const price_decrease = [];
    const min_changed = [];
    const max_changed = [];
    const others = [];
    const deactivated = [];

    // ---------- compare each api service (use api fields vs parsed raw JSON from col G) ----------
    for (const apiSvc of apiServices) {
      try {
        const apiId = (typeof apiSvc.id !== 'undefined') ? String(apiSvc.id).trim() : ((typeof apiSvc.service_id !== 'undefined') ? String(apiSvc.service_id).trim() : null);
        const apiName = (apiSvc.service || apiSvc.name || '') + '';

        // parse api price/min/max with heuristics
        const apiPriceCandidates = [ apiSvc.price, apiSvc.harga, apiSvc.rate, apiSvc.sell_price, apiSvc.price_raw, apiSvc.price_sell, apiSvc.sell ];
        let apiPrice = null;
        for (const p of apiPriceCandidates) {
          const v = safeParseIntVal(p);
          if (v !== null) { apiPrice = v; break; }
        }
        const apiMin = (typeof apiSvc.min_order !== 'undefined') ? safeParseIntVal(apiSvc.min_order) :
                       (typeof apiSvc.min !== 'undefined') ? safeParseIntVal(apiSvc.min) :
                       (typeof apiSvc.min_qty !== 'undefined') ? safeParseIntVal(apiSvc.min_qty) : null;
        const apiMax = (typeof apiSvc.max_order !== 'undefined') ? safeParseIntVal(apiSvc.max_order) :
                       (typeof apiSvc.max !== 'undefined') ? safeParseIntVal(apiSvc.max) :
                       (typeof apiSvc.max_qty !== 'undefined') ? safeParseIntVal(apiSvc.max_qty) : null;

        // find local match using parsed rawJson's id/service_id/name
        let local = null;
        if (apiId && localById.has(apiId)) local = localById.get(apiId);
        else if (apiName && localById.has(apiName.toLowerCase())) local = localById.get(apiName.toLowerCase());
        // else skip (we do NOT create activated bucket)
        if (!local) continue;

        // local numeric candidates from parsed raw JSON
        let localPrice = null;
        if (local.price !== null && typeof local.price !== 'undefined') localPrice = safeParseIntVal(local.price);
        if (localPrice === null && local.rowRawJson) {
          // try other keys in parsed raw JSON
          const altPriceCandidates = [ local.rowRawJson.price, local.rowRawJson.harga, local.rowRawJson.rate, local.rowRawJson.sell, local.rowRawJson.sell_price ];
          for (const p of altPriceCandidates) {
            const v = safeParseIntVal(p);
            if (v !== null) { localPrice = v; break; }
          }
        }

        // compare price
        if (apiPrice !== null && localPrice !== null && apiPrice !== localPrice) {
          const diffObj = {
            id: apiId,
            name: apiName,
            local: localPrice,
            api: apiPrice,
            rowNumber: local.rowNumber || null,
            apiSample: { id: apiId, name: apiName, price: apiPrice }
          };
          if (apiPrice > localPrice) price_increase.push(diffObj);
          else price_decrease.push(diffObj);
        }

        // min/max compare using parsed raw JSON fields or numeric heuristics
        let localMin = null, localMax = null;
        if (local.min !== null && typeof local.min !== 'undefined') localMin = safeParseIntVal(local.min);
        if (local.max !== null && typeof local.max !== 'undefined') localMax = safeParseIntVal(local.max);
        if ((localMin === null || localMax === null) && local.rowRawJson) {
          // try alternative keys from parsed raw JSON
          const j = local.rowRawJson;
          const candidates = [];
          ['min','min_order','min_qty','minimum'].forEach(k => { if (typeof j[k] !== 'undefined') candidates.push(j[k]); });
          if (candidates.length) {
            const v = safeParseIntVal(candidates[0]); if (v !== null) localMin = localMin || v;
          }
          const candidatesMax = [];
          ['max','max_order','max_qty','maximum'].forEach(k => { if (typeof j[k] !== 'undefined') candidatesMax.push(j[k]); });
          if (candidatesMax.length) {
            const v2 = safeParseIntVal(candidatesMax[0]); if (v2 !== null) localMax = localMax || v2;
          }
        }
        if (apiMin !== null && localMin !== null && apiMin !== localMin) {
          min_changed.push({ id: apiId, name: apiName, local: localMin, api: apiMin, rowNumber: local.rowNumber || null });
        }
        if (apiMax !== null && localMax !== null && apiMax !== localMax) {
          max_changed.push({ id: apiId, name: apiName, local: localMax, api: apiMax, rowNumber: local.rowNumber || null });
        }

        // status check (other)
        const apiStatus = (typeof apiSvc.status !== 'undefined') ? String(apiSvc.status).toLowerCase() : null;
        const localStatus = (typeof local.status !== 'undefined' && local.status !== null) ? String(local.status).toLowerCase() : null;
        const localInactive = (localStatus && (localStatus.includes('inactive') || localStatus === '0' || localStatus === 'nonaktif')) ? true : false;
        if (apiStatus && (apiStatus.includes('inactive') || apiStatus === '0' || apiStatus === 'nonaktif') && !localInactive) {
          others.push({ type:'status_mismatch', id: apiId, name: apiName, apiStatus, localRowNumber: local.rowNumber || null });
        }

      } catch (inner) {
        if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile('compare-services: per-api-item error', { err: inner && (inner.message || inner) });
      }
    } // end for apiServices

    // ---------- deactivated: rows present locally (valid rawJson) but missing in API ----------
    for (const lr of normalizedLocal) {
      try {
        // require id in parsed raw JSON (lr.id or lr.service_id)
        const idToken = (lr.id && String(lr.id).trim()) || (lr.service_id && String(lr.service_id).trim());
        if (!idToken) continue; // skip if parsed raw JSON has no id
        if (!apiIdSet.has(String(idToken))) {
          deactivated.push({ localRowNumber: lr.rowNumber, id: idToken, reason: 'missing_in_api' });
        }
      } catch (e) {
        if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile('compare-services: error checking deactivated row', { err: e && (e.message || e) });
      }
    }

    // ---------- summary & response ----------
    const summary = {
      apiTotal: apiServices.length,
      localTotal: normalizedLocal.length,
      price_increase: price_increase.length,
      price_decrease: price_decrease.length,
      min_changed: min_changed.length,
      max_changed: max_changed.length,
      deactivated: deactivated.length,
      others: others.length
    };

    if (typeof pollLogConsoleAndFile === 'function') pollLogConsoleAndFile('compare-services summary', summary);

    return res.json({
      status: true,
      summary,
      price_increase,
      price_decrease,
      min_changed,
      max_changed,
      deactivated,
      others
    });

  } catch (err) {
    console.error('/api/medanpedia/compare-services error', err && (err.stack || err.message));
    return res.status(500).json({ status:false, msg:'server_error', error: err && (err.message || String(err)) });
  }
});
//
// =========================
// NEW SECTION: Balance Monitor Poll (Medanpedia, AdaOTP, Virtusim)
// - checks balances every minute (configurable with BALANCE_POLL_MS env var)
// - sends Telegram message (long-polling) when any balance < 10000
// =========================

// Helper: parse number from various response formats
function safeParseInt(v) {
  if (v === undefined || v === null) return 0;
  if (typeof v === 'number') return Math.floor(v);
  const s = String(v).replace(/[^0-9\-]/g, '');
  const n = Number(s);
  return isNaN(n) ? 0 : Math.floor(n);
}

function formatRp(n) {
  try {
    return 'Rp ' + Number(n).toLocaleString('id-ID');
  } catch {
    return String(n);
  }
}

// Create Telegram bot (long polling). Support multiple chat ids separated by comma.
let telegramBotInstance = null;
let telegramChatIds = [];
function initTelegramBotIfNeeded() {
  // use hardcoded token & chat ids if provided, else fallback to env
  const token = (HARD_CODED_TELEGRAM_BOT_TOKEN && HARD_CODED_TELEGRAM_BOT_TOKEN.trim())
                || process.env.TELEGRAM_BOT_TOKEN;
  const chatEnv = (HARD_CODED_TELEGRAM_CHAT_IDS && HARD_CODED_TELEGRAM_CHAT_IDS.length)
                ? HARD_CODED_TELEGRAM_CHAT_IDS.join(',')
                : (process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_NOTIFY_ID || '');

  if (!token) {
    console.warn('[balance-monitor] TELEGRAM_BOT_TOKEN not set — Telegram notifications disabled.');
    return null;
  }
  if (!chatEnv) {
    console.warn('[balance-monitor] TELEGRAM_CHAT_ID not set — Telegram notifications disabled.');
    return null;
  }
  telegramChatIds = chatEnv.split(',').map(s => s.trim()).filter(Boolean);
  if (!telegramChatIds.length) {
    console.warn('[balance-monitor] TELEGRAM_CHAT_ID empty after parsing — Telegram notifications disabled.');
    return null;
  }
  if (!telegramBotInstance) {
    try {
      telegramBotInstance = new TelegramBot(token, { polling: true });
      telegramBotInstance.on('polling_error', (err) => {
        console.error('[telegram] polling_error', err && err.message ? err.message : err);
      });
      console.log(`[balance-monitor] Telegram bot started (long polling). Will notify ${telegramChatIds.length} chat(s).`);
      // optional: log ready by calling getMe
      telegramBotInstance.getMe().then(me => {
        console.log(`[telegram] bot ready as @${me.username} (id=${me.id})`);
      }).catch(err => {
        console.warn('[telegram] getMe failed:', err && err.message);
      });
    } catch (e) {
      console.error('[balance-monitor] Failed to start Telegram bot:', e && e.message);
      telegramBotInstance = null;
    }
  }
  return telegramBotInstance;
}

async function sendTelegramNotification(text) {
  try {
    if (!telegramBotInstance) initTelegramBotIfNeeded();
    if (!telegramBotInstance) {
      console.warn('[balance-monitor] telegram bot not available, cannot send message.');
      return { ok:false, reason:'bot_missing' };
    }
    let results = [];
    for (const id of telegramChatIds) {
      try {
        const r = await telegramBotInstance.sendMessage(id, text, { parse_mode: 'HTML' });
        results.push({ id, ok: true });
        console.log(`[balance-monitor] sent telegram message to ${id}`);
      } catch (e) {
        console.warn(`[balance-monitor] failed to send telegram to ${id}: ${e && e.message}`);
        results.push({ id, ok: false, error: String(e && e.message) });
      }
    }
    return { ok:true, results };
  } catch (e) {
    console.error('[balance-monitor] sendTelegramNotification unexpected error:', e && e.message);
    return { ok:false, reason: e && e.message };
  }
}

// Check Medanpedia balance
async function checkMedanpediaBalance() {
  try {
    const creds = readMedanpediaCreds();
    if (!creds || !creds.api_id || !creds.api_key) {
      pollLogConsoleAndFile('checkMedanpediaBalance: no Medanpedia creds found (medanpedia_key.json).');
      return null;
    }
    if (!fetchFunc) {
      pollLogConsoleAndFile('checkMedanpediaBalance: fetch not available; cannot check Medanpedia.');
      return null;
    }

    const url = 'https://api.medanpedia.co.id/profile';
    pollLogConsoleAndFile(`checkMedanpediaBalance: requesting ${url} (api_id=${creds.api_id})`, { maskedKey: maskKey(creds.api_key) });

    // Try POST JSON first (safe). If provider expects a different format this might be adjusted later.
    let resp = null;
    try {
      resp = await fetchFunc(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_id: Number(creds.api_id), api_key: String(creds.api_key) })
      });
    } catch (e) {
      pollLogConsoleAndFile('checkMedanpediaBalance: POST failed, will try GET fallback.', { err: String(e && e.message) });
      try {
        const q = new URLSearchParams({ api_id: String(creds.api_id), api_key: String(creds.api_key) });
        resp = await fetchFunc(`${url}?${q.toString()}`, { method: 'GET' });
      } catch (e2) {
        pollLogConsoleAndFile('checkMedanpediaBalance: GET fallback failed.', { err: String(e2 && e2.message) });
        return null;
      }
    }

    let json = null;
    try {
      json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null;
    } catch (e) { json = null; }

    pollLogConsoleAndFile('checkMedanpediaBalance: response received', { ok: Boolean(json && (json.status === true || json.status === 'true')) });

    if (!json || !json.data) {
      pollLogConsoleAndFile('checkMedanpediaBalance: invalid response from Medanpedia', { raw: String(json).slice(0,200) });
      return null;
    }

    // Response example you gave: { status: true, msg: "OK", data: { username, full_name, balance: 30747523 } }
    const balanceRaw = safeParseInt(json.data.balance || json.data.saldo || json.data.balance_raw || 0);
    return balanceRaw;
  } catch (e) {
    pollLogConsoleAndFile('checkMedanpediaBalance: unexpected error: ' + String(e && e.message));
    return null;
  }
}

// Check AdaOTP balance
async function checkAdaOtpBalance() {
  try {
    const adaKey = readAdaOtpKey();
    if (!adaKey) {
      pollLogConsoleAndFile('checkAdaOtpBalance: ada key missing (adaotp_key.json).');
      return null;
    }
    if (!fetchFunc) {
      pollLogConsoleAndFile('checkAdaOtpBalance: fetch not available; cannot check AdaOTP.');
      return null;
    }
    const adaBaseClean = (ADA_BASE || 'https://adaotp.com/api/v1').replace(/\/$/, '');
    const url = `${adaBaseClean}/profile?apikey=${encodeURIComponent(adaKey)}`;
    pollLogConsoleAndFile(`checkAdaOtpBalance: requesting ${url}`, { maskedKey: maskKey(adaKey) });

    let resp;
    try {
      resp = await fetchFunc(url, { method: 'GET' });
    } catch (e) {
      pollLogConsoleAndFile('checkAdaOtpBalance: fetch error: ' + String(e && e.message));
      return null;
    }
    let json = null;
    try {
      json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null;
    } catch (e) { json = null; }

    if (!json) {
      pollLogConsoleAndFile('checkAdaOtpBalance: invalid response from AdaOTP', {});
      return null;
    }

    // Example response you provided:
    // { "success": true, "data": { "user": {...}, "stats": {..., "balance_raw": 63276 } }, "message": "Profile" }
    if (json && json.success && json.data) {
      let raw = 0;
      if (json.data.stats && typeof json.data.stats.balance_raw !== 'undefined') {
        raw = safeParseInt(json.data.stats.balance_raw);
      } else if (json.data.user && typeof json.data.user.balance !== 'undefined') {
        // "Rp 63.276" -> extract digits
        raw = safeParseInt(json.data.user.balance);
      }
      pollLogConsoleAndFile('checkAdaOtpBalance: parsed ada balance', { balance_raw: raw });
      return raw;
    }

    // fallback parsing
    let fallback = safeParseInt((json && json.data && (json.data.stats && json.data.stats.balance_raw)) || 0);
    return fallback;
  } catch (e) {
    pollLogConsoleAndFile('checkAdaOtpBalance: unexpected error: ' + String(e && e.message));
    return null;
  }
}

// Check Virtusim balance
async function checkVirtusimBalance() {
  try {
    // Get key from virtusim module if available else from env
    let key = '';
    if (virtusim && typeof virtusim.readVirtusimKey === 'function') {
      try { key = String(await virtusim.readVirtusimKey()); } catch (e) { key = ''; }
    }
    key = key || (process.env.VIRTUSIM_API_KEY || '').trim();
    if (!key) {
      pollLogConsoleAndFile('checkVirtusimBalance: virtusim api key missing (virtusim.readVirtusimKey or VIRTUSIM_API_KEY).');
      return null;
    }
    if (!fetchFunc) {
      pollLogConsoleAndFile('checkVirtusimBalance: fetch not available; cannot check Virtusim.');
      return null;
    }

    const base = 'https://virtusim.com/api/v2/json.php';
    const q = new URLSearchParams({ api_key: key, action: 'balance' });
    const url = `${base}?${q.toString()}`;

    pollLogConsoleAndFile(`checkVirtusimBalance: requesting ${url}`, { maskedKey: maskKey(key) });

    let resp;
    try {
      resp = await fetchFunc(url, { method: 'GET' });
    } catch (e) {
      pollLogConsoleAndFile('checkVirtusimBalance: fetch error: ' + String(e && e.message));
      return null;
    }
    let json = null;
    try {
      json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null;
    } catch (e) { json = null; }

    if (!json) {
      pollLogConsoleAndFile('checkVirtusimBalance: invalid response from Virtusim', {});
      return null;
    }

    // Example: { "status": true, "api_key": "...", "balance": "4456", ... }
    const bal = safeParseInt(json.balance || json.balance_raw || json.usd_balance || 0);
    pollLogConsoleAndFile('checkVirtusimBalance: parsed virtusim balance', { balance: bal });
    return bal;
  } catch (e) {
    pollLogConsoleAndFile('checkVirtusimBalance: unexpected error: ' + String(e && e.message));
    return null;
  }
}

// Main poll starter
function startBalanceMonitorPoll({ intervalMs = 3 * 60 * 60 * 1000 } = {}) {
  // init bot if env present
  initTelegramBotIfNeeded();

  pollLogConsoleAndFile(`startBalanceMonitorPoll scheduled every ${intervalMs}ms. Threshold=10000`);

  setInterval(async () => {
    const runId = Date.now();
    pollLogConsoleAndFile(`startBalanceMonitorPoll RUN ${runId} === START`);

    try {
      // Medanpedia
      const medBal = await checkMedanpediaBalance();
      if (typeof medBal === 'number' && !isNaN(medBal)) {
        pollLogConsoleAndFile(`Medanpedia balance: ${medBal}`);
        if (medBal < 10000) {
          const text = `<b>⚠️ Peringatan Saldo Medanpedia Rendah</b>\nLayanan: Medanpedia\nSaldo sekarang: ${formatRp(medBal)}\nSilakan topup segera.`;
          await sendTelegramNotification(text);
        }
      } else {
        pollLogConsoleAndFile('Medanpedia balance: unavailable/null');
      }

      // AdaOTP
      const adaBal = await checkAdaOtpBalance();
      if (typeof adaBal === 'number' && !isNaN(adaBal)) {
        pollLogConsoleAndFile(`AdaOTP balance: ${adaBal}`);
        if (adaBal < 10000) {
          const text = `<b>⚠️ Peringatan Saldo AdaOTP Rendah</b>\nLayanan: AdaOTP\nSaldo sekarang: ${formatRp(adaBal)}\nThreshold: ${formatRp(10000)}\nSilakan topup segera.`;
          await sendTelegramNotification(text);
        }
      } else {
        pollLogConsoleAndFile('AdaOTP balance: unavailable/null');
      }

      // Virtusim
      const virtBal = await checkVirtusimBalance();
      if (typeof virtBal === 'number' && !isNaN(virtBal)) {
        pollLogConsoleAndFile(`Virtusim balance: ${virtBal}`);
        if (virtBal < 10000) {
          const text = `<b>⚠️ Peringatan Saldo Virtusim Rendah</b>\nLayanan: Virtusim\nSaldo sekarang: ${formatRp(virtBal)}\nThreshold: ${formatRp(10000)}\nSilakan topup segera.`;
          await sendTelegramNotification(text);
        }
      } else {
        pollLogConsoleAndFile('Virtusim balance: unavailable/null');
      }

      pollLogConsoleAndFile(`startBalanceMonitorPoll RUN ${runId} === END`);
    } catch (e) {
      pollLogConsoleAndFile('startBalanceMonitorPoll unexpected error: ' + String(e && (e.message || e.stack || e)));
    }

  }, intervalMs);
}

// ================================================================================
//  END NEW BALANCE MONITOR SECTION
// ================================================================================

module.exports = app;