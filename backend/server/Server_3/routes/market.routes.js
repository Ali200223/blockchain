// src/routes/market.js
const express = require("express");
const {getlivedata, activateSymbol, getMarketSymbols, getCandles, getSummary, getAllSummaries} = require("../controllers/market.controller")
const router = express.Router();

const authJwt = require("../middleware/authJwt");
const { requireAdmin } = require("../../src/middlewares/requireAdmin");
router.post("/activate", authJwt, requireAdmin, activateSymbol);

router.get("/livedata", getlivedata);
router.get("/symbols", getMarketSymbols);
router.get("/candles", getCandles);
router.get("/summary", getSummary);
router.get("/summary/allcoins", getAllSummaries);

module.exports = router;
