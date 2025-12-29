// modules/authMiddleware.js
module.exports = {
  requireAuth: function(req, res, next) {
    if (req.session && req.session.user) return next();
    if (req.accepts('json')) return res.status(401).json({ error: 'unauthenticated' });
    const nextPath = encodeURIComponent(req.originalUrl || '/');
    return res.redirect('/login?needLogin=1&next=' + nextPath);
  },
  requireAdmin: function(req, res, next) {
    if (req.session && req.session.user && req.session.role === 'admin') return next();
    if (req.accepts('json')) return res.status(403).json({ error: 'forbidden' });
    return res.status(403).send('Forbidden - admin only');
  }
};