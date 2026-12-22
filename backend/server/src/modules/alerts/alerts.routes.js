// server/src/modules/alerts/alerts.routes.js
const express = require("express");
const { authJwt } = require("../../middlewares/authJwt");
const { requireAdmin } = require("../../middlewares/requireAdmin");
const controller = require("./alerts.controller");

const router = express.Router();

router.use(authJwt);

router.get("/", controller.list);
router.get("/admin", requireAdmin, controller.listAdmin);
router.post("/recompute", controller.recompute);
router.patch("/:id", controller.patchStatus);

module.exports = router;
