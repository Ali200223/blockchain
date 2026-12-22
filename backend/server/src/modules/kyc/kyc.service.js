const crypto = require("crypto");
const { pool } = require("../../config/mysql");
const { env } = require("../../config/env");
const { logSecurityEvent } = require("../security/securityLog.service");


const fs = require("fs");
const vault = require("./documentVault");
const path = require("path");

function uploadsRoot() {
 // repo-root /uploads/kyc (not inside /src)
  return path.resolve(__dirname, "../../../../uploads/kyc");
}

function evidenceConflict() {
  return Object.assign(new Error("A verified passport front is required for this application"), { status: 409 });
}

// The application row is locked throughout upload, submission and review.
// Keep an exact binding in the existing transactional security log.
async function passportFront(conn, app, userId) {
  const [[doc]] = await conn.execute(
    "SELECT id, storage_key, file_size, sha256, mime_type, doc_side, kyc_application_id FROM kyc_documents " +
    "WHERE kyc_application_id = ? AND doc_side = 'FRONT' ORDER BY id DESC LIMIT 1 FOR UPDATE",
    [app.id]
  );
  if (!doc || path.dirname(doc.storage_key) !== String(userId)) throw evidenceConflict();
  try {
    const bytes = await vault.read(uploadsRoot(), { ...doc, user_id: userId });
    bytes.fill(0);
  } catch (error) {
    if (error.status === 503) throw error;
    throw evidenceConflict();
  }
  return { applicationId: String(app.id), documentId: String(doc.id), documentSha256: doc.sha256 };
}

async function requireBoundFront(conn, app, userId, eventType) {
  const evidence = await passportFront(conn, app, userId);
  const [[event]] = await conn.execute(
    "SELECT metadata FROM security_logs WHERE user_id = ? AND event_type = ? ORDER BY id DESC LIMIT 1",
    [userId, eventType]
  );
  const prior = typeof event?.metadata === "string" ? JSON.parse(event.metadata) : event?.metadata;
  if (Object.keys(evidence).some(key => prior?.[key] !== evidence[key])) throw evidenceConflict();
  return evidence;
}

// Keep prior review history out of the current review fields. The security
// event feed must never receive plaintext notes, even for long Unicode notes.
async function archiveReview(conn, app, userId) {
  const binding = { applicationId: String(app.id), reviewedBy: app.reviewed_by,
    status: app.status, updatedAt: app.updated_at };
  const key = crypto.hkdfSync("sha256", getEncKey(), Buffer.from(userId), "kyc-review-v1", 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(userId + ":" + binding.applicationId));
  const body = Buffer.concat([cipher.update(JSON.stringify(app.review_notes)), cipher.final()]);
  const encoded = Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  const parts = encoded.match(/.{1,6000}/g);
  const archiveId = crypto.randomUUID();
  for (const [part, data] of parts.entries()) {
    await logSecurityEvent({
      userId, eventType: "KYC_REVIEW_ARCHIVED",
      metadata: { ...binding, archiveId, version: 1, part, total: parts.length, data },
    }, conn);
  }
}

async function storeKycDocument(userId, { docSide, file }, ctx) {
  const conn = await pool.getConnection();
  let absPath = null;
  let committing = false;
  try {
    await conn.beginTransaction();
    // Ensure an application row exists even if the user uploads docs before /status or /submit
    await conn.query("INSERT IGNORE INTO kyc_applications (user_id) VALUES (?)", [userId]);

    const [apps] = await conn.query("SELECT id, status FROM kyc_applications WHERE user_id = ? LIMIT 1 FOR UPDATE", [userId]);
    if (!apps.length) {
      const e = new Error("KYC application missing");
      e.status = 409;
      throw e;
    }
    if (["PENDING", "APPROVED"].includes(apps[0].status)) {
      throw Object.assign(new Error("KYC already submitted"), { status: 409 });
    }
    const kycApplicationId = apps[0].id;

    const sha256 = crypto.createHash("sha256").update(file.buffer).digest("hex");
    const storageKey = String(userId) + "/" + crypto.randomUUID() + "_" + docSide + ".kyc1";
    const fileSize = file.buffer.length;
    absPath = await vault.write(uploadsRoot(), {
      user_id: userId, kyc_application_id: kycApplicationId, storage_key: storageKey,
      mime_type: file.mimetype, doc_side: docSide, file_size: fileSize, sha256,
    }, file.buffer);
    const [ins] = await conn.query(
      "INSERT INTO kyc_documents (kyc_application_id, doc_side, storage_key, mime_type, file_size, sha256) VALUES (?, ?, ?, ?, ?, ?)",
      [kycApplicationId, docSide, storageKey, file.mimetype, fileSize, sha256]
    );

    await logSecurityEvent({
      userId,
      eventType: "KYC_DOC_UPLOADED",
      ctx,
      metadata: { docSide, mimeType: file.mimetype, fileSize },
    }, conn);
    if (docSide === "FRONT") {
      const evidence = await passportFront(conn, apps[0], userId);
      await logSecurityEvent({ userId, eventType: "KYC_FRONT_RECEIVED", metadata: evidence }, conn);
    }
    committing = true;
    await conn.commit();

    return { documentId: ins.insertId };
  } catch (e) {
    await conn.rollback();
    // A lost COMMIT acknowledgement can leave a valid row. Never remove its file.
    if (absPath && !committing) await fs.promises.unlink(absPath).catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

function normalizeDocNumber(v) {
  return String(v || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");

}


function getEncKey() {
  const key = Buffer.from(env.KYC_DOC_ENC_KEY_BASE64, "base64");
  if (key.length !== 32) throw new Error("KYC_DOC_ENC_KEY_BASE64 must decode to 32 bytes");
  return key;
}

function encryptDocNumber(docNumberNormalized) {
  const key = getEncKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(docNumberNormalized, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext, iv, tag };
}

function decryptDocNumber({ ciphertext, iv, tag }) {
  const key = getEncKey();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plain.toString("utf8");
}


function hashDocNumber(docNumber) {
  //  env.js uses KYC_DOC_NUMBER_SALT
  const salt = env.KYC_DOC_NUMBER_SALT || "";
  const normalized = normalizeDocNumber(docNumber);
  return crypto.createHash("sha256").update(`${salt}:${normalized}`).digest("hex");
}

async function ensureKycRow(userId) {
  await pool.execute(`INSERT IGNORE INTO kyc_applications (user_id) VALUES (:userId)`, { userId });

  const [rows] = await pool.execute(
    `
    SELECT id, user_id, level, status, full_name, dob, country, doc_type, doc_number_hash,
           submitted_at, reviewed_by, review_notes, updated_at
    FROM kyc_applications
    WHERE user_id = :userId
    LIMIT 1
    `,
    { userId }
  );

  return rows[0] || null;
}

async function getKycStatus(userId) {
  const row = await ensureKycRow(userId);
  if (!row) throw Object.assign(new Error("KYC row not found"), { status: 500 });

  return {
    level: row.level,
    status: row.status,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
    reviewNotes: row.review_notes,
    docType: row.doc_type,
  };
}

async function submitKyc(userId, input, ctx) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.execute(`INSERT IGNORE INTO kyc_applications (user_id) VALUES (:userId)`, { userId });

    const [rows] = await conn.execute(
      `
      SELECT id, status, reviewed_by, review_notes, updated_at
      FROM kyc_applications
      WHERE user_id = :userId
      FOR UPDATE
      `,
      { userId }
    );

    const app = rows[0];
    if (!app) throw Object.assign(new Error("KYC application missing"), { status: 500 });

    if (app.status === "PENDING" || app.status === "APPROVED") {
      throw Object.assign(new Error("KYC already submitted"), { status: 409 });
    }
    const evidence = await requireBoundFront(conn, app, userId, "KYC_FRONT_RECEIVED");
    if (app.status === "REJECTED") {
      const [[last]] = await conn.execute(
        "SELECT event_type FROM security_logs WHERE user_id = ? " +
        "AND event_type IN ('KYC_FRONT_RECEIVED','KYC_REJECTED') ORDER BY id DESC LIMIT 1",
        [userId]
      );
      if (last?.event_type !== "KYC_FRONT_RECEIVED") throw evidenceConflict();
      await archiveReview(conn, app, userId);
    }
    const enforcedDocType = "PASSPORT";
    const normalized = normalizeDocNumber(input.docNumber);
    const docHash = hashDocNumber(normalized);
    // A four-character identifier must never be its own plaintext hint.
    const last4 = normalized.length > 4 ? normalized.slice(-4) : null;
    const enc = encryptDocNumber(normalized);

await conn.execute(`
  UPDATE kyc_applications
  SET
    full_name = :fullName,
    dob = :dob,
    country = :country,
    doc_type = :docType,
    doc_number_hash = :docHash,
    doc_number_last4 = :last4,
    doc_number_enc = :enc,
    doc_number_iv = :iv,
    doc_number_tag = :tag,
    status = 'PENDING',
    reviewed_by = NULL,
    review_notes = NULL,
    submitted_at = NOW()
  WHERE user_id = :userId
`, {
  userId,
  fullName: input.fullName || null,
  dob: input.dob || null,
  country: input.country || null,
  docType: enforcedDocType || null,
  docHash,
  last4,
  enc: enc.ciphertext,
  iv: enc.iv,
  tag: enc.tag,
});


    await logSecurityEvent({
      userId,
      eventType: "KYC_SUBMITTED",
      ctx,
      metadata: { docType: enforcedDocType, ...evidence },
    }, conn);
    await conn.commit();

    return { status: "PENDING" };
  } catch (e) {
    await conn.rollback();

    if (e && (e.code === "ER_DUP_ENTRY" || String(e.message || "").includes("Duplicate"))) {
      await logSecurityEvent({ userId, eventType: "KYC_SUBMIT_FAIL_DUPLICATE_DOC", ctx });
      throw Object.assign(new Error("Document already used"), { status: 409 });
    }

    await logSecurityEvent({
      userId,
      eventType: "KYC_SUBMIT_FAIL",
      ctx,
      metadata: { status: e?.status || 500 },
    });

    throw e;
  } finally {
    conn.release();
  }
}

// ✅ Admin approve/reject + wallet gating
async function reviewKyc({ adminUserId, userId, decision, notes }, ctx) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // ensure row exists
    await conn.execute(`INSERT IGNORE INTO kyc_applications (user_id) VALUES (:userId)`, { userId });

    const [rows] = await conn.execute(
      `
      SELECT id, status
      FROM kyc_applications
      WHERE user_id = :userId
      FOR UPDATE
      `,
      { userId }
    );

    if (!rows.length) throw Object.assign(new Error("KYC application not found"), { status: 404 });

    const app = rows[0];
    if (app.status !== "PENDING") {
      throw Object.assign(new Error(`KYC is not pending (current=${app.status})`), { status: 409 });
    }

    if (decision === "APPROVE") {
      await requireBoundFront(conn, app, userId, "KYC_SUBMITTED");
    }
    const newStatus = decision === "APPROVE" ? "APPROVED" : "REJECTED";

    await conn.execute(
      `
      UPDATE kyc_applications
      SET status = :newStatus,
          reviewed_by = :adminUserId,
          review_notes = :notes
      WHERE user_id = :userId
      `,
      { userId, newStatus, adminUserId, notes: notes || null }
    );

    // Wallet enforcement (assumes defaults exist / columns exist as in your wallet module)
    await conn.execute(
      `INSERT IGNORE INTO wallets (user_id, balance, currency, status)
       VALUES (:userId, 0.00, :currency, 'LOCKED')`,

       { userId, currency: env.WALLET_CURRENCY }

    );

    if (newStatus === "APPROVED") {
      await conn.execute(`UPDATE wallets SET status='ACTIVE' WHERE user_id = :userId`, { userId });
    } else {
      await conn.execute(`UPDATE wallets SET status='LOCKED' WHERE user_id = :userId`, { userId });
    }

    await logSecurityEvent({
      userId,
      eventType: newStatus === "APPROVED" ? "KYC_APPROVED" : "KYC_REJECTED",
      ctx,
      metadata: { reviewedBy: adminUserId },
    }, conn);
    await conn.commit();

    return { status: newStatus };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// ✅ Admin UI list (reads from VIEW for safety)
async function listApplications({ status, limit = 50, offset = 0 }) {
  const lim = Math.trunc(Math.max(1, Math.min(200, Number(limit) || 50)));
  const off = Math.trunc(Math.max(0, Number(offset) || 0));

  const [rows] = await pool.execute(
    `
    SELECT
      user_id, level, status, full_name, dob, country, doc_type,
      submitted_at, reviewed_by, review_notes, updated_at
    FROM v_admin_kyc_applications
    WHERE (:status IS NULL OR status = :status)
    ORDER BY
      CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END,
      submitted_at DESC,
      updated_at DESC
    LIMIT ${lim} OFFSET ${off}
    `,
    { status: status ?? null }
  );

  return { limit: lim, offset: off, items: rows };


}

async function revealDocNumberForAdmin(adminUserId, userId, ctx) {
  const [rows] = await pool.execute(
    `SELECT doc_number_enc, doc_number_iv, doc_number_tag FROM kyc_applications WHERE user_id = :userId LIMIT 1`,
    { userId }
  );
  if (!rows.length) throw Object.assign(new Error("KYC application not found"), { status: 404 });

  const r = rows[0];
  if (!r.doc_number_enc || !r.doc_number_iv || !r.doc_number_tag) {
    throw Object.assign(new Error("No encrypted doc number stored"), { status: 409 });
  }

  const docNumber = decryptDocNumber({
    ciphertext: Buffer.from(r.doc_number_enc),
    iv: Buffer.from(r.doc_number_iv),
    tag: Buffer.from(r.doc_number_tag),
  });

  await logSecurityEvent({
    userId: adminUserId,
    eventType: "KYC_DOC_NUMBER_REVEALED",
    ctx,
    metadata: { targetUserId: userId },
  });

  return { docNumber };
}


// ✅ Admin: list KYC documents for a user (by userId)
async function listKycDocumentsForAdmin({ userId }) {
  const conn = await pool.getConnection();
  try {
    const [apps] = await conn.query(`SELECT id FROM kyc_applications WHERE user_id=? LIMIT 1`, [userId]);
    if (!apps.length) return { items: [] };

    const [rows] = await conn.query(
      `SELECT id, doc_side, mime_type, file_size, sha256, created_at
         FROM kyc_documents
        WHERE kyc_application_id=?
        ORDER BY created_at DESC, id DESC`,
      [apps[0].id]
    );
    return { items: rows };
  } finally {
    conn.release();
  }
}

// Only authenticated reviewers reach this method. Verify before emitting any bytes.
async function getKycDocumentFileForAdmin({ id, adminUserId }) {
  const conn = await pool.getConnection();
  let bytes;
  try {
    const [[doc]] = await conn.execute(
      `SELECT d.storage_key, d.doc_side, d.mime_type, d.file_size, d.sha256,
              d.kyc_application_id, a.user_id
         FROM kyc_documents d JOIN kyc_applications a ON a.id = d.kyc_application_id
        WHERE d.id = ? LIMIT 1`, [id]);
    if (!doc) throw Object.assign(new Error("Not found"), { status: 404 });
    try {
      bytes = await vault.read(uploadsRoot(), doc);
    } catch (error) {
      await logSecurityEvent({ userId: adminUserId, eventType: "KYC_FILE_DENIED",
        metadata: { documentId: id, unavailable: error.status === 503 } }, conn);
      throw error;
    }
    await logSecurityEvent({ userId: adminUserId, eventType: "KYC_FILE_VERIFIED",
      metadata: { documentId: id } }, conn);
    return { mime_type: doc.mime_type, bytes };
  } catch (error) {
    bytes?.fill(0);
    throw error;
  } finally {
    conn.release();
  }
}


module.exports = {
  submitKyc,
  getKycStatus,
  storeKycDocument,

  // Admin
  listApplications,
  reviewKyc,
  revealDocNumberForAdmin,
  listKycDocumentsForAdmin,
  getKycDocumentFileForAdmin,
};
