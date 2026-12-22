// Local v1 envelope. The storage suffix determines the format, never the contents.
const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { env } = require("../../config/env");

const MAX = 5 * 1024 * 1024;
const MAGIC = Buffer.from("KYC1");
const HEADER = 8 + 60 + 28; // version + key ID, sealed 32-byte key, content IV and tag
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const EXT = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
const fault = (status = 409) => Object.assign(new Error("Document unavailable"), { status });
const hash = data => crypto.createHash("sha256").update(data).digest("hex");

async function checkedDirectory(dir, create = false) {
  if (create) {
    try { await fsp.mkdir(dir, { mode: 0o700 }); }
    catch (err) { if (err.code !== "EEXIST") throw err; }
  }
  const stat = await fsp.lstat(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o022) ||
      await fsp.realpath(dir) !== dir) throw fault();
}

async function readExact(file, length, secret = false) {
  const fd = await fsp.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = await fd.stat();
    if (!st.isFile() || st.uid !== process.getuid() || st.size !== length ||
        (st.mode & (secret ? 0o077 : 0o022)) || (secret && st.nlink !== 1)) throw fault();
    const bytes = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await fd.read(bytes, offset, length - offset, offset);
      if (!bytesRead) throw fault();
      offset += bytesRead;
    }
    if ((await fd.stat()).size !== length) throw fault();
    return bytes;
  } finally { await fd.close(); }
}

async function wrappingKey(id) {
  let key;
  try {
    if (!Number.isInteger(id) || id < 1 || id > 65535) throw fault();
    const service = process.env.KYC_FILE_KEYCHAIN_SERVICE;
    const directory = process.env.KYC_FILE_KEY_DIR;
    if (service) {
      if (directory || process.platform !== "darwin") throw fault();
      // Keychain returns the Base64 secret via a private pipe, never an argument.
      const { stdout } = await promisify(execFile)("/usr/bin/security",
        ["find-generic-password", "-s", service, "-a", `kyc-v${id}`, "-w"],
        { timeout: 5000, maxBuffer: 256, encoding: "buffer" });
      try { key = Buffer.from(stdout.toString("ascii").trim(), "base64"); }
      finally { stdout.fill(0); }
    } else {
      if (!directory && process.env.NODE_ENV === "test") throw fault();
      const dir = directory || path.join(os.homedir(), ".local/share/blockchain-kyc-keys");
      if (!path.isAbsolute(dir) || dir !== path.resolve(dir)) throw fault();
      await checkedDirectory(dir);
      if ((await fsp.stat(dir)).mode & 0o077) throw fault();
      key = await readExact(path.join(dir, `v${id}.key`), 32, true);
    }
    if (key.length !== 32 || key.equals(Buffer.from(env.KYC_DOC_ENC_KEY_BASE64, "base64"))) throw fault();
    return key;
  } catch {
    key?.fill(0);
    throw fault(503);
  }
}

function seal(key, data, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  c.setAAD(aad);
  const ciphertext = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ciphertext]);
}

function authenticate(key, blob, aad) {
  const d = crypto.createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(aad);
  d.setAuthTag(blob.subarray(12, 28));
  const pending = d.update(blob.subarray(28));
  try {
    d.final(); // GCM emits no trailing plaintext. Nothing is returned before authentication.
    return pending;
  } catch {
    pending.fill(0);
    throw fault();
  }
}

function context(doc, purpose, id) {
  return Buffer.from(JSON.stringify(["kyc-v1", purpose, id, doc.storage_key,
    String(doc.kyc_application_id), doc.user_id, doc.doc_side, doc.mime_type, doc.file_size, doc.sha256]));
}

async function envelope(doc, content, writing) {
  const head = writing ? Buffer.alloc(8) : content.subarray(0, 8);
  if (writing) {
    MAGIC.copy(head);
    head.writeUInt32BE(Number(process.env.KYC_FILE_KEY_VERSION || 1), 4);
  }
  if (!head.subarray(0, 4).equals(MAGIC)) throw fault();
  const id = head.readUInt32BE(4);
  const kek = await wrappingKey(id);
  let dataKey;
  try {
    const wrap = context(doc, "wrap", id);
    const aad = context(doc, "content", null);
    if (writing) {
      dataKey = crypto.randomBytes(32);
      return Buffer.concat([head, seal(kek, dataKey, wrap), seal(dataKey, content, aad)]);
    }
    dataKey = authenticate(kek, content.subarray(8, 68), wrap);
    return authenticate(dataKey, content.subarray(68), aad);
  } finally {
    kek.fill(0);
    dataKey?.fill(0);
  }
}

async function location(root, doc, create) {
  const { storage_key: key, user_id: user, file_size: size, doc_side: side } = doc;
  if (!UUID.test(user) || !["FRONT", "BACK", "SELFIE"].includes(side) ||
      !Object.hasOwn(EXT, doc.mime_type) || !Number.isSafeInteger(size) || size <= 0 || size > MAX ||
      !Number.isSafeInteger(Number(doc.kyc_application_id)) || Number(doc.kyc_application_id) <= 0) throw fault();
  const name = key.slice(user.length + 1, user.length + 37);
  const base = `${user}/${name}_${side}.`;
  const legacy = key === base + EXT[doc.mime_type];
  if (!UUID.test(name) || (!legacy && key !== base + "kyc1") || (legacy && create)) throw fault();
  const dir = path.join(root, user);
  for (const folder of [path.dirname(root), root, dir]) await checkedDirectory(folder, create);
  return { target: path.join(root, key), dir, legacy };
}

async function write(root, doc, bytes) {
  const { target, dir } = await location(root, doc, true);
  if (bytes.length !== doc.file_size || hash(bytes) !== doc.sha256) throw fault();
  const encrypted = await envelope(doc, bytes, true);
  const tmp = path.join(dir, `.${crypto.randomUUID()}.pending`);
  const fd = await fsp.open(tmp, "wx", 0o600);
  try {
    try { await fd.writeFile(encrypted); await fd.sync(); }
    finally { await fd.close(); }
    // Same-directory hard link publishes atomically without overwriting an existing file.
    await fsp.link(tmp, target);
    const directory = await fsp.open(dir, "r");
    try { await directory.sync(); } finally { await directory.close(); }
    return target;
  } finally { await fsp.unlink(tmp).catch(() => {}); }
}

async function read(root, doc) {
  try {
    const { target, legacy } = await location(root, doc, false);
    const blob = await readExact(target, doc.file_size + (legacy ? 0 : HEADER));
    const data = legacy ? blob : await envelope(doc, blob, false);
    if (data.length !== doc.file_size || hash(data) !== doc.sha256) {
      data.fill(0);
      throw fault();
    }
    return data;
  } catch (e) {
    throw fault(e.status === 503 ? 503 : 409);
  }
}

module.exports = { write, read };
