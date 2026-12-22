import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { kycApi } from "../api/kycApi";
import { FEATURES } from "../config/features";

import AuthShell from "../components/auth/AuthShell.jsx";
import TextField from "../components/common/TextField.jsx";
import Button from "../components/common/Button.jsx";
import Alert from "../components/common/Alert.jsx";

import ui from "./auth/AuthForms.module.css";

const DOC_TYPE = "PASSPORT";
const MAX_FILE_BYTES = 5 * 1024 * 1024; // Matches the multipart limit

// --- Backend-aligned checks (submitKycSchema) ---
const NAME_RE = /^[\p{L}\p{M} .'-]+$/u;
const DOB_RE = /^\d{4}-\d{2}-\d{2}$/; //  YYYY-MM-DD 
const ISO2_RE = /^[A-Za-z]{2}$/; //  2-letter ISO country code

function normalizeCountryISO2(v) {
  return String(v || "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 2);
}

function normalizeDocNumber(v) {
  // backend: toUpperCase + remove whitespace
  return String(v || "").toUpperCase().replace(/\s+/g, "");
}

function safeTrim(v) {
  return String(v || "").trim();
}

function isImageFile(file) {
  return !!file?.type?.startsWith("image/");
}

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) 
    return "";
  const units = ["B", "KB", "MB", "GB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export default function Kyc() {
  const navigate = useNavigate();

  // form state
  const [fullName, setFullName] = useState("");
  const [dob, setDob] = useState(""); // YYYY-MM-DD
  const [country, setCountry] = useState(""); // ISO2
  const [docNumber, setDocNumber] = useState("");

  // passport FRONT file
  const [passportFile, setPassportFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");

  // ui state
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState({
    fullName: false,
    dob: false,
    country: false,
    docNumber: false,
    passport: false,
  });

  // image preview
  useEffect(() => {
    if (!passportFile || !isImageFile(passportFile)) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(passportFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [passportFile]);

  // --- validation aligned to backend ---
  const errors = useMemo(() => {
    const name = safeTrim(fullName);
    const dobVal = safeTrim(dob);
    const c = safeTrim(country);
    const doc = safeTrim(docNumber);

    const nameErr = !name
      ? "Full name is required."
      : name.length < 3
      ? "Full name must be at least 3 characters."
      : name.length > 120
      ? "Full name must be at most 120 characters."
      : !NAME_RE.test(name)
      ? "Name contains invalid characters."
      : "";

    const dobErr = !dobVal
      ? "Date of birth is required."
      : !DOB_RE.test(dobVal)
      ? "Use YYYY-MM-DD."
      : "";

    const normalizedCountry = normalizeCountryISO2(c);
    const countryErr = !c
      ? "Country is required."
      : normalizedCountry.length !== 2 || !ISO2_RE.test(normalizedCountry)
      ? "Enter a valid 2-letter country code (e.g. US)."
      : "";

    const normalizedDoc = normalizeDocNumber(doc);
    const docErr = !doc
      ? "Document number is required."
      : normalizedDoc.length < 4
      ? "Document number must be at least 4 characters."
      : normalizedDoc.length > 40
      ? "Document number must be at most 40 characters."
      : "";

    const passErr = !passportFile
      ? "Passport photo is required."
      : !["image/jpeg", "image/png", "application/pdf"].includes(passportFile.type)
      ? "Choose a JPG, PNG or PDF file."
      : passportFile.size >= MAX_FILE_BYTES
      ? "File must be smaller than 5 MB."
      : "";

    return {
      fullName: nameErr,
      dob: dobErr,
      country: countryErr,
      docNumber: docErr,
      passport: passErr,
    };
  }, [fullName, dob, country, docNumber, passportFile]);

  const canSubmit = useMemo(() => {
    if (loading) return false;
    return (
      !errors.fullName &&
      !errors.dob &&
      !errors.country &&
      !errors.docNumber &&
      !errors.passport
    );
  }, [loading, errors]);

  const showError = (key) => (touched[key] ? errors[key] : "");

  const markTouchedAll = () =>
    setTouched({
      fullName: true,
      dob: true,
      country: true,
      docNumber: true,
      passport: true,
    });

  const onSubmit = async (e) => {
    e.preventDefault();
    setErr("");
    markTouchedAll();
    if (!canSubmit) return;

    setLoading(true);
    try {
      // 1) upload passport FRONT
      await kycApi.uploadDocument({ docSide: "FRONT", file: passportFile });

      // 2) submit KYC fields (backend will transform country/docNumber too)
      const payload = {
        fullName: safeTrim(fullName),
        dob: safeTrim(dob),
        country: normalizeCountryISO2(country),
        docType: DOC_TYPE,
        docNumber: normalizeDocNumber(docNumber),
      };

      await kycApi.submit(payload);

      navigate(FEATURES.WALLET ? "/" : "/dashboard", { replace: true });
    } catch (ex) {
      console.error("KYC Error:");
      setErr(
        ex.response?.data?.message ||
          ex.response?.data?.error ||
          "KYC submission failed."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Identity verification"
      subtitle="Enter your details and upload a clear passport photo."
    >
      <div className={ui.stepper}>
        <div className={`${ui.step} ${ui.stepDone}`}>1</div>
        <div className={ui.stepLine} />
        <div className={`${ui.step} ${ui.stepActive}`}>2</div>
        <div className={ui.stepText}>
          <div className={ui.stepTitle}>Step 2 of 2</div>
          <div className={ui.stepSub}>Verification</div>
        </div>
      </div>

      {err ? <Alert>{err}</Alert> : null}

      <form onSubmit={onSubmit} className={ui.form} noValidate>
        <TextField
          label="Full name"
          placeholder="As on your passport"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, fullName: true }))}
          error={showError("fullName")}
          hint="Minimum 3 characters. Letters and common punctuation only."
        />

        <TextField
          label="Date of birth"
          placeholder="YYYY-MM-DD"
          value={dob}
          onChange={(e) => setDob(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, dob: true }))}
          error={showError("dob")}
          inputMode="numeric"
          hint="Format: YYYY-MM-DD"
        />

        <TextField
          label="Country"
          placeholder="US"
          value={country}
          onChange={(e) => setCountry(normalizeCountryISO2(e.target.value))}
          onBlur={() => setTouched((t) => ({ ...t, country: true }))}
          error={showError("country")}
          maxLength={2}
          hint="2-letter ISO code (e.g. US, IT, IN)"
        />

        <TextField label="Document type" value="Passport" disabled />

        <TextField
          label="Document number"
          placeholder="Exactly as on passport"
          value={docNumber}
          onChange={(e) => setDocNumber(normalizeDocNumber(e.target.value))}
          onBlur={() => setTouched((t) => ({ ...t, docNumber: true }))}
          error={showError("docNumber")}
          hint="4–40 characters. We’ll auto-capitalize and remove spaces."
        />

        {/* Upload Card */}
        <div
          style={{
            border: "1px solid rgba(255,255,255,0.08)",
            background: "rgba(255,255,255,0.03)",
            borderRadius: 14,
            padding: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
            <div style={{ fontWeight: 800 }}>Passport photo (front)</div>
            <div style={{ fontSize: 12, opacity: 0.8 }}>
              JPG/PNG/PDF • under {formatBytes(MAX_FILE_BYTES)}
            </div>
          </div>

          <div style={{ marginTop: 10 }}>
            <label
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                cursor: "pointer",
                padding: "10px 12px",
                borderRadius: 12,
                border: "1px dashed rgba(255,255,255,0.14)",
                background: "rgba(0,0,0,0.12)",
              }}
            >
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <span style={{ fontSize: 18 }}>📄</span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    {passportFile ? "Replace file" : "Upload file"}
                  </div>
                  <div style={{ fontSize: 12, opacity: 0.75 }}>
                    {passportFile
                      ? `${passportFile.name} • ${formatBytes(passportFile.size)}`
                      : "Choose a clear photo of the passport bio page."}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", gap: 8 }}>
                {passportFile ? (
                  <button
                    type="button"
                    className={ui.linkBtn}
                    onClick={(e) => {
                      e.preventDefault();
                      setPassportFile(null);
                      setTouched((t) => ({ ...t, passport: true }));
                    }}
                  >
                    Remove
                  </button>
                ) : null}
                <span style={{ fontSize: 12, opacity: 0.75 }}>Browse</span>
              </div>

              <input
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                style={{ display: "none" }}
                onChange={(e) => {
                  setTouched((t) => ({ ...t, passport: true }));
                  setPassportFile(e.target.files?.[0] || null);
                }}
                onBlur={() => setTouched((t) => ({ ...t, passport: true }))}
              />
            </label>

            {showError("passport") ? (
              <div style={{ marginTop: 10 }}>
                <Alert>{showError("passport")}</Alert>
              </div>
            ) : null}

            {passportFile ? (
              <div style={{ marginTop: 12 }}>
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="Passport preview"
                    style={{
                      width: "100%",
                      maxWidth: 420,
                      borderRadius: 12,
                      display: "block",
                      border: "1px solid rgba(255,255,255,0.08)",
                    }}
                  />
                ) : (
                  <div style={{ fontSize: 12, opacity: 0.8 }}>
                    Preview not available for this file type. (PDF selected)
                  </div>
                )}

                <div style={{ marginTop: 10, fontSize: 12, opacity: 0.85 }}>
                  Tips: make sure the photo page is readable, no glare, and all corners visible.
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <Button type="submit" disabled={!canSubmit}>
          {loading ? "Submitting..." : "Submit Verification"}
        </Button>

        <div className={ui.footer} style={{ marginTop: 14 }}>
          We will review your details shortly.
        </div>
      </form>
    </AuthShell>
  );
}