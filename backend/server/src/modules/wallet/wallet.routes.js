const { requireEligible } = require("./eligibility");
const router = require("express").Router();
const { authJwt } = require("../../middlewares/authJwt");
const controller = require("./wallet.controller");

router.get("/me", authJwt, controller.me);
router.get("/balance", authJwt, controller.balance); // alias for Person C compatibility
router.get("/transactions", authJwt, controller.myTransactions);

// Request context truncates long IDs for logging. Never use a truncated
// identifier as an idempotency key.
function checkRequestId(req, res, next) {
  const key = req.headers["x-request-id"];
  if (key !== undefined && (!key.trim() || key.trim().length > 64)) {
    return res.status(400).json({ ok: false, error: "Invalid request ID" });
  }
  return next();
}

router.post("/deposit", authJwt, requireEligible, checkRequestId, controller.deposit);
router.post("/withdraw", authJwt, requireEligible, checkRequestId, controller.withdraw);

// Bank details
router.get("/bank", authJwt, requireEligible, controller.getBank);
router.post("/bank", authJwt, requireEligible, controller.saveBank);

// Admin adjust
router.post("/admin/adjust", authJwt, checkRequestId, controller.adminAdjust);

module.exports = router;
