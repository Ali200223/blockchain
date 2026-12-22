import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

import { authApi } from "../api/authApi";

import AuthShell from "../components/auth/AuthShell.jsx";
import TextField from "../components/common/TextField.jsx";
import Button from "../components/common/Button.jsx";
import Alert from "../components/common/Alert.jsx";
import { normalizeEmail } from "../utils/authValidation.js";

import ui from "./auth/AuthForms.module.css";

// --------------------
// Frontend rules
// - Email local-part (before @) must be >= 7
// - Password 12–72
// - Phone length 6–30
// --------------------
const EMAIL_LOCAL_MIN = 7;
const PASS_MIN = 12;
const PASS_MAX = 72;
const PHONE_MIN = 6;
const PHONE_MAX = 30;



function normalizePhone(v) {
  return String(v || "").trim();
}

function validateEmailStrict(v) {
  const email = normalizeEmail(v);
  if (!email) 
    return "Email is required.";

  // basic valid email format (sane UI-level check)
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email); // valid emails are like hello@example.com
  if (!ok) 
    return "Enter a valid email address (e.g., hello12@gmail.com).";

  const local = email.split("@")[0] || ""; // part before @
  if (local.length < EMAIL_LOCAL_MIN)
    return `Email name before @ must be at least ${EMAIL_LOCAL_MIN} characters.`; // must be > 7 before @

  return "";
}

function validatePhoneLen(v) {
  const p = normalizePhone(v);
  if (!p) 
    return "Phone is required.";
  if (p.length < PHONE_MIN) 
    return `Phone is too short (min ${PHONE_MIN}).`;
  if (p.length > PHONE_MAX) 
    return `Phone is too long (max ${PHONE_MAX}).`;
  return "";
}

function validatePasswordLen(v) {
  const p = String(v || "");
  if (!p) 
    return "Password is required.";
  if (p.length < PASS_MIN) 
    return `Password must be at least ${PASS_MIN} characters.`;
  if (p.length > PASS_MAX) 
    return `Password must be at most ${PASS_MAX} characters.`;
  return "";
}

export default function Register() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const location = useLocation();
  const next = new URLSearchParams(location.search).get("next") || "/dashboard";

  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [agree, setAgree] = useState(false);

  const [show1, setShow1] = useState(false);
  const [show2, setShow2] = useState(false);

  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState({});

  // --- Validation Logic ---
  const emailError = useMemo(
    () => (!touched.email ? "" : validateEmailStrict(email)),
    [email, touched.email]
  );

  const phoneError = useMemo(
    () => (!touched.phone ? "" : validatePhoneLen(phone)),
    [phone, touched.phone]
  );

  const passwordError = useMemo(
    () => (!touched.password ? "" : validatePasswordLen(password)),
    [password, touched.password]
  );

  const confirmError = useMemo(() => {
    if (!touched.confirm) return "";
    if (!confirm) return "Please confirm your password.";
    return confirm === password ? "" : "Passwords do not match.";
  }, [confirm, password, touched.confirm]);

  const agreeError = useMemo(
    () => (!touched.agree ? "" : agree ? "" : "Please accept the terms."),
    [agree, touched.agree]
  );

  const canSubmit =
    !loading &&
    !emailError && // !"" → true (empty string → “falsy”, NOT → true)
    !phoneError &&
    !passwordError &&
    !confirmError &&
    !agreeError &&
    normalizeEmail(email) &&
    normalizePhone(phone) &&
    password &&
    confirm &&
    agree;

  const onSubmit = async (e) => {
    e.preventDefault();
    setErr("");

    // show errors if user tries submit early
    setTouched((t) => ({
      ...t,
      email: true,
      phone: true,
      password: true,
      confirm: true,
      agree: true,
    }));

    if (!canSubmit) 
      return;

    setLoading(true);
    try {
      const cleanEmail = normalizeEmail(email);
      const cleanPhone = normalizePhone(phone);

      // 1) Register
      await authApi.register({
        email: cleanEmail,
        phone: cleanPhone,
        password,
      });

      // 2) Auto-login
      const loginRes = await authApi.login({
        email: cleanEmail,
        password,
      });

  
      const access = loginRes?.tokens?.access;
      const refresh = loginRes?.tokens?.refresh;

      if (!access) 
        throw new Error("Registration successful, but auto-login failed.");

      login(access, refresh);

      // 3) Go to KYC
      navigate("/kyc", { replace: true });
    } catch (ex) {
      console.error("Registration Error:");
      setErr(
        ex.response?.data?.error ||
          ex.response?.data?.message ||
          "Registration failed. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Create account" subtitle="Create your account in under a minute.">
      {err ? <Alert>{err}</Alert> : null}

      <div className={ui.topMeta}>
        <div className={ui.metaRow}>
          <span className={ui.badge}>Create account</span>
          <span className={ui.badgeSoft}>Secure</span>
          <span className={ui.metaNote}>Next: verify identity (KYC)</span>
        </div>
        <div className={ui.stepperMini}>
          <div className={`${ui.stepDot} ${ui.stepDotActive}`}>1</div>
          <div className={ui.stepLineMini} />
          <div className={`${ui.stepDot} ${ui.stepDotNext}`}>2</div>
          <div className={ui.stepTextMini}>
            <div className={ui.stepTitleMini}>Step 1 of 2</div>
            <div className={ui.stepSubMini}>Account</div>
          </div>
        </div>
      </div>

      <form onSubmit={onSubmit} className={ui.form} noValidate>
        <TextField
          label="Email"
          type="email"
          placeholder="hello12@gmail.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, email: true }))}
          error={emailError}
          autoComplete="email"
          hint={`Name before @ must be ≥ ${EMAIL_LOCAL_MIN} chars`}
        />

        <TextField
          label="Phone"
          type="tel"
          placeholder="+1234567890"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
          error={phoneError}
          hint={`Length ${PHONE_MIN}–${PHONE_MAX} characters`}
          autoComplete="tel"
        />

        <TextField
          label="Password"
          type={show1 ? "text" : "password"}
          placeholder={`Min ${PASS_MIN} chars`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, password: true }))}
          error={passwordError}
          right={
            <button
              type="button"
              className={ui.linkBtn}
              onClick={() => setShow1((s) => !s)}
              aria-label={show1 ? "Hide password" : "Show password"}
            >
              {show1 ? "Hide" : "Show"}
            </button>
          }
          autoComplete="new-password"
        />

        <TextField
          label="Confirm password"
          type={show2 ? "text" : "password"}
          placeholder="Repeat password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
          error={confirmError}
          right={
            <button
              type="button"
              className={ui.linkBtn}
              onClick={() => setShow2((s) => !s)}
              aria-label={show2 ? "Hide password" : "Show password"}
            >
              {show2 ? "Hide" : "Show"}
            </button>
          }
          autoComplete="new-password"
        />

        <div className={`${ui.rowBetween} ${ui.leftRow}`}>
          <label className={ui.check}>
            <input
              type="checkbox"
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
              onBlur={() => setTouched((t) => ({ ...t, agree: true }))}
            />
            I agree to the{" "}
            <a className={ui.link} href="#terms" onClick={(e) => e.preventDefault()}>
              Terms
            </a>{" "}
            and{" "}
            <a className={ui.link} href="#privacy" onClick={(e) => e.preventDefault()}>
              Privacy Policy
            </a>
          </label>
        </div>
        {agreeError ? <div className={ui.errorInline}>{agreeError}</div> : null}

        <Button type="submit" disabled={!canSubmit}>
          {loading ? "Creating Account..." : "Create Account"}
        </Button>

        <div className={ui.footer}>
          Already have an account?{" "}
          <Link className={ui.link} to={`/login?next=${encodeURIComponent(next)}`}>
            Sign in
          </Link>
        </div>
      </form>
    </AuthShell>
  );
}