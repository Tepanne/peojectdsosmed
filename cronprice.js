// cronprice.js
// Cron job untuk update harga layanan LayananAdaotp dari ADA OTP API
// Usage: const cronPrice = require('./cronprice'); cronPrice.startCron(deps);

const cron = require('node-cron');

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = {
  /**
   * Start cron scheduler
   * deps = {
   *   getAllLayanan: async () => [{ rowNumber, rawRow }],
   *   updateLayananRowByRowNumber: async (rowNumber, valuesArrayAtoJ) => {},
   *   readAdaOtpKey: () => 'APIKEY',
   *   fetchFunc: fetch or node-fetch,
   *   ADA_BASE: 'https://adaotp.com/api/v1',
   *   consoleLogger: console,
   *   schedule: cron expression (optional, default '* * * * *'),
   *   maxRequestsPerMinute: number (optional, default 70),
   *   chunkSize: number (optional, default 5),
   *   delayBetweenChunksMs: number (optional, default 1000)
   * }
   */
  startCron: function startCron(deps = {}) {
    const {
      getAllLayanan,
      updateLayananRowByRowNumber,
      readAdaOtpKey,
      fetchFunc,
      ADA_BASE,
      consoleLogger = console,
      schedule = process.env.CRON_SCHEDULE || '* * * * *',
      maxRequestsPerMinute = Number(process.env.CRON_MAX_REQUESTS) || 70,
      chunkSize = Number(process.env.CRON_CHUNK_SIZE) || 5,
      delayBetweenChunksMs = Number(process.env.CRON_DELAY_BETWEEN_CHUNKS_MS) || 1000
    } = deps;

    if (!getAllLayanan || !updateLayananRowByRowNumber || !readAdaOtpKey || !fetchFunc || !ADA_BASE) {
      consoleLogger.error('[cronprice] Missing dependencies - cron will NOT start.');
      return { started: false, reason: 'missing_deps' };
    }

    let isRunning = false;
    let task = null;

    async function processServiceRow(s) {
      const raw = Array.isArray(s.rawRow) ? s.rawRow.slice(0, 10) : new Array(10).fill('');
      const svcId = String(raw[1] || '').trim();
      if (!svcId) return { ok: false, reason: 'no_service_id' };

      const adaKey = readAdaOtpKey();
      if (!adaKey) return { ok: false, reason: 'no_ada_key' };

      const url = `${ADA_BASE}/services/${encodeURIComponent(svcId)}/countries?apikey=${encodeURIComponent(adaKey)}`;
      try {
        const res = await fetchFunc(url, { method: 'GET' }).catch(e => ({ ok:false, error:e }));
        if (!res || (res.status && res.status >= 400)) {
          return { ok: false, reason: 'ada_error', status: res && res.status };
        }
        const adaJson = await res.json().catch(()=>null);
        if (!adaJson || !adaJson.data || !Array.isArray(adaJson.data.countries)) {
          return { ok: false, reason: 'invalid_ada_shape' };
        }
        const countries = adaJson.data.countries || [];
        const sCountryNormalized = String(raw[2] || '').trim().toLowerCase();
        let matched = null;
        if (sCountryNormalized) {
          matched = countries.find(c => {
            if (!c) return false;
            const cname = String(c.name || '').trim().toLowerCase();
            const cis = String(c.iso || '').trim().toLowerCase();
            return cname === sCountryNormalized || cis === sCountryNormalized || cname.includes(sCountryNormalized) || sCountryNormalized.includes(cname);
          });
        }
        if (!matched && countries.length) matched = countries[0];
        if (!matched) return { ok: false, reason: 'no_country_match' };

        const priceNum = Number(matched.price) || 0;
        const availableFlag = !!matched.available;
        const stockNum = (matched.stock === undefined || matched.stock === null) ? '' : Number(matched.stock);

        const oldPriceRaw = raw[4] || '';
        const oldPriceNum = Number(oldPriceRaw) || 0;
        const profitRaw = raw[5] || '0';
        const profitNum = Number(String(profitRaw).replace(/[^\d\-\.]/g,'')) || 0;
        const totalNum = Number(priceNum) + Number(profitNum);

        // Write back only if something changed OR always update price/stock/available? 
        // We'll update when price/total/stock/available differs to reduce writes.
        const needUpdate =
          String(raw[4]) !== String(priceNum) ||
          String(raw[6]) !== String(totalNum) ||
          String(raw[7]) !== (stockNum === '' ? '' : String(stockNum)) ||
          String(raw[9]) !== (availableFlag ? 'true' : 'false');

        if (needUpdate) {
          const newRow = Array.isArray(raw) ? raw.slice(0,10) : new Array(10).fill('');
          while (newRow.length < 10) newRow.push('');
          newRow[4] = String(priceNum);
          newRow[6] = String(totalNum);
          newRow[7] = (stockNum === '' ? '' : String(stockNum));
          newRow[9] = availableFlag ? 'true' : 'false';
          try {
            await updateLayananRowByRowNumber(s.rowNumber, newRow);
            consoleLogger.log(`[cronprice] updated row ${s.rowNumber} svc=${svcId} price ${oldPriceNum} -> ${priceNum} total -> ${totalNum} stock -> ${newRow[7]} available -> ${newRow[9]}`);
            return { ok: true, updated: true, row: s.rowNumber, svcId, oldPrice: oldPriceNum, newPrice: priceNum };
          } catch (err) {
            consoleLogger.warn(`[cronprice] failed to update sheet for row ${s.rowNumber} svc=${svcId}:`, err && (err.message || err));
            return { ok: false, reason: 'sheet_update_failed', err: err && (err.message || err) };
          }
        } else {
          // no update necessary
          return { ok: true, updated: false, row: s.rowNumber, svcId, oldPrice: oldPriceNum, newPrice: priceNum };
        }
      } catch (e) {
        consoleLogger.warn(`[cronprice] exception fetching svc ${svcId}:`, e && (e.message || e));
        return { ok: false, reason: 'exception', err: e && (e.message || e) };
      }
    }

    async function runOnce() {
      if (isRunning) {
        consoleLogger.log('[cronprice] previous run still active - skipping this tick.');
        return;
      }
      isRunning = true;
      try {
        const all = await getAllLayanan();
        const services = Array.isArray(all) ? all : [];
        if (services.length === 0) {
          consoleLogger.log('[cronprice] no layanan rows to process.');
          return;
        }

        // Filter services that have a service_id (raw[1]) - else skip
        const queue = services.filter(s => {
          const raw = Array.isArray(s.rawRow) ? s.rawRow : [];
          return (raw[1] && String(raw[1]).trim() !== '');
        });

        if (queue.length === 0) {
          consoleLogger.log('[cronprice] no layanan with service_id found.');
          return;
        }

        // Determine how many requests we can do this run
        const allowed = Math.max(0, Number(maxRequestsPerMinute) || 70);
        const toProcessCount = Math.min(allowed, queue.length);
        const toProcess = queue.slice(0, toProcessCount);

        consoleLogger.log(`[cronprice] starting run: totalRows=${services.length} queuedWithId=${queue.length} willProcess=${toProcess.length} (maxPerMinute=${allowed})`);

        // break into chunks
        const chunks = [];
        for (let i = 0; i < toProcess.length; i += chunkSize) {
          chunks.push(toProcess.slice(i, i + chunkSize));
        }

        let processed = 0;
        for (let i = 0; i < chunks.length; i++) {
          const chunk = chunks[i];
          // run chunk concurrently (up to chunkSize)
          const promises = chunk.map(s => processServiceRow(s));
          const results = await Promise.all(promises);
          processed += chunk.length;

          // log summarized results
          const updatedCount = results.reduce((acc, r) => acc + ((r && r.updated) ? 1 : 0), 0);
          consoleLogger.log(`[cronprice] chunk ${i+1}/${chunks.length} processed=${chunk.length} updated=${updatedCount}`);

          // if there's another chunk, wait delayBetweenChunksMs
          if (i < chunks.length - 1) {
            await defaultSleep(delayBetweenChunksMs);
          }
        }

        consoleLogger.log(`[cronprice] run finished. processed ${processed}/${toProcessCount} rows.`);
      } catch (err) {
        consoleLogger.error('[cronprice] runOnce error:', err && (err.stack || err.message || err));
      } finally {
        isRunning = false;
      }
    }

    try {
      task = cron.schedule(schedule, () => {
        // fire-and-forget runOnce (it guards with isRunning)
        runOnce().catch(e => consoleLogger.error('[cronprice] runOnce uncaught:', e && (e.stack || e.message || e)));
      }, { scheduled: true });
      consoleLogger.log(`[cronprice] started cron with schedule="${schedule}" (maxRequestsPerMinute=${maxRequestsPerMinute}, chunkSize=${chunkSize}, delayMs=${delayBetweenChunksMs})`);
      return {
        started: true,
        stop: () => {
          try { if (task) task.stop(); } catch (e) {}
        },
        task
      };
    } catch (e) {
      consoleLogger.error('[cronprice] failed to start cron:', e && (e.message || e));
      return { started: false, reason: e && (e.message || e) };
    }
  }
};