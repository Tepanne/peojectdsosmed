// pollingasaldo.js
// Modul polling saldo untuk Medanpedia, AdaOTP, dan Virtusim.
// Dirancang untuk DI (dependency injection) dari app.js.
// Export: function createPollingSaldo(opts) -> { start(), stop(), isRunning }

'use strict';

module.exports = function createPollingSaldo(opts = {}) {
  // Required/expected options (injeksi):
  // - fetchFunc: fungsi fetch (required)
  // - readMedanpediaCreds: () => { api_id, api_key } (optional)
  // - readAdaOtpKey: () => key string (optional)
  // - virtusim: object with readVirtusimKey() optional (optional)
  // - pollLog: function(msg, meta) optional (default -> console.log prefixed)
  // - telegram: { token, chatIds } OR
  // - sendTelegramNotification: async function(text) (optional)
  // - intervalMs: number (default 60000)
  // - threshold: number (default 10000)
  // - maskKey: function(key) optional
  //
  // Returns: { start(), stop(), isRunning }

  const {
    fetchFunc,
    readMedanpediaCreds,
    readAdaOtpKey,
    virtusim,
    pollLog,
    telegram,
    sendTelegramNotification: injectedSendTelegram,
    intervalMs = 2 * 60 * 60 * 1000,
    threshold = 10000,
    maskKey = (k) => {
      if (!k) return '';
      if (k.length <= 8) return '****' + k.slice(-4);
      return k.slice(0, 4) + '...' + k.slice(-4);
    }
  } = opts || {};

  // internal state
  let timerHandle = null;
  let running = false;
  let telegramBotInstance = null;
  let telegramChatIds = [];

  // default logging util
  function _log(line, meta) {
    try {
      if (typeof pollLog === 'function') return pollLog(line, meta || {});
      const ts = (new Date()).toISOString();
      const extra = meta && Object.keys(meta).length ? ` | ${JSON.stringify(meta)}` : '';
      console.log(`[POLL-SALDO ${ts}] ${line}${extra}`);
    } catch (e) {
      // fallback
      console.log('[POLL-SALDO]', line, meta || '');
    }
  }

  if (!fetchFunc) {
    _log('WARNING: fetchFunc not provided. HTTP checks will not run.');
  }

  // safe parse helpers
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
    } catch { return String(n); }
  }

  // --- Telegram init/send helper (if user didn't inject sendTelegramNotification) ---
  async function initTelegramIfNeeded() {
    if (typeof injectedSendTelegram === 'function') return true; // nothing to init
    if (!telegram || !telegram.token || !telegram.chatIds) {
      _log('Telegram not configured (no sendTelegramNotification injected and no telegram config). Skipping telegram init.');
      return false;
    }
    // lazy require to avoid forcing dependency on callers that don't use Telegram
    try {
      if (!telegramBotInstance) {
        const TelegramBot = require('node-telegram-bot-api');
        telegramChatIds = Array.isArray(telegram.chatIds) ? telegram.chatIds.map(String) : String(telegram.chatIds).split(',').map(s=>s.trim()).filter(Boolean);
        telegramBotInstance = new TelegramBot(String(telegram.token), { polling: true });
        telegramBotInstance.on('polling_error', (err) => {
          _log('telegram polling_error', { err: (err && err.message) || err });
        });
        // log bot identity (best-effort)
        try {
          telegramBotInstance.getMe().then(me => {
            _log(`Telegram bot ready as @${me.username} (id=${me.id})`, { chatCount: telegramChatIds.length });
          }).catch(()=>{});
        } catch(e){}
      }
      return true;
    } catch (e) {
      _log('Failed to init Telegram bot (node-telegram-bot-api may be missing).', { err: (e && e.message) || e });
      telegramBotInstance = null;
      return false;
    }
  }

  async function sendTelegramNotification(text) {
    if (typeof injectedSendTelegram === 'function') {
      try {
        await injectedSendTelegram(text);
        return { ok:true, via:'injected' };
      } catch (e) {
        _log('injected sendTelegramNotification failed', { err: e && e.message });
        return { ok:false, err: e && e.message };
      }
    }

    const okInit = await initTelegramIfNeeded();
    if (!okInit || !telegramBotInstance) {
      _log('sendTelegramNotification: telegram bot not available/initialized.');
      return { ok:false, reason:'bot_missing' };
    }

    let results = [];
    for (const id of telegramChatIds) {
      try {
        await telegramBotInstance.sendMessage(id, text, { parse_mode: 'HTML' });
        results.push({ id, ok: true });
        _log('Sent telegram message', { id });
      } catch (e) {
        results.push({ id, ok: false, err: e && e.message });
        _log('Failed sending telegram to id', { id, err: e && e.message });
      }
    }
    return { ok:true, results };
  }

  // --- check Medanpedia ---
  async function checkMedanpediaBalance() {
    try {
      if (!readMedanpediaCreds) {
        _log('checkMedanpediaBalance: readMedanpediaCreds not provided.');
        return null;
      }
      const creds = (typeof readMedanpediaCreds === 'function') ? readMedanpediaCreds() : (readMedanpediaCreds || {});
      if (!creds || !creds.api_id || !creds.api_key) {
        _log('checkMedanpediaBalance: no Medanpedia creds found.');
        return null;
      }
      if (!fetchFunc) {
        _log('checkMedanpediaBalance: fetchFunc missing; skipping request.');
        return null;
      }

      const url = 'https://api.medanpedia.co.id/profile';
      _log(`checkMedanpediaBalance: requesting ${url}`, { api_id: creds.api_id, maskedKey: maskKey(creds.api_key) });

      let resp = null;
      try {
        resp = await fetchFunc(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_id: Number(creds.api_id), api_key: String(creds.api_key) })
        });
      } catch (e) {
        // fallback to GET
        _log('checkMedanpediaBalance: POST failed, trying GET fallback', { err: e && e.message });
        try {
          const q = new URLSearchParams({ api_id: String(creds.api_id), api_key: String(creds.api_key) });
          resp = await fetchFunc(`${url}?${q.toString()}`, { method: 'GET' });
        } catch (e2) {
          _log('checkMedanpediaBalance: GET fallback failed', { err: e2 && e2.message });
          return null;
        }
      }

      let json = null;
      try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ json = null; }
      if (!json || !json.data) {
        _log('checkMedanpediaBalance: invalid response', { raw: String(json).slice(0,200) });
        return null;
      }
      const bal = safeParseInt(json.data.balance || json.data.saldo || json.data.balance_raw || 0);
      _log('checkMedanpediaBalance: parsed balance', { balance: bal });
      return bal;
    } catch (e) {
      _log('checkMedanpediaBalance unexpected error', { err: e && e.message });
      return null;
    }
  }

  // --- check AdaOTP ---
  async function checkAdaOtpBalance() {
    try {
      if (!readAdaOtpKey) {
        _log('checkAdaOtpBalance: readAdaOtpKey not provided.');
        return null;
      }
      const adaKey = (typeof readAdaOtpKey === 'function') ? readAdaOtpKey() : readAdaOtpKey;
      if (!adaKey) {
        _log('checkAdaOtpBalance: ada key missing.');
        return null;
      }
      if (!fetchFunc) {
        _log('checkAdaOtpBalance: fetchFunc missing; skipping AdaOTP check.');
        return null;
      }
      const adaBaseClean = (opts.ADA_BASE || 'https://adaotp.com/api/v1').replace(/\/$/, '');
      const url = `${adaBaseClean}/profile?apikey=${encodeURIComponent(String(adaKey))}`;
      _log('checkAdaOtpBalance: requesting AdaOTP profile', { maskedKey: maskKey(adaKey) });

      let resp;
      try { resp = await fetchFunc(url, { method: 'GET' }); } catch (e) { _log('checkAdaOtpBalance fetch error', { err: e && e.message }); return null; }
      let json = null;
      try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ json = null; }
      if (!json) {
        _log('checkAdaOtpBalance: invalid response', {});
        return null;
      }
      // prefer stats.balance_raw
      if (json.data && json.data.stats && typeof json.data.stats.balance_raw !== 'undefined') {
        const bal = safeParseInt(json.data.stats.balance_raw);
        _log('checkAdaOtpBalance: parsed from stats.balance_raw', { balance: bal });
        return bal;
      }
      if (json.data && json.data.user && typeof json.data.user.balance !== 'undefined') {
        const bal = safeParseInt(json.data.user.balance);
        _log('checkAdaOtpBalance: parsed from user.balance', { balance: bal });
        return bal;
      }
      // fallback
      const fallback = safeParseInt((json && json.data && json.data.stats && json.data.stats.balance_raw) || 0);
      _log('checkAdaOtpBalance: fallback parsed', { balance: fallback });
      return fallback;
    } catch (e) {
      _log('checkAdaOtpBalance unexpected error', { err: e && e.message });
      return null;
    }
  }

  // --- check Virtusim ---
  async function checkVirtusimBalance() {
    try {
      // get key from injected virtusim module or env-in-option
      let key = '';
      if (virtusim && typeof virtusim.readVirtusimKey === 'function') {
        try { key = String(await virtusim.readVirtusimKey()); } catch(e){ key=''; }
      }
      key = key || String(opts.VIRTUSIM_API_KEY || '').trim();
      if (!key) {
        _log('checkVirtusimBalance: virtusim api key missing.');
        return null;
      }
      if (!fetchFunc) {
        _log('checkVirtusimBalance: fetchFunc missing; skipping Virtusim check.');
        return null;
      }
      const base = 'https://virtusim.com/api/v2/json.php';
      const q = new URLSearchParams({ api_key: key, action: 'balance' });
      const url = `${base}?${q.toString()}`;
      _log('checkVirtusimBalance: requesting virtusim balance', { maskedKey: maskKey(key) });

      let resp;
      try { resp = await fetchFunc(url, { method: 'GET' }); } catch (e) { _log('checkVirtusimBalance fetch error', { err: e && e.message }); return null; }
      let json = null;
      try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e){ json=null; }
      if (!json) {
        _log('checkVirtusimBalance: invalid response', {});
        return null;
      }
      const bal = safeParseInt(json.balance || json.balance_raw || json.usd_balance || 0);
      _log('checkVirtusimBalance: parsed virtusim balance', { balance: bal });
      return bal;
    } catch (e) {
      _log('checkVirtusimBalance unexpected error', { err: e && e.message });
      return null;
    }
  }

  // compose check-run
  async function runOnce() {
    try {
      _log('balance monitor iteration start', { threshold });
      // Medanpedia
      try {
        const medBal = await checkMedanpediaBalance();
        if (typeof medBal === 'number' && !isNaN(medBal)) {
          _log('Medanpedia balance', { balance: medBal });
          if (medBal < threshold) {
            const text = `<b>⚠️ Peringatan Saldo Medanpedia Rendah</b>\nLayanan: Medanpedia\nSaldo sekarang: ${formatRp(medBal)}\nThreshold: ${formatRp(threshold)}\nSilakan topup segera.`;
            await sendTelegramNotification(text);
          }
        } else {
          _log('Medanpedia balance: unavailable/null');
        }
      } catch (e) {
        _log('Medanpedia check error', { err: e && e.message });
      }

      // AdaOTP
      try {
        const adaBal = await checkAdaOtpBalance();
        if (typeof adaBal === 'number' && !isNaN(adaBal)) {
          _log('AdaOTP balance', { balance: adaBal });
          if (adaBal < threshold) {
            const text = `<b>⚠️ Peringatan Saldo AdaOTP Rendah</b>\nLayanan: AdaOTP\nSaldo sekarang: ${formatRp(adaBal)}\nThreshold: ${formatRp(threshold)}\nSilakan topup segera.`;
            await sendTelegramNotification(text);
          }
        } else {
          _log('AdaOTP balance: unavailable/null');
        }
      } catch (e) {
        _log('AdaOTP check error', { err: e && e.message });
      }

      // Virtusim
      try {
        const virtBal = await checkVirtusimBalance();
        if (typeof virtBal === 'number' && !isNaN(virtBal)) {
          _log('Virtusim balance', { balance: virtBal });
          if (virtBal < threshold) {
            const text = `<b>⚠️ Peringatan Saldo Virtusim Rendah</b>\nLayanan: Virtusim\nSaldo sekarang: ${formatRp(virtBal)}\nThreshold: ${formatRp(threshold)}\nSilakan topup segera.`;
            await sendTelegramNotification(text);
          }
        } else {
          _log('Virtusim balance: unavailable/null');
        }
      } catch (e) {
        _log('Virtusim check error', { err: e && e.message });
      }

      _log('balance monitor iteration end');
    } catch (e) {
      _log('balance monitor runOnce unexpected error', { err: e && e.message });
    }
  }

  // Public API
  function start(custom) {
    if (running) {
      _log('Polling already running — start() ignored.');
      return { started:false, reason:'already_running' };
    }
    // allow custom overrides on start call
    const ms = (custom && typeof custom.intervalMs === 'number') ? custom.intervalMs : intervalMs;
    // immediate run + schedule
    (async () => {
      try {
        await runOnce();
      } catch(e){}
      timerHandle = setInterval(() => {
        runOnce().catch(()=>{});
      }, ms);
      running = true;
      _log(`Polling started (every ${ms}ms). threshold=${threshold}`);
    })();
    return { started:true };
  }

  function stop() {
    if (!running) {
      _log('Polling not running — stop() ignored.');
      return { stopped:false, reason:'not_running' };
    }
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
    running = false;
    _log('Polling stopped.');
    // do not stop telegram polling here (bot may be shared) - optional enhancement
    return { stopped:true };
  }

  function isRunning() {
    return !!running;
  }

  return { start, stop, isRunning };
};