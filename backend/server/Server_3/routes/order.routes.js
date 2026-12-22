const { sendGatewayError } = require("../services/gatewayError");
const express = require("express");
const router = express.Router();

const authJwt = require("../middleware/authJwt");
const {postorder,getorders,updateorder,deleteorder} = require("../controllers/order.controller");


const gateway = require("../services/personA.gateway");

router.use(authJwt);

// Check the authenticated owner before creating or editing an order.
// Cancellation stays available. The core checks eligibility again at execution.
async function requireOrderAccess(req, res, next) {
  try {
    const auth = { token: req.auth.token };
    const kyc = await gateway.walletKycStatus(auth);
    if (!kyc?.ok || kyc.kyc?.status !== "APPROVED") {
      return res.status(403).json({ message: "Approved KYC required" });
    }
    const wallet = await gateway.walletBalance(auth);
    if (!wallet?.ok || wallet.status !== "ACTIVE") {
      return res.status(403).json({ message: "Active wallet required" });
    }
    return next();
  } catch (error) {
    return sendGatewayError(res, error);
  }
}


router.post("/", requireOrderAccess, postorder);

router.get("/", getorders);


router.put("/:id", requireOrderAccess, updateorder);

router.delete("/:id", deleteorder);

module.exports = router;
