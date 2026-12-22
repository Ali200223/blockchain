const { pool } = require("../config/mysql");
const { logger, startupLogger = logger } = require("../config/logger");
const { reconcileLedger } = require("../modules/ledger/ledger.service");

// A fill has its own leaf. Never assign a wallet receipt to a trade.
// Each chain has a distinct lease and is checked independently.
async function reconcilePointersOnce() {
  const results = await Promise.allSettled([reconcileLedger(), reconcileLedger({ audit: true })]);
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
  const [finance, audit] = results.map(result => result.value);
  const [[pending]] = await pool.query(
    "SELECT COUNT(*) AS n FROM wallet_transactions WHERE status='CONFIRMED' AND ledger_block_height IS NULL"
  );
  return {
    missingWallet: pending.n,
    relinked: finance.relinked + audit.relinked,
    cursorsRepaired: finance.cursorsRepaired + audit.cursorsRepaired,
  };
}

function startReconcilePointersJob(jobs) {
  const enabled = String(process.env.RECONCILE_JOB_ENABLED || "true").toLowerCase() === "true";
  if (!enabled) return;

  const intervalMs = Number(process.env.RECONCILE_JOB_INTERVAL_MS || "60000");

  startupLogger.info(`reconcile_job_started  ·  every ${intervalMs / 1000}s`);

  jobs.interval(async () => {
    try {
      const r = await reconcilePointersOnce();
      if (r.relinked || r.missingWallet || r.cursorsRepaired) logger.info(r, "reconcile_job_tick");
    } catch (err) {
      logger.error({ err }, "reconcile_job_failed");
    }
  }, intervalMs);
}

module.exports = { startReconcilePointersJob, reconcilePointersOnce };
