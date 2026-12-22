// Run from backend/server with node --test test/serialIntervals.node.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { JobGroup } = require("../src/runtime");

function fixture() {
  const jobs = new JobGroup();
  const ticks = [];
  jobs.interval = (fn, ms) => ticks.push({ fire: () => jobs.run(fn), ms });
  return { jobs, ticks, group: jobs.serialIntervals() };
}

test("coincident 15s and 60s callbacks never overlap, in either order", async () => {
  for (const reverse of [false, true]) {
    const { jobs, ticks, group } = fixture();
    let active = 0;
    let peak = 0;
    const calls = [0, 0, 0];
    [60000, 15000, 60000].forEach((ms, i) => group.interval(async () => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      calls[i]++;
      active--;
    }, ms));
    if (reverse) ticks.reverse();
    for (let t = 15000; t <= 180000; t += 15000) {
      await Promise.all(ticks.filter(({ ms }) => t % ms === 0).map(job => job.fire()));
    }
    await jobs.stop();
    assert.equal(peak, 1);
    assert.deepEqual(calls, [3, 12, 3]);
  }
});

test("a failed task releases the queue and reports the failure", async () => {
  const jobs = new JobGroup();
  const callbacks = [];
  jobs.interval = fn => callbacks.push(fn);
  const group = jobs.serialIntervals();
  let called = false;
  group.interval(async () => { throw new Error("worker failed"); }, 1000);
  group.interval(async () => { called = true; }, 1000);
  await Promise.all([assert.rejects(callbacks[0](), /worker failed/), callbacks[1]()]);
  assert.equal(called, true);
  await jobs.stop();
});

test("slow callbacks cannot build a backlog, shutdown drains only started work", async () => {
  const { jobs, ticks, group } = fixture();
  const gate = Promise.withResolvers();
  let runs = 0;
  let queued = false;
  group.interval(async () => { runs++; await gate.promise; }, 1000);
  group.interval(async () => { queued = true; }, 1000);
  ticks[0].fire();
  await new Promise(resolve => setImmediate(resolve));
  await ticks[0].fire();
  ticks[1].fire();
  await new Promise(resolve => setImmediate(resolve));
  const stop = jobs.stop();
  gate.resolve();
  await stop;
  assert.equal(runs, 1);
  assert.equal(queued, false);
  assert.equal(jobs.pending.size, 0);
});
