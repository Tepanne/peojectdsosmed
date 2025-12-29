
module.exports = function registerEndpointRoutes(app, deps = {}) {
  const {
    requireAuth, requireAdmin,
    sheetsV2,
    readAdaOtpKey, writeAdaOtpKey,
    readMedanpediaCreds, writeMedanpediaCreds,
    fetchFunc, ADA_BASE,
    SPREADSHEET_ID, CREDENTIALS_PATH,
    google, fs,
    PUBLIC_DIR,
    PROTECTED_DIR,
    // convenience aliases (may be passed or accessed via sheetsV2)
    getAllUsers, findUserByUsername, findUserById, appendUserRow, updateUserById,
    getAllLayanan, getLayananByRowNumber, findLayananAdaOtpRowByIdAndService, updateLayananRowByRowNumber, appendLayananRow,
    appendOrderRow, getAllOrdersRaw, getActiveOtpOrders, updateOrderStatusByRow, getOrderByRowNumber, setOrderTimestampByRow, findOrderRowByExternalId, updateOrderSmsByRow,
    appendMedanpediaService, getAllMedanpediaServices, findMedanpediaServiceRowById, deleteMedanpediaServiceById, updateMedanpediaRowByRowNumber,
    consoleLogger
  } = deps;

  const log = consoleLogger || console;
  const path = require('path');

  if (!app) throw new Error('app (express instance) is required');

  function checkSheetsReady() {
    try { return !!(sheetsV2 && typeof sheetsV2.checkSheetsReady === 'function' && sheetsV2.checkSheetsReady()); } catch (e) { return false; }
  }

  // ---------- small helpers ----------
  function maskKey(key) {
    if (!key) return '';
    if (key.length <= 8) return '****' + key.slice(-4);
    return key.slice(0, 4) + '...' + key.slice(-4);
  }

  // Jakarta timestamp for logs (not perfect timezone lib but matches original)
  function nowJakartaForLog() {
    const utc = Date.now() + (new Date().getTimezoneOffset() * 60000);
    const j = new Date(utc + (7 * 60 * 60000));
    const pad = n => String(n).padStart(2, '0');
    return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
  }

    app.get('/login', (req, res) => {
        if (req.session && req.session.user) {
            if (req.session.role === 'admin') return res.redirect('/admin');
            return res.redirect('/user');
        }
        const pub = PUBLIC_DIR || path.join(process.cwd(), 'public');
        const f = path.join(pub, 'login.html');
        if (fs && fs.existsSync && fs.existsSync(f)) return res.sendFile(f);
        // perbaikan: kirim string HTML, bukan JSX
        return res.send('<h1>Login</h1><p>Buat file public/login.html</p>');
    });

    app.post('/login', async (req, res) => {
        try {
            // checkSheetsReady() dihapus sesuai permintaan
            const { username, password, next } = req.body;
            if (!username || !password) return res.json({ ok: false, error: 'empty', message: 'Username dan password wajib diisi.' });

            const finder = findUserByUsername || (sheetsV2 && sheetsV2.findUserByUsername);
            const found = await (finder ? finder(String(username)) : null);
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
            log.error('Login failed:', err && (err.message || err));
            return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
        }
    });


  app.post('/register', async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      const { username, password, password2, role } = req.body;
      if (!username || !password) return res.json({ ok: false, error: 'empty', message: 'Username dan password wajib diisi.' });
      if (password.length < 6) return res.json({ ok: false, error: 'short_password', message: 'Password minimal 6 karakter.' });

      const finder = findUserByUsername || (sheetsV2 && sheetsV2.findUserByUsername);
      const maybe = await (finder ? finder(String(username)) : null);
      if (maybe) return res.json({ ok: false, error: 'exists', message: 'Username sudah dipakai.' });

      const id = Date.now().toString();
      const r = role || 'user';
      const wallet = '0';
      const appendFn = appendUserRow || (sheetsV2 && sheetsV2.appendUserRow);
      if (!appendFn) throw new Error('appendUserRow not provided');
      await appendFn({ id, username, password, role: r, wallet });
      const verifier = findUserById || (sheetsV2 && sheetsV2.findUserById);
      const verify = await (verifier ? verifier(id) : null);
      if (!verify) {
        return res.status(500).json({ ok: false, error: 'write_failed', message: 'Gagal menulis user ke database.' });
      }
      return res.json({ ok: true, id, message: 'Pendaftaran berhasil.' });
    } catch (err) {
      log.error('Register failed:', err && (err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
    }
  });

  app.post('/logout', (req, res) => {
    req.session = null;
    return res.json({ ok: true, redirect: '/login', message: 'Anda telah keluar.' });
  });

  // ---------- /api/me ----------
  app.get('/api/me', async (req, res) => {
    try {
      if (!req.session || !req.session.user) {
        return res.status(401).json({ error: 'unauthenticated', message: 'Belum login.' });
      }

      if (!checkSheetsReady()) {
        log.warn('/api/me: SHEETS_NOT_READY - mengembalikan data dari session.');
        return res.json({
          username: req.session.user,
          role: req.session.role,
          wallet: req.session.wallet || '0',
          id: req.session.userId
        });
      }

      const uid = String(req.session.userId || '');
      if (!uid) {
        log.warn('/api/me: session.userId kosong. Mengembalikan data session sebagai fallback.');
        return res.json({
          username: req.session.user,
          role: req.session.role,
          wallet: req.session.wallet || '0',
          id: req.session.userId || ''
        });
      }

      const finder = findUserById || (sheetsV2 && sheetsV2.findUserById);
      let found;
      try { found = await (finder ? finder(uid) : null); } catch (errFind) {
        log.error('/api/me: findUserById error', errFind && (errFind.message || errFind));
        return res.json({
          username: req.session.user,
          role: req.session.role,
          wallet: req.session.wallet || '0',
          id: req.session.userId
        });
      }

      if (!found || !found.user) {
        log.warn(`/api/me: userId ${uid} tidak ditemukan di Sheets. Memaksa logout di client.`);
        return res.status(401).json({ error: 'unauthenticated', message: 'Pengguna tidak ditemukan.' });
      }

      try { req.session.wallet = String(found.user.wallet || '0'); } catch (e) { /* ignore */ }

      return res.json({
        username: found.user.username || req.session.user,
        role: found.user.role || req.session.role,
        wallet: found.user.wallet || '0',
        id: found.user.id || req.session.userId
      });
    } catch (err) {
      log.error('/api/me error', err && (err.message || err));
      return res.status(500).json({ error: 'server', message: 'Gagal mendapatkan data user.' });
    }
  });

  // ---------- USER PAGES (protected) ----------
  const USER_PAGES = [
    'user','suntik-sosmed','order-suntik-sosmed','riwayat-suntik-sosmed','panduan-suntik-sosmed',
    'order-nokos','otp-nokos','riwayat-nokos','panduan-nokos',
    'deposit','riwayat-deposit'
  ];
  const protectedDir = PROTECTED_DIR || path.join(process.cwd(), 'protected');
  USER_PAGES.forEach(p => {
    app.get('/' + p, requireAuth, (req, res) => {
      const file = path.join(protectedDir, p + '.html');
      if (fs && fs.existsSync && fs.existsSync(file)) return res.sendFile(file);
      return res.status(404).send(`<h1>404</h1><p>Halaman ${p} belum tersedia. Buat file protected/${p}.html</p>`);
    });
  });

  // ---------- adaotp key read/write (admin) ----------
  if (typeof writeAdaOtpKey === 'function') {
    app.post('/admin/ada-key', requireAdmin, (req, res) => {
      try {
        const key = (req.body && req.body.key) ? String(req.body.key).trim() : '';
        if (!key) return res.status(400).json({ ok:false, message:'key wajib.' });
        writeAdaOtpKey(key);
        return res.json({ ok:true, message:'API key tersimpan.' });
      } catch (err) {
        log.error('admin/ada-key error', err && err.message);
        return res.status(500).json({ ok:false, message:'Internal server error' });
      }
    });
  }
  if (typeof readAdaOtpKey === 'function') {
    app.get('/admin/ada-key', requireAdmin, (req, res) => {
      try {
        const key = readAdaOtpKey();
        return res.json({ ok:true, key });
      } catch (err) {
        log.error('admin/ada-key get error', err && err.message);
        return res.status(500).json({ ok:false, message:'Internal server error' });
      }
    });
  }

  // ---------- OTP orders endpoints ----------
  app.get('/api/otp-orders', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });

      const list = await (getActiveOtpOrders ? getActiveOtpOrders() : (sheetsV2 && sheetsV2.getActiveOtpOrders ? sheetsV2.getActiveOtpOrders() : []));
      const out = (Array.isArray(list) ? list : []).map(it => {
        const ownerId = (it && it.ownerId && String(it.ownerId)) || (it && it.rawRow && String(it.rawRow[0] || '')) || '';
        const ownerUsername = (it && it.ownerUsername && String(it.ownerUsername)) || (it && it.rawRow && String(it.rawRow[1] || '')) || '';
        const otp = (it && it.otp && String(it.otp)) || (it && it.rawRow && String(it.rawRow[9] || '')) || '';
        return {
          rowNumber: it.rowNumber,
          ownerId,
          ownerUsername,
          orderid: it.orderid,
          nomor: it.nomor,
          nama_layanan: it.nama_layanan,
          status: it.status || '',
          country: it.country || '',
          otp
        };
      });

      return res.json({ ok: true, data: out });
    } catch (err) {
      log.error('/api/otp-orders error', err && err.message);
      return res.status(500).json({ ok: false, error: 'server', message: err && err.message });
    }
  });

  app.post('/api/otp-orders/:rowNumber/mark-ready', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      const rowNumber = Number(req.params.rowNumber);
      if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok: false, error: 'invalid_row' });
      const status = (req.body && req.body.status) ? String(req.body.status) : 'Siap';
      if (!updateOrderStatusByRow) throw new Error('updateOrderStatusByRow not available');
      await updateOrderStatusByRow(rowNumber, status);
      return res.json({ ok: true, rowNumber, status });
    } catch (err) {
      log.error('mark-ready error', err && err.message);
      return res.status(500).json({ ok: false, error: 'server', message: err && err.message });
    }
  });

  app.get('/api/otp-orders/:rowNumber', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      const rowNumber = Number(req.params.rowNumber);
      if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok: false, error: 'invalid_row' });
      if (!getOrderByRowNumber) throw new Error('getOrderByRowNumber not available');
      const data = await getOrderByRowNumber(rowNumber);
      if (!data) return res.status(404).json({ ok: false, error: 'not_found' });
      return res.json({ ok: true, data });
    } catch (err) {
      log.error('get order by row error', err && err.message);
      return res.status(500).json({ ok: true, data: err && err.message });
    }
  });

  // set timestamp on order (kolom K)
  app.post('/api/otp-orders/:rowNumber/set-ts', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable' });
      const rowNumber = Number(req.params.rowNumber);
      if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok:false, error:'invalid_row' });
      const ts = (req.body && req.body.ts) ? String(req.body.ts).trim() : '';
      if (!ts) return res.status(400).json({ ok:false, error:'invalid_ts', message:'ts wajib dalam body.' });

      // optional simple pattern check
      if (!/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(ts)) {
        log.warn('set-ts: incoming ts tidak match pattern YYYY-MM-DD HH:MM:SS:', ts);
      }

      if (!setOrderTimestampByRow) throw new Error('setOrderTimestampByRow not available');
      await setOrderTimestampByRow(rowNumber, ts);
      return res.json({ ok:true, rowNumber, ts });
    } catch (err) {
      log.error('set-ts error', err && (err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message });
    }
  });

  // cancel order with ADA + refund to Sheet3 kol E (TREAT ADA FAIL AS SUCCESS)
  app.post('/api/otp-orders/:rowNumber/cancel', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });

      const rowNumber = Number(req.params.rowNumber);
      if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok:false, error:'invalid_row' });

      if (!getOrderByRowNumber) throw new Error('getOrderByRowNumber not available');
      const order = await getOrderByRowNumber(rowNumber);
      if (!order) return res.status(404).json({ ok:false, error:'not_found', message:'Order tidak ditemukan.' });

      const externalOrderId = String(order.orderid || '').trim();
      if (!externalOrderId) {
        return res.status(400).json({ ok:false, error:'missing_orderid', message:'Order ID tidak ditemukan di spreadsheet (kolom C).' });
      }

      const raw = order.rawRow || [];

      // 1) ensure owner
      const ownerCandidates = [ raw[0], raw[1], raw[4], raw[5] ].filter(Boolean).map(v => String(v).trim());
      const sessionUserId = String(req.session.userId || '').trim();
      const sessionUsername = String(req.session.user || '').trim();

      const isOwner = ownerCandidates.some(c => (c && (c === sessionUserId || c === sessionUsername)));
      if (!isOwner) {
        return res.status(403).json({ ok:false, error:'forbidden', message:'Anda bukan pemilik order ini.' });
      }

      // 2) ensure at least 1 minute since creation (best-effort parsing)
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
        // proceed but note later
      }

      // 3) try call ADA API (best-effort). Do NOT fail overall flow if ADA fails.
      let adaJson = null;
      let adaRespStatus = null;
      let adaSuccess = false;
      let adaErrorNote = null;

      try {
        const adaKey = (typeof readAdaOtpKey === 'function') ? readAdaOtpKey() : '';
        if (!adaKey) {
          adaErrorNote = 'missing_ada_key';
        } else if (!fetchFunc) {
          adaErrorNote = 'no_fetch';
        } else {
          const adaBaseClean = (ADA_BASE || 'https://adaotp.com/api/v1').replace(/\/$/, '');
          const adaUrl = `${adaBaseClean}/orders/${encodeURIComponent(externalOrderId)}?apikey=${encodeURIComponent(adaKey)}`;
          try {
            const adaResp = await fetchFunc(adaUrl, { method: 'DELETE', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).catch(e => ({ ok:false, error: String(e) }));
            try { adaJson = (adaResp && typeof adaResp.json === 'function') ? await adaResp.json().catch(()=>null) : adaResp; } catch (ejson) { adaJson = null; }
            adaRespStatus = adaResp && adaResp.status ? adaResp.status : null;
            adaSuccess = (adaResp && adaResp.ok) && (adaJson && (adaJson.success === true || (adaJson.data && String(adaJson.data.status || '').toLowerCase().includes('cancel'))));
            if (!adaSuccess) { adaErrorNote = adaErrorNote || 'ada_response_not_successful'; }
          } catch (e) {
            adaErrorNote = String(e && (e.message || e));
          }
        }
      } catch (outerAdaErr) {
        adaErrorNote = String(outerAdaErr && (outerAdaErr.message || outerAdaErr));
      }

      // 4) update spreadsheet status -> 'canceled'
      if (!updateOrderStatusByRow) throw new Error('updateOrderStatusByRow not available');
      try {
        await updateOrderStatusByRow(rowNumber, 'canceled');
      } catch (eUpdateStatus) {
        log.error('Failed to update order status in sheet:', eUpdateStatus && (eUpdateStatus.message || eUpdateStatus));
        return res.status(500).json({ ok:false, error:'update_sheet_failed', message:'Gagal menulis status ke spreadsheet.', detail: eUpdateStatus && (eUpdateStatus.message || String(eUpdateStatus)) });
      }

      // helper: format Jakarta timestamp
      function formatJakartaTs(d) {
        const utc = d.getTime() + (d.getTimezoneOffset() * 60000);
        const j = new Date(utc + (7 * 60 * 60000));
        const pad = n => String(n).padStart(2,'0');
        return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
      }
      const nowTs = formatJakartaTs(new Date());
      if (!setOrderTimestampByRow) log.warn('setOrderTimestampByRow missing; skipping timestamp update');
      else {
        try {
          await setOrderTimestampByRow(rowNumber, nowTs);
        } catch (eTs) {
          log.warn('Failed to set order timestamp in sheet:', eTs && (eTs.message || eTs));
        }
      }

      // 5) refund attempt: parse price from column G (index 6) and add to Sheet3 kol E via updateUserById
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
        let userFound = null;
        if (sessionUserId) {
          try { userFound = await (findUserById ? findUserById(sessionUserId) : (sheetsV2 && sheetsV2.findUserById ? sheetsV2.findUserById(sessionUserId) : null)); } catch (e) { userFound = null; }
        }
        if (!userFound && sessionUsername) {
          try { userFound = await (findUserByUsername ? findUserByUsername(sessionUsername) : (sheetsV2 && sheetsV2.findUserByUsername ? sheetsV2.findUserByUsername(sessionUsername) : null)); } catch (e) { userFound = null; }
        }

        if (!userFound || !userFound.user) {
          refundError = 'user_not_found_in_sheet';
          refundDone = false;
        } else {
          const currentWalletRaw = (userFound.user.wallet || '0');
          const currentWalletNum = parseAmount(currentWalletRaw);
          const newWalletNum = currentWalletNum + refundAmount;
          if (!updateUserById) {
            refundError = 'updateUserById_not_available';
            refundDone = false;
          } else {
            try {
              await updateUserById(userFound.user.id, { wallet: String(newWalletNum) });
              try { req.session.wallet = String(newWalletNum); } catch (e) { /* ignore */ }
              refundDone = true;
            } catch (e) {
              refundError = e && (e.message || String(e));
              refundDone = false;
            }
          }
        }
      } else {
        // nothing to refund -> mark as success but note
        refundDone = true;
      }

      // 6) fetch fresh /api/me-like data
      let me = {
        username: req.session.user || '',
        role: req.session.role || '',
        wallet: req.session.wallet || '0',
        id: req.session.userId || ''
      };

      if (checkSheetsReady() && req.session && req.session.userId) {
        try {
          const finder2 = findUserById || (sheetsV2 && sheetsV2.findUserById);
          const fresh = await (finder2 ? finder2(String(req.session.userId || '')) : null);
          if (fresh && fresh.user) {
            me = {
              username: fresh.user.username || me.username,
              role: fresh.user.role || me.role,
              wallet: String(fresh.user.wallet || me.wallet),
              id: fresh.user.id || me.id
            };
            try { req.session.wallet = String(fresh.user.wallet || me.wallet); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
      }

      // 7) return success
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
      log.error('cancel order error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // ---------- Medanpedia services endpoints ----------
  // DELETE saved service by id
  app.delete('/api/medanpedia/services/:id', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });

      const id = (req.params && req.params.id) ? String(req.params.id).trim() : '';
      if (!id) return res.status(400).json({ ok:false, error:'invalid_id', message:'ID layanan wajib.' });

      const found = await (findMedanpediaServiceRowById ? findMedanpediaServiceRowById(id) : null);
      if (!found) {
        return res.json({ ok: true, deleted: 0, message: 'Service tidak ditemukan (mungkin sudah terhapus).' });
      }

      const addedBy = String((found.rowValues && found.rowValues[7]) || '').trim(); // kolom H
      const sessionUser = String(req.session && (req.session.user || req.session.username) || '').trim();
      const sessionUserId = String(req.session && req.session.userId || '').trim();
      const isAdmin = (req.session && req.session.role === 'admin');

      if (!isAdmin) {
        if (addedBy) {
          if (!(addedBy === sessionUser || addedBy === sessionUserId)) {
            return res.status(403).json({ ok:false, error:'forbidden', message:'Anda bukan pemilik layanan ini.' });
          }
        } else {
          return res.status(403).json({ ok:false, error:'forbidden', message:'Hanya admin atau pemilik yang boleh menghapus layanan.' });
        }
      }

      const delRes = await (deleteMedanpediaServiceById ? deleteMedanpediaServiceById(id) : null);
      return res.json({ ok:true, deleted: delRes && delRes.deletedCount ? delRes.deletedCount : 1, rowNumber: delRes && delRes.rowNumber ? delRes.rowNumber : undefined });
    } catch (err) {
      log.error('/api/medanpedia/services/:id DELETE error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // Medanpedia credentials read/write (admin)
  app.post('/admin/medanpedia-key', requireAdmin, (req, res) => {
    try {
      const api_id = (req.body && (req.body.api_id !== undefined)) ? String(req.body.api_id).trim() : '';
      const api_key = (req.body && (req.body.api_key !== undefined)) ? String(req.body.api_key).trim() : '';
      const profit_default = (req.body && (req.body.profit_default !== undefined)) ? String(req.body.profit_default).trim() : '';

      if (!writeMedanpediaCreds) return res.status(500).json({ ok:false, message:'writeMedanpediaCreds not available on server.' });
      writeMedanpediaCreds(api_id, api_key, profit_default);
      const msg = (!api_id && !api_key && !profit_default) ? 'Medanpedia credentials dan profit_default dihapus.' : 'Medanpedia credentials tersimpan.';
      return res.json({ ok: true, message: msg });
    } catch (err) {
      log.error('/admin/medanpedia-key error', err && err.message);
      return res.status(500).json({ ok: false, message: 'Internal server error' });
    }
  });

  app.get('/admin/medanpedia-key', requireAdmin, (req, res) => {
    try {
      if (!readMedanpediaCreds) return res.status(500).json({ ok:false, message:'readMedanpediaCreds not available on server.' });
      const creds = readMedanpediaCreds();
      const masked = creds.api_key ? (creds.api_key.length > 6 ? ('***' + creds.api_key.slice(-4)) : '***') : '';
      return res.json({ ok: true, api_id: creds.api_id || '', api_key_masked: masked, profit_default: creds.profit_default || '' });
    } catch (err) {
      log.error('/admin/medanpedia-key get error', err && err.message);
      return res.status(500).json({ ok: false, message: 'Internal server error' });
    }
  });

  // profit_default endpoints
  app.post('/admin/medanpedia-profit', requireAdmin, (req, res) => {
    try {
      const profit_default = (req.body && (req.body.profit_default !== undefined)) ? String(req.body.profit_default).trim() : '';
      if (!readMedanpediaCreds || !writeMedanpediaCreds) return res.status(500).json({ ok:false, message:'Medanpedia creds handlers missing' });
      const creds = readMedanpediaCreds();
      writeMedanpediaCreds(creds.api_id || '', creds.api_key || '', profit_default);
      return res.json({ ok: true, message: 'profit_default tersimpan.', profit_default });
    } catch (err) {
      log.error('/admin/medanpedia-profit error', err && err.message);
      return res.status(500).json({ ok: false, message: 'Internal server error' });
    }
  });

  app.get('/admin/medanpedia-profit', requireAdmin, (req, res) => {
    try {
      if (!readMedanpediaCreds) return res.status(500).json({ ok:false, message:'readMedanpediaCreds not available' });
      const creds = readMedanpediaCreds();
      return res.json({ ok: true, profit_default: creds.profit_default || '' });
    } catch (err) {
      log.error('/admin/medanpedia-profit get error', err && err.message);
      return res.status(500).json({ ok: false, message: 'Internal server error' });
    }
  });

  // Proxy endpoint to fetch services from Medanpedia (admin only)
  app.post('/api/medanpedia/services', requireAdmin, async (req, res) => {
    try {
      if (!readMedanpediaCreds) return res.status(500).json({ status:false, msg:'readMedanpediaCreds not available' });
      const creds = readMedanpediaCreds();
      const api_id = creds.api_id;
      const api_key = creds.api_key;
      if (!api_id || !api_key) {
        return res.status(400).json({ status: false, msg: 'Medanpedia credentials belum disimpan di server.' });
      }

      const service_fav = (req.body && (req.body.service_fav === 1 || req.body.service_fav === '1' || req.body.service_fav === true)) ? 1 : 0;

      if (!fetchFunc) {
        return res.status(500).json({ status: false, msg: 'Server tidak memiliki fetch() tersedia.' });
      }

      const targetUrl = 'https://api.medanpedia.co.id/services';
      const params = new URLSearchParams();
      params.append('api_id', String(api_id));
      params.append('api_key', String(api_key));
      if (service_fav) params.append('service_fav', String(1));

      log.log(`[medanpedia proxy] POST ${targetUrl} api_id=${api_id} api_key=${maskKey(api_key)} service_fav=${service_fav}`);

      const resp = await fetchFunc(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString()
      });

      const contentType = (resp.headers && resp.headers.get) ? (resp.headers.get('content-type') || '') : '';
      let body = null;
      try {
        if (contentType.includes('application/json')) {
          body = await resp.json();
        } else {
          const text = await resp.text();
          try { body = JSON.parse(text); } catch (e) { body = text; }
        }
      } catch (e) {
        log.error('[medanpedia proxy] parse error', e && e.message);
        return res.status(502).json({ status: false, msg: 'Respon Medanpedia tidak dapat diparse.' });
      }

      return res.status(200).json(body);
    } catch (err) {
      log.error('/api/medanpedia/services proxy error', err && (err.stack || err.message));
      return res.status(500).json({ status: false, msg: 'Gagal menghubungi Medanpedia: ' + (err && err.message ? err.message : String(err)) });
    }
  });

  // Save favorite Medanpedia service -> append to sheet (writes a..k then attempts to set L/type)
  app.post('/api/medanpedia/services/favorite', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });

      const svc = (req.body && req.body.service) ? req.body.service : null;
      if (!svc || (!svc.id && !svc.service && !svc.service_id)) return res.status(400).json({ ok:false, error:'invalid_payload', message:'Body harus berisi service dengan field id.' });

      const id = String(svc.id || svc.service || svc.service_id || '').trim();
      const name = String(svc.name || svc.title || svc.service_name || '').trim();
      const price = (typeof svc.price !== 'undefined' && svc.price !== null) ? String(svc.price) : '';
      const category = String(svc.category || svc.kategori || '').trim();
      const min = String(svc.min || svc.min_order || svc.minimum || '');
      const max = String(svc.max || svc.max_order || svc.maximum || '');
      const rawJson = JSON.stringify(svc);

      let typeVal = '';
      if (svc.type) typeVal = String(svc.type).trim();
      else {
        try {
          const p = JSON.parse(rawJson || '{}');
          if (p && p.type) typeVal = String(p.type).trim();
        } catch (e) { /* ignore */ }
      }
      if (!typeVal) typeVal = 'default';

      let profitRaw = (svc.profitRaw !== undefined && svc.profitRaw !== null) ? String(svc.profitRaw).trim() : '';
      if (!profitRaw) {
        try {
          const creds = readMedanpediaCreds ? readMedanpediaCreds() : null;
          if (creds && creds.profit_default) profitRaw = String(creds.profit_default).trim();
        } catch (e) { /* ignore */ }
      }

      function nowJakarta() {
        const utc = Date.now() + (new Date().getTimezoneOffset() * 60000);
        const j = new Date(utc + (7 * 60 * 60000));
        const pad = n => String(n).padStart(2,'0');
        return `${j.getFullYear()}-${pad(j.getMonth()+1)}-${pad(j.getDate())} ${pad(j.getHours())}:${pad(j.getMinutes())}:${pad(j.getSeconds())}`;
      }
      const added_at = nowJakarta();
      const added_by = String(req.session.user || req.session.username || '');

      if (!appendMedanpediaService) throw new Error('appendMedanpediaService not provided');
      const result = await appendMedanpediaService({
        id, name, price, category, min, max, rawJson, added_by, added_at, profitRaw
      });

      // attempt to write type into kolom L (index 11) with fallback strategies
      try {
        if (result && result.rowNumber) {
          const rowNumber = Number(result.rowNumber);
          let foundRow = null;
          try { foundRow = await (findMedanpediaServiceRowById ? findMedanpediaServiceRowById(id) : null); } catch (e) { foundRow = null; }
          let rowValues = [];
          if (foundRow && Array.isArray(foundRow.rowValues)) {
            rowValues = foundRow.rowValues.slice(0);
          } else {
            rowValues = new Array(12).fill('');
            rowValues[0] = id;
            rowValues[1] = name;
            rowValues[2] = price;
            rowValues[3] = category;
            rowValues[4] = min;
            rowValues[5] = max;
            rowValues[6] = rawJson;
            rowValues[7] = added_by;
            rowValues[8] = added_at;
            rowValues[9] = profitRaw || '';
          }
          while (rowValues.length < 12) rowValues.push('');
          rowValues[11] = typeVal; // kol L = index 11

          const aToK = rowValues.slice(0, 11);
          if (!updateMedanpediaRowByRowNumber) throw new Error('updateMedanpediaRowByRowNumber missing');
          await updateMedanpediaRowByRowNumber(rowNumber, aToK);

          // try direct Google Sheets write for kolom L if credentials available (best-effort)
          try {
            if (sheetsV2 && typeof sheetsV2.getServiceAccountEmail === 'function') {
              const { GoogleAuth } = require('google-auth-library');
              const auth = new GoogleAuth({ keyFilename: CREDENTIALS_PATH, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
              const client = await auth.getClient();
              const gs = google.sheets({ version: 'v4', auth: client });
              const rangeL = `${(process.env.MEDANPEDIA_SERVICES_SHEET || 'Suntik1')}!L${rowNumber}:L${rowNumber}`;
              await gs.spreadsheets.values.update({
                spreadsheetId: SPREADSHEET_ID,
                range: rangeL,
                valueInputOption: 'RAW',
                requestBody: { values: [ [ String(typeVal) ] ] }
              });
            }
          } catch (innerWriteErr) {
            log.warn('Could not write kolom L via direct API (non-fatal):', innerWriteErr && (innerWriteErr.message || innerWriteErr));
          }
        }
      } catch (errType) {
        log.warn('/api/medanpedia/services/favorite: failed to write type to kolom L for row', result && result.rowNumber, errType && (errType.message || errType));
      }

      return res.json({ ok: true, message: 'Service tersimpan.', rowNumber: result.rowNumber || null });
    } catch (err) {
      log.error('/api/medanpedia/services/favorite error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // GET saved Medanpedia services (tries several sheetsV2 read methods)
  app.get('/api/medanpedia/services/saved', requireAuth, async (req, res) => {
    try {
      if (!sheetsV2 || !sheetsV2.checkSheetsReady || !sheetsV2.checkSheetsReady()) {
        return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });
      }

      async function loadRowsFromSheet(sheetName) {
        const tryCalls = [
          async () => typeof sheetsV2.getRowsForSheet === 'function' ? await sheetsV2.getRowsForSheet(sheetName) : null,
          async () => typeof sheetsV2.getSheetRows === 'function' ? await sheetsV2.getSheetRows(sheetName) : null,
          async () => typeof sheetsV2.readSheet === 'function' ? await sheetsV2.readSheet(sheetName) : null,
          async () => typeof sheetsV2.getAllRows === 'function' ? await sheetsV2.getAllRows(sheetName) : null,
          async () => typeof sheetsV2.fetchSheet === 'function' ? await sheetsV2.fetchSheet(sheetName) : null,
        ];

        for (const fn of tryCalls) {
          try {
            const r = await fn();
            if (r) return r;
          } catch (e) { /* ignore */ }
        }

        if (typeof getAllMedanpediaServices === 'function') {
          const all = await getAllMedanpediaServices();
          if (Array.isArray(all)) {
            const filtered = all.filter(rr => {
              if (!rr) return false;
              if (rr._sheetName && String(rr._sheetName).toLowerCase() === sheetName.toLowerCase()) return true;
              if (rr.sheetName && String(rr.sheetName).toLowerCase() === sheetName.toLowerCase()) return true;
              return false;
            });
            if (filtered.length) return filtered;
          }
          return all;
        }

        throw new Error('Tidak dapat membaca sheet: tidak ditemukan API yang sesuai pada sheetsV2 dan tidak ada fallback.');
      }

      const sheetName = 'suntik 1';
      const rows = await loadRowsFromSheet(sheetName);

      function parseAmountToNumber(v) {
        if (v === undefined || v === null) return 0;
        const s = String(v).trim();
        if (s === '') return 0;
        const cleaned = s.replace(/[^0-9\.\-]/g, '');
        const n = Number(cleaned);
        return (isNaN(n) ? 0 : n);
      }

      const mapped = (Array.isArray(rows) ? rows : []).map((r, i) => {
        let colKraw = '';

        if (r && Array.isArray(r.rowValues) && r.rowValues.length > 10) {
          const v = r.rowValues[10];
          if (v !== undefined && v !== null && String(v).trim() !== '') colKraw = String(v);
        }

        const fallbacks = ['colK','k','K','priceK','price_k','kolomK','kolom_k','columnK','column_k','price_profit','harga','price'];
        for (const key of fallbacks) {
          if (!colKraw && r && Object.prototype.hasOwnProperty.call(r, key) && r[key] !== undefined && r[key] !== null && String(r[key]).trim() !== '') {
            colKraw = String(r[key]);
            break;
          }
        }

        if (!colKraw && r && typeof r.rawJson === 'string' && r.rawJson.trim()) {
          try {
            const parsed = JSON.parse(r.rawJson);
            const tryKeys = ['kolom_k','kolomK','k','K','price_k','priceK','price','profit','profit_raw','profitRaw','harga'];
            for (const k of tryKeys) {
              if (parsed && parsed[k] !== undefined && parsed[k] !== null && String(parsed[k]).trim() !== '') {
                colKraw = String(parsed[k]);
                break;
              }
            }
          } catch (e) { /* ignore */ }
        }

        if (!colKraw && r && Array.isArray(r.rowValues)) {
          const preferIdx = [10, 9, 11, 8, 12];
          for (const idx of preferIdx) {
            if (r.rowValues.length > idx) {
              const vv = r.rowValues[idx];
              if (vv !== undefined && vv !== null && String(vv).trim() !== '') {
                colKraw = String(vv);
                break;
              }
            }
          }
        }

        const kolomK_num = parseAmountToNumber(colKraw);

        return Object.assign({}, r, {
          kolomK_raw: (colKraw === undefined || colKraw === null) ? '' : String(colKraw),
          kolomK: kolomK_num,
          price_profit: kolomK_num
        });
      });

      return res.json({ ok:true, data: mapped });
    } catch (err) {
      log.error('/api/medanpedia/services/saved error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });

  // Update Medanpedia service (name/profit) - admin only
  app.post('/api/medanpedia/services/:rowNumber/update', requireAdmin, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable' });

      const rowNumber = Number(req.params.rowNumber);
      if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok:false, error:'invalid_row' });

      const { name, profit } = req.body || {};

      if (!getAllMedanpediaServices) throw new Error('getAllMedanpediaServices not available');
      const rows = await getAllMedanpediaServices();
      const existing = rows.find(x => Number(x.rowNumber) === Number(rowNumber));
      if (!existing) return res.status(404).json({ ok:false, error:'not_found' });

      const newRow = new Array(11).fill('');
      newRow[0] = existing.id || '';
      newRow[1] = existing.name || '';
      newRow[2] = (typeof existing.price !== 'undefined' && existing.price !== null) ? String(existing.price) : '';
      newRow[3] = existing.category || '';
      newRow[4] = existing.min || '';
      newRow[5] = existing.max || '';
      newRow[6] = existing.rawJson || '';
      newRow[7] = existing.added_by || '';
      newRow[8] = existing.added_at || '';
      newRow[9] = existing.profitRaw || '';
      newRow[10] = existing.total || '';

      if (typeof name !== 'undefined') newRow[1] = String(name || '');
      if (typeof profit !== 'undefined') newRow[9] = String(profit || '');

      if (!updateMedanpediaRowByRowNumber) throw new Error('updateMedanpediaRowByRowNumber not available');
      await updateMedanpediaRowByRowNumber(rowNumber, newRow);
      return res.json({ ok:true, rowNumber, message:'Medanpedia service updated.' });
    } catch (err) {
      log.error('/api/medanpedia/services/:rowNumber/update error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
    }
  });
// PUT /api/medanpedia/service/:rowNumber/description
app.put('/api/medanpedia/service/:rowNumber/description', requireAdmin, async (req, res) => {
  try {
    if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });

    const rowNumber = Number(req.params.rowNumber);
    if (!rowNumber || rowNumber < 2) return res.status(400).json({ ok:false, error:'invalid_row' });

    const descRaw = (req.body && typeof req.body.description !== 'undefined') ? req.body.description : null;
    if (descRaw === null) return res.status(400).json({ ok:false, error:'missing_description', message:'Field description wajib ada di body.' });

    let description = String(descRaw || '').trim();

    // Limit length to avoid huge cells
    const MAX_LEN = 5000;
    if (description.length > MAX_LEN) description = description.slice(0, MAX_LEN);

    // Sheet name (cleaner fallback)
    const sheetName = (typeof process.env.MEDANPEDIA_SERVICES_SHEET === 'string' && process.env.MEDANPEDIA_SERVICES_SHEET.trim() !== '')
      ? process.env.MEDANPEDIA_SERVICES_SHEET.trim()
      : 'Suntik1';

    const targetSheet = sheetName;
    const targetRange = `${targetSheet}!G${rowNumber}:G${rowNumber}`; // kolom G

    if (CREDENTIALS_PATH && SPREADSHEET_ID) {
      try {
        const { GoogleAuth } = require('google-auth-library');
        const auth = new GoogleAuth({ keyFilename: CREDENTIALS_PATH, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
        const client = await auth.getClient();
        const gs = google.sheets({ version: 'v4', auth: client });

        // baca dulu isi cell G{rowNumber}
        const getRes = await gs.spreadsheets.values.get({
          spreadsheetId: SPREADSHEET_ID,
          range: targetRange
        });

        let newCellValue;
        const currentVal = (getRes && getRes.data && Array.isArray(getRes.data.values) && getRes.data.values[0]) ? getRes.data.values[0][0] : '';

        // Try parse as JSON; if success, update description field. If not, create minimal object.
        let parsed = null;
        if (typeof currentVal === 'string' && currentVal.trim().startsWith('{')) {
          try {
            parsed = JSON.parse(currentVal);
          } catch (e) {
            parsed = null;
          }
        }
        if (parsed && typeof parsed === 'object') {
          parsed.description = description;
          newCellValue = JSON.stringify(parsed);
        } else {
          // fallback: create object with description (you may add more defaults if needed)
          const fallbackObj = { description };
          newCellValue = JSON.stringify(fallbackObj);
        }

        // write back to column G
        await gs.spreadsheets.values.update({
          spreadsheetId: SPREADSHEET_ID,
          range: targetRange,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [ [ String(newCellValue) ] ] }
        });

        return res.json({ ok:true, rowNumber, description, writtenTo: targetRange });
      } catch (errSheet) {
        log && log.warn && log.warn('/api/medanpedia/service/:rowNumber/description - direct sheets write failed (will try fallback):', errSheet && (errSheet.message || String(errSheet)));
      }
    }

    // Fallback: helpers (update rowValues index untuk kolom G => index 6)
    if (typeof getAllMedanpediaServices === 'function' && typeof updateMedanpediaRowByRowNumber === 'function') {
      try {
        const all = await getAllMedanpediaServices();
        const existing = Array.isArray(all) ? all.find(r => Number(r.rowNumber) === Number(rowNumber)) : null;
        if (!existing) return res.status(404).json({ ok:false, error:'not_found', message:'Row not found in saved Medanpedia services.' });

        // get existing rowValues (preserve where possible)
        const rowValues = Array.isArray(existing.rowValues) ? existing.rowValues.slice(0) : [];
        // ensure length for index 6
        while (rowValues.length < 7) rowValues.push('');

        // try parse existing cell at index 6
        let current = rowValues[6] || '';
        let parsed = null;
        if (typeof current === 'string' && current.trim().startsWith('{')) {
          try { parsed = JSON.parse(current); } catch (e) { parsed = null; }
        }
        if (parsed && typeof parsed === 'object') {
          parsed.description = description;
          rowValues[6] = JSON.stringify(parsed);
        } else {
          rowValues[6] = JSON.stringify({ description });
        }

        await updateMedanpediaRowByRowNumber(rowNumber, rowValues);
        return res.json({ ok:true, rowNumber, description, writtenTo: 'fallback:updateMedanpediaRowByRowNumber (col G)' });
      } catch (eHelper) {
        log && log.warn && log.warn('/api/medanpedia/service/:rowNumber/description - helper fallback failed:', eHelper && (eHelper.message || String(eHelper)));
      }
    }

    return res.status(500).json({ ok:false, error:'no_write_method', message:'Tidak dapat menulis deskripsi: tidak ada metode penulisan (Google Sheets creds missing dan helper update tidak tersedia).' });
  } catch (err) {
    log && log.error && log.error('/api/medanpedia/service/:rowNumber/description error', err && (err.stack || err.message || err));
    return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
  }
});
  // ---------- orders-all ----------
  app.get('/api/orders-all', requireAuth, async (req, res) => {
    try {
      if (!checkSheetsReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });

      if (!getAllOrdersRaw) throw new Error('getAllOrdersRaw not available');
      const rows = await getAllOrdersRaw(); // returns array of arrays (A2:Z)
      const mapped = (Array.isArray(rows) ? rows : []).map((r, i) => ({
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
      log.error('/api/orders-all error', err && (err.stack || err.message || err));
      return res.status(500).json({ ok: false, error: 'server', message: err && err.message || String(err) });
    }
  });

  // ---------- health & sheets status ----------
  app.get('/health', (req, res) => {
    if (!sheetsV2 || !sheetsV2.checkSheetsReady || !sheetsV2.checkSheetsReady()) return res.status(500).send('SHEETS_NOT_READY');
    return res.status(200).send('OK');
  });

  app.get('/__sheets_status', (req, res) => {
    try {
      return res.json({
        sheets_ready: !!(sheetsV2 && sheetsV2.checkSheetsReady && sheetsV2.checkSheetsReady()),
        service_account_email: (sheetsV2 && typeof sheetsV2.getServiceAccountEmail === 'function') ? sheetsV2.getServiceAccountEmail() : undefined,
        spreadsheet_id: SPREADSHEET_ID,
        layanan_sheet: 'LayananAdaotp'
      });
    } catch (e) {
      return res.json({ sheets_ready: false, error: String(e) });
    }
  });
  // POST /api/medanpedia/order
// Mengirim request order ke https://api.medanpedia.co.id/order
// Mengambil api_id/api_key dari file medanpedia_key.json via readMedanpediaCreds()
// Jika client mengirim rowNumber (saved service), kita coba ambil service id + type dari saved services.
app.post('/api/medanpedia/order', requireAuth, async (req, res) => {
  try {
    if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });

    // read saved Medanpedia creds
    if (typeof readMedanpediaCreds !== 'function') return res.status(500).json({ ok:false, error:'server', message:'readMedanpediaCreds not available' });
    const creds = readMedanpediaCreds() || {};
    const api_id = String(creds.api_id || '').trim();
    const api_key = String(creds.api_key || '').trim();
    if (!api_id || !api_key) return res.status(400).json({ ok:false, error:'missing_creds', message:'Medanpedia credentials belum disimpan di server.' });

    if (!fetchFunc) return res.status(500).json({ ok:false, error:'no_fetch', message:'Server tidak memiliki fetch() tersedia.' });

    // determine service id and optional type
    let service = (req.body && (req.body.service || req.body.service_id || req.body.serviceId)) ? String(req.body.service || req.body.service_id || req.body.serviceId).trim() : '';
    let type = (req.body && req.body.type) ? String(req.body.type).trim() : '';

    // Jika rowNumber diberikan, coba cari di saved services untuk mengambil service id dan type (kol L)
    if (!service && req.body && req.body.rowNumber && typeof getAllMedanpediaServices === 'function') {
      try {
        const all = await getAllMedanpediaServices();
        if (Array.isArray(all)) {
          const found = all.find(r => Number(r.rowNumber) === Number(req.body.rowNumber));
          if (found) {
            service = String(found.id || found.service || (found.rowValues && found.rowValues[0] ) || '').trim();
            // type bisa ada di property 'type' atau rowValues[11]
            type = type || (found.type || (found.rowValues && found.rowValues[11]) || '');
          }
        }
      } catch (e) {
        // non-fatal — lanjutkan dengan service jika ada
        log && log.warn && log.warn('getAllMedanpediaServices lookup failed (non-fatal):', e && (e.message || e));
      }
    }

    if (!service) return res.status(400).json({ ok:false, error:'missing_service', message:'Field service (ID layanan) atau rowNumber wajib.' });

    const targetUrl = 'https://api.medanpedia.co.id/order';

    // Build params: selalu kirim api_id, api_key, service.
    const params = new URLSearchParams();
    params.append('api_id', api_id);
    params.append('api_key', api_key);
    params.append('service', String(service));

    // Common fields - append jika ada
    const allowedFields = [
      'target', 'quantity', 'comments', 'usernames', 'hashtag', 'username', 'media',
      'answer_number', 'comments', 'username' // duplicates ok
    ];

    for (const f of allowedFields) {
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, f) && req.body[f] !== undefined && req.body[f] !== null) {
        let val = req.body[f];

        // normalize arrays -> newline separated; clients may pass array or string
        if (Array.isArray(val)) {
          val = val.join('\r\n');
        } else if (typeof val === 'object') {
          // safest stringify for unexpected object
          val = JSON.stringify(val);
        } else {
          val = String(val);
        }

        // For answer_number / quantity ensure stringified numeric
        params.append(f, val);
      }
    }

    // Logging (mask key)
    try { log && log.log && log.log(`[medanpedia order] POST ${targetUrl} api_id=${api_id} api_key=${maskKey(api_key)} service=${service} type=${type || 'unknown'}`); } catch (e) { /* ignore */ }

    // Make request
    const resp = await fetchFunc(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    // Try parse JSON, fallback to text
    let body = null;
    const contentType = (resp && resp.headers && typeof resp.headers.get === 'function') ? (resp.headers.get('content-type') || '') : '';
    try {
      if (contentType.includes('application/json')) {
        body = await resp.json().catch(()=>null);
      } else {
        const text = await resp.text().catch(()=>null);
        try { body = text ? JSON.parse(text) : text; } catch (e) { body = text; }
      }
    } catch (e) {
      body = { status:false, msg:'Failed to parse response', detail: String(e) };
    }

    // Return Medanpedia response (preserve status code where reasonable)
    const statusCode = (resp && resp.status && Number(resp.status)) ? Number(resp.status) : 200;
    return res.status(statusCode).json(body || { ok:true, message:'No response body from Medanpedia.' });
  } catch (err) {
    log && log.error && log.error('/api/medanpedia/order error', err && (err.stack || err.message || err));
    return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
  }
});
// POST /api/medanpedia/order-and-log
app.post('/api/medanpedia/order-and-log', requireAuth, async (req, res) => {
  try {
    if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });
    if (!readMedanpediaCreds || !fetchFunc) return res.status(500).json({ ok:false, error:'server', message:'Medanpedia creds or fetch not available' });

    const creds = readMedanpediaCreds() || {};
    const api_id = String(creds.api_id || '').trim();
    const api_key = String(creds.api_key || '').trim();
    if (!api_id || !api_key) return res.status(400).json({ ok:false, error:'missing_creds', message:'Medanpedia credentials belum disimpan di server.' });

    const { service, target, quantity, serviceName, colI, colJ } = req.body || {};
    let totalPriceRaw = (req.body && (req.body.totalPrice !== undefined && req.body.totalPrice !== null)) ? req.body.totalPrice : '';

    if (!service || (!target && !colI)) return res.status(400).json({ ok:false, error:'missing_params', message:'service dan target wajib.' });

    // -------------------------
    // helper: parse price string/number into Number
    function parsePriceToNumber(v) {
      if (v === undefined || v === null) return 0;
      let s = String(v).trim();
      if (s === '') return 0;
      s = s.replace(/Rp|rp|IDR|\s/g, '');
      if (s.indexOf('.') !== -1 && s.indexOf(',') !== -1) {
        s = s.replace(/\./g, '').replace(/,/g, '.');
      } else if (s.indexOf(',') !== -1 && s.indexOf('.') === -1) {
        s = s.replace(/,/g, '.');
      } else {
        s = s.replace(/[^0-9.\-]/g, '');
      }
      const n = Number(s);
      return isNaN(n) ? 0 : n;
    }

    const parsedTotal = parsePriceToNumber(totalPriceRaw);
    const totalRounded = Math.round(parsedTotal); // <-- pembulatan ke integer (83.56 -> 84)

    // -------------------------
    // FIRST: check wallet in sheet 'akun' kol E (search by userId kol A, else username kol B)
    let walletCheck = { found: false, rowNumber: null, walletRaw: null, walletNum: 0, sufficient: false, error: null };
    try {
      if (!CREDENTIALS_PATH || !SPREADSHEET_ID) throw new Error('missing spreadsheet credentials config for wallet check');
      const { GoogleAuth } = require('google-auth-library');
      const auth = new GoogleAuth({ keyFilename: CREDENTIALS_PATH, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
      const client = await auth.getClient();
      const gs = google.sheets({ version: 'v4', auth: client });

      const sheetRange = `AKUN!A:E`;
      const getRes = await gs.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: sheetRange });
      const allRows = (getRes && getRes.data && Array.isArray(getRes.data.values)) ? getRes.data.values : [];

      const userId = String(req.session.userId || '').trim();
      const username = String(req.session.user || '').trim();

      let foundIndex = -1;
      for (let i = 0; i < allRows.length; i++) {
        const row = allRows[i];
        const colA = row[0] ? String(row[0]).trim() : '';
        const colB = row[1] ? String(row[1]).trim() : '';
        if (userId && colA && colA === userId) { foundIndex = i; break; }
        if (!userId && username && colB && colB === username) { foundIndex = i; break; }
        if (username && colB && colB === username) { foundIndex = i; break; }
      }

      if (foundIndex === -1) {
        walletCheck.found = false;
        walletCheck.error = 'user_row_not_found_in_akun_sheet';
      } else {
        walletCheck.found = true;
        const sheetRowNumber = foundIndex + 1; // sheets 1-indexed
        walletCheck.rowNumber = sheetRowNumber;
        const rowValues = allRows[foundIndex];
        const walletRaw = (rowValues[4] !== undefined && rowValues[4] !== null) ? String(rowValues[4]) : '';
        walletCheck.walletRaw = walletRaw;

        // parse wallet value same as parsePrice helper
        const parseWallet = (v) => {
          if (v === undefined || v === null) return 0;
          let s = String(v).trim();
          s = s.replace(/Rp|rp|IDR|\s/g, '');
          if (s.indexOf('.') !== -1 && s.indexOf(',') !== -1) {
            s = s.replace(/\./g, '').replace(/,/g, '.');
          } else if (s.indexOf(',') !== -1 && s.indexOf('.') === -1) {
            s = s.replace(/,/g, '.');
          } else {
            s = s.replace(/[^0-9.\-]/g, '');
          }
          const n = Number(s);
          return isNaN(n) ? 0 : n;
        };
        const walletNum = parseWallet(walletRaw);
        walletCheck.walletNum = walletNum;
        walletCheck.sufficient = (walletNum >= totalRounded);
      }
    } catch (werr) {
      walletCheck.error = (werr && (werr.message || String(werr))) || 'wallet_check_failed';
    }

    // If wallet row not found or insufficient, reject BEFORE ordering
    if (!walletCheck.found) {
      return res.status(400).json({
        ok: false,
        error: 'wallet_not_found',
        message: 'Data akun pengguna tidak ditemukan di sheet "akun". Pemesanan dibatalkan.',
        walletCheck
      });
    }
    if (!walletCheck.sufficient) {
      return res.status(400).json({
        ok: false,
        error: 'insufficient_funds',
        message: 'Saldo tidak cukup untuk melakukan pemesanan.',
        totalNeeded: totalRounded,
        walletAvailable: walletCheck.walletNum,
        walletCheck
      });
    }

    // -------------------------
    // Wallet cukup -> lanjutkan pemesanan ke Medanpedia
    const targetUrl = 'https://api.medanpedia.co.id/order';
    const params = new URLSearchParams();
    params.append('api_id', api_id);
    params.append('api_key', api_key);
    params.append('service', String(service));
    // prefer target from body.colI if provided else req.body.target
    const preferTargetForApi = (colI !== undefined && colI !== null && String(colI).trim() !== '') ? String(colI) : (target !== undefined && target !== null ? String(target) : '');
    if (preferTargetForApi) params.append('target', String(preferTargetForApi));
    if (quantity !== undefined && quantity !== null && String(quantity) !== '') params.append('quantity', String(quantity));

    const allow = ['comments','usernames','media','hashtag','username','answer_number','description'];
    for (const k of allow) {
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, k) && req.body[k] !== undefined && req.body[k] !== null) {
        let v = req.body[k];
        if (Array.isArray(v)) v = v.join('\r\n');
        else if (typeof v === 'object') v = JSON.stringify(v);
        params.append(k, String(v));
      }
    }

    // call Medanpedia
    let resp, medBody = null;
    try {
      resp = await fetchFunc(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString()
      });
      const ct = (resp && resp.headers && typeof resp.headers.get === 'function') ? (resp.headers.get('content-type') || '') : '';
      if (ct.includes('application/json')) medBody = await resp.json().catch(()=>null);
      else {
        const txt = await resp.text().catch(()=>null);
        try { medBody = txt ? JSON.parse(txt) : txt; } catch(e){ medBody = txt; }
      }
    } catch (e) {
      medBody = { status:false, msg:'fetch_failed', detail: String(e) };
    }

    // extract external order id if present
    let externalId = '';
    if (medBody && typeof medBody === 'object') {
      if (medBody.data && medBody.data.id) externalId = String(medBody.data.id);
      else if (medBody.id) externalId = String(medBody.id);
      else if (medBody.data && medBody.data.order_id) externalId = String(medBody.data.order_id);
    }

    // -------------------------
    // NEW: determine Refill status (kolom G) and Timestamp (kolom H)
    async function extractRefillFromText(text) {
      if (!text) return null;
      const s = String(text).trim();
      // common patterns: "Refill: 30 hari", "Refill : 60 Days", "Refill : No", "Refill: (kosong)"
      // try numeric days
      const reDays = /Refill\s*[:\-]?\s*(\d+)\s*(?:hari|days|day)?/i;
      const m = s.match(reDays);
      if (m && m[1]) {
        return `Refill ${parseInt(m[1],10)} hari`;
      }
      // explicit No or kosong or empty after colon
      const reNo = /Refill\s*[:\-]?\s*(no|none|kosong|\(\s*\)|\s*)$/i;
      if (reNo.test(s)) return 'no refill';
      // also check "Refill : No" variants
      const reNo2 = /Refill\s*[:\-]?\s*(no|none|kosong)/i;
      if (reNo2.test(s)) return 'no refill';
      return null;
    }

    async function findRefillStatus() {
      // 1) check common request body fields
      const keysToCheck = ['description','desc','serviceDescription','rawJson','raw','comments','note','notes','keterangan'];
      for (const k of keysToCheck) {
        if (req.body && Object.prototype.hasOwnProperty.call(req.body, k) && req.body[k] !== undefined && req.body[k] !== null) {
          let v = req.body[k];
          if (Array.isArray(v)) v = v.join('\n');
          else if (typeof v === 'object') v = JSON.stringify(v);
          const found = await extractRefillFromText(String(v));
          if (found) return found;
        }
      }

      // 2) fallback: try read Medanpedia services sheet to find service by id and inspect rawJson/description
      try {
        const mpSheet = (typeof MEDANPEDIA_SERVICES_SHEET !== 'undefined') ? MEDANPEDIA_SERVICES_SHEET : (process.env.MEDANPEDIA_SERVICES_SHEET || 'Suntik1');
        if (!CREDENTIALS_PATH || !SPREADSHEET_ID) return null;
        const { GoogleAuth } = require('google-auth-library');
        const authMp = new GoogleAuth({ keyFilename: CREDENTIALS_PATH, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
        const clientMp = await authMp.getClient();
        const gsMp = google.sheets({ version: 'v4', auth: clientMp });
        const rangeMp = `${mpSheet}!A2:L`;
        const respMp = await gsMp.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: rangeMp });
        const rowsMp = (respMp && respMp.data && Array.isArray(respMp.data.values)) ? respMp.data.values : [];
        for (let i = 0; i < rowsMp.length; i++) {
          const r = rowsMp[i];
          const idCell = r[0] !== undefined ? String(r[0]) : '';
          const nameCell = r[1] !== undefined ? String(r[1]) : '';
          if (String(idCell) === String(service) || String(nameCell) === String(service)) {
            const rawJsonCell = r[6] !== undefined ? r[6] : '';
            const maybeDescCandidates = [];
            if (rawJsonCell) {
              try {
                const pj = JSON.parse(String(rawJsonCell));
                if (pj.description) maybeDescCandidates.push(String(pj.description));
                if (pj.desc) maybeDescCandidates.push(String(pj.desc));
                if (pj.keterangan) maybeDescCandidates.push(String(pj.keterangan));
                maybeDescCandidates.push(String(rawJsonCell));
              } catch (e) {
                maybeDescCandidates.push(String(rawJsonCell));
              }
            }
            if (nameCell) maybeDescCandidates.push(String(nameCell));
            for (const cand of maybeDescCandidates) {
              const f = await extractRefillFromText(String(cand));
              if (f) return f;
            }
          }
        }
      } catch (e) {
        // ignore and continue
      }
      return null;
    }

    let refillStatus = await findRefillStatus();
    if (!refillStatus) {
      // default when nothing found: treat as no refill
      refillStatus = 'no refill';
    }

    // timestamp (format lokal id-ID, Asia/Jakarta)
    let refillTimestamp = null;
    try {
      refillTimestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    } catch (e) {
      refillTimestamp = new Date().toISOString();
    }

    // Prepare values for spreadsheet row (rounded price)
    const userId = String(req.session.userId || '');
    const username = String(req.session.user || '');
    const orderIdForSheet = externalId || (medBody && medBody.msg ? (medBody.msg + '') : '');
    const svcName = String(serviceName || service || '');
    const hargaStr = (totalRounded !== undefined && totalRounded !== null && totalRounded !== '') ? String(totalRounded) : '';

    // Determine values for columns I and J:
    // prefer explicit hints (colI/colJ) from client, otherwise derive
    const targetForSheet = (colI !== undefined && colI !== null && String(colI).trim() !== '') ? String(colI).trim() : (preferTargetForApi || (target || ''));
    const qtyForSheet = (colJ !== undefined && colJ !== null && !Number.isNaN(Number(colJ))) ? Number(colJ) : (quantity !== undefined && quantity !== null ? Number(quantity) : '');

    // Append to sheet ORDERSSUNTIK1!A:J (A..J now includes col I and J)
    let appendError = null;
    let appendResult = null;
    try {
      if (!CREDENTIALS_PATH || !SPREADSHEET_ID) throw new Error('missing spreadsheet credentials config');
      const { GoogleAuth } = require('google-auth-library');
      const auth2 = new GoogleAuth({ keyFilename: CREDENTIALS_PATH, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
      const client2 = await auth2.getClient();
      const gs2 = google.sheets({ version: 'v4', auth: client2 });
      const range = `ORDERSSUNTIK1!A:J`;
      const values = [
        [ userId, username, orderIdForSheet, svcName, hargaStr, 'pending', refillStatus, refillTimestamp, targetForSheet, qtyForSheet ]
      ];
      const respAppend = await gs2.spreadsheets.values.append({
        spreadsheetId: SPREADSHEET_ID,
        range,
        valueInputOption: 'USER_ENTERED',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values }
      });
      appendResult = respAppend && respAppend.data ? respAppend.data : null;
    } catch (e) {
      appendError = (e && (e.message || String(e))) || 'append_failed';
      log && log.warn && log.warn('/api/medanpedia/order-and-log: append to ORDERSSUNTIK1 failed', appendError);
    }

    // -------------------------
    // Setelah append: lakukan pengurangan wallet di sheet 'akun' kol E pada row yang sudah kita temukan
    let deduction = { attempted: false, performed: false, amount: totalRounded, error: null, rowFound: walletCheck.rowNumber, prevWallet: walletCheck.walletNum, newWallet: null };
    try {
      deduction.attempted = true;
      const { GoogleAuth } = require('google-auth-library');
      const auth3 = new GoogleAuth({ keyFilename: CREDENTIALS_PATH, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
      const client3 = await auth3.getClient();
      const gs3 = google.sheets({ version: 'v4', auth: client3 });

      const newWalletNum = walletCheck.walletNum - totalRounded;
      const cellRange = `AKUN!E${walletCheck.rowNumber}:E${walletCheck.rowNumber}`;
      try {
        await gs3.spreadsheets.values.update({
          spreadsheetId: SPREADSHEET_ID,
          range: cellRange,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [ [ String(newWalletNum) ] ] }
        });
        deduction.performed = true;
        deduction.newWallet = newWalletNum;
        try { req.session.wallet = String(newWalletNum); } catch (e) { /* ignore */ }
      } catch (uerr) {
        deduction.error = 'failed_to_update_wallet_cell';
      }
    } catch (derr) {
      deduction.error = (derr && (derr.message || String(derr))) || 'wallet_update_failed';
    }

    // Return combined result
    return res.json({
      ok: true,
      message: 'Order processed (wallet checked before ordering).',
      medanpediaResponse: medBody,
      medanpediaStatusCode: resp && resp.status,
      appended: appendError ? false : true,
      appendError: appendError || undefined,
      appendResult,
      totalPrice: { raw: totalPriceRaw, parsed: parsedTotal, rounded: totalRounded },
      walletBefore: walletCheck.walletNum,
      walletDeduction: deduction,
      refill: { status: refillStatus, timestamp: refillTimestamp },
      savedCols: { I: targetForSheet, J: qtyForSheet }
    });
  } catch (err) {
    log && log.error && log.error('/api/medanpedia/order-and-log error', err && (err.stack || err.message || err));
    return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
  }
});

// GET /api/medanpedia/orders (hanya order milik user session) - updated to expose target, jumlah, id_refill (K) & refill_status (L)
app.get('/api/medanpedia/orders', requireAuth, async (req, res) => {
  try {
    if (!checkSheetsReady()) return res.status(500).json({ ok:false, error:'sheets_unavailable', message:'Server belum siap (sheets).' });
    if (!CREDENTIALS_PATH || !SPREADSHEET_ID) return res.status(500).json({ ok:false, error:'server', message:'Spreadsheet config missing.' });

    // pastikan ada info session user
    const sessionUserId = String(req.session.userId || '').trim();
    const sessionUsername = String(req.session.user || '').trim();
    if (!sessionUserId && !sessionUsername) {
      return res.status(400).json({ ok:false, error:'not_authenticated_properly', message:'User session tidak memiliki userId/username.' });
    }

    const { GoogleAuth } = require('google-auth-library');
    const { google } = require('googleapis');
    const auth = new GoogleAuth({ keyFilename: CREDENTIALS_PATH, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
    const client = await auth.getClient();
    const gs = google.sheets({ version: 'v4', auth: client });

    // ambil lebar kolom cukup besar (A..Z) supaya termasuk kolom I/J/K/L
    const range = `ORDERSSUNTIK1!A1:Z`;
    const getRes = await gs.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range });
    const allRows = (getRes && getRes.data && Array.isArray(getRes.data.values)) ? getRes.data.values : [];

    if (!allRows.length) return res.json({ ok:true, count:0, returned:0, columns:[], rows:[] });

    // default keys now include target (I) and jumlah (J)
    const defaultKeys = ['userId','username','orderId','service','price','status','refill','timestamp','target','jumlah'];

    const firstRow = allRows[0].map(c => String(c||'').trim());
    const looksLikeHeader = firstRow.some(cell => /user|username|order|service|harga|price|status|refill|timestamp|target|jumlah|qty|quantity/i.test(cell));

    // helper: normalize header names to canonical keys when possible
    function normalizeHeaderText(h) {
      const hh = String(h || '').trim();
      const low = hh.toLowerCase();
      if (!low) return '';
      if (/(^|\W)(user\s*id|userid|id\s*user|id)$/i.test(low)) return 'userid';
      if (/(^|\W)(username|user_name|user\s*name|nama|user)$/i.test(low)) return 'username';
      if (/(^|\W)(order\s*id|orderid|resi|id\s*pesanan|id)/i.test(low)) return 'orderid';
      if (/(^|\W)(service|layanan|nama\s*layanan)/i.test(low)) return 'service';
      if (/(^|\W)(harga|price|total|amount|cost)/i.test(low)) return 'price';
      if (/(^|\W)(status|stat)(?!.*refill)/i.test(low)) return 'status';
      if (/(^|\W)(refill)(?!.*status)/i.test(low)) return 'refill';
      if (/(^|\W)(timestamp|time|waktu|tanggal)/i.test(low)) return 'timestamp';
      if (/(^|\W)(target|tujuan|link|targetnya)/i.test(low)) return 'target';
      if (/(^|\W)(jumlah|qty|quantity|count|amount_of|jumlahnya)/i.test(low)) return 'jumlah';
      // specific: id refill & refill status (kolom K & L)
      if (/(id[\s_\-]*refill|refill[_\s\-]*id|refillid)/i.test(low)) return 'id_refill';
      if (/(refill[\s_\-]*status|status[_\s\-]*refill|refill_status)/i.test(low)) return 'refill_status';
      // fallback: sanitize to safe token
      return hh.replace(/\s+/g, '_').replace(/[^0-9a-zA-Z_]/g, '').toLowerCase() || '';
    }

    const dataRows = looksLikeHeader ? allRows.slice(1) : allRows;

    // build columns array (canonical keys when possible)
    let columns = [];
    if (looksLikeHeader) {
      columns = firstRow.map((h, idx) => {
        const normalized = normalizeHeaderText(h);
        if (normalized) return normalized;
        // fallback to generic colN
        return `col${idx+1}`;
      });
    } else {
      // no header: build using defaultKeys and fill remaining as colN
      const maxCols = Math.max(...dataRows.map(r => r.length));
      for (let i = 0; i < maxCols; i++) {
        if (i < defaultKeys.length) columns.push(defaultKeys[i]);
        else columns.push(`col${i+1}`);
      }
    }

    // Ensure columns array has at least 12 entries so we can reliably map K/L
    const minColsNeeded = 12; // A..L
    while (columns.length < minColsNeeded) columns.push(`col${columns.length+1}`);

    // ensure target & jumlah columns exist in columns list; if not present and sheet has >=9/10 cols, add names based on positions
    const lowerCols = columns.map(c => String(c).toLowerCase());
    if (!lowerCols.includes('target')) {
      if (columns.length >= 9) columns[8] = columns[8] || 'target';
    }
    if (!lowerCols.includes('jumlah') && !lowerCols.includes('qty') && !lowerCols.includes('quantity')) {
      if (columns.length >= 10) columns[9] = columns[9] || 'jumlah';
    }

    // ensure id_refill (kolom K index 10) and refill_status (kolom L index 11) exist in columns
    // Prefer existing normalized names if present; otherwise set them to positions K and L
    const lc = columns.map(c => String(c).toLowerCase());
    if (!lc.includes('id_refill') && !lc.includes('refill_id') && !lc.includes('refillid')) {
      columns[10] = columns[10] || 'id_refill';
    } else {
      // normalize any equivalent found to 'id_refill'
      for (let i=0;i<columns.length;i++){
        const key = String(columns[i]).toLowerCase();
        if (key === 'refill_id' || key === 'refillid') columns[i] = 'id_refill';
      }
    }
    // refill status
    const lc2 = columns.map(c => String(c).toLowerCase());
    if (!lc2.includes('refill_status') && !lc2.includes('status_refill') && !lc2.includes('refillstatus')) {
      columns[11] = columns[11] || 'refill_status';
    } else {
      for (let i=0;i<columns.length;i++){
        const key = String(columns[i]).toLowerCase();
        if (key === 'status_refill' || key === 'refillstatus') columns[i] = 'refill_status';
      }
    }

    // normalize duplicates / empty column names
    columns = columns.map((c, i) => {
      if (!c || String(c).trim() === '') return `col${i+1}`;
      return String(c).trim();
    });

    // map rows to objects
    const mapped = dataRows.map(r => {
      const obj = {};
      for (let i = 0; i < columns.length; i++) {
        obj[columns[i]] = (r[i] !== undefined && r[i] !== null) ? String(r[i]) : '';
      }
      // include raw array for UI convenience (optional; helps frontend read original column positions)
      obj.__rawRow = Array.isArray(r) ? r.slice() : [];
      return obj;
    });

    // helper: possible keys for userId / username (lowercased normalized)
    const availableKeys = columns.map(k => String(k).toLowerCase());
    const possibleUserIdKeys = ['userid','user_id','user','col1'];
    const possibleUsernameKeys = ['username','user_name','name','nama','col2'];

    const userIdKeys = possibleUserIdKeys.filter(k => availableKeys.includes(k));
    const usernameKeys = possibleUsernameKeys.filter(k => availableKeys.includes(k));

    // If no sensible keys found, try fallback to first two columns
    if (!userIdKeys.length && columns[0]) userIdKeys.push(columns[0]);
    if (!usernameKeys.length && columns[1]) usernameKeys.push(columns[1]);

    // filter rows that belong to session user
    const belongsToSession = (rowObj) => {
      // check userId match (strict)
      for (const k of userIdKeys) {
        const v = String(rowObj[k] || '').trim();
        if (v && sessionUserId && v === sessionUserId) return true;
      }
      // check username match (case-insensitive)
      for (const k of usernameKeys) {
        const v = String(rowObj[k] || '').trim();
        if (v && sessionUsername && v.toLowerCase() === sessionUsername.toLowerCase()) return true;
      }
      return false;
    };

    let results = mapped.filter(belongsToSession);

    // apply q filter (search), status filter, pagination as before
    const q = (req.query.q || '').trim().toLowerCase();
    if (q) {
      results = results.filter(row => {
        return Object.values(row).some(v => String(v || '').toLowerCase().includes(q));
      });
    }

    const statusFilter = (req.query.status || '').trim().toLowerCase();
    if (statusFilter) {
      // find candidate status keys in columns
      const statusCandidates = columns.filter(c => /status|stat/i.test(c));
      if (statusCandidates.length === 0 && columns[5]) statusCandidates.push(columns[5]);
      results = results.filter(row => {
        return statusCandidates.some(k => String(row[k] || '').toLowerCase() === statusFilter);
      });
    }

    const offset = Math.max(0, parseInt(req.query.offset || '0', 10));
    const limit = Math.max(1, Math.min(1000, parseInt(req.query.limit || '100', 10)));
    const sliced = results.slice(offset, offset + limit);

    // final: returned rows already include id_refill (K) and refill_status (L) if present
    return res.json({
      ok: true,
      count: mapped.length,
      ownedCount: results.length,
      returned: sliced.length,
      columns,
      rows: sliced
    });
  } catch (err) {
    log && log.error && log.error('/api/medanpedia/orders error', err && (err.stack || err.message || err));
    return res.status(500).json({ ok:false, error:'server', message: err && err.message || String(err) });
  }
});

  // ---------- error handler helper (note: main app should also have one) ----------
  // (We don't attach a top-level error handler here to avoid interfering with app-level middleware)

  // ---------- active orders poll helper (exported from app.js originally) ----------
  // Not registering the poll here. The original app.js contains polling logic and calls startActiveOrdersPoll directly.
  // If you want to export a poll starter from this module, you can return it from here.

  log.log('endpointroutes: routes registered.');
  // no return value needed; routes are registered on passed `app`
};