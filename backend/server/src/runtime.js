// Resolve the startup policy before dotenv or modules with startup side effects.
// Ordinary local entry points are controlled. Opting out must be explicit in
// the launching process. A controlled command overrides even an inherited opt-out.
function configureStartup() {
  const controlled = process.argv.includes("--controlled")
    || process.env.npm_lifecycle_event === "dev"
    || process.env.NODE_ENV === "development"
    || process.env.CONTROLLED_STARTUP !== "false";
  process.env.CONTROLLED_STARTUP = String(controlled);
  if (!controlled) return;
  process.env.HOST = "127.0.0.1";
  for (const key of [
    "RECONCILE_JOB_ENABLED", "ML_WEEKLY_TRAIN_ENABLED", "ML_WEEKLY_RUN_ON_BOOT",
    "ML_WEEKLY_SECURITY_ENABLED", "ML_WEEKLY_PRICE_ENABLED", "LEDGER_AUTOCOMMIT_ENABLED",
    "AUDIT_AUTOCOMMIT_ENABLED", "TRADE_RESYNC_BACKFILL",
  ]) process.env[key] = "false";
}

// One group per listener. Stop future callbacks first, then drain in-flight work.
class JobGroup {
  constructor() {
    this.stopped = false;
    this.cleanups = new Set();
    this.pending = new Set();
  }

  run(fn) {
    if (this.stopped) return;
    const task = Promise.resolve().then(() => {
      if (!this.stopped) return fn();
    }).catch(() => console.error("Background task failed"))
      .finally(() => this.pending.delete(task));
    this.pending.add(task);
    return task;
  }

  interval(fn, ms) {
    if (this.stopped) return;
    const timer = setInterval(() => this.run(fn), ms);
    this.cleanups.add(() => clearInterval(timer));
  }

  // Jobs sharing ledger locks must not race each other on coincident ticks.
  // Keep at most one pending invocation per timer, even on a slow database.
  serialIntervals() {
    let tail = Promise.resolve();
    return {
      interval: (fn, ms) => {
        let pending = false;
        this.interval(async () => {
          if (pending || this.stopped) return;
          pending = true;
          const task = tail.then(() => {
            if (!this.stopped) return fn();
          });
          // The caller still observes failure, but the next job can proceed.
          tail = task.catch(() => {});
          try {
            await task;
          } finally {
            pending = false;
          }
        }, ms);
      },
    };
  }

  timeout(fn, ms) {
    if (this.stopped) return;
    const cancel = () => clearTimeout(timer);
    const timer = setTimeout(() => {
      this.cleanups.delete(cancel);
      this.run(fn);
    }, ms);
    this.cleanups.add(cancel);
  }

  cron(cron, expression, fn) {
    if (this.stopped) return;
    const task = cron.schedule(expression, () => this.run(fn));
    this.cleanups.add(() => task.stop());
  }

  async stop() {
    this.stopped = true;
    const stops = Array.from(this.cleanups, async cancel => cancel());
    this.cleanups.clear();
    const results = await Promise.allSettled([...stops, ...this.pending]);
    if (results.some(r => r.status === "rejected")) throw new Error("Job cleanup failed");
  }
}

async function serve({ app, name = "Service", status = console.log, port, connect, disconnect, startJobs }) {
  const jobs = new JobGroup();
  let listener;
  let closing;
  let ready;
  function shutdown(code) {
    if (closing) return closing;
    closing = (async () => {
      const deadline = setTimeout(() => process.exit(1), 30000);
      deadline.unref();
      const drain = jobs.stop();
      // A signal during connect or bind must also clean up a late success.
      await ready?.catch(() => {});
      const closeHttp = listener?.listening
        ? new Promise(resolve => listener.close(resolve))
        : Promise.resolve();
      const results = await Promise.allSettled([drain, closeHttp]);
      results.push(...await Promise.allSettled(disconnect.map(async close => close())));
      if (results.some(r => r.status === "rejected")) {
        console.error("Service cleanup failed");
        code = 1;
      }
      process.exitCode = code;
      console.log("Service stopped", port);
    })();
    return closing;
  }

  for (const signal of ["SIGINT", "SIGTERM", "SIGUSR2"]) {
    process.once(signal, () => shutdown(0));
  }
  ready = (async () => {
    await connect();
    if (jobs.stopped) return;
    await new Promise((resolve, reject) => {
      listener = app.listen(port, process.env.HOST || "127.0.0.1");
      listener.once("error", reject);
      listener.once("listening", () => {
        listener.off("error", reject);
        listener.on("error", () => shutdown(1));
        resolve();
      });
    });
    if (jobs.stopped) return;
    const controlled = process.env.CONTROLLED_STARTUP === "true";
    if (!controlled) startJobs(jobs);
    const mode = controlled ? "controlled, background jobs off" : "full, background jobs enabled";
    status(`${name} started on http://${listener.address().address}:${listener.address().port} (${mode})`);
  })();
  try {
    await ready;
  } catch (error) {
    console.error("Service startup failed", port, error.code || error.name);
    await shutdown(1);
  }
}

module.exports = { configureStartup, serve, JobGroup };
