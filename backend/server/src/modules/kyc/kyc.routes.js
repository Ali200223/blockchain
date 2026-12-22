const express = require("express");
const router = express.Router();

const { authJwt } = require("../../middlewares/authJwt");
const controller = require("./kyc.controller");
const { requireAdmin } = require("../../middlewares/requireAdmin");

// All KYC routes require auth
router.use(authJwt);

// ---------- User routes ----------
router.post("/submit", controller.submit);
router.get("/status", controller.status);
router.post("/documents", controller.uploadKycDocument);

// ---------- Admin routes ----------
const admin = express.Router();
admin.use(requireAdmin);

admin.get("/applications", controller.listApplications);
admin.post("/review", controller.review);
admin.post("/reveal-doc-number", controller.revealDocNumber);


admin.get("/documents", controller.adminListDocuments);

admin.get("/documents/:id/file", controller.adminDownloadDocument);

router.use("/admin", admin);

module.exports = router;
