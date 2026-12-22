import React, { useEffect, useMemo, useState } from "react";
import { kycApi } from "../../../api/kycApi";
import styles from "../AdminDashboard.module.css";

const fmtDateTime = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString();
};

const shortId = (id) => {
  if (!id) return "—";
  const s = String(id);
  if (s.length <= 14) return s;
  return `${s.slice(0, 8)}…${s.slice(-6)}`;
};

const shortHash = (h) => {
  if (!h) return "—";
  const s = String(h);
  if (s.length <= 16) return s;
  return `${s.slice(0, 6)}…${s.slice(-6)}`;
};

const statusClass = (s) => {
  const v = String(s || "").toUpperCase();
  if (v === "PENDING") return styles.statusPending;
  if (v === "APPROVED") return styles.statusApproved;
  if (v === "REJECTED") return styles.statusRejected;
  if (v === "NOT_SUBMITTED") return styles.statusNeutral;
  return styles.statusNeutral;
};

const copyToClipboard = async (text) => {
  try {
    await navigator.clipboard.writeText(String(text ?? ""));
  } catch { /* Optional browser operation. The review remains usable. */ }
};

// best-effort docSide normalization
const docSideOf = (d) => String(d?.doc_side ?? d?.docSide ?? "").toUpperCase();

const isPendingStatus = (s) => String(s || "").toUpperCase() === "PENDING";

// ---- FIX: robust doc hash extraction (backend key variations) ----
const getDocHash = (r) => {
  // support multiple possible keys from views / serializers
  return (
    r?.doc_number_hash ??
    r?.docNumberHash ??
    r?.doc_hash ??
    r?.docHash ??
    r?.document_hash ??
    r?.documentHash ??
    null
  );
};

function Drawer({ open, onClose, title, children }) {
  if (!open) return null;
  return (
    <div className={styles.drawerOverlay}>
      <div className={styles.drawerBackdrop} onClick={onClose} />
      <div className={styles.drawerPanel}>
        <div className={styles.drawerHeader}>
          <div className={styles.drawerTitle}>{title}</div>
          <button className={styles.btnGhost} onClick={onClose} type="button">
            Close
          </button>
        </div>
        <div className={styles.drawerBody}>{children}</div>
      </div>
    </div>
  );
}

function ConfirmModal({
  open,
  title,
  message,
  confirmText,
  variant,
  onCancel,
  onConfirm,
}) {
  if (!open) return null;
  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalBackdrop} onClick={onCancel} />
      <div className={styles.modalCard}>
        <div className={styles.modalTitle}>{title}</div>
        <div className={styles.modalMsg}>{message}</div>
        <div className={styles.modalActions}>
          <button className={styles.btnSecondary} onClick={onCancel} type="button">
            Cancel
          </button>
          <button
            className={variant === "danger" ? styles.btnDanger : styles.btnPrimary}
            onClick={onConfirm}
            type="button"
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

function InfoModal({ open, title, message, onClose, actions }) {
  if (!open) return null;
  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalBackdrop} onClick={onClose} />
      <div className={styles.modalCard} style={{ maxWidth: 720, width: "92%" }}>
        <div className={styles.modalTitle}>{title}</div>
        <div className={styles.modalMsg} style={{ whiteSpace: "pre-wrap" }}>
          {message}
        </div>
        <div className={styles.modalActions}>
          {actions ? actions : null}
          <button className={styles.btnPrimary} onClick={onClose} type="button">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function DocumentModal({ open, title, url, isImage, onClose }) {
  const viewportRef = React.useRef(null);
  const [zoom, setZoom] = useState(1);
  const [fitZoom, setFitZoom] = useState(1);
  const [rotate, setRotate] = useState(0);

  // A new document mounts a fresh viewport with its own zoom.

  if (!open) return null;

  const zoomIn = () => setZoom((z) => Math.min(5, Math.round((z + 0.25) * 100) / 100));
  const zoomOut = () => setZoom((z) => Math.max(0.1, Math.round((z - 0.25) * 100) / 100));
  const reset = () => {
    setZoom(fitZoom); // ✅ reset goes back to FIT
    setRotate(0);
    setTimeout(() => {
      try {
        viewportRef.current?.scrollTo({ top: 0, left: 0 });
      } catch { /* Optional browser operation. The review remains usable. */ }
    }, 0);
  };

  // ✅ compute fit zoom on load
  const onImgLoad = (e) => {
    try {
      const img = e.currentTarget;
      const vw = viewportRef.current?.clientWidth ?? 1;
      const vh = viewportRef.current?.clientHeight ?? 1;

      // use natural size
      const iw = img.naturalWidth || 1;
      const ih = img.naturalHeight || 1;

      // padding allowance (same as your padding)
      const pad = 28;
      const scale = Math.min((vw - pad) / iw, (vh - pad) / ih);

      // don’t upscale by default; clamp to <= 1
      const fit = Math.max(0.05, Math.min(1, scale));

      setFitZoom(fit);
      setZoom(fit); // ✅ default zoom becomes FIT
    } catch { /* Optional browser operation. The review remains usable. */ }
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalBackdrop} onClick={onClose} />

      <div className={styles.modalCard} style={{ maxWidth: 1100, width: "96%" }}>
        <div
          className={styles.modalTitle}
          style={{ display: "flex", justifyContent: "space-between", gap: 12 }}
        >
          <div>{title}</div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
            {isImage ? (
              <>
                <button className={styles.btnSecondary} onClick={zoomOut} type="button">
                  −
                </button>
                <button className={styles.btnSecondary} onClick={zoomIn} type="button">
                  +
                </button>
                <button className={styles.btnSecondary} onClick={reset} type="button">
                  Reset (Fit)
                </button>
                <span className={styles.badgeMini} style={{ alignSelf: "center" }}>
                  {Math.round(zoom * 100)}%
                </span>
              </>
            ) : null}
          </div>
        </div>

        <div
          ref={viewportRef}
          style={{
            marginTop: 10,
            height: "78vh",
            borderRadius: 14,
            overflow: "auto",
            background: "rgba(0,0,0,0.25)",
            padding: 14,
          }}
        >
          {url ? (
            isImage ? (
              <div
                style={{
                  width: "100%",
                  minHeight: "100%",
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "flex-start",
                }}
              >
                <img
                  src={url}
                  alt={title}
                  onLoad={onImgLoad}
                  draggable={false}
                  style={{
                    transform: `scale(${zoom}) rotate(${rotate}deg)`,
                    transformOrigin: "top center",
                    borderRadius: 12,
                    display: "block",
                    userSelect: "none",
                    // IMPORTANT: don’t force width at fit, let it be natural
                    width: "auto",
                    height: "auto",
                    maxWidth: "100%",
                  }}
                />
              </div>
            ) : (
              <iframe
                title={title}
                src={url}
                style={{
                  width: "100%",
                  height: "100%",
                  border: "none",
                  borderRadius: 12,
                  background: "white",
                }}
              />
            )
          ) : (
            <div style={{ opacity: 0.9, fontSize: 13 }}>No document available.</div>
          )}
        </div>

        <div className={styles.modalActions} style={{ marginTop: 14 }}>
          {url ? (
            <button className={styles.btnSecondary} onClick={() => window.open(url, "_blank")} type="button">
              Open in new tab
            </button>
          ) : null}
          <button className={styles.btnPrimary} onClick={onClose} type="button">
            Close
          </button>
        </div>

        <div className={styles.noteTiny} style={{ marginTop: 8, opacity: 0.8 }}>
          Tip: It opens in “Fit” mode now. Use +/− to zoom, scroll to move.
        </div>
      </div>
    </div>
  );
}


export default function KycManagement() {
  const [status, setStatus] = useState("PENDING");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState("");

  const [selected, setSelected] = useState(null);
  const [confirm, setConfirm] = useState({ open: false, action: null });

  // passport viewer state
  const [docModal, setDocModal] = useState({
    open: false,
    title: "",
    url: "",
    isImage: false,
  });
  const [docBusyUserId, setDocBusyUserId] = useState(null);

  // reveal passport number modal state
  const [revealModal, setRevealModal] = useState({
    open: false,
    title: "Passport Number",
    message: "",
  });
  const [revealBusyUserId, setRevealBusyUserId] = useState(null);

  const inPendingTab = String(status || "").toUpperCase() === "PENDING";

  const fetchRows = async () => {
    setLoading(true);
    setErrMsg("");
    try {
      const offset = (page - 1) * pageSize;

      // IMPORTANT:
      // depending on your kycApi.listApplications implementation,
      // it might return either array OR { ok, rows }.
      const resp = await kycApi.listApplications(status, pageSize, offset);

      const list = Array.isArray(resp)
        ? resp
        : Array.isArray(resp?.rows)
        ? resp.rows
        : [];

      setRows(list);
    } catch (e) {
      setErrMsg(e?.response?.data?.error || e?.message || "Failed to load applications");
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, page]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const name = String(r.full_name || r.fullName || "").toLowerCase();
      const uid = String(r.user_id || r.userId || "").toLowerCase();
      const country = String(r.country || "").toLowerCase();
      const docType = String(r.doc_type || r.docType || "").toLowerCase();
      const hash = String(getDocHash(r) || "").toLowerCase();
      return name.includes(q) || uid.includes(q) || country.includes(q) || docType.includes(q) || hash.includes(q);
    });
  }, [rows, query]);

  const approve = (r) => setConfirm({ open: true, action: { type: "APPROVE", row: r } });
  const reject = (r) => setConfirm({ open: true, action: { type: "REJECT", row: r } });

  const doReview = async () => {
    const action = confirm.action;
    if (!action) return;

    const r = action.row;
    const userId = r.user_id || r.userId;
    const decision = action.type;

    setConfirm({ open: false, action: null });
    setLoading(true);
    setErrMsg("");

    try {
      await kycApi.review(userId, decision, "");
      await fetchRows();
      if (selected && (selected.user_id || selected.userId) === userId) setSelected(null);
    } catch (e) {
      setErrMsg(e?.response?.data?.error || e?.message || "Review failed");
    } finally {
      setLoading(false);
    }
  };

  const closeDocModal = () => {
    setDocModal((m) => ({ ...m, open: false }));
    if (docModal.url?.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(docModal.url);
      } catch { /* Optional browser operation. The review remains usable. */ }
    }
  };

  // Match the newest FRONT bound at submission, regardless of MIME type.
  const pickBestPassportFront = (docs = []) => {
    if (!Array.isArray(docs)) return null;
    return docs.reduce((latest, doc) => {
      if (docSideOf(doc) !== "FRONT" || !doc.id) return latest;
      return !latest || Number(doc.id) > Number(latest.id) ? doc : latest;
    }, null);
  };

  const viewPassportForUser = async (userId, displayName = "Applicant") => {
    if (!userId) return;
    setErrMsg("");
    setDocBusyUserId(userId);

    try {
      const docs = await kycApi.adminListDocuments(userId);
      const list = Array.isArray(docs) ? docs : Array.isArray(docs?.items) ? docs.items : [];

      const front = pickBestPassportFront(list);

      if (!front?.id) {
        setDocModal({
          open: true,
          title: `${displayName} — Passport document`,
          url: "",
          isImage: false,
        });
        return;
      }

      const blob = await kycApi.adminGetDocumentFile(front.id);
      const url = URL.createObjectURL(blob);
      const isImage = blob?.type?.startsWith("image/");

      setDocModal({
        open: true,
        title: `${displayName} — Passport document`,
        url,
        isImage,
      });
    } catch (e) {
      setErrMsg(e?.response?.data?.error || e?.message || "Failed to load passport document");
    } finally {
      setDocBusyUserId(null);
    }
  };

  // ---- NEW: reveal passport number by user UUID (admin endpoint) ----
  const revealPassportNumber = async (userId, displayName = "Applicant") => {
    if (!userId) return;
    setErrMsg("");
    setRevealBusyUserId(userId);
    try {
      // endpoint from handoff: POST /api/kyc/admin/reveal-doc-number { userId } -> { ok:true, docNumber }
      // :contentReference[oaicite:1]{index=1}
      const res = await kycApi.adminRevealDocNumber(userId);
      const docNumber =
        res?.docNumber ?? res?.doc_number ?? res?.doc_number_plain ?? res?.data?.docNumber ?? null;

      setRevealModal({
        open: true,
        title: `${displayName} — Passport Number`,
        message: docNumber ? String(docNumber) : "No passport number returned.",
      });
    } catch (e) {
      setErrMsg(e?.response?.data?.error || e?.message || "Failed to reveal passport number");
    } finally {
      setRevealBusyUserId(null);
    }
  };

  return (
    <div className={styles.kycWrap}>
      {/* Header */}
      <div className={styles.kycHeader}>
        <div>
          <div className={styles.kycTitle}>KYC Management</div>
          <div className={styles.kycSub}>
            Review identity applications. Approving activates wallet access.
          </div>
        </div>

        <div className={styles.kycToolbar}>
          <div className={styles.searchBox}>
            <span className={styles.searchIcon}>🔍</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name / user id / hash / country..."
            />
          </div>

          <select
            className={styles.selectDark}
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value);
            }}
          >
            <option value="PENDING">PENDING</option>
            <option value="APPROVED">APPROVED</option>
            <option value="REJECTED">REJECTED</option>
            <option value="NOT_SUBMITTED">NOT_SUBMITTED</option>
          </select>

          <button className={styles.btnSecondary} onClick={fetchRows} disabled={loading} type="button">
            {loading ? "Refreshing..." : "Refresh"}
          </button>

          <button
            className={styles.btnGhost}
            onClick={() =>
              alert(
                "Review Guide:\n\n• Approve -> wallet becomes ACTIVE (backend rule)\n• Doc hash is stored (passport number can be revealed by admin endpoint)\n• Use View for full details and passport file."
              )
            }
            type="button"
          >
            Review Guide
          </button>
        </div>
      </div>

      {/* Error */}
      {errMsg ? <div className={styles.kycError}>{errMsg}</div> : null}

      {/* Card */}
      <div className={styles.tableCard}>
        <div className={styles.tableHead}>
          <div className={styles.tableMeta}>
            Showing <b>{filtered.length}</b> records
          </div>
          <div className={styles.tableMeta}>Page {page}</div>
        </div>

        <div className={styles.tableScroll}>
          <table className={styles.kycTable}>
            <thead>
              <tr>
                <th>Applicant</th>
                <th>KYC</th>
                <th>Document</th>
                <th>Submitted</th>
                <th>Status</th>
                <th className={styles.thRight}>Actions</th>
              </tr>
            </thead>

            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className={styles.empty}>
                    Loading…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className={styles.empty}>
                    No applications found.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const uid = r.user_id || r.userId;
                  const name = r.full_name || r.fullName || "Unnamed applicant";
                  const st = String(r.status || "").toUpperCase();

                  const rowIsPending = isPendingStatus(st);

                  // CRITICAL: Review actions only in Pending tab AND only for pending rows
                  const canReview = inPendingTab && rowIsPending;

                  const docBusy = docBusyUserId === uid;
                  const revealBusy = revealBusyUserId === uid;

                  const docHash = getDocHash(r);

                  return (
                    <tr
                      key={String(r.id ?? uid)}
                      onClick={() => setSelected(r)}
                      className={styles.rowClickable}
                    >
                      <td>
                        <div className={styles.userName}>{name}</div>
                        <div className={styles.userId}>
                          <span className={styles.mono}>{shortId(uid)}</span>
                          <button
                            className={styles.iconBtn}
                            onClick={(e) => {
                              e.stopPropagation();
                              copyToClipboard(uid);
                            }}
                            type="button"
                            title="Copy user id"
                          >
                            📋
                          </button>
                          <span className={styles.badgeMini}>{r.level || "L1"}</span>
                        </div>
                      </td>

                      <td>
                        <div className={styles.kvcLine}>
                          <span className={styles.dim}>DOB:</span> {r.dob || "—"}
                        </div>
                        <div className={styles.pillsRow}>
                          <span className={styles.badgeMini}>{r.country || "—"}</span>
                          <span className={styles.badgeMini}>{r.doc_type || r.docType || "—"}</span>
                        </div>
                      </td>

                      <td>
                        <div className={styles.kvcLine}>
                          <span className={styles.dim}>Ref:</span>{" "}
                          <span className={styles.mono} title={docHash ? String(docHash) : ""}>
                            {docHash ? shortHash(docHash) : "—"}
                          </span>
                          {docHash ? (
                            <button
                              className={styles.iconBtn}
                              onClick={(e) => {
                                e.stopPropagation();
                                copyToClipboard(docHash);
                              }}
                              type="button"
                              title="Copy hash"
                              style={{ marginLeft: 6 }}
                            >
                              📋
                            </button>
                          ) : null}
                        </div>
                        <div className={styles.noteTiny}>Hash only — raw doc number not stored</div>
                      </td>

                      <td>
                        <div className={styles.kvcLine}>{fmtDateTime(r.submitted_at || r.submittedAt)}</div>
                        <div className={styles.noteTiny}>Updated: {fmtDateTime(r.updated_at || r.updatedAt)}</div>
                      </td>

                      <td>
                        <span className={`${styles.statusPill} ${statusClass(r.status)}`}>
                          {st || "—"}
                        </span>
                      </td>

                      <td className={styles.tdRight} onClick={(e) => e.stopPropagation()}>
                        <div className={styles.actionsRowKyc}>
                          <button
                            className={styles.btnSecondary}
                            onClick={() => viewPassportForUser(uid, name)}
                            disabled={loading || docBusy}
                            type="button"
                            title="View uploaded passport"
                          >
                            {docBusy ? "Loading…" : "View Passport"}
                          </button>

                          {/* Review actions: only in PENDING tab */}
                          {canReview ? (
                            <>
                              <button
                                className={styles.btnPrimary}
                                disabled={loading}
                                onClick={() => approve(r)}
                                type="button"
                              >
                                Approve
                              </button>

                              <button
                                className={styles.btnDanger}
                                disabled={loading}
                                onClick={() => reject(r)}
                                type="button"
                              >
                                Reject
                              </button>
                            </>
                          ) : null}

                          {/* Optional admin tool: reveal passport number by UUID */}
                          <button
                            className={styles.btnSecondary}
                            onClick={() => revealPassportNumber(uid, name)}
                            disabled={loading || revealBusy}
                            type="button"
                            title="Admin: reveal passport number"
                          >
                            {revealBusy ? "Loading…" : "Reveal Number"}
                          </button>

                          <button
                            className={styles.btnSecondary}
                            onClick={() => setSelected(r)}
                            type="button"
                          >
                            View
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className={styles.pager}>
          <div className={styles.tableMeta}>Tip: search filters only the current page.</div>
          <div className={styles.pagerBtns}>
            <button
              className={styles.btnSecondary}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1 || loading}
              type="button"
            >
              Prev
            </button>
            <span className={styles.badgeMini}>Page {page}</span>
            <button
              className={styles.btnSecondary}
              onClick={() => setPage((p) => p + 1)}
              disabled={loading || rows.length < pageSize}
              type="button"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Drawer */}
      <Drawer
        open={!!selected}
        onClose={() => setSelected(null)}
        title={
          selected
            ? `${selected.full_name || selected.fullName || "Unnamed applicant"} — Application Detail`
            : "Application Detail"
        }
      >
        {selected ? (
          <div className={styles.drawerGrid}>
            <div className={styles.drawerCard}>
              <div className={styles.drawerCardTitle}>Applicant</div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Name:</span>{" "}
                {selected.full_name || selected.fullName || "Unnamed applicant"}
              </div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>User ID:</span>{" "}
                <span className={styles.mono}>{selected.user_id || selected.userId}</span>
                <button
                  className={styles.iconBtn}
                  onClick={() => copyToClipboard(selected.user_id || selected.userId)}
                  type="button"
                >
                  📋
                </button>
              </div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Level:</span> {selected.level || "—"}
              </div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Status:</span> {String(selected.status || "—")}
              </div>
            </div>

            <div className={styles.drawerCard}>
              <div className={styles.drawerCardTitle}>KYC Details</div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>DOB:</span> {selected.dob || "—"}
              </div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Country:</span> {selected.country || "—"}
              </div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Document Type:</span>{" "}
                {selected.doc_type || selected.docType || "—"}
              </div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Doc Hash:</span>{" "}
                <span className={styles.mono}>{getDocHash(selected) || "—"}</span>
              </div>

              <div className={styles.noteTiny}>
                Hash is stored; raw number can be revealed by admin endpoint.
              </div>

              <div style={{ marginTop: 12, display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button
                  className={styles.btnSecondary}
                  onClick={() =>
                    viewPassportForUser(
                      selected.user_id || selected.userId,
                      selected.full_name || selected.fullName || "Applicant"
                    )
                  }
                  disabled={docBusyUserId === (selected.user_id || selected.userId)}
                  type="button"
                >
                  {docBusyUserId === (selected.user_id || selected.userId) ? "Loading…" : "View Passport"}
                </button>

                <button
                  className={styles.btnSecondary}
                  onClick={() =>
                    revealPassportNumber(
                      selected.user_id || selected.userId,
                      selected.full_name || selected.fullName || "Applicant"
                    )
                  }
                  disabled={revealBusyUserId === (selected.user_id || selected.userId)}
                  type="button"
                >
                  {revealBusyUserId === (selected.user_id || selected.userId) ? "Loading…" : "Reveal Number"}
                </button>
              </div>
            </div>

            <div className={styles.drawerCard}>
              <div className={styles.drawerCardTitle}>Timestamps</div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Submitted:</span>{" "}
                {fmtDateTime(selected.submitted_at || selected.submittedAt)}
              </div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Updated:</span>{" "}
                {fmtDateTime(selected.updated_at || selected.updatedAt)}
              </div>
            </div>

            <div className={styles.drawerCard}>
              <div className={styles.drawerCardTitle}>Admin Review</div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Reviewed By:</span>{" "}
                {selected.reviewed_by ? shortId(selected.reviewed_by) : "—"}
              </div>
              <div className={styles.drawerRow}>
                <span className={styles.dim}>Notes:</span> {selected.review_notes || "—"}
              </div>
            </div>

            {/* Footer: Approve/Reject only if Pending tab + selected is pending */}
            {(() => {
              const selectedStatus = String(selected.status || "").toUpperCase();
              const selectedCanReview = inPendingTab && selectedStatus === "PENDING";

              return (
                <div className={styles.drawerFooter}>
                  {selectedCanReview ? (
                    <>
                      <button
                        className={styles.btnPrimary}
                        onClick={() => approve(selected)}
                        type="button"
                      >
                        Approve
                      </button>
                      <button
                        className={styles.btnDanger}
                        onClick={() => reject(selected)}
                        type="button"
                      >
                        Reject
                      </button>
                    </>
                  ) : null}

                  <button
                    className={styles.btnSecondary}
                    onClick={() => setSelected(null)}
                    type="button"
                  >
                    Close
                  </button>
                </div>
              );
            })()}
          </div>
        ) : null}
      </Drawer>

      <ConfirmModal
        open={confirm.open}
        title={confirm.action?.type === "APPROVE" ? "Approve KYC?" : "Reject KYC?"}
        message={
          confirm.action?.type === "APPROVE"
            ? "This will approve the application and unlock wallet access."
            : "This will reject the application."
        }
        confirmText={confirm.action?.type === "APPROVE" ? "Approve" : "Reject"}
        variant={confirm.action?.type === "APPROVE" ? "primary" : "danger"}
        onCancel={() => setConfirm({ open: false, action: null })}
        onConfirm={doReview}
      />

      <DocumentModal
        key={docModal.open ? docModal.url : "closed"}
        open={docModal.open}
        title={docModal.title}
        url={docModal.url}
        isImage={docModal.isImage}
        onClose={closeDocModal}
      />

      <InfoModal
        open={revealModal.open}
        title={revealModal.title}
        message={revealModal.message}
        onClose={() => setRevealModal((m) => ({ ...m, open: false }))}
        actions={
          revealModal.message && revealModal.message !== "No passport number returned." ? (
            <button
              className={styles.btnSecondary}
              onClick={() => copyToClipboard(revealModal.message)}
              type="button"
            >
              Copy
            </button>
          ) : null
        }
      />
    </div>
  );
}