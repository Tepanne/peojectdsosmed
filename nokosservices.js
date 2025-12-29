// nokosservices.js
// Module untuk menampung semua route / helper admin yang berkaitan dengan sheet "LayananAdaotp".
// Export sebuah function yang menerima `app` dan dependensi yang dibutuhkan.

module.exports = function registerAdminNokos(app, deps) {
  const {
    requireAuth,
    requireAdmin,
    checkSheetsReady, // function -> throws or returns boolean
    readAdaOtpKey,
    fetchFunc,
    ADA_BASE,
    // Prefer these ada-otp specific helpers (recommended)
    findLayananAdaOtpRowByIdAndService,
    updateLayananAdaOtpRowByRowNumber,
    appendLayananAdaOtpRow,
    // Backwards-compatible helpers (will be used if ada-otp versions not provided)
    findLayananRowByIdAndService,
    updateLayananRowByRowNumber,
    appendLayananRow,
    consoleLogger = console // allow injection for tests
  } = deps;

  if (!app) throw new Error('app (express) required');
  if (!requireAuth || !requireAdmin) throw new Error('auth middlewares required');

  // Decide which helpers to use (prefer layananadaotp-specific ones)
  const _findRow = (typeof findLayananAdaOtpRowByIdAndService === 'function')
    ? findLayananAdaOtpRowByIdAndService
    : (typeof findLayananRowByIdAndService === 'function' ? function(...args) {
        consoleLogger && consoleLogger.warn && consoleLogger.warn('WARNING: using fallback findLayananRowByIdAndService — ensure it targets sheet "LayananAdaotp"');
        return findLayananRowByIdAndService.apply(null, args);
      } : null);

  const _updateRow = (typeof updateLayananAdaOtpRowByRowNumber === 'function')
    ? updateLayananAdaOtpRowByRowNumber
    : (typeof updateLayananRowByRowNumber === 'function' ? function(...args) {
        consoleLogger && consoleLogger.warn && consoleLogger.warn('WARNING: using fallback updateLayananRowByRowNumber — ensure it targets sheet "LayananAdaotp"');
        return updateLayananRowByRowNumber.apply(null, args);
      } : null);

  const _appendRow = (typeof appendLayananAdaOtpRow === 'function')
    ? appendLayananAdaOtpRow
    : (typeof appendLayananRow === 'function' ? function(...args) {
        consoleLogger && consoleLogger.warn && consoleLogger.warn('WARNING: using fallback appendLayananRow — ensure it targets sheet "LayananAdaotp"');
        return appendLayananRow.apply(null, args);
      } : null);

  if (!_findRow || !_updateRow || !_appendRow) {
    throw new Error('Missing sheet helper functions. Provide functions that read/update/append rows on sheet "LayananAdaotp".');
  }

  // helper to fetch body and parse safely
  async function fetchWithBody(url) {
    const r = await fetchFunc(url);
    let text = '';
    try { text = await r.text(); } catch (e) { text = '<failed to read body>'; }
    let json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    return { res: r, text, json };
  }

  // normalize result menjadi array negara
  function normalizeCountries(cJson) {
    let countries = [];
    if (!cJson) return countries;
    if (Array.isArray(cJson)) return cJson;
    // beberapa API mengembalikan { data: { countries: [...] } } atau { data: [...] }
    if (cJson.data && Array.isArray(cJson.data.countries)) {
      countries = cJson.data.countries;
    } else if (Array.isArray(cJson.data)) {
      countries = cJson.data;
    } else if (typeof cJson === 'object') {
      // beberapa struktur lain mungkin: { countries: {...} } atau keyed object
      if (Array.isArray(cJson.countries)) countries = cJson.countries;
      else countries = Object.values(cJson).flat().filter(Boolean);
    }
    if (!Array.isArray(countries)) countries = [];
    return countries;
  }

  // safe extractor for row index returned by sheet helpers
  function extractRowIndex(found) {
    if (!found) return null;
    // common property names used across implementations
    const candidates = [
      found.rowIndexAbsolute,
      found.rowNumber,
      found.row, 
      found.rowIndex,
      found.row_idx
    ];
    for (const c of candidates) {
      if (typeof c === 'number' && !Number.isNaN(c)) return c;
      // sometimes it's string -> try parse int
      if (typeof c === 'string' && c.trim() !== '') {
        const n = parseInt(c, 10);
        if (!Number.isNaN(n)) return n;
      }
    }
    return null;
  }

  app.post('/add-service-nokos', requireAuth, requireAdmin, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable' });

      // frontend should send:
      // { service_id: "<countryId>", profit: "100", svc_id: "<optional service id>" }
      const { service_id: maybeCountryId, profit, svc_id: overrideSvcId } = req.body;
      if (!maybeCountryId || typeof profit === 'undefined') return res.json({ ok: false, error: 'invalid' });

      const key = readAdaOtpKey();
      if (!key) return res.status(400).json({ ok: false, error: 'no_api_key' });
      if (!fetchFunc) return res.status(500).json({ ok: false, error: 'no_fetch' });

      const targetCountryId = String(maybeCountryId).trim();
      const svcOverride = (overrideSvcId && String(overrideSvcId).trim()) ? String(overrideSvcId).trim() : '';

      let processed = 0;
      let updated = 0;
      let appended = 0;

      async function processCountriesArray(svcId, countries, serviceText = '', svcIcon = '') {
        for (const c of countries) {
          try {
            if (String(c.id) === targetCountryId) {
              const id_country = String(c.id || '');
              const service_id = String(svcId || '');
              const country = c.name || '';
              const service_name = svcId && serviceText ? serviceText : (c.service_text || svcId || '');
              const original_price_num = (typeof c.price !== 'undefined') ? Number(c.price) : NaN;
              const original_price = Number.isFinite(original_price_num) ? original_price_num : (c.price_formatted || '');
              const profit_num = Number(String(profit).replace(/[^\d.-]/g, '')) || 0;
              const total_num = (Number.isFinite(original_price_num) ? (original_price_num + profit_num) : '');
              const stock = (typeof c.stock !== 'undefined') ? String(c.stock) : '';
              const icon = svcIcon || (c.icon || '');
              const available = (typeof c.available !== 'undefined') ? (c.available ? 'TRUE' : 'FALSE') : '';

              const rowValues = [
                id_country,         // A
                service_id,         // B
                country,            // C
                service_name,       // D
                original_price,     // E
                String(profit_num), // F
                String(total_num),  // G
                stock,              // H
                icon,               // I <-- icon link here
                available           // J
              ];

              const found = await _findRow(id_country, service_id);

              if (found) {
                // robustly extract numeric row index
                const rowIdx = extractRowIndex(found);
                if (rowIdx === null) {
                  consoleLogger && consoleLogger.error && consoleLogger.error('processCountriesArray: found row but could not extract numeric row index — will attempt append instead', { found });
                  // fallback: try append to avoid passing invalid rowNumber
                  await _appendRow(rowValues);
                  appended++;
                } else {
                  await _updateRow(rowIdx, rowValues);
                  updated++;
                }
              } else {
                await _appendRow(rowValues);
                appended++;
              }
              processed++;
            }
          } catch (errInner) {
            consoleLogger && consoleLogger.warn && consoleLogger.warn('processCountriesArray inner error:', errInner && (errInner.stack || errInner.message || errInner));
            continue;
          }
        }
      }

      // jika svcOverride diberikan -> hanya fetch countries untuk service itu saja,
      // namun kita coba ambil metadata service list untuk icon/text agar kolom I terisi
      if (svcOverride) {
        try {
          let svcIcon = '';
          let svcText = '';
          try {
            const servicesUrl = `${ADA_BASE}/services?apikey=${encodeURIComponent(key)}`;
            const sr = await fetchFunc(servicesUrl);
            if (sr && sr.ok) {
              const sj = await sr.json().catch(() => null);
              if (sj && Array.isArray(sj.data)) {
                const foundSvc = sj.data.find(x => String(x.id) === String(svcOverride));
                if (foundSvc) {
                  svcIcon = foundSvc.icon || '';
                  svcText = foundSvc.text || '';
                }
              }
            }
          } catch (errSvcMeta) {
            // non-fatal
            consoleLogger && consoleLogger.warn && consoleLogger.warn('Could not fetch services metadata for svcOverride (non-fatal):', errSvcMeta && (errSvcMeta.stack || errSvcMeta.message || errSvcMeta));
          }

          const url = `${ADA_BASE}/services/${encodeURIComponent(svcOverride)}/countries?apikey=${encodeURIComponent(key)}`;
          const { res: cResp, text: bodyText, json: cJson } = await fetchWithBody(url);
          if (!cResp.ok) {
            consoleLogger && consoleLogger.warn && consoleLogger.warn(`Single-service countries fetch failed for ${svcOverride}: ${cResp.status} ${cResp.statusText} — body: ${bodyText}`);
            return res.status(502).json({ ok: false, error: 'bad_gateway_single_service', status: cResp.status, body: bodyText });
          }
          // normalize countries
          const countries = normalizeCountries(cJson);
          await processCountriesArray(svcOverride, countries, svcText, svcIcon);
          if (processed === 0) return res.json({ ok: false, error: 'not_found' });
          return res.json({ ok: true, processed, updated, appended });
        } catch (err) {
          consoleLogger && consoleLogger.error && consoleLogger.error('single svc countries fetch error', err && (err.stack || err.message || err));
          return res.status(500).json({ ok: false, error: 'server', detail: err && err.message });
        }
      }

      // fallback: iterate semua services
      const servicesUrl = `${ADA_BASE}/services?apikey=${encodeURIComponent(key)}`;
      const servicesResp = await fetchFunc(servicesUrl);
      if (!servicesResp.ok) return res.status(502).json({ ok: false, error: 'bad_gateway_services' });
      const servicesJson = await servicesResp.json();
      if (!servicesJson || (!servicesJson.success && !Array.isArray(servicesJson.data))) {
        return res.status(500).json({ ok: false, error: 'invalid_services_response' });
      }
      const services = Array.isArray(servicesJson.data) ? servicesJson.data : servicesJson;

      for (const svc of services) {
        try {
          const countriesUrl = `${ADA_BASE}/services/${encodeURIComponent(svc.id)}/countries?apikey=${encodeURIComponent(key)}`;
          const { res: cResp, text: bodyText, json: cJson } = await fetchWithBody(countriesUrl);
          if (!cResp.ok) {
            consoleLogger && consoleLogger.warn && consoleLogger.warn(`Skipping service ${svc.id} - countries fetch failed: ${cResp.status} ${cResp.statusText} — body: ${bodyText}`);
            continue;
          }
          const countries = normalizeCountries(cJson);
          await processCountriesArray(svc.id, countries, svc.text || '', svc.icon || '');
        } catch (errInner) {
          consoleLogger && consoleLogger.warn && consoleLogger.warn('Error fetching countries for service', svc.id, errInner && (errInner.stack || errInner.message || errInner));
          continue;
        }
      }

      if (processed === 0) {
        return res.json({ ok: false, error: 'not_found' });
      }
      return res.json({ ok: true, processed, updated, appended });

    } catch (err) {
      consoleLogger && consoleLogger.error && consoleLogger.error('/add-service-nokos error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message });
    }
  });

  // optionally export other admin routes here if needed in future
};