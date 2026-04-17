import { createContext, ReactNode, useCallback, useEffect, useState } from "react";
import { api, TOKEN_KEY } from "../../lib/api";

export interface AuthUser {
  id: string;
  phoneNumber: string;
  displayName: string | null;
  preferredCurrency: "USD" | "LRD";
  mobileMoneyProvider: "orange" | "lonestar" | "both";
  orangeMoneyNumber: string | null;
  lonestarNumber: string | null;
}

export interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  loading: boolean;
  sendOTP: (phoneNumber: string) => Promise<void>;
  verifyOTP: (phoneNumber: string, code: string) => Promise<{ isNew: boolean }>;
  signOut: () => void;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function getOrCreateDeviceId(): string {
  const key = "bamboo_device_id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = `web-${crypto.randomUUID()}`;
    localStorage.setItem(key, id);
  }
  return id;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(!!token);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    api
      .get("/auth/me")
      .then((res) => {
        if (!cancelled) setUser(res.data.data);
      })
      .catch(() => {
        if (!cancelled) {
          localStorage.removeItem(TOKEN_KEY);
          setToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const sendOTP = useCallback(async (phoneNumber: string) => {
    await api.post("/auth/send-otp", { phoneNumber });
  }, []);

  const verifyOTP = useCallback(async (phoneNumber: string, code: string) => {
    const deviceId = getOrCreateDeviceId();
    const res = await api.post("/auth/verify-otp", { phoneNumber, code, deviceId });
    const { accessToken, refreshToken, user: newUser, isNew } = res.data.data;
    localStorage.setItem(TOKEN_KEY, accessToken);
    if (refreshToken) localStorage.setItem("bamboo_refresh", refreshToken);
    setToken(accessToken);
    setUser(newUser);
    return { isNew };
  }, []);

  const signOut = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        isAuthenticated: !!token && !!user,
        loading,
        sendOTP,
        verifyOTP,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
