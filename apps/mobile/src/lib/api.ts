import axios, { AxiosResponse, InternalAxiosRequestConfig } from "axios";
import { getToken, removeToken } from "./storage";

// Expo replaces EXPO_PUBLIC_* at build time — access via the global directly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BASE_URL: string =
  (typeof globalThis !== "undefined" &&
    (globalThis as Record<string, unknown>)["EXPO_PUBLIC_API_URL"] as string) ||
  "http://10.0.2.2:3001/api/v1";

export const api = axios.create({
  baseURL: BASE_URL,
  timeout: 15_000,
  headers: { "Content-Type": "application/json" },
});

let onUnauthorized: (() => void) | undefined;

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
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
  async (error) => {
    if (error?.response?.status === 401) {
      await removeToken();
      onUnauthorized?.();
    }
    return Promise.reject(error);
  }
);
