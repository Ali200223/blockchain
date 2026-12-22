const { configureStartup, serve } = require("./runtime");
configureStartup();

const { env } = require("./config/env");
const { logger, startupLogger } = require("./config/logger");
const { app } = require("./app");
const { pool } = require("./config/mysql");
const { connectMongo, closeMongo } = require("./config/mongo");

const { startReconcilePointersJob } = require("./jobs/reconcilePointers.job");
const { startWeeklyMlTrainingJob } = require("./jobs/weeklyMlTraining.job");
const { startLedgerAutoCommitJob } = require("./jobs/ledgerAutoCommit.job");
const { startAuditLedgerAutoCommitJob } = require("./jobs/auditLedgerAutoCommit.job");

// Keep the plain readiness messages when output is redirected.
const status = startupLogger === logger ? console.log : message => startupLogger.info(message);

serve({
  status,
  app,
  name: "Main backend",
  port: env.PORT,
  async connect() {
    await pool.query("SELECT 1");
    status("MySQL connected");
    await connectMongo();
    status("MongoDB connected");
  },
  disconnect: [closeMongo, () => pool.end()],
  startJobs(jobs) {
    const settlement = jobs.serialIntervals();
    startReconcilePointersJob(settlement);
    startWeeklyMlTrainingJob(jobs);
    startLedgerAutoCommitJob(settlement);
    startAuditLedgerAutoCommitJob(settlement);
  },
});
