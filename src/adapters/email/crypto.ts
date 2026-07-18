/** AES-256-GCM encryption for stored email credentials.
 * Key: CREDENTIALS_KEY env var, 32 bytes hex (openssl rand -hex 32).
 * Format: base64(iv[12] || ciphertext || authTag[16]) */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function getKey(): Buffer {
  const hex = process.env.CREDENTIALS_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error(
      "CREDENTIALS_KEY must be set to 32 bytes of hex (openssl rand -hex 32)",
    );
  }
  return Buffer.from(hex, "hex");
}

export function encryptCredentials(payload: unknown): string {
  const key = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, ciphertext, tag]).toString("base64");
}

export function decryptCredentials<T>(stored: string): T {
  const key = getKey();
  const raw = Buffer.from(stored, "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ciphertext = raw.subarray(12, raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString("utf8")) as T;
}
