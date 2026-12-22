import apiClient from "./apiClient";

export const kycApi = {
  // --- USER ENDPOINTS ---
  submit: async (formData) => {
    const { data } = await apiClient.core.post("/api/kyc/submit", formData);
    return data;
  },

  getStatus: async () => {
    try {
      const { data } = await apiClient.core.get("/api/kyc/status");
      if (data && data.kyc) return data.kyc;
      return data;
    } catch {
      return { status: "NONE" };
    }
  },

  /**
   * Upload KYC document (passport photo, etc.)
   * docSide: "FRONT" | "BACK" | "SELFIE"
   * file: File (image or pdf)
   */
  uploadDocument: async ({ docSide = "FRONT", file }) => {
    if (!file) throw new Error("No file selected");

    const fd = new FormData();
    fd.append("docSide", docSide);
    fd.append("file", file);

    const { data } = await apiClient.core.post("/api/kyc/documents", fd, {
      headers: { "Content-Type": "multipart/form-data" },
    });

    return data;
  },

  // --- ADMIN ENDPOINTS ---
  listApplications: async (status = "PENDING", limit = 20, offset = 0) => {
    const { data } = await apiClient.core.get("/api/kyc/admin/applications", {
      params: { status, limit, offset },
    });

    const list =
      (data &&
        (data.applications ||
          data.rows ||
          data.items ||
          data.kycApplications)) ||
      (Array.isArray(data) ? data : []);

    return list;
  },

  review: async (userId, decision, notes = "") => {
    const { data } = await apiClient.core.post("/api/kyc/admin/review", {
      userId,
      decision, // "APPROVE" or "REJECT"
      notes,
    });
    return data;
  },

  /**
   * Admin: list uploaded documents for a user
   */
  adminListDocuments: async (userId) => {
    const { data } = await apiClient.core.get("/api/kyc/admin/documents", {
      params: { userId },
    });

    // normalize possible shapes
    return (
      (data && (data.items || data.documents || data.rows)) ||
      (Array.isArray(data) ? data : [])
    );
  },

  /**
   * Admin: fetch document file as Blob (to show image / pdf)
   */
  adminGetDocumentFile: async (documentId) => {
    const res = await apiClient.core.get(
      `/api/kyc/admin/documents/${documentId}/file`,
      { responseType: "blob" }
    );
    return res.data; // Blob
  },

  adminRevealDocNumber: async (userId) => {
    const { data } = await apiClient.core.post("/api/kyc/admin/reveal-doc-number", { userId });
    return data;
  },
};