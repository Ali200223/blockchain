const router = require("express").Router();
const { authJwt } = require("../../middlewares/authJwt");
const { requireAdmin } = require("../../middlewares/requireAdmin");
const { runWeeklyMlTrainingOnce, trainingEnabled } = require("../../jobs/weeklyMlTraining.job");


router.post("/weekly-train/run", authJwt, requireAdmin, async (req, res) => {
  
  if (!trainingEnabled()) {
    return res.status(403).json({ ok: false, started: false, message: "Training disabled" });
  }
  runWeeklyMlTrainingOnce().catch(() => {});
  res.json({ ok: true, started: true });
});

module.exports = router;
