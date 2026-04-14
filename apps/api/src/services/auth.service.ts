import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";

interface OtpEntry {
  otp: string;
  expiresAt: number;
}

const OTP_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL = "30d";

const otpStore = new Map<string, OtpEntry>();

export function generateOTP(): { otp: string; expiresAt: number } {
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = Date.now() + OTP_TTL_MS;
  return { otp, expiresAt };
}

export async function sendOTP(phoneNumber: string): Promise<void> {
  const { otp, expiresAt } = generateOTP();
  otpStore.set(phoneNumber, { otp, expiresAt });
  console.log(`[SMS STUB] OTP for ${phoneNumber}: ${otp} (expires in 5 min)`);
}

export function verifyOTP(phoneNumber: string, code: string): void {
  const entry = otpStore.get(phoneNumber);
  if (!entry) {
    throw new Error("No OTP found for this phone number");
  }
  if (Date.now() > entry.expiresAt) {
    otpStore.delete(phoneNumber);
    throw new Error("OTP has expired");
  }
  if (entry.otp !== code) {
    throw new Error("Invalid OTP");
  }
  otpStore.delete(phoneNumber);
}

export function createSession(userId: string, phoneNumber: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET not configured");
  return jwt.sign({ id: userId, phoneNumber }, secret, { expiresIn: SESSION_TTL });
}

export async function findOrCreateUser(phoneNumber: string) {
  const existing = await prisma.user.findUnique({ where: { phoneNumber } });
  if (existing) {
    return { user: existing, isNew: false };
  }
  const user = await prisma.user.create({ data: { phoneNumber } });
  return { user, isNew: true };
}
