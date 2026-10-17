import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import { api, setUnauthorizedHandler } from "../lib/api";
import {
  clearSession,
  getDeviceId,
  getRefreshToken,
  getToken,
  setDeviceId,
  setSession,
} from "../lib/storage";

export interface AuthUser {
  id: string;
  phoneNumber: string;
  displayName: string | null;
  role: string;
  kycStatus: string;
  circleScoreId: string | null;
  mobileMoneyProvider: "orange" | "lonestar" | "both";
  orangeMoneyNumber: string | null;
  lonestarNumber: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Apple Sign-In types
// ---------------------------------------------------------------------------

export interface AppleCredentialPayload {
  identityToken: string;
  authorizationCode: string;
  appleUserId: string;
  // Only populated on the user's very first sign-in. Null on subsequent sign-ins.
  email: string | null;
  fullName: { givenName: string | null; familyName: string | null } | null;
}

// Shape returned by POST /auth/verify-otp (and expected from POST /auth/apple)
interface SessionResponse {
  data: {
    accessToken: string;
    refreshToken?: string;
    user: AuthUser;
  };
}

// ---------------------------------------------------------------------------

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  sendOTP: (phone: string) => Promise<void>;
  verifyOTP: (phone: string, code: string) => Promise<void>;
  signInWithApple: (credential: AppleCredentialPayload) => Promise<void>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
  linkMobileMoney: (data: {
    provider: "orange" | "lonestar" | "both";
    orangeMoneyNumber?: string | null;
    lonestarNumber?: string | null;
  }) => Promise<void>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

function generateDeviceId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const hydrateUser = async () => {
    try {
      // An expired access token is fine: the 401 triggers a refresh in api.ts.
      if (!(await getToken()) && !(await getRefreshToken())) return;
      const res = await api.get<{ data: AuthUser }>("/auth/me");
      setUser(res.data.data);
    } catch (e: unknown) {
      // Only clear the session on an auth failure (401/403).
      // Network errors (no response) leave it intact so the user
      // is not signed out just because they're temporarily offline.
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 401 || status === 403) {
        await clearSession();
      }
    }
  };

  useEffect(() => {
    hydrateUser().finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
    });
  }, []);

  const sendOTP = async (phone: string) => {
    await api.post("/auth/send-otp", { phoneNumber: phone });
  };

  const verifyOTP = async (phone: string, code: string) => {
    let deviceId = await getDeviceId();
    if (!deviceId) {
      deviceId = generateDeviceId();
      await setDeviceId(deviceId);
    }
    const res = await api.post<SessionResponse>("/auth/verify-otp", { phoneNumber: phone, code, deviceId });
    await setSession(res.data.data.accessToken, res.data.data.refreshToken);
    setUser(res.data.data.user);
  };

  // TODO (backend): Implement POST /auth/apple before this goes live.
  //
  // Expected request body:
  //   { identityToken: string, authorizationCode: string, appleUserId: string,
  //     email: string | null, fullName: { givenName: string | null, familyName: string | null } | null }
  //
  // The backend must:
  //   1. Verify identityToken with Apple's public keys (https://appleid.apple.com/auth/keys)
  //   2. Upsert the user by appleUserId — store email/fullName only on first sign-in
  //      (they are null on subsequent sign-ins and cannot be retrieved again)
  //   3. Return { data: { accessToken, refreshToken, user } }
  //      — same shape as /auth/verify-otp so the client can treat them identically
  //
  // Route to add in apps/api/src/routes/auth.ts:
  //   router.post("/apple", authRateLimiter, async (req, res, next) => { ... })
  const signInWithApple = async (credential: AppleCredentialPayload) => {
    const res = await api.post<SessionResponse>("/auth/apple", credential);
    await setSession(res.data.data.accessToken, res.data.data.refreshToken);
    setUser(res.data.data.user);
  };

  const signOut = async () => {
    // Revoke the refresh token server-side so a copied token is useless.
    // Best effort: signing out must work offline too.
    const refreshToken = await getRefreshToken();
    if (refreshToken) {
      await api.post("/auth/logout", { refreshToken }, { timeout: 5_000 }).catch(() => {});
    }
    await clearSession();
    setUser(null);
  };

  const refreshUser = async () => {
    const res = await api.get<{ data: AuthUser }>("/auth/me");
    setUser(res.data.data);
  };

  const linkMobileMoney = async (data: {
    provider: "orange" | "lonestar" | "both";
    orangeMoneyNumber?: string | null;
    lonestarNumber?: string | null;
  }) => {
    await api.patch("/account/profile", {
      mobileMoneyProvider: data.provider,
      orangeMoneyNumber: data.orangeMoneyNumber ?? null,
      lonestarNumber: data.lonestarNumber ?? null,
    });
    await refreshUser();
  };

  return (
    <AuthContext.Provider value={{ user, loading, sendOTP, verifyOTP, signInWithApple, signOut, refreshUser, linkMobileMoney }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
