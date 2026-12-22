const { assertEligible } = require("../wallet/eligibility");
const { tradeService } = require("./trade.service");
const { executeSchema, executeInternalSchema } = require("./trade.validators");

function execution(side, internal = false) {
  return async (req,res,next) => {
    try {
      const body = req.body || {};
      const schema = internal ? executeInternalSchema : executeSchema;
      if (side && body.side && body.side !== side) {
        return res.status(400).json({ ok:false, error:"Side does not match route" });
      }
      const input = schema.parse({ ...body, side: side || body.side,
        expectedPrice: body.expectedPrice ?? body.price });
      const userId = internal ? input.userId : req.auth.userId;
      if (internal) await assertEligible(userId);
      const requestId = req.ctx?.requestId || null;
      if (requestId && requestId.length > 36) return res.status(400).json({ ok:false,error:"Invalid request ID" });
      const result = await tradeService.execute({ ...input, userId, requestId });
      res.json({ ok:true, ...result, requestId });
    } catch (e) {
      if (e.code === "PRICE_PENDING") return res.status(409).json({ ok:false, code:e.code, error:e.message });
      next(e);
    }
  };
}

const buy = execution("BUY");
const sell = execution("SELL");
const execute = execution();
const executeInternal = execution(undefined,true);

async function positions(req,res,next) {
  try { res.json({ ok:true, rows: await tradeService.positions(req.auth.userId) }); }
  catch (e) { next(e); }
}

async function scanFillsInternal(req,res,next) {
  try {
    const { limit, cursorId } = req.query;
    res.json({ ok:true, ...await tradeService.listFills({ allOwners:true, limit, cursorId }) });
  } catch (e) { next(e); }
}

async function getFillByReference(req, res, next) {
  try {
    const userId = req.auth?.userId;
    if (!userId) return res.status(401).json({ ok: false, error: "Unauthorized" });

    const referenceId = String(req.params.referenceId || "").trim();
    if (!referenceId) return res.status(400).json({ ok: false, error: "Missing referenceId" });

    const fill = await tradeService.getFillByReference({ userId, referenceId });
    if (!fill) return res.status(404).json({ ok: false, error: "Not found" });

    return res.json({ ok: true, fill });
  } catch (e) {
    next(e);
  }
}

async function getFillById(req, res, next) {
  try {
    const userId = req.auth?.userId;
    if (!userId) return res.status(401).json({ ok: false, error: "Unauthorized" });

    const id = req.params.id;
    if (!/^[1-9][0-9]{0,18}$/.test(id)) return res.status(400).json({ ok: false, error: "Invalid id" });

    const fill = await tradeService.getFillById({ userId, id });
    if (!fill) return res.status(404).json({ ok: false, error: "Not found" });

    return res.json({ ok: true, fill });
  } catch (e) {
    next(e);
  }
}

async function listFills(req, res, next) {
  try {
    const userId = req.auth?.userId;
    if (!userId) return res.status(401).json({ ok: false, error: "Unauthorized" });

    const { limit, cursorId, symbol, side } = req.query || {};
    const out = await tradeService.listFills({ userId, limit, cursorId, symbol, side });

    return res.json({ ok: true, ...out });
  } catch (e) {
    next(e);
  }
}

// Internal versions (service-to-service) - protected by requireInternalKey middleware
async function getFillByReferenceInternal(req, res, next) {
  try {
    const userId = String(req.query.userId || req.body?.userId || "").trim();
    const referenceId = String(req.params.referenceId || "").trim();
    if (!userId || !referenceId) return res.status(400).json({ ok: false, error: "Missing userId or referenceId" });

    const fill = await tradeService.getFillByReferenceInternal({ userId, referenceId });
    if (!fill) return res.status(404).json({ ok: false, error: "Not found" });

    return res.json({ ok: true, fill });
  } catch (e) {
    next(e);
  }
}

async function listFillsInternal(req, res, next) {
  try {
    const userId = String(req.query.userId || req.body?.userId || "").trim();
    if (!userId) return res.status(400).json({ ok: false, error: "Missing userId" });

    const { limit, cursorId } = req.query || {};
    const out = await tradeService.listFillsInternal({ userId, limit, cursorId });

    return res.json({ ok: true, ...out });
  } catch (e) {
    next(e);
  }
}

module.exports = { buy, sell, execute, executeInternal, getFillByReference, getFillById,
  listFills, getFillByReferenceInternal, listFillsInternal, positions, scanFillsInternal };
