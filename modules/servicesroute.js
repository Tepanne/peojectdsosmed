// modules/servicesRoute.js
module.exports = function registerServicesRoute(app, { sheetsHelpers, requireAuth }) {
  app.get('/api/services', requireAuth, async (req, res) => {
    try {
      if (!sheetsHelpers.isReady()) return res.status(500).json({ ok:false, message:'sheets_unavailable' });
      const list = await sheetsHelpers.getAllLayanan();
      const mapped = list.map(x => ({
        rowNumber: x.rowNumber,
        id_country: String(x.id_country || ''),
        service_id: String(x.service_id || ''),
        country: x.country,
        name: x.name,
        price: x.price,
        total: x.total,
        stock: x.stock,
        available: !!x.available,
        icon: x.icon
      }));
      return res.json({ ok:true, services: mapped });
    } catch (err) {
      console.error('GET /api/services failed', err && (err.message || err));
      return res.status(500).json({ ok:false, message:'Internal server error', detail: err && err.message });
    }
  });
};