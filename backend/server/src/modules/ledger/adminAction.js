const { ObjectId } = require("mongodb");
const { logger } = require("../../config/logger");

function problem(message, status = 503) {
  return Object.assign(new Error(message), { status });
}

function validId(id) {
  return id instanceof ObjectId || (typeof id === "string" && id.startsWith("commit:") && id.length > 7);
}

function checkUpdate(result) {
  if (!result?.acknowledged || result.matchedCount !== 1 || result.modifiedCount !== 1) {
    throw problem("Administration transition could not be confirmed");
  }
}

async function startAction(collection, { action, idempotencyKey, meta }) {
  // Mongo generates a BSON ObjectId for unkeyed inserts. Never stringify it for queries.
  const key = idempotencyKey ? "commit:" + idempotencyKey : null;
  const now = new Date();
  const attempt = {
    status: "IN_PROGRESS",
    requestId: meta?.requestId ?? null,
    adminUserId: meta?.adminUserId ?? null,
    ip: meta?.ip ?? null,
    userAgent: meta?.userAgent ?? null,
    deviceId: meta?.deviceId ?? null,
    updatedAt: now,
  };
  try {
    const inserted = await collection.insertOne({
      ...(key ? { _id: key } : {}),
      action, idempotencyKey: idempotencyKey || null, createdAt: now, ...attempt,
    });
    if (!inserted.acknowledged || !validId(inserted.insertedId)) {
      throw problem("Administration start could not be confirmed");
    }
    return { id: inserted.insertedId, started: now };
  } catch (error) {
    if (!key || error.code !== 11000) throw error;
  }

  // Never update a successful or running record while checking for a replay.
  const existing = await collection.findOne({ _id: key, action });
  if (!existing) throw problem("Administration record unavailable");
  if (existing.status === "SUCCESS" && typeof existing.result?.committed === "boolean") {
    return { id: key, replay: existing.result };
  }
  if (existing.status !== "FAILED" || !(existing.updatedAt instanceof Date)) {
    throw problem("Administration action already running or requires review", 409);
  }

  // Use the existing timestamp as a per-attempt version, including same-ms retries.
  attempt.updatedAt = new Date(Math.max(now.getTime(), existing.updatedAt.getTime() + 1));
  const result = await collection.updateOne(
    { _id: key, status: "FAILED", updatedAt: existing.updatedAt },
    { $set: { ...attempt, result: null, error: null } }
  );
  if (result.acknowledged && result.matchedCount === 0) throw problem("Retry already claimed", 409);
  checkUpdate(result);
  return { id: key, started: attempt.updatedAt };
}

async function finishAction(collection, { id, started }, status, payload) {
  if (!validId(id) || !(started instanceof Date) || !["SUCCESS", "FAILED"].includes(status)) {
    throw problem("Invalid administration transition", 400);
  }
  const success = status === "SUCCESS";
  if (success && typeof payload?.committed !== "boolean") throw problem("Missing commit outcome", 400);
  const updatedAt = new Date(Math.max(Date.now(), started.getTime()));
  const result = await collection.updateOne(
    { _id: id, status: "IN_PROGRESS", updatedAt: started },
    { $set: { status, updatedAt, result: success ? payload : null, error: success ? null : payload } }
  );
  checkUpdate(result);
}

async function runAdminAction(collection, input, work) {
  const action = input.action;
  let attempt;
  try {
    attempt = await startAction(collection, input);
  } catch (error) {
    if (error.status === 409) throw error;
    logger.error({ action }, "admin_action_start_unconfirmed");
    throw problem("Administration start could not be confirmed");
  }

  const actionId = String(attempt.id);
  if (attempt.replay) return { ...attempt.replay, replay: true, actionId };

  let committed = false;
  let output;
  let failure;
  try {
    output = await work(() => { committed = true; });
  } catch (error) {
    if (committed) {
      logger.error({ action, actionId }, "admin_action_post_commit_error");
      throw problem("Block persisted, administration requires review");
    }
    failure = error;
  }

  // Outside the settlement try/catch. A metadata outage must never undo a block,
  // overwrite a terminal status or turn an uncertain acknowledgement into success.
  const status = failure ? "FAILED" : "SUCCESS";
  const payload = failure
    ? { status: failure.status || 500, message: "Administration operation failed" }
    : output;
  try {
    await finishAction(collection, attempt, status, payload);
  } catch {
    logger.error({ action, actionId, status, committed }, "admin_action_finish_unconfirmed");
    throw problem("Administration completion unconfirmed, check stored state before retrying");
  }
  if (failure) {
    logger.warn({ action, actionId, status: payload.status }, "admin_action_failed");
    throw failure;
  }
  return { ...output, actionId };
}

module.exports = { runAdminAction, startAction, finishAction };
