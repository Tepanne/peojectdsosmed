// modules/authRoutes.js
module.exports = function registerAuthRoutes(app, { sheetsHelpers }) {
  const path = require('path');
  const fs = require('fs');
  const PUBLIC_DIR = path.join(__dirname, '..', 'public');

  app.get('/login', (req, res) => {
    if (req.session && req.session.user) {
      if (req.session.role === 'admin') return res.redirect('/admin');
      return res.redirect('/user');
    }
    const f = path.join(PUBLIC_DIR, 'login.html');
    if (fs.existsSync(f)) return res.sendFile(f);
    return res.send(`<h1>Login</h1><p>Buat file public/login.html</p>`);
  });

  app.post('/login', async (req, res) => {
    try {
      if (!sheetsHelpers.isReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      const { username, password, next } = req.body;
      if (!username || !password) return res.json({ ok: false, error: 'empty', message: 'Username dan password wajib diisi.' });

      const found = await sheetsHelpers.findUserByUsername(username);
      if (!found) return res.json({ ok: false, error: 'not_found', message: 'Pengguna tidak ditemukan.' });

      // plaintext compare (ubah ke hashing bila perlu)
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
      console.error('Login failed:', err && (err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
    }
  });

  app.post('/register', async (req, res) => {
    try {
      if (!sheetsHelpers.isReady()) return res.status(500).json({ ok: false, error: 'sheets_unavailable', message: 'Server belum siap (sheets).' });
      const { username, password, password2, role } = req.body;
      if (!username || !password) return res.json({ ok: false, error: 'empty', message: 'Username dan password wajib diisi.' });
      if (password.length < 6) return res.json({ ok: false, error: 'short_password', message: 'Password minimal 6 karakter.' });
      const maybe = await sheetsHelpers.findUserByUsername(username);
      if (maybe) return res.json({ ok: false, error: 'exists', message: 'Username sudah dipakai.' });

      const id = Date.now().toString();
      const r = role || 'user';
      const wallet = '0';
      await sheetsHelpers.appendUserRow({ id, username, password, role: r, wallet });
      const verify = await sheetsHelpers.findUserById(id);
      if (!verify) {
        return res.status(500).json({ ok: false, error: 'write_failed', message: 'Gagal menulis user ke database.' });
      }
      return res.json({ ok: true, id, message: 'Pendaftaran berhasil.' });
    } catch (err) {
      console.error('Register failed:', err && (err.message || err));
      return res.status(500).json({ ok: false, error: 'server', detail: err && err.message, message: 'Terjadi kesalahan pada server.' });
    }
  });

  app.post('/logout', (req, res) => {
    req.session = null;
    return res.json({ ok: true, redirect: '/login', message: 'Anda telah keluar.' });
  });

  app.get('/api/me', (req, res) => {
    if (req.session && req.session.user) {
      return res.json({ username: req.session.user, role: req.session.role, wallet: req.session.wallet, id: req.session.userId });
    }
    return res.status(401).json({ error: 'unauthenticated', message: 'Belum login.' });
  });
};