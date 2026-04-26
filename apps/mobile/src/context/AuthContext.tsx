import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import { api, setUnauthorizedHandler } from "../lib/api";
import {
  getDeviceId,
  getToken,
  removeToken,
  setDeviceId,
  setToken,
} from "../lib/storage";

export interface AuthUser {
  id: string;
  phoneNumber: string;
  displayName: string | null;
  role: string;
  kycStatus: string;
  circleScoreId: string | null;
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

// Mirrors the shape returned by POST /auth/apple (same contract as /auth/verify-otp)
interface AppleAuthResponse {
  data: {
    accessToken: string;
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
      const token = await getToken();
      if (!token) return;
      const res = await api.get<{ data: AuthUser }>("/auth/me");
      setUser(res.data.data);
    } catch {
      await removeToken();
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
    const res = await api.post<{
      data: { accessToken: string; user: AuthUser };
    }>("/auth/verify-otp", { phoneNumber: phone, code, deviceId });
    await setToken(res.data.data.accessToken);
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
  //   3. Return { data: { accessToken: string, user: AuthUser } }
  //      — same shape as /auth/verify-otp so the client can treat them identically
  //
  // Route to add in apps/api/src/routes/auth.ts:
  //   router.post("/apple", authRateLimiter, async (req, res, next) => { ... })
  const signInWithApple = async (credential: AppleCredentialPayload) => {
    const res = await api.post<AppleAuthResponse>("/auth/apple", credential);
    await setToken(res.data.data.accessToken);
    setUser(res.data.data.user);
  };

  const signOut = async () => {
    await removeToken();
    setUser(null);
  };

  const refreshUser = async () => {
    const res = await api.get<{ data: AuthUser }>("/auth/me");
    setUser(res.data.data);
  };

  return (
    <AuthContext.Provider value={{ user, loading, sendOTP, verifyOTP, signInWithApple, signOut, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
