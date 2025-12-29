// modules/protectedAssets.js
const express = require('express');
const path = require('path');

module.exports.register = function registerProtectedAssets(app, PROTECTED_ASSETS_DIR) {
  const protectedAssetsStatic = express.static(PROTECTED_ASSETS_DIR, { extensions: ['js','css','png','jpg','svg','ico'] });
  app.use('/protected-assets', (req, res, next) => {
    if (req.session && req.session.user) return protectedAssetsStatic(req, res, next);
    if (req.accepts('json')) return res.status(401).json({ error: 'unauthenticated' });
    return res.redirect('/login?needLogin=1');
  });
};