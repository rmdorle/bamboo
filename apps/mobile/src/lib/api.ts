import axios, { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from "axios";
import { clearSession, getRefreshToken, getToken, setSession } from "./storage";

// Expo inlines process.env.EXPO_PUBLIC_* at build time (must be accessed literally).
const BASE_URL: string =
  process.env.EXPO_PUBLIC_API_URL || "http://10.0.2.2:3001/api/v1";

export const api = axios.create({
  baseURL: BASE_URL,
  timeout: 15_000,
  headers: { "Content-Type": "application/json" },
});

let onUnauthorized: (() => void) | undefined;

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

// A 401 from these means "wrong code" or "bad token", not "access token expired".
const AUTH_PATHS = ["/auth/send-otp", "/auth/verify-otp", "/auth/refresh", "/auth/logout", "/auth/apple"];

let refreshing: Promise<string | null> | null = null;

/**
 * Trade the stored refresh token for a new access + refresh pair.
 *
 * Refresh tokens are single-use on the server (each rotation revokes the old
 * one), so concurrent 401s must share one call: a second refresh with the same
 * token would be rejected and sign the user out.
 *
 * Resolves the new access token, or null when the session is over (no refresh
 * token, or the server rejected it). Rejects on network errors, rate limits and
 * server errors, so a flaky connection never signs anyone out.
 */
function refreshAccessToken(): Promise<string | null> {
  refreshing ??= (async () => {
    const refreshToken = await getRefreshToken();
    if (!refreshToken) return null;
    try {
      // Plain axios, not `api`: a failed refresh must not re-enter the interceptor.
      const res = await axios.post<{ data: { accessToken: string; refreshToken: string } }>(
        `${BASE_URL}/auth/refresh`,
        { refreshToken },
        { timeout: 15_000 },
      );
      await setSession(res.data.data.accessToken, res.data.data.refreshToken);
      return res.data.data.accessToken;
    } catch (err) {
      const status = (err as AxiosError).response?.status;
      // 400 malformed, 401 expired/revoked/unknown, 403 suspended.
      if (status === 400 || status === 401 || status === 403) return null;
      throw err;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function endSession() {
  await clearSession();
  onUnauthorized?.();
}

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  const token = await getToken();
  if (token) {
    config.headers = config.headers ?? {};
    config.headers["Authorization"] = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res: AxiosResponse) => res,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined;
    if (error.response?.status !== 401 || !original) return Promise.reject(error);
    if (AUTH_PATHS.some((p) => original.url?.startsWith(p))) return Promise.reject(error);
    if (original._retried) {
      // Rejected even with a fresh token: the session is no good.
      await endSession();
      return Promise.reject(error);
    }

    let token: string | null;
    try {
      // Another request may already have refreshed while this one was in flight.
      const sent = String(original.headers?.["Authorization"] ?? "").replace(/^Bearer /, "");
      const current = await getToken();
      token = current && current !== sent ? current : await refreshAccessToken();
    } catch {
      // Offline or server trouble: keep the session, fail just this request.
      return Promise.reject(error);
    }
    if (!token) {
      await endSession();
      return Promise.reject(error);
    }

    original._retried = true;
    return api(original);
  },
);
