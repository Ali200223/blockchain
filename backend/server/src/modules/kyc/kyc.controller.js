const { submitKycSchema, reviewKycSchema } = require("./kyc.validators");
const service = require("./kyc.service");
const { z } = require("zod");

const revealSchema = z.object({ userId: z.uuid() });

const listQuerySchema = z.object({
  status: z.enum(["NOT_SUBMITTED", "PENDING", "APPROVED", "REJECTED"]).optional(),
  limit: z.coerce.number().finite().optional(),
  offset: z.coerce.number().finite().optional(),
});

const multer = require("multer");
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 4, fieldSize: 1024 }, // 5MB
  fileFilter: (_req, file, cb) => {
    const ok = ["image/jpeg", "image/png", "application/pdf"].includes(file.mimetype);
    cb(ok ? null : new Error("Invalid file type"), ok);
  },
});

// Basic format check only. Document contents still require review.
function matchesFormat({ mimetype, buffer }) {
  if (mimetype === "image/png") {
    return buffer.length >= 33 && buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
      && buffer.toString("latin1", 12, 16) === "IHDR";
  }
  if (mimetype === "image/jpeg") {
    return buffer.length > 4 && buffer.readUIntBE(0, 3) === 0xffd8ff;
  }
  return mimetype === "application/pdf" && buffer.toString("latin1", 0, 5) === "%PDF-"
    && buffer.subarray(-1024).includes("%%EOF");
}

function getCtx(req) {
  const raw = req.headers["x-device-id"];
  const deviceId = typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 128) : null;

  return {
    ip: req.ip,
    ua: req.headers["user-agent"] || null,
    deviceId,
  };
}

function ensureAdmin(req) {
  if (!req.auth?.isAdmin) {
    const e = new Error("Forbidden");
    e.status = 403;
    throw e;
  }
}

async function uploadDocument(req, res, next) {
  upload.single("file")(req, res, async (err) => {
    try {
      if (err) throw Object.assign(err, { status: 400 });

      const docSide = String(req.body.docSide || "").toUpperCase();
      if (!["FRONT", "BACK", "SELFIE"].includes(docSide)) {
        throw Object.assign(new Error("Invalid docSide"), { status: 400 });
      }
      if (!req.file) throw Object.assign(new Error("Missing file"), { status: 400 });

      if (!matchesFormat(req.file)) {
        throw Object.assign(new Error("File content does not match document type"), { status: 400 });
      }

      // service signature: (userId, { docSide, file }, ctx)
      const out = await service.storeKycDocument(req.auth.userId, { docSide, file: req.file }, getCtx(req));
      res.json({ ok: true, ...out }); // { documentId }
    } catch (e) {
      next(e);
    } finally {
      req.file?.buffer?.fill(0);
    }
  });
}

async function submit(req, res, next) {
  try {
    const input = submitKycSchema.parse(req.body);
    const out = await service.submitKyc(req.auth.userId, input, getCtx(req));
    res.json({ ok: true, ...out });
  } catch (e) {
    next(e);
  }
}

async function status(req, res, next) {
  try {
    const out = await service.getKycStatus(req.auth.userId);
    res.json({ ok: true, kyc: out });
  } catch (e) {
    next(e);
  }
}

// ✅ Admin UI list
async function listApplications(req, res, next) {
  try {
    ensureAdmin(req);

    const q = listQuerySchema.parse(req.query);
    const out = await service.listApplications({
      status: q.status,
      limit: q.limit ?? 50,
      offset: q.offset ?? 0,
    });

    return res.json({ ok: true, ...out });
  } catch (e) {
    next(e);
  }
}

// ✅ Admin approve/reject
async function review(req, res, next) {
  try {
    ensureAdmin(req);

    const input = reviewKycSchema.parse(req.body);

    const out = await service.reviewKyc(
      {
        adminUserId: req.auth.userId,
        userId: input.userId,
        decision: input.decision,
        notes: input.notes ?? null,
      },
      getCtx(req)
    );

    res.json({ ok: true, ...out });
  } catch (e) {
    next(e);
  }
}

async function revealDocNumber(req, res, next) {
  try {
    ensureAdmin(req);

    const input = revealSchema.parse(req.body);
    const out = await service.revealDocNumberForAdmin(req.auth.userId, input.userId, getCtx(req));
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, ...out }); // { docNumber: "...." }
  } catch (e) {
    next(e);
  }
}

// ✅ Admin: list documents for a userId
async function adminListDocuments(req, res, next) {
  try {
    ensureAdmin(req);

    const userId = String(req.query?.userId || "").trim();
    if (!userId) throw Object.assign(new Error("userId required"), { status: 400 });

    const out = await service.listKycDocumentsForAdmin({ userId });
    res.json({ ok: true, ...out }); // { items: [...] }
  } catch (e) {
    next(e);
  }
}

// Hold a slot until the verified response drains or the client disconnects.
let readers = 0;
async function adminDownloadDocument(req, res, next) {
  let held = false;
  let bytes;
  function release() {
    if (!held) return;
    held = false;
    readers--;
    bytes?.fill(0);
  }
  try {
    ensureAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw Object.assign(new Error("Invalid id"), { status: 400 });
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Accept-Ranges", "none");
    if (req.headers.range) return res.status(416).end();
    if (readers >= 4) return res.status(503).end();
    readers++;
    held = true;
    const out = await service.getKycDocumentFileForAdmin({ id, adminUserId: req.auth.userId });
    bytes = out.bytes;
    if (res.destroyed) return release();
    res.setHeader("Content-Disposition", 'attachment; filename="document"');
    res.setHeader("Content-Type", out.mime_type);
    res.setHeader("Content-Length", String(bytes.length));
    res.once("finish", release);
    res.once("close", release);
    res.end(bytes);
  } catch (e) {
    release();
    next(e);
  }
}


module.exports = {
  submit,
  status,

  // Keep both names for compatibility; routes use uploadKycDocument.
  uploadKycDocument: uploadDocument,
  uploadDocument,

  listApplications,
  review,
  revealDocNumber,
  adminListDocuments,
  adminDownloadDocument,
};