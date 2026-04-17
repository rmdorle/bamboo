import crypto from "crypto";
import path from "path";
import fs from "fs/promises";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const BUCKET = process.env.S3_BUCKET ?? "";
const REGION = process.env.AWS_REGION ?? "us-east-1";

const client = BUCKET
  ? new S3Client({
      region: REGION,
      // In dev you can set S3_ENDPOINT=http://localhost:9000 for MinIO.
      endpoint: process.env.S3_ENDPOINT,
      forcePathStyle: !!process.env.S3_ENDPOINT,
      credentials:
        process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
          ? {
              accessKeyId: process.env.AWS_ACCESS_KEY_ID,
              secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
            }
          : undefined,
    })
  : null;

export interface UploadInput {
  buffer: Buffer;
  mimeType: string;
  originalName?: string;
  keyPrefix: string;
}

export interface UploadedObject {
  key: string;
  /** Canonical URL that lives beyond presign expiry. Use presignRead() to
   *  issue short-lived read URLs when the admin needs to view it. */
  url: string;
}

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/heic", "image/webp"]);
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB

function extensionFor(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/heic") return "heic";
  if (mimeType === "image/webp") return "webp";
  return "bin";
}

export function assertAllowedImage(mimeType: string, size: number): void {
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
    throw new Error(`Unsupported image type: ${mimeType}`);
  }
  if (size > MAX_UPLOAD_BYTES) {
    throw new Error("Image exceeds the 8 MB upload limit");
  }
}

/**
 * Upload a file to S3 (or a local dev fallback when S3 isn't configured).
 * Returns the s3:// key (internal) and a canonical URL for persistence.
 */
export async function uploadFile(input: UploadInput): Promise<UploadedObject> {
  assertAllowedImage(input.mimeType, input.buffer.length);

  const id = crypto.randomUUID();
  const ext = extensionFor(input.mimeType);
  const key = `${input.keyPrefix.replace(/^\/+|\/+$/g, "")}/${id}.${ext}`;

  if (!client) {
    // Dev fallback: write to apps/api/uploads/ so the flow runs locally
    // without cloud credentials. In production S3_BUCKET must be set.
    const root = path.resolve(process.cwd(), "uploads");
    const fullPath = path.join(root, key);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, input.buffer);
    return { key, url: `file://${fullPath}` };
  }

  await client.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: input.buffer,
      ContentType: input.mimeType,
      // KYC images are sensitive — default to SSE-S3 at a minimum, and set a
      // no-cache header so CDNs don't accidentally hold onto them.
      ServerSideEncryption: "AES256",
      CacheControl: "no-store",
    }),
  );

  return { key, url: `s3://${BUCKET}/${key}` };
}

/**
 * Generate a short-lived read URL for a previously uploaded object. Used by
 * the admin review UI; URLs expire in 15 minutes by default.
 */
export async function presignRead(urlOrKey: string, seconds = 900): Promise<string> {
  const key = urlOrKey.startsWith("s3://")
    ? urlOrKey.replace(`s3://${BUCKET}/`, "")
    : urlOrKey;
  if (!client) return urlOrKey;
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: BUCKET, Key: key }),
    { expiresIn: seconds },
  );
}
