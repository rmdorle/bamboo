import crypto from "crypto";
import {
  assertStubAllowed,
  isMomoProductConfigured,
  momoCredentials,
} from "../lib/paymentConfig.js";

// ─── Config ───────────────────────────────────────────────────────────────────
//
// Two separate credential sets because MTN runs two distinct auth systems:
//
//   MoMo APIs  (proxy.momoapi.mtn.com)  – Basic auth with API_USER_ID:API_KEY
//   Platform APIs (api.mtn.com)          – OAuth V1 client_credentials grant
//
// MoMo creds are per product (collection, disbursement); see momoCredentials().
const MOMO_BASE_URL = process.env.MTN_BASE_URL         ?? "https://proxy.momoapi.mtn.com";
const TARGET_ENV    = process.env.MTN_TARGET_ENV        ?? "mtnliberia";

// Platform OAuth V1 creds (AccountHolderInfo, KYC, and other developers.mtn.com APIs):
const PLATFORM_BASE_URL        = process.env.MTN_PLATFORM_BASE_URL  ?? "https://api.mtn.com";
const PLATFORM_CONSUMER_KEY    = process.env.MTN_CONSUMER_KEY        ?? "";
const PLATFORM_CONSUMER_SECRET = process.env.MTN_CONSUMER_SECRET    ?? "";
// x-api-key alternative for KYC/Customer APIs (set if your app uses key-based auth instead of OAuth)
const PLATFORM_X_API_KEY       = process.env.MTN_X_API_KEY          ?? "";

// SMS V3 config (service code / short code assigned to Bamboo by MTN):
const SMS_SERVICE_CODE   = process.env.MTN_SMS_SERVICE_CODE   ?? "";
const SMS_SENDER_ADDRESS = process.env.MTN_SMS_SENDER_ADDRESS ?? "BAMBOO";

// OAuth token path varies across MTN Swagger versions:
//   Newer APIs + OAuth V1 product: /v1/oauth/access_token
//   Legacy KYC Swagger:            /oauth/client_credential/accesstoken
// Override with MTN_PLATFORM_TOKEN_PATH if your subscription uses the legacy path.
const PLATFORM_TOKEN_PATH = process.env.MTN_PLATFORM_TOKEN_PATH ?? "/v1/oauth/access_token";

function isMomoConfigured(product: MtnProduct = "collection"): boolean {
  return isMomoProductConfigured(product);
}

function isPlatformConfigured(): boolean {
  return !!(PLATFORM_CONSUMER_KEY && PLATFORM_CONSUMER_SECRET);
}

function isSmsConfigured(): boolean {
  return (isPlatformConfigured() || !!PLATFORM_X_API_KEY) && !!SMS_SERVICE_CODE;
}

// ─── Types ───────────────────────────────────────────────────────────────────

export type MtnProduct = "collection" | "disbursement";
export type MtnStatus  = "SUCCESSFUL" | "PENDING" | "FAILED";

export interface AccountHolderInfo {
  sub:          string;
  name?:        string;
  given_name?:  string;
  family_name?: string;
  birthdate?:   string;
  locale?:      string;
  gender?:      string;
  updated_at?:  number;
  status:       "ACTIVE" | "INACTIVE";
  active:       boolean;
}

export interface PlatformTokenResponse {
  access_token:        string;
  token_type:          string;
  expires_in:          number;
  issued_at:           string;
  api_product_list_json?: string[];
}

export interface RequestToPayParams {
  msisdn:       string;
  amount:       number;
  currency:     "USD" | "LRD";
  externalId:   string;
  payerMessage?: string;
  callbackUrl?:  string;
}

export interface RequestToPayStatus {
  referenceId:             string;
  status:                  MtnStatus;
  financialTransactionId?: string;
  reason?:                 string;
}

export interface DisburseParams {
  msisdn:      string;
  amount:      number;
  currency:    "USD" | "LRD";
  externalId:  string;
  note?:       string;
  callbackUrl?: string;
}

export interface DisburseStatus {
  referenceId:             string;
  status:                  MtnStatus;
  financialTransactionId?: string;
  reason?:                 string;
}

export interface CustomerKycResult {
  idType?:      string;
  idNumber?:    string;
  dateOfBirth?: string;
  gender?:      "Male" | "Female" | string;
  firstName?:   string;
  lastName?:    string;
}

export interface CustomerKycOptions {
  startDate?:     string;
  endDate?:       string;
  transactionId?: string;
}

// ── Payments V1 ──────────────────────────────────────────────────────────────

export type PaymentMethodType =
  | "MobileMoney"
  | "BankCard"
  | "TokenizedCard"
  | "BankAccount"
  | "DigitalWallet"
  | "Voucher"
  | "Invoice"
  | "LoyaltyAccount";

export interface PaymentMoney {
  amount: string;
  units:  string;
}

export interface PaymentParty {
  payerRef?:            string;
  payerName?:           string;
  payerSurname?:        string;
  payerId?:             string;
  payerIdType?:         string;
  includePayerCharges?: boolean;
  payerNote?:           string;
}

export interface PaymentMethod {
  type:              PaymentMethodType;
  paymentMethodRef?: string;
}

export interface CreatePaymentParams {
  msisdn:            string;
  amount:            number;
  currency:          "USD" | "LRD";
  clientCorrelator:  string;
  description?:      string;
  paymentMethodType?: PaymentMethodType;
  callbackUrl?:      string;
  transactionId?:    string;
  channelId?:        string;
}

export interface PaymentLinkParams {
  msisdn:           string;
  amount:           number;
  currency:         "USD" | "LRD";
  clientCorrelator: string;
  description?:     string;
  transactionId?:   string;
  offerMenuId?:     string;
}

export interface ReversePaymentParams {
  originalTransactionId: string;
  msisdn:                string;
  amount:                number;
  currency:              "USD" | "LRD";
  transactionId:         string;
  authorizationData:     string;
  reason?:               string;
}

export interface PaymentResult {
  transactionId?:        string;
  statusCode?:           string;
  statusMessage?:        string;
  clientCorrelator?:     string;
  serverCorrelator?:     string;
  paymentAmount?:        PaymentMoney;
  paymentMethodDetails?: PaymentMethod;
}

export interface PaymentLinkResult {
  paymentLink:         string;
  expirationDateTime?: string;
  transactionId?:      string;
}

// ── Withdrawals V1 ───────────────────────────────────────────────────────────

export type WithdrawalCallingSystem = "ECW" | "AYO" | "EWP";

export interface WithdrawalMoney {
  amount: number;
  units:  "USD" | "LRD";
}

export interface WithdrawalAdditionalInfo {
  name:        string;
  description: string;
}

export interface SubmitWithdrawalParams {
  customerId:            string;
  amount:                number;
  currency:              "USD" | "LRD";
  externalReference:     string;
  description?:          string;
  authorizationCode?:    string;
  callingSystem?:        WithdrawalCallingSystem;
  targetSystem?:         WithdrawalCallingSystem;
  transactionId?:        string;
  additionalInformation?: WithdrawalAdditionalInfo[];
}

export interface WithdrawalResult {
  statusCode:             string;
  statusMessage:          string;
  providerTransactionId?: string;
  transactionId?:         string;
  newBalance?:            WithdrawalMoney;
  status?:                string;
  transactionNote?:       string;
}

export interface RequestToWithdrawParams {
  msisdn:       string;
  amount:       number;
  currency:     "USD" | "LRD";
  externalId:   string;
  payerMessage?: string;
  callbackUrl?:  string;
}

export interface RequestToWithdrawStatus {
  referenceId:             string;
  status:                  MtnStatus;
  financialTransactionId?: string;
  reason?:                 string;
}

// ── SMS V3 ───────────────────────────────────────────────────────────────────

export type SmsDeliveryStatus =
  | "ACCEPTD"
  | "DELIVERED"
  | "ENROUTE"
  | "DELETED"
  | "EXPIRED"
  | "REJECTED"
  | "UNDELIVERED"
  | "UNKNOWN";

export interface SendSmsParams {
  to:                     string | string[];
  message:                string;
  clientCorrelatorId?:    string;
  requestDeliveryReceipt?: boolean;
}

export interface SendSmsResult {
  statusCode:    string;
  statusMessage: string;
  transactionId?: string;
  status:        string;
}

export interface SmsDeliveryNotification {
  clientCorrelatorId: string;
  deliveryStatus:     SmsDeliveryStatus;
  senderAddress:      string;
  receiverAddress:    string;
  submittedDate:      string;
  completedDate?:     string;
  details?:           string;
  error?:             string;
}

export interface SmsSubscriptionParams {
  callbackUrl:       string;
  targetSystem:      string;
  deliveryReportUrl?: string;
}

export interface SmsSubscriptionResult {
  subscriptionId: string;
}

export class MtnApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "MtnApiError";
  }
}

// ─── Token caches ─────────────────────────────────────────────────────────────

interface CachedToken {
  value:     string;
  expiresAt: number;
}

const momoTokenCache     = new Map<MtnProduct, CachedToken>();
let   platformTokenCache: CachedToken | null = null;

// ─── MoMo product token (Basic auth) ──────────────────────────────────────────

async function getMomoToken(product: MtnProduct): Promise<string> {
  const cached = momoTokenCache.get(product);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.value;

  const creds       = momoCredentials(product);
  const credentials = Buffer.from(`${creds.apiUserId}:${creds.apiKey}`).toString("base64");
  const res = await fetch(`${MOMO_BASE_URL}/${product}/token/`, {
    method: "POST",
    headers: {
      Authorization:               `Basic ${credentials}`,
      "Ocp-Apim-Subscription-Key": creds.subscriptionKey,
    },
  });

  if (!res.ok) {
    throw new MtnApiError(`MoMo token fetch failed (${product}): HTTP ${res.status}`, res.status);
  }

  const data = (await res.json()) as { access_token: string; expires_in: number };
  momoTokenCache.set(product, {
    value:     data.access_token,
    expiresAt: Date.now() + data.expires_in * 1_000,
  });
  return data.access_token;
}

// ─── Platform OAuth V1 token (client_credentials) ─────────────────────────────

async function getPlatformToken(): Promise<string> {
  if (platformTokenCache && platformTokenCache.expiresAt > Date.now() + 60_000) {
    return platformTokenCache.value;
  }

  const params = new URLSearchParams({
    grant_type:    "client_credentials",
    client_id:     PLATFORM_CONSUMER_KEY,
    client_secret: PLATFORM_CONSUMER_SECRET,
  });

  const res = await fetch(`${PLATFORM_BASE_URL}${PLATFORM_TOKEN_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:   params.toString(),
  });

  if (!res.ok) {
    throw new MtnApiError(`MTN Platform token fetch failed: HTTP ${res.status}`, res.status);
  }

  const data = (await res.json()) as PlatformTokenResponse;
  // issued_at is in milliseconds, expires_in in seconds
  const issuedMs  = Number(data.issued_at);
  const expiresAt = (isNaN(issuedMs) ? Date.now() : issuedMs) + data.expires_in * 1_000;

  platformTokenCache = { value: data.access_token, expiresAt };
  return data.access_token;
}

// ─── HTTP helpers ─────────────────────────────────────────────────────────────

async function momoFetch(
  product: MtnProduct,
  path: string,
  options: {
    method?:      string;
    referenceId?: string;
    callbackUrl?: string;
    body?:        unknown;
  } = {},
): Promise<Response> {
  const token   = await getMomoToken(product);
  const headers: Record<string, string> = {
    "Ocp-Apim-Subscription-Key": momoCredentials(product).subscriptionKey,
    "X-Target-Environment":      TARGET_ENV,
    Authorization:               `Bearer ${token}`,
  };
  if (options.referenceId) headers["X-Reference-Id"] = options.referenceId;
  if (options.callbackUrl) headers["X-Callback-Url"] = options.callbackUrl;
  if (options.body)        headers["Content-Type"]   = "application/json";

  return fetch(`${MOMO_BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    body:   options.body ? JSON.stringify(options.body) : undefined,
  });
}

async function platformFetch(
  path: string,
  options: {
    method?:        string;
    body?:          unknown;
    transactionId?: string;
    query?:         Record<string, string>;
  } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};

  // Prefer x-api-key when available; fall back to OAuth V1 Bearer token
  if (PLATFORM_X_API_KEY) {
    headers["x-api-key"] = PLATFORM_X_API_KEY;
  } else {
    const token = await getPlatformToken();
    headers["Authorization"] = `Bearer ${token}`;
  }

  if (options.transactionId) headers["transactionId"] = options.transactionId;
  if (options.body)          headers["Content-Type"]  = "application/json";

  const url = new URL(`${PLATFORM_BASE_URL}${path}`);
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) url.searchParams.set(k, v);
  }

  return fetch(url.toString(), {
    method: options.method ?? "GET",
    headers,
    body:   options.body ? JSON.stringify(options.body) : undefined,
  });
}

// ─── Platform OAuth V1 — public token fetch ───────────────────────────────────
// Exposed so callers can inspect token metadata (e.g. available API products).

export async function fetchPlatformToken(): Promise<PlatformTokenResponse> {
  if (!isPlatformConfigured()) {
    assertStubAllowed("MTN fetchPlatformToken");
    return {
      access_token: "stub-platform-token",
      token_type:   "BearerToken",
      expires_in:   3599,
      issued_at:    String(Date.now()),
    };
  }

  const params = new URLSearchParams({
    grant_type:    "client_credentials",
    client_id:     PLATFORM_CONSUMER_KEY,
    client_secret: PLATFORM_CONSUMER_SECRET,
  });

  const res = await fetch(`${PLATFORM_BASE_URL}${PLATFORM_TOKEN_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:   params.toString(),
  });

  if (!res.ok) {
    throw new MtnApiError(`MTN Platform token fetch failed: HTTP ${res.status}`, res.status);
  }

  const data = (await res.json()) as PlatformTokenResponse;
  // Warm the internal cache at the same time
  const issuedMs  = Number(data.issued_at);
  const expiresAt = (isNaN(issuedMs) ? Date.now() : issuedMs) + data.expires_in * 1_000;
  platformTokenCache = { value: data.access_token, expiresAt };
  return data;
}

// ─── Account Holder Info (Platform API) ──────────────────────────────────────

export async function getAccountHolderInfo(msisdn: string): Promise<AccountHolderInfo> {
  if (!isPlatformConfigured()) {
    assertStubAllowed("MTN getAccountHolderInfo");
    return {
      sub:    msisdn,
      name:   "Stub User",
      status: "ACTIVE",
      active: true,
    };
  }

  const res = await platformFetch(`/v1/accountholder/MSISDN/${msisdn}/basicuserinfo`);

  if (!res.ok) {
    throw new MtnApiError(`AccountHolderInfo failed: HTTP ${res.status}`, res.status);
  }

  return res.json() as Promise<AccountHolderInfo>;
}

// ─── Customer KYC (Platform API) ─────────────────────────────────────────────

export async function getCustomerKyc(
  msisdn: string,
  options: CustomerKycOptions = {},
): Promise<CustomerKycResult> {
  if (!isPlatformConfigured() && !PLATFORM_X_API_KEY) {
    assertStubAllowed("MTN getCustomerKyc");
    return {
      idType:      "NATIONAL_ID",
      idNumber:    "STUB-000000000",
      dateOfBirth: "1990-01-01",
      gender:      "Male",
      firstName:   "Stub",
      lastName:    "User",
    };
  }

  const query: Record<string, string> = {};
  if (options.startDate) query["startDate"] = options.startDate;
  if (options.endDate)   query["endDate"]   = options.endDate;

  const transactionId = options.transactionId ?? crypto.randomUUID().slice(0, 20);

  const res = await platformFetch(`/v1/customers/${encodeURIComponent(msisdn)}/kyc`, {
    query,
    transactionId,
  });

  if (res.status === 404) {
    throw new MtnApiError(`KYC: customer not found for ${msisdn}`, 404);
  }
  if (!res.ok) {
    throw new MtnApiError(`KYC lookup failed: HTTP ${res.status}`, res.status);
  }

  const raw = (await res.json()) as CustomerKycResult & { _links?: unknown };
  // Strip HATEOAS _links — callers don't need them
  const { _links: _, ...data } = raw as CustomerKycResult & { _links?: unknown };
  return data;
}

// ─── Account Active Check (MoMo API) ─────────────────────────────────────────

export async function isAccountActive(msisdn: string): Promise<boolean> {
  if (!isMomoConfigured()) {
    assertStubAllowed("MTN isAccountActive");
    return true;
  }

  const res = await momoFetch(
    "collection",
    `/v1_0/accountholder/MSISDN/${msisdn}/active`,
  );

  if (res.status === 404) return false;
  if (!res.ok) throw new MtnApiError(`AccountActive check failed: HTTP ${res.status}`, res.status);

  const data = (await res.json()) as { result: boolean };
  return data.result;
}

// ─── Request To Pay — USSD push collection (MoMo API) ────────────────────────

// Callers may supply referenceId (the X-Reference-Id, a UUID v4) so they can
// persist it before dispatch. MTN rejects a reused reference with 409, which
// we treat as "already accepted": that makes a retry after a crash safe.

export async function requestToPay(
  params: RequestToPayParams & { referenceId?: string },
): Promise<string> {
  if (!isMomoConfigured("collection")) {
    assertStubAllowed("MTN requestToPay");
    return params.referenceId ?? `stub-rtp-${crypto.randomUUID()}`;
  }

  const referenceId = params.referenceId ?? crypto.randomUUID();
  const res = await momoFetch("collection", "/collection/v1_0/requesttopay", {
    method:      "POST",
    referenceId,
    callbackUrl: params.callbackUrl,
    body: {
      amount:      String(params.amount),
      currency:    params.currency,
      externalId:  params.externalId,
      payer: { partyIdType: "MSISDN", partyId: params.msisdn },
      payerMessage: params.payerMessage ?? "Bamboo Circle contribution",
      payeeNote:   "Bamboo",
    },
  });

  if (res.status === 409 && params.referenceId) return referenceId;
  if (res.status !== 202) {
    throw new MtnApiError(`RequestToPay failed: HTTP ${res.status}`, res.status);
  }

  return referenceId;
}

/** Throws MtnApiError with statusCode 404 when MTN has no such reference. */
export async function getRequestToPayStatus(referenceId: string): Promise<RequestToPayStatus> {
  if (!isMomoConfigured("collection")) {
    assertStubAllowed("MTN getRequestToPayStatus");
    return { referenceId, status: "SUCCESSFUL", financialTransactionId: `stub-ftxn-${referenceId}` };
  }

  const res = await momoFetch("collection", `/collection/v1_0/requesttopay/${referenceId}`);

  if (!res.ok) {
    throw new MtnApiError(`RequestToPay status failed: HTTP ${res.status}`, res.status);
  }

  const raw = (await res.json()) as {
    status: MtnStatus;
    financialTransactionId?: string;
    reason?: string;
  };

  return { referenceId, ...raw };
}

// ─── Disbursement — payout to recipient (MoMo API) ───────────────────────────

export async function disburseTransfer(
  params: DisburseParams & { referenceId?: string },
): Promise<string> {
  if (!isMomoConfigured("disbursement")) {
    assertStubAllowed("MTN disburseTransfer");
    return params.referenceId ?? `stub-disb-${crypto.randomUUID()}`;
  }

  const referenceId = params.referenceId ?? crypto.randomUUID();
  const res = await momoFetch("disbursement", "/disbursement/v1_0/transfer", {
    method:      "POST",
    referenceId,
    callbackUrl: params.callbackUrl,
    body: {
      amount:     String(params.amount),
      currency:   params.currency,
      externalId: params.externalId,
      payee: { partyIdType: "MSISDN", partyId: params.msisdn },
      payerMessage: "Bamboo payout",
      payeeNote:  params.note ?? "Bamboo",
    },
  });

  if (res.status === 409 && params.referenceId) return referenceId;
  if (res.status !== 202) {
    throw new MtnApiError(`Disbursement transfer failed: HTTP ${res.status}`, res.status);
  }

  return referenceId;
}

/** Throws MtnApiError with statusCode 404 when MTN has no such reference. */
export async function getDisbursementStatus(referenceId: string): Promise<DisburseStatus> {
  if (!isMomoConfigured("disbursement")) {
    assertStubAllowed("MTN getDisbursementStatus");
    return { referenceId, status: "SUCCESSFUL", financialTransactionId: `stub-ftxn-${referenceId}` };
  }

  const res = await momoFetch("disbursement", `/disbursement/v1_0/transfer/${referenceId}`);

  if (!res.ok) {
    throw new MtnApiError(`Disbursement status failed: HTTP ${res.status}`, res.status);
  }

  const raw = (await res.json()) as {
    status: MtnStatus;
    financialTransactionId?: string;
    reason?: string;
  };

  return { referenceId, ...raw };
}

// ─── Payments V1 — direct payment (Platform API) ─────────────────────────────

export async function createPayment(params: CreatePaymentParams): Promise<PaymentResult> {
  if (!isPlatformConfigured() && !PLATFORM_X_API_KEY) {
    assertStubAllowed("MTN createPayment");
    return {
      transactionId:    params.transactionId ?? `stub-pay-${crypto.randomUUID()}`,
      statusCode:       "0000",
      statusMessage:    "success",
      clientCorrelator: params.clientCorrelator,
      paymentAmount:    { amount: String(params.amount), units: params.currency },
    };
  }

  const res = await platformFetch("/v1/payments", {
    method:        "POST",
    transactionId: params.transactionId ?? crypto.randomUUID().slice(0, 20),
    body: {
      clientCorrelator: params.clientCorrelator,
      description:      params.description ?? "Bamboo Circle payment",
      transactionType:  "Payment",
      payer: {
        payerId:     params.msisdn,
        payerIdType: "MSISDN",
        payerNote:   params.description ?? "Bamboo Circle payment",
      },
      paymentMethod: {
        type:             params.paymentMethodType ?? "MobileMoney",
        paymentMethodRef: params.msisdn,
      },
      amount: {
        amount: String(params.amount),
        units:  params.currency,
      },
      ...(params.callbackUrl ? { callbackUrl: params.callbackUrl } : {}),
    },
    query: { ...(params.channelId ? { channelId: params.channelId } : {}) },
  });

  if (!res.ok) {
    throw new MtnApiError(`Payment creation failed: HTTP ${res.status}`, res.status);
  }

  return res.json() as Promise<PaymentResult>;
}

// ─── Payments V1 — payment link (Platform API) ────────────────────────────────

export async function createPaymentLink(params: PaymentLinkParams): Promise<PaymentLinkResult> {
  if (!isPlatformConfigured() && !PLATFORM_X_API_KEY) {
    assertStubAllowed("MTN createPaymentLink");
    return {
      paymentLink:        `https://pay.mtn.com/stub/${params.clientCorrelator}`,
      expirationDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      transactionId:      params.transactionId ?? `stub-link-${crypto.randomUUID()}`,
    };
  }

  const query: Record<string, string> = {};
  if (params.offerMenuId) query["offerMenuId"] = params.offerMenuId;

  const res = await platformFetch("/v1/payment-link", {
    method:        "POST",
    transactionId: params.transactionId ?? crypto.randomUUID().slice(0, 20),
    query,
    body: {
      clientCorrelator: params.clientCorrelator,
      description:      params.description ?? "Bamboo Circle payment",
      transactionType:  "Payment",
      payer: {
        payerId:     params.msisdn,
        payerIdType: "MSISDN",
      },
      amount: {
        amount: String(params.amount),
        units:  params.currency,
      },
    },
  });

  if (!res.ok) {
    throw new MtnApiError(`Payment link creation failed: HTTP ${res.status}`, res.status);
  }

  return res.json() as Promise<PaymentLinkResult>;
}

// ─── Payments V1 — reverse payment (Platform API) ────────────────────────────

export async function reversePayment(params: ReversePaymentParams): Promise<PaymentResult> {
  if (!isPlatformConfigured() && !PLATFORM_X_API_KEY) {
    assertStubAllowed("MTN reversePayment");
    return {
      transactionId: `stub-rev-${crypto.randomUUID()}`,
      statusCode:    "0000",
      statusMessage: "reversed",
    };
  }

  const res = await platformFetch("/v1/reverse-payment", {
    method:        "POST",
    transactionId: params.transactionId,
    body: {
      originalTransactionId: params.originalTransactionId,
      payer: {
        payerId:     params.msisdn,
        payerIdType: "MSISDN",
      },
      amount: {
        amount: String(params.amount),
        units:  params.currency,
      },
      ...(params.reason ? { description: params.reason } : {}),
    },
  });

  if (!res.ok) {
    throw new MtnApiError(`Payment reversal failed: HTTP ${res.status}`, res.status);
  }

  return res.json() as Promise<PaymentResult>;
}

// ─── SMS V3 — send outbound message (Platform API) ────────────────────────────

export async function sendSms(params: SendSmsParams): Promise<SendSmsResult> {
  const receivers = Array.isArray(params.to) ? params.to : [params.to];

  if (!isSmsConfigured()) {
    console.log(`[MTN SMS stub] → ${receivers.join(", ")} :: ${params.message}`);
    return { statusCode: "0000", statusMessage: "Successful", status: "PENDING" };
  }

  const correlator = params.clientCorrelatorId ?? crypto.randomUUID();

  const res = await platformFetch("/v3/sms/messages/sms/outbound", {
    method: "POST",
    body: {
      message:                params.message,
      serviceCode:            SMS_SERVICE_CODE,
      receiverAddress:        receivers,
      clientCorrelatorId:     correlator,
      senderAddress:          SMS_SENDER_ADDRESS,
      requestDeliveryReceipt: params.requestDeliveryReceipt ?? false,
    },
  });

  if (!res.ok) {
    throw new MtnApiError(`SMS send failed: HTTP ${res.status}`, res.status);
  }

  const raw = (await res.json()) as {
    statusCode:    string;
    statusMessage: string;
    transactionId?: string;
    data?: { status: string };
  };

  return {
    statusCode:    raw.statusCode,
    statusMessage: raw.statusMessage,
    transactionId: raw.transactionId,
    status:        raw.data?.status ?? "PENDING",
  };
}

// ─── SMS V3 — subscription management (Platform API) ─────────────────────────

export async function registerSmsSubscription(
  params: SmsSubscriptionParams,
): Promise<SmsSubscriptionResult> {
  if (!isSmsConfigured()) return { subscriptionId: `stub-sub-${crypto.randomUUID()}` };

  const res = await platformFetch("/v3/sms/messages/sms/subscription", {
    method: "POST",
    body: {
      callbackUrl:       params.callbackUrl,
      targetSystem:      params.targetSystem,
      serviceCode:       SMS_SERVICE_CODE,
      ...(params.deliveryReportUrl ? { deliveryReportUrl: params.deliveryReportUrl } : {}),
    },
  });

  if (!res.ok) {
    throw new MtnApiError(`SMS subscription failed: HTTP ${res.status}`, res.status);
  }

  const raw = (await res.json()) as { data?: { subscriptionId: string } };
  return { subscriptionId: raw.data?.subscriptionId ?? "" };
}

export async function updateSmsSubscription(
  subscriptionId: string,
  params: Partial<SmsSubscriptionParams>,
): Promise<SmsSubscriptionResult> {
  if (!isSmsConfigured()) return { subscriptionId };

  const res = await platformFetch(
    `/v3/sms/messages/sms/subscription/${encodeURIComponent(subscriptionId)}`,
    {
      method: "PATCH",
      body: {
        ...(params.callbackUrl       ? { callbackUrl:       params.callbackUrl }       : {}),
        ...(params.deliveryReportUrl ? { deliveryReportUrl: params.deliveryReportUrl } : {}),
        ...(params.targetSystem      ? { targetSystem:      params.targetSystem }      : {}),
        serviceCode: SMS_SERVICE_CODE,
      },
    },
  );

  if (!res.ok) {
    throw new MtnApiError(`SMS subscription update failed: HTTP ${res.status}`, res.status);
  }

  const raw = (await res.json()) as { data?: { subscriptionId: string } };
  return { subscriptionId: raw.data?.subscriptionId ?? subscriptionId };
}

export async function deleteSmsSubscription(subscriptionId: string): Promise<void> {
  if (!isSmsConfigured()) return;

  const res = await platformFetch(
    `/v3/sms/messages/sms/subscription/${encodeURIComponent(subscriptionId)}`,
    { method: "DELETE" },
  );

  if (!res.ok) {
    throw new MtnApiError(`SMS subscription delete failed: HTTP ${res.status}`, res.status);
  }
}

// ─── Withdrawals V1 — platform cash-out (Platform API) ───────────────────────

export async function submitWithdrawal(params: SubmitWithdrawalParams): Promise<WithdrawalResult> {
  if (!isPlatformConfigured() && !PLATFORM_X_API_KEY) {
    assertStubAllowed("MTN submitWithdrawal");
    return {
      statusCode:    "0000",
      statusMessage: "success",
      transactionId: `stub-wd-${crypto.randomUUID()}`,
      status:        "SUCCESSFUL",
    };
  }

  const correlatorId = crypto.randomUUID();
  const res = await platformFetch("/v1/withdraw", {
    method:        "POST",
    transactionId: params.transactionId ?? crypto.randomUUID().slice(0, 20),
    body: {
      correlatorId,
      customerId:           params.customerId,
      externalReference:    params.externalReference,
      callingSystem:        params.callingSystem  ?? "AYO",
      targetSystem:         params.targetSystem   ?? "EWP",
      status:               "PENDING",
      transactionRequestDate: new Date().toISOString(),
      amount: {
        amount: params.amount,
        units:  params.currency,
      },
      ...(params.description       ? { description:       params.description }       : {}),
      ...(params.authorizationCode ? { authorizationCode: params.authorizationCode } : {}),
      ...(params.additionalInformation?.length
        ? { additionalInformation: params.additionalInformation }
        : {}),
    },
  });

  if (!res.ok) {
    throw new MtnApiError(`Withdrawal failed: HTTP ${res.status}`, res.status);
  }

  const raw = (await res.json()) as {
    statusCode:             string;
    statusMessage:          string;
    providerTransactionId?: string;
    data?: {
      transactionId?:   string;
      newBalance?:      { amount: number; units: string };
      status?:          string;
      transactionNote?: string;
    };
  };

  return {
    statusCode:             raw.statusCode,
    statusMessage:          raw.statusMessage,
    providerTransactionId:  raw.providerTransactionId,
    transactionId:          raw.data?.transactionId,
    newBalance:             raw.data?.newBalance as WithdrawalMoney | undefined,
    status:                 raw.data?.status,
    transactionNote:        raw.data?.transactionNote,
  };
}

// ─── MoMo RequestToWithdraw — subscriber pull (MoMo API) ─────────────────────

export async function requestToWithdraw(params: RequestToWithdrawParams): Promise<string> {
  if (!isMomoConfigured()) {
    assertStubAllowed("MTN requestToWithdraw");
    return `stub-rtw-${crypto.randomUUID()}`;
  }

  const referenceId = crypto.randomUUID();
  const res = await momoFetch("collection", "/collection/v1_0/requesttowithdraw", {
    method:      "POST",
    referenceId,
    callbackUrl: params.callbackUrl,
    body: {
      amount:      String(params.amount),
      currency:    params.currency,
      externalId:  params.externalId,
      payer: { partyIdType: "MSISDN", partyId: params.msisdn },
      payerMessage: params.payerMessage ?? "Bamboo withdrawal",
      payeeNote:   "Bamboo",
    },
  });

  if (res.status !== 202) {
    throw new MtnApiError(`RequestToWithdraw failed: HTTP ${res.status}`, res.status);
  }

  return referenceId;
}

export async function getRequestToWithdrawStatus(
  referenceId: string,
): Promise<RequestToWithdrawStatus> {
  if (!isMomoConfigured()) {
    assertStubAllowed("MTN getRequestToWithdrawStatus");
    return { referenceId, status: "SUCCESSFUL", financialTransactionId: `stub-ftxn-${referenceId}` };
  }

  const res = await momoFetch(
    "collection",
    `/collection/v1_0/requesttowithdraw/${referenceId}`,
  );

  if (!res.ok) {
    throw new MtnApiError(`RequestToWithdraw status failed: HTTP ${res.status}`, res.status);
  }

  const raw = (await res.json()) as {
    status:                  MtnStatus;
    financialTransactionId?: string;
    reason?:                 string;
  };

  return { referenceId, ...raw };
}
