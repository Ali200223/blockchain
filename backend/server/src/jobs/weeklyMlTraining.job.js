const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { logger, startupLogger = logger } = require("../config/logger");

// -------- paths (Person A repo layout) ----------
const serverRoot = path.resolve(__dirname, "..", ".."); // .../server
const mlRoot = path.resolve(serverRoot, "ml_service");  // .../server/ml_service

const exportSecurityScript = path.resolve(serverRoot, "scripts", "exportSecurityFeatures.js");

// Keep each run private and separate from the deployed release and original datasets.
const researchRoot = path.resolve(mlRoot, "research");

// -------- helpers ----------
function fileExists(p) {
  try { return fs.existsSync(p); } catch { return false; }
}

function resolvePython() {
  if (process.env.ML_PYTHON_PATH) return process.env.ML_PYTHON_PATH;

  const isWin = process.platform === "win32";
  const venvPy = isWin
    ? path.resolve(mlRoot, ".venv", "Scripts", "python.exe")
    : path.resolve(mlRoot, ".venv", "bin", "python");

  return fileExists(venvPy) ? venvPy : "python";
}

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: "inherit",
      shell: false,
      ...opts,
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) return resolve();
      reject(new Error(`Command failed (${code})`));
    });
  });
}

// -------- training steps ----------
async function trainSecurityAnomaly(run) {
  const securityJsonl = path.join(run, "security_features.jsonl");
  const securityModelOut = path.join(run, "security_iforest.joblib");
  if (String(process.env.ML_WEEKLY_SECURITY_ENABLED || "true").toLowerCase() !== "true") {
    return { skipped: true };
  }

  // Export from MySQL using Person A script
  const days = process.env.ML_SECURITY_EXPORT_DAYS || "60";
  const limit = process.env.ML_SECURITY_EXPORT_LIMIT || "10000";
  const maxAnchors = process.env.ML_SECURITY_EXPORT_MAX_ANCHORS || "2000";

  logger.info({ out: securityJsonl, days, limit, maxAnchors }, "security_export_start");
  await runCmd(process.execPath, [
    exportSecurityScript,
    "--out", securityJsonl,
    "--days", String(days),
    "--limit", String(limit),
    "--maxAnchors", String(maxAnchors),
  ], { cwd: serverRoot });

  // Train IsolationForest in ml_service venv
  const py = resolvePython();
  logger.info({ py, in: securityJsonl, out: securityModelOut }, "security_train_start");
  await runCmd(py, [
  "train_security_anomaly.py",
  "--in", securityJsonl,
  "--out", securityModelOut,
  "--log1p",
  "--target-train", String(process.env.ML_SECURITY_TARGET_TRAIN || "1500"),
  "--min-real", String(process.env.ML_SECURITY_MIN_REAL || "50"),
], { cwd: mlRoot });


  logger.info({ out: securityModelOut }, "security_train_done");
  return { ok: true };
}

async function trainPriceWeights(run) {
  const priceJsonl = path.join(run, "price_weights.jsonl");
  const weightsOut = path.join(run, "candidate.json");
  if (String(process.env.ML_WEEKLY_PRICE_ENABLED || "true").toLowerCase() !== "true") {
    return { skipped: true };
  }

  const py = resolvePython();

  // Rebuild dataset (calls Person C endpoints)
  const baseUrl = process.env.MARKET_DATA_SERVICE_URL || "http://127.0.0.1:4000";
  const symbols = process.env.ML_TRAIN_SYMBOLS || "BTCUSDT,ETHUSDT,BNBUSDT,SOLUSDT";
  const interval = process.env.ML_TRAIN_INTERVAL || "1h";
  const limit = process.env.ML_TRAIN_LIMIT || "2500";
  const lookback = process.env.ML_TRAIN_LOOKBACK || "480";
  const horizon = process.env.ML_TRAIN_HORIZON || "24";
  // The dataset builder reads the inherited market key. Never put it in argv.

  logger.info({ baseUrl, symbols, interval, limit, lookback, horizon, out: priceJsonl }, "price_dataset_build_start");

  const buildArgs = [
    "build_price_dataset.py",
    "--base-url", baseUrl,
    "--symbols", symbols,
    "--interval", interval,
    "--limit", String(limit),
    "--lookback", String(lookback),
    "--horizon", String(horizon),
    "--out", priceJsonl,
  ];

  await runCmd(py, buildArgs, { cwd: mlRoot });

  // Train ridge weights
  logger.info({ in: priceJsonl, out: weightsOut }, "price_train_start");
  await runCmd(py, [
    "train_price_weights.py",
    "--in", priceJsonl,
    "--out", weightsOut,
  ], { cwd: mlRoot });

  logger.info({ out: weightsOut }, "price_train_done");
  return { ok: true };
}

// -------- scheduler ----------
function computeNextWeeklyRun(dayOfWeek, hour, minute) {
  // dayOfWeek: 0=Sun .. 6=Sat
  const now = new Date();
  const next = new Date(now);

  next.setSeconds(0, 0);
  next.setHours(hour, minute, 0, 0);

  const deltaDays = (dayOfWeek - next.getDay() + 7) % 7;
  next.setDate(next.getDate() + deltaDays);

  // if scheduled time already passed this week, schedule for next week
  if (next <= now) next.setDate(next.getDate() + 7);

  return next;
}

let running = false;

function trainingEnabled() {
  return process.env.CONTROLLED_STARTUP !== "true"
    && String(process.env.ML_WEEKLY_TRAIN_ENABLED || "true").toLowerCase() === "true";
}

async function runWeeklyMlTrainingOnce() {
  if (!trainingEnabled()) return;
  if (running) {
    logger.warn("weekly_ml_training_already_running");
    return;
  }

  running = true;
  const startedAt = Date.now();

  try {
    logger.info("weekly_ml_training_run_start");

    fs.mkdirSync(researchRoot, { recursive: true, mode: 0o700 });
    const run = fs.mkdtempSync(path.join(researchRoot, `weekly-${Date.now()}-`));

    // A missing security sample must not suppress the independent price pipeline.
    let failed = false;
    for (const train of [trainSecurityAnomaly, trainPriceWeights]) {
      try {
        await train(run);
      } catch {
        failed = true;
        logger.error(`${train.name}_failed`);
      }
    }
    if (failed) throw new Error("Incomplete weekly training");
    // Candidates require explicit review. Never auto-load a serialized artifact.
    logger.info({ ms: Date.now() - startedAt }, "weekly_ml_training_run_done");
  } catch (err) {
    logger.error({ err }, "weekly_ml_training_run_failed");
  } finally {
    running = false;
  }
}

function startWeeklyMlTrainingJob(jobs) {
  if (!trainingEnabled()) {
    logger.info("weekly_ml_training_job_disabled");
    return;
  }

  // Defaults: Monday 03:10 local server time
  const day = Number(process.env.ML_WEEKLY_DAY ?? 1);      // 1 = Monday
  const hour = Number(process.env.ML_WEEKLY_HOUR ?? 3);
  const minute = Number(process.env.ML_WEEKLY_MINUTE ?? 10);

  const scheduleNext = () => {
    const next = computeNextWeeklyRun(day, hour, minute);
    const delay = Math.max(1000, next.getTime() - Date.now());

    startupLogger.info(`weekly_ml_training_job_scheduled  ·  next run ${next.toISOString()}`);

    jobs.timeout(async () => {
      await runWeeklyMlTrainingOnce();
      scheduleNext();
    }, delay);
  };

  // optional: run once immediately for testing
  const runOnBoot = String(process.env.ML_WEEKLY_RUN_ON_BOOT || "false").toLowerCase() === "true";
  if (runOnBoot) {
    jobs.run(() => runWeeklyMlTrainingOnce().finally(scheduleNext));
  } else {
    scheduleNext();
  }
}

module.exports = { startWeeklyMlTrainingJob, runWeeklyMlTrainingOnce, trainingEnabled };
