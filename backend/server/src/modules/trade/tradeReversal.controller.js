const { z } = require("zod");
const { reverseTradeFill } = require("./tradeReversal.service");

const bodySchema = z.object({
  referenceId: z.string().trim().min(8).max(64),
  reason: z.string().trim().min(1).max(180),
});

async function reverseTradeFillController(req, res, next) {
  try {
    if (!req.auth?.isAdmin || req.auth.role !== "admin") {
      return res.status(403).json({ ok:false, error:"Administrator required" });
    }
    const tradeFillId = z.string().regex(/^[1-9][0-9]{0,18}$/).parse(req.params.id);
    const body = bodySchema.parse(req.body || {});
    const result = await reverseTradeFill({ tradeFillId, ...body, actor: req.auth });
    // The correction remains pending for independent settlement verification.
    return res.json({ ok:true, ...result, ledgerCommit: { committed:false, reason:"Pending settlement" } });
  } catch (e) { next(e); }
}

module.exports = { reverseTradeFillController };
