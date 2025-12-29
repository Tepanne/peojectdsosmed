// adminservices.js
// Modul untuk semua route / API yang berhubungan dengan "admin".
// Dipanggil dari app.js dengan registerAdminServices(app, deps)

const path = require('path');

module.exports = function registerAdminServices(app, deps) {
  if (!app) throw new Error('app required');
  const {
    requireAuth,
    requireAdmin,
    checkSheetsReady, // function -> bool
    getAllUsers,
    findUserById,
    updateUserById,
    readAdaOtpKey,
    writeAdaOtpKey,
    fetchFunc,
    ADA_BASE,
    PROTECTED_DIR,
    fs,
    consoleLogger,
    appendLayananRow,
    updateLayananRowByRowNumber
  } = deps;

  const log = consoleLogger || console;

  // Admin pages list
  const ADMIN_PAGES = [ 'penghasilan', 'admin', 'adminnokos','adminsuntik','adminriwayatorder','adminaccdepo','adminedittext','virtusimservice' ];

  // Serve admin pages (requireAuth + requireAdmin)
  ADMIN_PAGES.forEach(p => {
    app.get('/' + p, requireAuth, requireAdmin, (req, res) => {
      const file = path.join(PROTECTED_DIR, (p === 'admin' ? 'admin' : p) + '.html');
      if (fs.existsSync(file)) return res.sendFile(file);
      return res.send(`<h1>${p}</h1><p>Halaman admin "${p}" - buat file protected/${p}.html untuk konten.</p>`);
    });
  });

  // --- admin API: list users ---
  app.get('/admin-api/users', requireAuth, requireAdmin, async (req, res) => {
    try {
      if (!checkSheetsReady || !checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable' });
      const users = await getAllUsers();
      return res.json(users);
    } catch (err) {
      log.error('admin-api/users error', err && (err.message || err));
      return res.status(500).json({ ok: false, error: 'server' });
    }
  });

  // --- admin API: update user ---
  // body: { id, field, value }
  app.post('/admin-api/update-user', requireAuth, requireAdmin, async (req, res) => {
    try {
      if (!checkSheetsReady || !checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable' });
      const { id, field, value } = req.body;
      if (!id || !field) return res.json({ ok: false, error: 'invalid' });
      if (!['password','role','wallet','username'].includes(field)) return res.json({ ok: false, error: 'invalid_field' });

      const found = await findUserById(id);
      if (!found) return res.json({ ok: false, error: 'not_found' });

      const updates = {};
      if (field === 'password') updates.password = value;
      if (field === 'role') updates.role = value;
      if (field === 'wallet') updates.wallet = value;
      if (field === 'username') updates.username = value;

      await updateUserById(id, updates);

      return res.json({ ok: true });
    } catch (err) {
      log.error('admin-api/update-user error', err && (err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message });
    }
  });

  // ------------------ adaotp key management ------------------
  app.get('/adaotp-key', requireAuth, requireAdmin, (req, res) => {
    try {
      const key = (typeof readAdaOtpKey === 'function') ? readAdaOtpKey() : '';
      return res.json({ ok: true, key: key || '' });
    } catch (err) {
      log.error('adaotp-key read error', err && err.message);
      return res.status(500).json({ ok: false, error: 'server' });
    }
  });

  app.post('/adaotp-key', requireAuth, requireAdmin, (req, res) => {
    try {
      const { key } = req.body;
      if (typeof key === 'undefined') return res.json({ ok: false, error: 'missing' });
      if (typeof writeAdaOtpKey !== 'function') {
        return res.status(500).json({ ok: false, error: 'no_write_fn' });
      }
      writeAdaOtpKey(String(key || ''));
      return res.json({ ok: true });
    } catch (err) {
      log.error('adaotp-key write error', err && err.message);
      return res.status(500).json({ ok: false, error: 'server' });
    }
  });

  // ------------------ proxy endpoints to adaotp (server-side) ------------------
  if (!fetchFunc) {
    log.warn('adminservices: fetchFunc not provided - proxy endpoints will be disabled.');
  } else {
    app.get('/proxy/services', requireAuth, requireAdmin, async (req, res) => {
      try {
        const key = (typeof readAdaOtpKey === 'function') ? readAdaOtpKey() : '';
        if (!key) return res.status(400).json({ ok: false, error: 'no_api_key' });

        const url = `${ADA_BASE}/services?apikey=${encodeURIComponent(key)}`;
        const r = await fetchFunc(url);
        if (!r.ok) return res.status(502).json({ ok: false, error: 'bad_gateway', status: r.status, statusText: r.statusText });
        const j = await r.json();
        return res.json(j);
      } catch (err) {
        log.error('proxy/services error', err && err.message);
        return res.status(500).json({ ok: false, error: 'server', detail: err && err.message });
      }
    });

    app.get('/proxy/services/:serviceId/countries', requireAuth, requireAdmin, async (req, res) => {
      try {
        const key = (typeof readAdaOtpKey === 'function') ? readAdaOtpKey() : '';
        if (!key) return res.status(400).json({ ok: false, error: 'no_api_key' });

        const serviceId = req.params.serviceId;
        const url = `${ADA_BASE}/services/${encodeURIComponent(serviceId)}/countries?apikey=${encodeURIComponent(key)}`;
        const r = await fetchFunc(url);
        const text = await r.text().catch(()=>'<no-body>');
        let json = null;
        try { json = JSON.parse(text); } catch(e) { json = null; }
        if (!r.ok) {
          log.warn(`/proxy/services/${serviceId}/countries -> AdaOTP responded ${r.status}: ${text}`);
          return res.status(502).json({ ok:false, error:'bad_gateway', status: r.status, statusText: r.statusText, body: text });
        }
        return res.json(json || { data: (Array.isArray(json) ? json : []) });
      } catch (err) {
        log.error('proxy/services/:id/countries error', err && err.message);
        return res.status(500).json({ ok: false, error: 'server', detail: err && err.message });
      }
    });
  }

  // --- Admin API: add layanan (remove 'asal' column)
  // body: { id_country, service_id, country, name, price, profit, total, stock, icon, available }
  app.post('/admin-api/layanan/add', requireAuth, requireAdmin, async (req, res) => {
    try {
      if (!checkSheetsReady || !checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable' });
      const {
        id_country, service_id, country: negara, name, price, profit, total, stock, icon, available
      } = req.body || {};
      if (!id_country || !service_id) return res.status(400).json({ ok:false, error:'missing' });
      // prepare values A..J (10 kolom)
      const vals = [
        String(id_country || ''),
        String(service_id || ''),
        String(negara || ''),
        String(name || ''),
        String(price || ''),
        String(profit || ''),
        String(total || ''),
        String(stock || ''),
        String(icon || ''),
        String(available || '')
      ];
      if (typeof appendLayananRow !== 'function') return res.status(500).json({ ok:false, error:'no_write_fn' });
      await appendLayananRow(vals);
      return res.json({ ok:true, message:'Layanan ditambahkan.' });
    } catch (err) {
      log.error('admin-api/layanan/add error', err && (err.message || err));
      return res.status(500).json({ ok:false, error:'server', detail: err && err.message });
    }
  });

  // --- Admin API: update layanan by row number (A..J expected) ---
  // body: { rowNumber, values: [A..J] }
  app.post('/admin-api/layanan/update', requireAuth, requireAdmin, async (req, res) => {
    try {
      if (!checkSheetsReady || !checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable' });
      const { rowNumber, values } = req.body || {};
      if (!rowNumber || !values || !Array.isArray(values)) return res.status(400).json({ ok:false, error:'invalid' });
      if (typeof updateLayananRowByRowNumber !== 'function') return res.status(500).json({ ok:false, error:'no_update_fn' });
      await updateLayananRowByRowNumber(Number(rowNumber), values);
      return res.json({ ok:true, message:'Layanan diperbarui.' });
    } catch (err) {
      log.error('admin-api/layanan/update error', err && (err.message || err));
      return res.status(500).json({ ok:false, error:'server', detail: err && err.message });
    }
  });

  log.info('adminservices: routes registered.');
};