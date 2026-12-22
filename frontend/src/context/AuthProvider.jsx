import { useEffect, useMemo, useState } from "react";
import { authApi } from "../api/authApi"; 
import { SESSION_KEY, generation, sameSession, startSession, withSessionLock } from "../utils/authStorage";


import { AuthContext } from "./AuthContext";

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem("accessToken"));
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // 1. Initial Load: Check if token is valid & get User
  useEffect(() => {
    const sync = event => {
      if (event.storageArea !== localStorage) return;
      if (event.key === SESSION_KEY || event.key === null) {
        window.location.reload();
      } else if (event.key === "accessToken") {
        setToken(localStorage.getItem("accessToken"));
        if (!event.newValue) setUser(null);
      }
    };
    window.addEventListener("storage", sync);
    const initAuth = async () => {
      const marker = generation();
      try {
        const access = localStorage.getItem("accessToken");
        if (!access) {
          setLoading(false);
          return;
        }

        const response = await authApi.getMe(); // will refresh if needed

        // ✅ IMPORTANT: token might have been refreshed
        const latestAccess = localStorage.getItem("accessToken");

        if (!sameSession(marker)) return;
        setUser(response.user);
        setToken(latestAccess);
      } catch {
        if (!sameSession(marker)) return;
        setToken(null);
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    initAuth();
    return () => window.removeEventListener("storage", sync);
  }, []);



  // 2. Login Function (Improved Debugging)
  // 2. Login Function (Updated to return User)
  const login = async (accessToken, refreshToken) => {
    const marker = await withSessionLock(() => startSession(accessToken, refreshToken));
    if (!sameSession(marker)) return null;
    setToken(accessToken); // for react state.. This lets all components that care about authentication know the user is logged in.
    
    // Fetch Profile Immediately AND Return it
    try {
      const response = await authApi.getMe();
      if (!sameSession(marker)) return null;
      const userData = response.user; // Extract user
      setUser(userData);              // Update State
      return userData;                // 👈 RETURN USER HERE
    } catch {
      console.error("Login profile fetch failed");
      return null;
    }
  };

  // 3. Logout Function
  const logout = async () => {
    try {
      await authApi.logout();
    } catch {
      console.warn("Logout API failed");
    }
    setToken(null);
    setUser(null);
    window.location.href = "/login";
  };
  



  const isAuthenticated = !!token && !!user && !loading;

  const value = useMemo(
    () => ({ token, isAuthenticated, user, login, logout, loading }),
    [token, user, loading, isAuthenticated]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
