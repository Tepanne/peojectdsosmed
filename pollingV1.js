// pollingV1.js
// Menampung hanya polling Medanpedia (status poll & refill poll).
// Usage: const registerPolling = require('./pollingV1');
// const polling = registerPolling(deps); polling.startAllPolling(opts);

module.exports = function registerPolling(deps = {}) {
  const {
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
    consoleLogger
  } = deps;

  const consoleLog = consoleLogger || console;

  function nowJakartaForLog() {
    const utc = Date.now() + (new Date().getTimezoneOffset() * 60000);
    const j = new Date(utc + (7 * 60 * 60000));
    const pad = n => String(n).padStart(2, '0');
    return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
  }

  function pollLogConsoleAndFile(line) {
    const prefix = `[medanpedia-poll ${nowJakartaForLog()}] `;
    const full = prefix + line;
    try { consoleLog.log(full); } catch(e){/*ignore*/}
    if (MEDANPEDIA_LOG_FILE && fs && typeof fs.appendFile === 'function') {
      try {
        fs.appendFile(MEDANPEDIA_LOG_FILE, full + '\n', (err) => {
          if (err) consoleLog.error('[medanpedia-poll] failed to append log file:', err && err.message);
        });
      } catch (e) { /* ignore */ }
    }
  }

  function maskKey(key) {
    if (!key) return '';
    if (key.length <= 8) return '****' + key.slice(-4);
    return key.slice(0, 4) + '...' + key.slice(-4);
  }

  function safeNumber(v) {
    const n = Number(String(v || '').replace(/[^\d\.\-]/g,''));
    return isNaN(n) ? 0 : n;
  }

  // ---------- Medanpedia STATUS poll ----------
  function startMedanpediaStatusPoll({ intervalMs = 10 * 60 * 1000 } = {}) {
    let running = false;
    pollLogConsoleAndFile(`Scheduled medanpedia status poll every ${intervalMs}ms`);

    async function runOnce() {
      if (!getAllOrdersSuntik1 || !readMedanpediaCreds || !fetchFunc) {
        pollLogConsoleAndFile('startMedanpediaStatusPoll: missing dependency -> abort');
        return;
      }
      if (running) {
        pollLogConsoleAndFile('Previous status poll still running — skipping');
        return;
      }
      running = true;
      const runId = Date.now();
      pollLogConsoleAndFile(`=== START statusPoll runId=${runId} ===`);
      const runStart = Date.now();
      let totalCandidates = 0, totalChunks = 0, updatedCount = 0, refundedCount = 0, writeErrCount = 0, apiErrCount = 0;
      try {
        const creds = readMedanpediaCreds() || {};
        const api_id = creds.api_id || '';
        const api_key = creds.api_key || '';
        if (!api_id || !api_key) {
          pollLogConsoleAndFile('Medanpedia creds missing, skipping status poll.');
          return;
        }

        const rows = await getAllOrdersSuntik1();
        pollLogConsoleAndFile(`Total orders in ORDERSSUNTIK1: ${Array.isArray(rows) ? rows.length : 0}`);
        if (!Array.isArray(rows) || rows.length === 0) return;

        const candidates = [];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowNumber = i + 2;
          const externalId = r[2] || '';
          const statusRaw = String(r[5] || '').trim();
          const statusLower = statusRaw.toLowerCase();
          if (statusLower === 'success' || statusLower === 'error' || statusLower === 'partial') continue;
          if (!externalId) continue;
          candidates.push({ rowNumber, externalId, rawRow: r });
        }

        totalCandidates = candidates.length;
        pollLogConsoleAndFile(`Candidates to check: ${totalCandidates}`);
        if (totalCandidates === 0) return;

        const chunkSize = 50;
        for (let start=0; start < candidates.length; start += chunkSize) {
          const chunk = candidates.slice(start, start + chunkSize);
          totalChunks++;
          const ids = chunk.map(c => String(c.externalId));
          pollLogConsoleAndFile(`Processing chunk ${totalChunks} (${ids.length} ids): ${ids.join(',')}`);

          const body = { api_id: Number(api_id), api_key: String(api_key), id: ids.join(',') };
          let resp;
          try {
            resp = await fetchFunc('https://api.medanpedia.co.id/status', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body)
            });
          } catch (err) {
            apiErrCount++;
            pollLogConsoleAndFile(`Fetch error contacting Medanpedia for chunk ${totalChunks}: ${err && err.message || err}`);
            continue;
          }

          let json = null;
          try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e) { json = null; }
          if (!json) {
            apiErrCount++;
            pollLogConsoleAndFile(`Invalid JSON response for chunk ${totalChunks}.`);
            continue;
          }
          pollLogConsoleAndFile(`Medanpedia response for chunk ${totalChunks}: status=${String(json.status)} msg="${String(json.msg || '')}"`);

          const resultsMap = {};
          if (json.orders && typeof json.orders === 'object') {
            for (const k of Object.keys(json.orders)) resultsMap[String(k)] = json.orders[k];
          } else if (json.status === true && json.data && json.data.id) {
            resultsMap[String(json.data.id)] = json.data;
          } else {
            pollLogConsoleAndFile(`Medanpedia returned no usable data for chunk ${totalChunks}: msg=${json.msg || ''}`);
          }

          for (const c of chunk) {
            const id = String(c.externalId);
            const res = resultsMap[id];
            if (!res) {
              pollLogConsoleAndFile(`ID ${id} (row ${c.rowNumber}) — no result from Medanpedia.`);
              continue;
            }
            const newStatus = String(res.status || '').trim();
            const remains = (typeof res.remains !== 'undefined') ? res.remains : (typeof res.remain !== 'undefined' ? res.remain : '');
            pollLogConsoleAndFile(`ID ${id} (row ${c.rowNumber}) — status="${newStatus}", remains="${String(remains)}"`);

            try {
              if (typeof updateOrderSuntik1StatusAndRemainsByRow === 'function') {
                await updateOrderSuntik1StatusAndRemainsByRow(c.rowNumber, newStatus, String(remains));
              } else {
                if (typeof updateOrderSuntik1StatusByRow === 'function') {
                  await updateOrderSuntik1StatusByRow(c.rowNumber, newStatus);
                }
                if (typeof updateOrderSuntik1RemainsByRow === 'function') {
                  await updateOrderSuntik1RemainsByRow(c.rowNumber, String(remains));
                }
              }
              updatedCount++;
              pollLogConsoleAndFile(`Wrote status & remains for row ${c.rowNumber} (id ${id}).`);
            } catch (we) {
              writeErrCount++;
              pollLogConsoleAndFile(`Failed to write status/remains for row ${c.rowNumber} (id ${id}): ${we && we.message || we}`);
            }

            const stLower = (newStatus || '').toLowerCase();
            if (stLower === 'error' || stLower === 'partial') {
              try {
                const ownerId = String((c.rawRow && c.rawRow[0]) || '').trim();
                if (!ownerId) {
                  pollLogConsoleAndFile(`Cannot refund id ${id} row ${c.rowNumber}: ownerId missing.`);
                  continue;
                }
                const priceTotal = safeNumber( (c.rawRow && c.rawRow[4]) || 0 );
                const jumlahTotal = safeNumber( (c.rawRow && c.rawRow[9]) || 0 );
                const remainsNum = safeNumber(remains);

                let refundAmount = 0;
                if (stLower === 'error') refundAmount = priceTotal;
                else if (stLower === 'partial') {
                  if (jumlahTotal <= 0) {
                    pollLogConsoleAndFile(`jumlahTotal <= 0 for id ${id} row ${c.rowNumber}, skipping partial refund.`);
                    refundAmount = 0;
                  } else {
                    refundAmount = (priceTotal / jumlahTotal) * remainsNum;
                    refundAmount = Math.round(refundAmount);
                  }
                }

                if (refundAmount > 0) {
                  const foundUser = await findUserById(ownerId);
                  if (!foundUser || !foundUser.user) {
                    pollLogConsoleAndFile(`OwnerId ${ownerId} not found — cannot refund ${refundAmount} for id ${id}`);
                  } else {
                    const currentWallet = safeNumber(foundUser.user.wallet || 0);
                    const newWallet = Math.round(currentWallet + refundAmount);
                    await updateUserById(ownerId, { wallet: String(newWallet) });
                    refundedCount++;
                    pollLogConsoleAndFile(`Refunded ${refundAmount} to owner ${ownerId} for id ${id} (row ${c.rowNumber}). wallet: ${currentWallet} -> ${newWallet}`);
                  }
                } else {
                  pollLogConsoleAndFile(`Calculated refund 0 for id ${id} (row ${c.rowNumber}) — no action.`);
                }
              } catch (e) {
                pollLogConsoleAndFile(`Refund processing failed for id ${id} (row ${c.rowNumber}): ${e && e.message || e}`);
              }
            }
          } // end per-chunk items
        } // end chunk loop

        const runElapsed = Date.now() - runStart;
        pollLogConsoleAndFile(`=== END runId=${runId} SUMMARY: candidates=${totalCandidates} chunks=${totalChunks} updated=${updatedCount} refunded=${refundedCount} writeErr=${writeErrCount} apiErr=${apiErrCount} elapsedMs=${runElapsed} ===`);
      } catch (e) {
        pollLogConsoleAndFile(`Unexpected error during status poll runId=${runId}: ${e && (e.stack || e.message)}`);
      } finally {
        running = false;
      }
    } // end runOnce

    runOnce().then(() => {
      pollLogConsoleAndFile('Initial status run finished — starting scheduled interval now.');
      setInterval(() => {
        runOnce().catch(err => pollLogConsoleAndFile(`Scheduled status run failed: ${err && (err.stack || err.message)}`));
      }, intervalMs);
    }).catch(err => {
      pollLogConsoleAndFile(`Initial status run failed: ${err && (err.stack || err.message)}`);
      pollLogConsoleAndFile('Starting scheduled interval despite initial failure.');
      setInterval(() => {
        runOnce().catch(e => pollLogConsoleAndFile(`Scheduled status run failed: ${e && (e.stack || e.message)}`));
      }, intervalMs);
    });

    return { started: true };
  } // end startMedanpediaStatusPoll

  // ---------- parseRefillCell helper ----------
  function parseRefillCell(refillRaw) {
    if (!refillRaw || String(refillRaw).trim() === '') return [];
    const normalized = String(refillRaw).replace(/\r?\n/g, ',').replace(/\s*,\s*/g, ',');
    const parts = normalized.split(',').map(p => p.trim()).filter(Boolean);
    const parsed = [];
    for (const p of parts) {
      let m = p.match(/Refill\s*(\d+)\s*[:\-]?\s*(\d+)/i);
      if (m && m[1] && m[2]) {
        parsed.push({ index: Number(m[1]), id: String(m[2]).trim() });
        continue;
      }
      let m2 = p.match(/^(\d+)\s*[:\-]?\s*(\d+)$/);
      if (m2 && m2[2]) {
        parsed.push({ index: Number(m2[1]), id: String(m2[2]).trim() });
        continue;
      }
      const onlyDigits = p.match(/^\d+$/);
      if (onlyDigits) {
        parsed.push({ index: null, id: String(p) });
        continue;
      }
      pollLogConsoleAndFile(`parseRefillCell: skipped token "${p}" (non-matching)`);
    }
    let maxIdx = 0;
    for (const it of parsed) if (it.index && it.index > maxIdx) maxIdx = it.index;
    for (const it of parsed) if (!it.index) { maxIdx++; it.index = maxIdx; }
    parsed.sort((a,b) => (a.index||0) - (b.index||0));
    return parsed;
  }

  // ---------- Medanpedia REFILL poll ----------
  function startMedanpediaRefillPoll({ intervalMs = 10 * 60 * 1000, delayBetweenRequestsMs = 250 } = {}) {
    let running = false;
    pollLogConsoleAndFile(`startMedanpediaRefillPoll scheduled every ${intervalMs}ms`);

    async function runOnce() {
      if (!getAllOrdersSuntik1 || !readMedanpediaCreds || !fetchFunc) {
        pollLogConsoleAndFile('startMedanpediaRefillPoll: missing dependency -> abort');
        return;
      }
      if (running) {
        pollLogConsoleAndFile('startMedanpediaRefillPoll: previous run still running — skipping');
        return;
      }
      running = true;
      const runId = Date.now();
      pollLogConsoleAndFile(`startMedanpediaRefillPoll RUN ${runId} === START`);
      const runStart = Date.now();
      let rowsChecked = 0, rowsUpdated = 0, apiCalls = 0, apiErrors = 0;

      try {
        const creds = (typeof readMedanpediaCreds === 'function') ? readMedanpediaCreds() : { api_id:'', api_key:'' };
        const api_id = creds.api_id || '';
        const api_key = creds.api_key || '';
        if (!api_id || !api_key) {
          pollLogConsoleAndFile('startMedanpediaRefillPoll: medanpedia creds missing — skipping poll.');
          return;
        }

        const rows = await getAllOrdersSuntik1();
        pollLogConsoleAndFile(`startMedanpediaRefillPoll: total rows = ${Array.isArray(rows) ? rows.length : 0}`);
        if (!Array.isArray(rows) || rows.length === 0) return;

        for (let i = 0; i < rows.length; i++) {
          const rawRow = rows[i];
          const rowNumber = i + 2;
          rowsChecked++;
          const refillRaw = (rawRow && rawRow[10]) ? String(rawRow[10]) : '';
          if (!refillRaw || String(refillRaw).trim() === '') {
            pollLogConsoleAndFile(`row ${rowNumber} has empty refill cell -> skip`);
            continue;
          }

          pollLogConsoleAndFile(`row ${rowNumber} refill raw="${refillRaw}"`);
          const parsed = parseRefillCell(refillRaw);
          pollLogConsoleAndFile(`row ${rowNumber} parsed ${parsed.length} refill id(s): ${parsed.map(p => `${p.index}:${p.id}`).join(', ')}`);
          if (!parsed || parsed.length === 0) continue;

          const statuses = [];
          for (const p of parsed) {
            const id_refill = String(p.id || '').trim();
            const idx = p.index || 0;
            if (!id_refill) {
              pollLogConsoleAndFile(`row ${rowNumber} index ${idx} has empty id -> push Unknown`);
              statuses.push({ index: idx, statusText: 'Unknown' });
              continue;
            }

            apiCalls++;
            pollLogConsoleAndFile(`calling refill_status for row ${rowNumber} index ${idx} id_refill=${id_refill}`);
            try {
              const apiUrl = 'https://api.medanpedia.co.id/refill_status';
              const payload = { api_id: Number(api_id), api_key: String(api_key), id_refill: String(id_refill) };
              pollLogConsoleAndFile(`POST ${apiUrl} payload=${JSON.stringify({ api_id: payload.api_id, api_key: maskKey(payload.api_key), id_refill: payload.id_refill })}`);
              const resp = await fetchFunc(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
              });
              let json = null;
              try { json = (resp && typeof resp.json === 'function') ? await resp.json().catch(()=>null) : null; } catch(e) { json = null; }

              if (!json) {
                apiErrors++;
                pollLogConsoleAndFile(`row ${rowNumber} id_refill=${id_refill} -> invalid/no-json response`);
                statuses.push({ index: idx, statusText: 'NoResponse' });
              } else if (json.status === false) {
                const reason = (json && json.msg) ? String(json.msg) : 'Not found';
                pollLogConsoleAndFile(`row ${rowNumber} id_refill=${id_refill} -> API returned false: ${reason}`);
                statuses.push({ index: idx, statusText: reason });
              } else if (json && json.data && typeof json.data.status !== 'undefined') {
                const st = String(json.data.status || '').trim();
                pollLogConsoleAndFile(`row ${rowNumber} id_refill=${id_refill} -> status="${st}"`);
                statuses.push({ index: idx, statusText: st || '' });
              } else {
                pollLogConsoleAndFile(`row ${rowNumber} id_refill=${id_refill} -> unexpected json shape`);
                statuses.push({ index: idx, statusText: 'Unknown' });
              }
            } catch (err) {
              apiErrors++;
              pollLogConsoleAndFile(`row ${rowNumber} id_refill=${id_refill} -> fetch error: ${String(err && (err.message || err))}`);
              statuses.push({ index: idx, statusText: 'FetchError' });
            }

            if (delayBetweenRequestsMs > 0) await new Promise(r => setTimeout(r, delayBetweenRequestsMs));
          } // per refill

          const canonical = statuses
            .sort((a,b) => (a.index||0) - (b.index||0))
            .map(s => `Status ${s.index}: ${s.statusText}`)
            .join(', ');

          try {
            if (typeof updateOrderSuntik1ColLByRow === 'function') {
              await updateOrderSuntik1ColLByRow(rowNumber, canonical);
              rowsUpdated++;
              pollLogConsoleAndFile(`wrote L${rowNumber} = "${canonical}"`);
            } else {
              pollLogConsoleAndFile('updateOrderSuntik1ColLByRow helper not available; skipping write');
            }
          } catch (we) {
            pollLogConsoleAndFile(`failed to write column L for row ${rowNumber}: ${String(we && (we.message || we))}`);
          }
        } // rows loop

        const elapsed = Date.now() - runStart;
        pollLogConsoleAndFile(`RUN ${runId} END — rowsChecked=${rowsChecked} rowsUpdated=${rowsUpdated} apiCalls=${apiCalls} apiErrors=${apiErrors} elapsedMs=${elapsed}`);
      } catch (e) {
        pollLogConsoleAndFile(`Unexpected error in refill poll runId=${runId}: ${e && (e.stack || e.message)}`);
      } finally {
        running = false;
      }
    } // end runOnce

    runOnce().then(() => {
      pollLogConsoleAndFile('Initial refill run finished — scheduling regular interval now.');
      setInterval(() => {
        runOnce().catch(err => pollLogConsoleAndFile(`Scheduled refill run failed: ${err && (err.stack || err.message)}`));
      }, intervalMs);
    }).catch(err => {
      pollLogConsoleAndFile(`Initial refill run failed, still starting interval: ${err && (err.stack || err.message)}`);
      setInterval(() => {
        runOnce().catch(e => pollLogConsoleAndFile(`Scheduled refill run failed: ${e && (e.stack || e.message)}`));
      }, intervalMs);
    });

    return { started: true };
  } // end startMedanpediaRefillPoll

  // ---------- Public API ----------
  function startAllPolling(opts = {}) {
    const results = {};
    try { results.status = startMedanpediaStatusPoll({ intervalMs: opts.MEDANPEDIA_POLL_MS || (10 * 60 * 1000) }); } catch(e){ pollLogConsoleAndFile('Failed to start status poll: '+(e && e.message||e)); }
    try { results.refill = startMedanpediaRefillPoll({ intervalMs: opts.MEDANPEDIA_REFILL_POLL_MS || (10 * 60 * 1000), delayBetweenRequestsMs: typeof opts.MEDANPEDIA_REFILL_DELAY_MS !== 'undefined' ? opts.MEDANPEDIA_REFILL_DELAY_MS : 250 }); } catch(e){ pollLogConsoleAndFile('Failed to start refill poll: '+(e && e.message||e)); }
    return results;
  }

  return {
    startAllPolling,
    startMedanpediaStatusPoll,
    startMedanpediaRefillPoll
  };
};