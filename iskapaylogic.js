// iskapaylogic.js
// Encapsulates all Iskapay-related endpoints and polling.
// registerIskapay(app, deps) -> returns { startIskapayPendingPoll }

const path = require('path');
const fs = require('fs');

function registerIskapay(app, deps = {}) {
  const {
    requireAuth,
    checkSheetsReady,
    fetchFunc,
    appendRiwayatDepoRow,
    getAllRiwayatDepoRaw,
    findRiwayatDepoByMerchantOrderId,
    updateRiwayatDepoStatusByRow,
    findUserById,
    updateUserById,
    getAllUsers,
    findUserByUsername,
    fs: injectedFs,
    path: injectedPath,
    LOGS_DIR,
    console: logger
  } = deps;

  const fsRef = injectedFs || fs;
  const pathRef = injectedPath || path;
  const logsDir = LOGS_DIR || pathRef.join(__dirname, 'logs');

  // Iskapay storage files (inside logs dir)
  const ISKAPAY_KEY_PATH = pathRef.join(logsDir, '..', 'iskapay_key.json'); // keep in project root (like original)
  const ISKAPAY_PENDING_PATH = pathRef.join(logsDir, 'iskapay-pending.json');

  // Helper: read/write key
  function readIskapayKey() {
    try {
      if (!fsRef.existsSync(ISKAPAY_KEY_PATH)) return '';
      const raw = fsRef.readFileSync(ISKAPAY_KEY_PATH, 'utf8');
      const j = raw ? JSON.parse(raw) : {};
      return j.key || '';
    } catch (err) {
      logger && logger.error && logger.error('readIskapayKey error', err && err.message);
      return '';
    }
  }
  function writeIskapayKey(key) {
    try {
      fsRef.writeFileSync(ISKAPAY_KEY_PATH, JSON.stringify({ key: String(key || '') }, null, 2), 'utf8');
      return true;
    } catch (err) {
      logger && logger.error && logger.error('writeIskapayKey error', err && err.message);
      throw err;
    }
  }

  // Pending helpers (robust, but NO raw-debug file)
  function readIskapayPending() {
    try {
      if (!fsRef.existsSync(ISKAPAY_PENDING_PATH)) {
        return [];
      }
      let raw = fsRef.readFileSync(ISKAPAY_PENDING_PATH, 'utf8');
      if (typeof raw !== 'string') raw = String(raw || '');
      raw = raw.replace(/^\uFEFF/, '').trim();
      if (!raw) return [];
      raw = raw.replace(/,\s*]/g, ']').replace(/,\s*}/g, '}');
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed;
      } catch (err) {
        // fallback: try single-quote fix
        const looksLikeSingleQuoted = /'[^']*':|:\s*'[^']*'/.test(raw);
        if (looksLikeSingleQuoted) {
          try {
            const fallback = raw.replace(/'/g, '"');
            const parsed2 = JSON.parse(fallback);
            if (Array.isArray(parsed2)) {
              // persist normalized
              try { fsRef.writeFileSync(ISKAPAY_PENDING_PATH, JSON.stringify(parsed2, null, 2), 'utf8'); } catch (e){/* ignore */ }
              return parsed2;
            }
          } catch (e2) { /* ignore */ }
        }
        // give up and return empty (we deliberately do NOT write raw-debug file)
        logger && logger.warn && logger.warn('readIskapayPending: failed to parse pending file; returning [].');
        return [];
      }
    } catch (err) {
      logger && logger.error && logger.error('readIskapayPending error', err && err.message);
      return [];
    }
  }

  function writeIskapayPending(arr) {
    try {
      const clean = Array.isArray(arr) ? arr : [];
      fsRef.writeFileSync(ISKAPAY_PENDING_PATH, JSON.stringify(clean, null, 2), 'utf8');
      return true;
    } catch (err) {
      logger && logger.error && logger.error('writeIskapayPending error', err && err.message);
      throw err;
    }
  }
  function addIskapayPendingItem(item) {
    const curr = readIskapayPending();
    curr.push(item);
    writeIskapayPending(curr);
  }
  function removeIskapayPendingByOrderId(orderid) {
    const curr = readIskapayPending();
    const filtered = curr.filter(it => String(it.orderid) !== String(orderid));
    writeIskapayPending(filtered);
  }

  // Utility for logging inside this module (non-file)
  function logPoll(line, meta) {
    const ts = (new Date()).toISOString();
    if (logger && logger.log) logger.log(`[ISKAPAY ${ts}] ${line}`, meta || '');
    else console.log(`[ISKAPAY ${ts}] ${line}`, meta || '');
  }

  // ------------------ Endpoints ------------------

  // POST /api/iskapay/deposit
  app.post('/api/iskapay/deposit', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(503).json({ status:false, msg:'Sheets belum siap.' });

      const body = req.body || {};
      const amount = Number(body.amount || 0);
      const customer_name = String(body.customer_name || (req.session && req.session.user && (typeof req.session.user === 'object' ? (req.session.user.username || req.session.user.name) : req.session.user)) || 'User');
      const apiKey = body.api_key || readIskapayKey();

      if (!amount || amount <= 0) return res.status(400).json({ status:false, msg:'amount invalid' });
      if (!apiKey) return res.status(400).json({ status:false, msg:'iskapay api key not configured (place in iskapay_key.json or send in body.api_key)' });

      if (!fetchFunc) return res.status(500).json({ status:false, msg:'Fetch tidak tersedia di server (node-fetch diperlukan).' });

      const payload = { amount: amount, customer_name: customer_name };

      // robust extraction of userId/username (lightweight)
      const { userId, username } = (req && req.session) ? (() => {
        const s = req.session || {};
        let uId = '', uname = '';
        if (s.user) {
          if (typeof s.user === 'object') { uId = String(s.user.id || s.user.userId || ''); uname = String(s.user.username || s.user.name || ''); }
          else { uname = String(s.user); uId = String(s.userId || ''); }
        } else {
          uId = String(s.userId || '');
          uname = String(s.username || '');
        }
        return { userId: uId, username: uname };
      })() : { userId: '', username: '' };

      let resp;
      try {
        resp = await fetchFunc('https://wallet.iskapay.com/api/gateway/payments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-API-Key': String(apiKey) },
          body: JSON.stringify(payload)
        });
      } catch (err) {
        logger && logger.error && logger.error('[iskapay.deposit] fetch error', err && (err.message || err));
        return res.status(502).json({ status:false, msg:'Gagal menghubungi Iskapay.' });
      }

      let json = null;
      try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch (e) { json = null; }

      if (!json || json.success !== true || !json.data) {
        logger && logger.error && logger.error('[iskapay.deposit] invalid response from iskapay', json);
        return res.status(502).json({ status:false, msg:'Iskapay respon tidak valid', raw: json || null });
      }

      const d = json.data || {};
      const payment_id = d.payment_id || '';
      const merchant_order_id = d.merchant_order_id || '';
      const total_amount = d.total_amount || d.amount || 0;
      const qr_code = d.qr_code || d.qr || d.qr_code_url || '';
      const created_at = d.created_at || new Date().toISOString();
      const status = d.status || 'pending';

      // Append to RIWAYATDEPO (if sheetsV2 supports it)
      try {
        const totalInt = Math.round(Number(total_amount) || 0);

        let resolvedUserId = String(userId || '').trim();
        let resolvedUsername = String(username || '').trim();

        if (!resolvedUserId && resolvedUsername) {
          try {
            if (typeof findUserByUsername === 'function') {
              const fu = await findUserByUsername(resolvedUsername);
              if (fu && (fu.id || fu.userId || fu.user_id)) {
                resolvedUserId = String(fu.id || fu.userId || fu.user_id || '');
              }
            } else if (typeof getAllUsers === 'function') {
              const all = await getAllUsers();
              if (Array.isArray(all)) {
                const match = all.find(u => {
                  const uname = (u && (u.username || u.user || u.name) || '').toString().toLowerCase();
                  return uname === resolvedUsername.toLowerCase();
                });
                if (match && (match.id || match.userId || match.user_id)) {
                  resolvedUserId = String(match.id || match.userId || match.user_id || '');
                }
              }
            }
          } catch (e) {
            logger && logger.warn && logger.warn('[iskapay.deposit] userId resolution failed:', e && (e.message || e));
          }
        }

        const payloadObj = {
          userId: resolvedUserId,
          username: resolvedUsername,
          payment_id: String(payment_id),
          merchant_order_id: String(merchant_order_id),
          total_amount: String(totalInt),
          qr_code: String(qr_code),
          created_at: String(created_at),
          status: String(status)
        };
        const payloadArr = [
          payloadObj.userId,
          payloadObj.username,
          payloadObj.payment_id,
          payloadObj.merchant_order_id,
          payloadObj.total_amount,
          payloadObj.qr_code,
          payloadObj.created_at,
          payloadObj.status
        ];

        if (typeof appendRiwayatDepoRow === 'function') {
          let appendResult = null;
          try {
            appendResult = await appendRiwayatDepoRow(payloadObj);
          } catch (errObj) {
            try {
              appendResult = await appendRiwayatDepoRow(payloadArr);
            } catch (errArr) {
              logger && logger.error && logger.error('[iskapay.deposit] appendRiwayatDepoRow both formats failed:', errObj && (errObj.message || errObj), errArr && (errArr.message || errArr));
              throw errArr || errObj;
            }
          }
        } else {
          logger && logger.warn && logger.warn('[iskapay.deposit] sheetsV2.appendRiwayatDepoRow not available - skipping sheet write');
        }
      } catch (e) {
        logger && logger.error && logger.error('[iskapay.deposit] sheet write error:', e && (e.message || e));
        return res.status(500).json({ status:false, msg:'Gagal menulis ke sheet RIWAYATDEPO.' });
      }

      // if pending, add to pending json to be polled
      if (String(status).toLowerCase() === 'pending') {
        try {
          addIskapayPendingItem({ orderid: String(merchant_order_id), status: 'pending', amount: Math.round(Number(total_amount) || 0) });
          logPoll('iskapay.deposit: added to pending list', { merchant_order_id, amount: Math.round(Number(total_amount) || 0) });
        } catch (e) {
          logger && logger.error && logger.error('[iskapay.deposit] add pending error', e && (e.message || e));
        }
      }

      return res.json({ status:true, msg:'payment_created', data: d });

    } catch (err) {
      logger && logger.error && logger.error('[iskapay.deposit] unexpected error', err && (err.stack || err.message));
      return res.status(500).json({ status:false, msg:'Server error' });
    }
  });

  // POST /api/iskapay/cancel (local-only)
  app.post('/api/iskapay/cancel', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) {
        return res.status(503).json({ status: false, msg: 'Sheets belum siap' });
      }

      const merchant_order_id = String(
        req.body.merchant_order_id || req.body.orderid || ''
      ).trim();

      if (!merchant_order_id) {
        return res.status(400).json({ status: false, msg: 'merchant_order_id wajib' });
      }

      if (
        typeof findRiwayatDepoByMerchantOrderId !== 'function' ||
        typeof updateRiwayatDepoStatusByRow !== 'function'
      ) {
        return res.status(500).json({
          status: false,
          msg: 'Server misconfig (helper sheetsV2 tidak tersedia)'
        });
      }

      const found = await findRiwayatDepoByMerchantOrderId(merchant_order_id);

      if (!found) {
        try { removeIskapayPendingByOrderId(merchant_order_id); } catch {}
        return res.status(404).json({
          status: false,
          msg: 'Data tidak ditemukan di RIWAYATDEPO'
        });
      }

      const rowNumber = found.rowNumber;
      const rowValues = Array.isArray(found.rowValues) ? found.rowValues : [];
      const currentStatus = String(rowValues[rowValues.length - 1] || '').toLowerCase();

      if (currentStatus === 'cancelled' || currentStatus === 'canceled') {
        try { removeIskapayPendingByOrderId(merchant_order_id); } catch {}
        return res.json({
          status: true,
          msg: 'Status sudah cancelled',
          rowNumber
        });
      }

      await updateRiwayatDepoStatusByRow(rowNumber, 'cancelled');

      try { removeIskapayPendingByOrderId(merchant_order_id); } catch {}

      return res.json({
        status: true,
        msg: 'Status berhasil diubah ke cancelled (local)',
        rowNumber
      });

    } catch (err) {
      logger && logger.error && logger.error('[cancel-local]', err);
      return res.status(500).json({ status: false, msg: 'Server error' });
    }
  });

  // ------------------ Iskapay pending poller (every intervalMs) ------------------
  function startIskapayPendingPoll({ intervalMs = 5000 } = {}) {
    let running = false;
    logPoll(`startIskapayPendingPoll scheduled every ${intervalMs}ms`, { path: ISKAPAY_PENDING_PATH });

    const intervalHandle = setInterval(async () => {
      const runId = Date.now();
      logPoll(`startIskapayPendingPoll RUN ${runId} === START`, { phase: 'begin' });

      if (!checkSheetsReady()) {
        logPoll('startIskapayPendingPoll: sheets not ready — skipping.', { runId });
        return;
      }
      if (running) {
        logPoll('startIskapayPendingPoll: previous run still running — skipping.', { runId });
        return;
      }
      running = true;
      try {
        if (!fetchFunc) {
          logPoll('startIskapayPendingPoll: fetch not available — skipping.', { runId });
          running = false;
          return;
        }
        const apiKey = readIskapayKey();
        if (!apiKey) {
          logPoll('startIskapayPendingPoll: iskapay key missing — skipping.', { runId });
          running = false;
          return;
        }

        const pending = readIskapayPending();
        logPoll(`startIskapayPendingPoll: loaded ${pending.length} pending entries`, { runId, pendingCount: pending.length, pendingPath: ISKAPAY_PENDING_PATH });
        if (!Array.isArray(pending) || pending.length === 0) {
          running = false;
          logPoll(`startIskapayPendingPoll RUN ${runId} === END (no pending)`, { runId });
          return;
        }

        const stillPending = [];

        for (const item of pending) {
          const merchant_order_id = String(item.orderid || '');
          logPoll('startIskapayPendingPoll: processing pending item', { runId, merchant_order_id, item });
          try {
            if (!merchant_order_id) {
              logPoll('startIskapayPendingPoll: skipping invalid item (missing merchant_order_id)', { runId, item });
              continue;
            }

            const url = `https://wallet.iskapay.com/api/gateway/payments/${encodeURIComponent(merchant_order_id)}`;
            logPoll('startIskapayPendingPoll: requesting payment status', { runId, url });

            let resp;
            try {
              resp = await fetchFunc(url, { method: 'GET', headers: { 'X-API-Key': String(apiKey) } });
              logPoll('startIskapayPendingPoll: fetch completed', { runId, merchant_order_id });
            } catch (e) {
              logPoll('startIskapayPendingPoll: fetch network error - will retry later', { runId, merchant_order_id, err: String(e && (e.message || e)) });
              stillPending.push(item);
              continue;
            }

            let json = null;
            try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch (e){ json = null; }

            if (!json) {
              logPoll('startIskapayPendingPoll: invalid json response - will retry', { runId, merchant_order_id });
              stillPending.push(item);
              continue;
            }

            if (json.success !== true || !json.data) {
              logPoll('startIskapayPendingPoll: provider returned non-success - will retry', { runId, merchant_order_id, raw: json });
              stillPending.push(item);
              continue;
            }

            const data = json.data || {};
            const newStatusRaw = (data.status || '').toString();
            const newStatus = newStatusRaw.toLowerCase();
            const amount = Math.round(Number(data.amount || item.amount || 0) || 0);

            logPoll('startIskapayPendingPoll: provider returned status', { runId, merchant_order_id, newStatus, amount });

            // find row in RIWAYATDEPO
            let found = null;
            try {
              if (typeof findRiwayatDepoByMerchantOrderId === 'function') {
                found = await findRiwayatDepoByMerchantOrderId(merchant_order_id);
                logPoll('startIskapayPendingPoll: findRiwayatDepoByMerchantOrderId result', { runId, merchant_order_id, foundExists: !!found, rowNumber: found && found.rowNumber });
              } else {
                logPoll('startIskapayPendingPoll: findRiwayatDepoByMerchantOrderId helper not available', { runId });
              }
            } catch (e) {
              logPoll('startIskapayPendingPoll: error finding RIWAYATDEPO row - will retry', { runId, merchant_order_id, err: String(e && (e.message || e)) });
              stillPending.push(item);
              continue;
            }

            if (!found) {
              logPoll('startIskapayPendingPoll: no RIWAYATDEPO row found for merchant_order_id', { runId, merchant_order_id, providerStatus: newStatus });
              if (newStatus === 'pending') stillPending.push(item);
              continue;
            }

            const rowNum = found.rowNumber;
            const rowVals = Array.isArray(found.rowValues) ? found.rowValues : [];
            const existingStatusRaw = String(rowVals[rowVals.length - 1] || '').toLowerCase();
            logPoll('startIskapayPendingPoll: existing status in sheet', { runId, merchant_order_id, existingStatusRaw });
            if (existingStatusRaw === 'cancelled' || existingStatusRaw === 'canceled') {
              logPoll('startIskapayPendingPoll: sheet already cancelled — dropping from pending (no overwrite)', { runId, merchant_order_id, rowNum });
              continue;
            }

            if (newStatus === 'pending') {
              logPoll('startIskapayPendingPoll: provider still pending — will retry later', { runId, merchant_order_id });
              stillPending.push(item);
              continue;
            }

            const successStatuses = ['completed', 'success', 'paid', 'settled', 'ok'];

            if (successStatuses.includes(newStatus)) {
              try {
                logPoll('startIskapayPendingPoll: provider reports completed-like status — updating sheet and crediting wallet', { runId, merchant_order_id, rowNum, amount, providerStatus: newStatus });

                if (typeof updateRiwayatDepoStatusByRow === 'function') {
                  await updateRiwayatDepoStatusByRow(rowNum, 'completed');
                  logPoll('startIskapayPendingPoll: updated RIWAYATDEPO status to completed', { runId, merchant_order_id, rowNum, providerStatus: newStatus });
                }

                const userId = String(found.rowValues[0] || '');
                if (userId) {
                  try {
                    const foundUser = await findUserById(userId);
                    if (foundUser && foundUser.user) {
                      const existingWallet = Number(foundUser.user.wallet || 0) || 0;
                      const newWallet = existingWallet + amount;
                      logPoll('startIskapayPendingPoll: crediting user wallet', { runId, userId, existingWallet, creditAmount: amount, newWallet });
                      await updateUserById(userId, { wallet: String(newWallet) });
                      logPoll('startIskapayPendingPoll: updated user wallet', { runId, userId, newWallet });
                    } else {
                      logPoll('startIskapayPendingPoll: user not found or malformed user object; skipping wallet credit', { runId, userId });
                    }
                  } catch (e) {
                    logPoll('startIskapayPendingPoll: error crediting user wallet - will retry', { runId, userId, err: String(e && (e.message || e)) });
                    stillPending.push(item);
                    continue;
                  }
                } else {
                  logPoll('startIskapayPendingPoll: no userId in RIWAYATDEPO row — skipping wallet credit', { runId, merchant_order_id });
                }
                continue;
              } catch (e) {
                logPoll('startIskapayPendingPoll: error updating sheet or crediting wallet - will retry', { runId, merchant_order_id, err: String(e && (e.message || e)) });
                stillPending.push(item);
                continue;
              }
            }

            if (['expired','failed','cancelled','canceled'].includes(newStatus)) {
              try {
                let normalized = newStatus;
                if (newStatus === 'canceled') normalized = 'cancelled';
                logPoll('startIskapayPendingPoll: provider returned failed/expired/cancelled — updating sheet', { runId, merchant_order_id, normalized, rowNum });
                if (typeof updateRiwayatDepoStatusByRow === 'function') {
                  await updateRiwayatDepoStatusByRow(rowNum, normalized);
                  logPoll('startIskapayPendingPoll: updated RIWAYATDEPO status', { runId, merchant_order_id, normalized, rowNum });
                }
              } catch (e) {
                logPoll('startIskapayPendingPoll: error updating RIWAYATDEPO for failed/expired status - will retry', { runId, merchant_order_id, err: String(e && (e.message || e)) });
                stillPending.push(item);
              }
              continue;
            }

            logPoll('startIskapayPendingPoll: unknown provider status — will retry', { runId, merchant_order_id, newStatus });
            stillPending.push(item);

          } catch (inner) {
            logPoll('startIskapayPendingPoll: unexpected per-item error - will retry', { runId, item, err: String(inner && (inner.message || inner)) });
            stillPending.push(item);
          }
        } // end for pending

        try {
          writeIskapayPending(stillPending);
          logPoll('startIskapayPendingPoll: wrote back updated pending list', { runId, remaining: stillPending.length });
        } catch (e) {
          logPoll('startIskapayPendingPoll: failed to write updated pending list', { runId, err: String(e && (e.message || e)) });
        }

        logPoll(`startIskapayPendingPoll RUN ${runId} === END`, { runId });
      } catch (err) {
        logPoll('startIskapayPendingPoll unexpected error: ' + String(err && (err.stack || err.message)));
      } finally {
        running = false;
      }
    }, intervalMs);

    return {
      stop: () => { clearInterval(intervalHandle); logPoll('startIskapayPendingPoll stopped'); }
    };
  }

  // return public API for this module
  return {
    startIskapayPendingPoll
  };
}

module.exports = registerIskapay;