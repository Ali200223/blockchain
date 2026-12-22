import apiClient from "./apiClient";
import { clearAuthTokens, generation, sameSession, withSessionLock } from "../utils/authStorage";


export const authApi = {
  // Login credentials are username and password which send by front end to backend
  login: async (credentials) => {
    const { data } = await apiClient.core.post("/api/auth/login", credentials);
    return data;
  },

  // Register
  register: async (userData) => {
    const { data } = await apiClient.core.post("/api/auth/register", userData);
    return data;
  },

  // Get Profile
  getMe: async () => {
    const { data } = await apiClient.core.get("/api/auth/me");
    return data;
  },

  logout: async () => {
    const marker = generation();
    return withSessionLock(async () => {
      if (!sameSession(marker)) return;
      const refresh = localStorage.getItem("refreshToken");
      try {
        if (refresh) await apiClient.core.post("/api/auth/logout", { refresh }, { timeout: 15000 });
      } finally {
        if (sameSession(marker)) clearAuthTokens();
      }
    });
  },
};
