// modules/adminRoutes.js
module.exports = function registerAdminRoutes(app, { readAdaOtpKey, writeAdaOtpKey, requireAdmin }) {
  app.post('/admin/ada-key', requireAdmin, (req, res) => {
    try {
      const key = (req.body && req.body.key) ? String(req.body.key).trim() : '';
      if (!key) return res.status(400).json({ ok:false, message:'key wajib.' });
      writeAdaOtpKey(key);
      return res.json({ ok:true, message:'API key tersimpan.' });
    } catch (err) {
      console.error('admin/ada-key error', err && err.message);
      return res.status(500).json({ ok:false, message:'Internal server error' });
    }
  });
  app.get('/admin/ada-key', requireAdmin, (req, res) => {
    try {
      const key = readAdaOtpKey();
      return res.json({ ok:true, key });
    } catch (err) {
      console.error('admin/ada-key get error', err && err.message);
      return res.status(500).json({ ok:false, message:'Internal server error' });
    }
  });
};