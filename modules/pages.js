// modules/pages.js
const path = require('path');
const fs = require('fs');

module.exports = function registerPages(app, { PROTECTED_DIR, sheetsHelpers, requireAuth }) {
  const USER_PAGES = [
    'user','suntik-sosmed','order-suntik-sosmed','riwayat-suntik-sosmed','panduan-suntik-sosmed',
    'order-nokos','otp-nokos','riwayat-nokos','panduan-nokos',
    'deposit','riwayat-deposit'
  ];
  USER_PAGES.forEach(p => {
    app.get('/' + p, requireAuth, (req, res) => {
      const file = path.join(PROTECTED_DIR, p + '.html');
      if (fs.existsSync(file)) return res.sendFile(file);
      return res.status(404).send(`<h1>404</h1><p>Halaman ${p} belum tersedia. Buat file protected/${p}.html</p>`);
    });
  });
};