export const APP_NAME = "Bamboo";

export type { ApiResponse, ApiError } from "./types/api.js";

export type Currency = "LRD" | "USD";

export interface User {
  id: string;
  name: string;
  phone: string;
}

export interface Circle {
  id: string;
  name: string;
  members: User[];
  contributionAmount: number;
  currency: Currency;
  frequencyDays: number;
  currentRound: number;
}
