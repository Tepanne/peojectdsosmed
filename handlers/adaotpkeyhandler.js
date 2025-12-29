// handlers/adaotpKeyHandler.js
// Dependencies injected: { ADAOTP_KEY_PATH, fs }
module.exports = ({ ADAOTP_KEY_PATH, fs }) => {
  async function getKey(req, res) {
    try {
      if (!fs.existsSync(ADAOTP_KEY_PATH)) return res.json({ ok: true, key: '' });
      const raw = fs.readFileSync(ADAOTP_KEY_PATH, 'utf8');
      const j = raw ? JSON.parse(raw) : {};
      return res.json({ ok: true, key: j.key || '' });
    } catch (err) {
      console.error('adaotp-key read error', err && err.message);
      return res.status(500).json({ ok: false, error: 'server' });
    }
  }

  function postKey(req, res) {
    try {
      const { key } = req.body;
      if (typeof key === 'undefined') return res.json({ ok: false, error: 'missing' });
      fs.writeFileSync(ADAOTP_KEY_PATH, JSON.stringify({ key: String(key || '') }, null, 2), 'utf8');
      return res.json({ ok: true });
    } catch (err) {
      console.error('adaotp-key write error', err && err.message);
      return res.status(500).json({ ok: false, error: 'server' });
    }
  }

  return { getKey, postKey };
};