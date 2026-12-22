import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { ApiError } from "@/lib/api-error";

function getKey(): Buffer {
  const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY ?? "", "base64");
  if (key.length !== 32) {
    throw new ApiError(
      500,
      "TOKEN_ENCRYPTION_KEY must be set to 32 base64-encoded bytes"
    );
  }
  return key;
}

/** AES-256-GCM. `context` must match on decrypt, tying a value to its use. */
export function encrypt(plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function decrypt(value: string, context: string): string {
  const raw = Buffer.from(value, "base64url");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    getKey(),
    raw.subarray(0, 12),
    { authTagLength: 16 }
  );
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([
    decipher.update(raw.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}
