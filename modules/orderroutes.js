// modules/orderRoutes.js
module.exports = function registerOrderRoutes(app, { sheetsHelpers, requireAuth, fetchFunc, readAdaOtpKey, ADA_BASE }) {
  app.post('/api/order-nokos', requireAuth, async (req, res) => {
    try {
      if (!sheetsHelpers.isReady()) return res.status(500).json({ ok:false, message:'sheets_unavailable' });
      let { country, service_id, service_row } = req.body || {};
      if (country !== undefined) country = String(country).trim();
      if (service_id !== undefined) service_id = String(service_id).trim();
      if (service_row !== undefined) service_row = String(service_row).trim();
      let layanan = null;
      if ((!country || !/^\d+$/.test(country)) && service_row) {
        const rn = Number(service_row);
        if (!isNaN(rn)) {
          layanan = await sheetsHelpers.getLayananByRowNumber(rn);
          if (layanan) {
            country = String(layanan.id_country || country || '').trim();
            service_id = String(layanan.service_id || service_id || '').trim();
          }
        }
      }
      if (!country || !/^\d+$/.test(country)) return res.status(400).json({ ok:false, message:'country (id_country) wajib dan harus integer.' });
      if (!service_id || !/^\d+$/.test(service_id)) return res.status(400).json({ ok:false, message:'service_id wajib dan harus integer.' });

      const adaApiKey = readAdaOtpKey();
      if (!adaApiKey) return res.status(500).json({ ok:false, message:'API key ADA belum diset.' });
      if (!fetchFunc) return res.status(500).json({ ok:false, message:'fetch not available on server.' });

      const params = new URLSearchParams({ apikey: String(adaApiKey), country: String(country), service_id: String(service_id) });
      const url = `${ADA_BASE}/orders?${params.toString()}`;
      const adaResp = await fetchFunc(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams() });
      const text = await adaResp.text().catch(()=>null);
      let adaJson = {};
      try { adaJson = text ? JSON.parse(text) : {}; } catch(e) { adaJson = { raw: text }; }
      if (!adaResp.ok) {
        const status = adaResp.status;
        const msg = adaJson && adaJson.message ? adaJson.message : `Provider ADA responded with status ${status}`;
        return res.status(status === 422 ? 400 : 502).json({ ok:false, message: msg, raw: adaJson });
      }
      const resultEntry = adaJson && adaJson.data && Array.isArray(adaJson.data.results) && adaJson.data.results[0] ? adaJson.data.results[0] : null;
      if (!resultEntry || !resultEntry.success) {
        return res.status(400).json({ ok:false, message: adaJson.message || 'Provider ADA gagal membuat order', raw: adaJson });
      }

      const orderObj = resultEntry.order || resultEntry;
      const phone = (orderObj && orderObj.number && (orderObj.number.value || orderObj.number.formatted)) || orderObj.phone || '';
      const orderId = (orderObj && orderObj.id) || orderObj.order_id || '';
      const expiresAt = (orderObj && orderObj.expires_at) || '';
      const serviceInfo = (orderObj && orderObj.service) || {};
      const serviceName = serviceInfo.name || (layanan && layanan.name) || '';
      const serviceIdFromOrder = (serviceInfo.id !== undefined && serviceInfo.id !== null) ? String(serviceInfo.id) : String(service_id || '');

      const userId = String(req.session.userId || '');
      const username = String(req.session.user || '');
      const appendRow = [
        String(userId || ''),
        String(username || ''),
        String(orderId || ''),
        String(phone || ''),
        String(serviceIdFromOrder || ''),
        String(serviceName || '')
      ];
      await sheetsHelpers.appendOrderRow(appendRow);
      return res.json({ ok:true, message: resultEntry.message || 'Pesanan berhasil dibuat.', order_id: orderId, phone, expires_at: expiresAt, raw: adaJson });
    } catch (err) {
      console.error('Order nokos failed', err && (err.stack || err.message || err));
      return res.status(500).json({ ok:false, message:'Internal server error', detail: err && (err.message || String(err)) });
    }
  });
};