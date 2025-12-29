// modules/adaotp.js
// baca/tulis adaotp_key.json + export ADA_BASE + fetch wrapper
const fs = require('fs');
const path = require('path');
const ADAOTP_KEY_PATH = path.join(__dirname, '..', 'adaotp_key.json');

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

// fetch wrapper: gunakan global fetch (node >=18) atau node-fetch fallback
let fetchFunc = null;
if (typeof fetch !== 'undefined') fetchFunc = fetch;
else {
  try { fetchFunc = require('node-fetch'); } catch (e) { fetchFunc = null; }
}

module.exports = {
  readAdaOtpKey,
  writeAdaOtpKey,
  getFetch: () => fetchFunc,
  ADA_BASE: 'https://adaotp.com/api/v1'
};