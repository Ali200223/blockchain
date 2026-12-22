const { requireEligible } = require("../wallet/eligibility");
const router = require("express").Router();
const { authJwt } = require("../../middlewares/authJwt");
const controller = require("./trade.controller");

const { reverseTradeFillController } = require("./tradeReversal.controller");

router.post("/buy", authJwt, requireEligible, controller.buy);
router.post("/sell", authJwt, requireEligible, controller.sell);

// New: market execution with authoritative Binance price
router.post("/execute", authJwt, requireEligible, controller.execute);

router.post("/fills/:id/reverse", authJwt, reverseTradeFillController);

router.get("/fills", authJwt, controller.listFills);
router.get("/fills/by-reference/:referenceId", authJwt, controller.getFillByReference);
router.get("/fills/:id", authJwt, controller.getFillById);


router.get("/positions", authJwt, controller.positions);

module.exports = router;
