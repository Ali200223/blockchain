const request = require("supertest");

const crypto = require("node:crypto");
const { openDisposable } = require("./disposableDatabase");
let pool, app;

function uniqEmail() {
  return `smoke_${Date.now()}_${Math.floor(Math.random() * 1e9)}@test.local`;
}

function uniqPhone() {
  return `+39${Math.floor(100000000 + Math.random() * 900000000)}`;
}

async function registerAndLogin({ deviceId }) {
  const email = uniqEmail();
  const password = crypto.randomBytes(24).toString("hex");
  const phone = uniqPhone();

  await request(app)
    .post("/api/auth/register")
    .set("x-device-id", deviceId)
    .send({ email, password, phone })
    .expect(201);

  const loginRes = await request(app)
    .post("/api/auth/login")
    .set("x-device-id", deviceId)
    .send({ email, password })
    .expect(200);

  const access = loginRes.body?.tokens?.access;
  expect(typeof access).toBe("string");

  return { email, password, phone, access };
}

describe("Smoke", () => {
  beforeAll(async () => {
    pool = await openDisposable(process.env);
    const secret = () => crypto.randomBytes(32).toString("hex");
    const env = {
      JWT_ACCESS_SECRET: secret(), JWT_REFRESH_SECRET: secret(),
      JWT_ACCESS_TTL_SECONDS: 900, JWT_REFRESH_TTL_SECONDS: 3600,
      KYC_DOC_NUMBER_SALT: secret(), KYC_DOC_ENC_KEY_BASE64: crypto.randomBytes(32).toString("base64"),
      WALLET_CURRENCY: "USDT",
    };
    jest.doMock("../src/config/env", () => ({ env }));
    jest.doMock("../src/config/mysql", () => ({ pool }));
    jest.doMock("../src/config/mongo", () => ({}));
    // Keep even synthetic uploads inside the verified fixture directory.
    const path = require("node:path");
    const fs = require("node:fs");
    process.env.KYC_FILE_KEY_DIR = fs.mkdtempSync(path.join(path.dirname(process.env.SMOKE_SOCKET), "vault-"));
    fs.writeFileSync(path.join(process.env.KYC_FILE_KEY_DIR, "v1.key"), crypto.randomBytes(32),
      { mode: 0o600, flag: "wx" });
    jest.doMock("path", () => ({
      ...path,
      resolve: (...parts) => parts[1] === "../../../../uploads/kyc"
        ? path.join(path.dirname(process.env.SMOKE_SOCKET), "uploads")
        : path.resolve(...parts),
    }));
    ({ app } = require("../src/app"));
  });

  afterAll(async () => {
    await pool?.end();
  });

  test("login -> features returns ok", async () => {
    const did = "jest-device-1";
    const { access } = await registerAndLogin({ deviceId: did });

    const featuresRes = await request(app)
      .get("/api/security/me/features")
      .set("Authorization", `Bearer ${access}`)
      .set("x-device-id", did)
      .expect(200);

    expect(featuresRes.body.ok).toBe(true);
    expect(featuresRes.body.features).toBeTruthy();
  });

  async function attachFront(user) {
    await request(app).post("/api/kyc/documents")
      .set("Authorization", `Bearer ${user.access}`)
      .field("docSide", "FRONT")
      .attach("file", Buffer.from("%PDF-1.4\nSynthetic fixture\n%%EOF"), "fixture.pdf")
      .expect(200);
  }

  test("kyc submit duplicate doc -> 409", async () => {
    const docPayload = {
      fullName: "Test User",
      dob: "1990-01-01",
      country: "US",
      docType: "PASSPORT",
      docNumber: `AA${Date.now()}${Math.floor(Math.random() * 1000)}`,
    };

    const u1 = await registerAndLogin({ deviceId: "jest-device-dup-1" });
    await attachFront(u1);
    await request(app)
      .post("/api/kyc/submit")
      .set("Authorization", `Bearer ${u1.access}`)
      .set("x-device-id", "jest-device-dup-1")
      .send(docPayload)
      .expect(200);

    const u2 = await registerAndLogin({ deviceId: "jest-device-dup-2" });
    await attachFront(u2);
    const dup = await request(app)
      .post("/api/kyc/submit")
      .set("Authorization", `Bearer ${u2.access}`)
      .set("x-device-id", "jest-device-dup-2")
      .send(docPayload)
      .expect(409);

    expect(dup.body.ok).toBe(false);
  });
});
