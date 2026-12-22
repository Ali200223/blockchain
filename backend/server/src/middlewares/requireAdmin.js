// Both services verify the current account and role against the core session.
// Never elevate via a legacy ID list or secondary token claims.
function requireAdmin(req, res, next) {
  if (req.auth?.role !== "admin") {
    return res.status(403).json({ ok: false, error: "Administrator required" });
  }
  return next();
}

module.exports = { requireAdmin };
