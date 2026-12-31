import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Encryption for the company's tax ID (EIN). The key is NOP_DATA_KEY: 32
 * random bytes, written as 64 hex characters or base64. Without it the app
 * refuses to store an EIN rather than store it in the clear.
 */
function dataKey(): Buffer | null {
  const raw = (process.env.NOP_DATA_KEY ?? "").trim();
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}
export const canEncrypt = () => dataKey() !== null;

/** AES-256-GCM: 12-byte nonce, then 16-byte tag, then the ciphertext. */
export function encryptText(plain: string): Buffer {
  const key = dataKey();
  if (!key) throw new Error("NOP_DATA_KEY is not set (32 random bytes, hex or base64).");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function decryptText(blob: Buffer): string {
  const key = dataKey();
  if (!key) throw new Error("NOP_DATA_KEY is not set.");
  const iv = blob.subarray(0, 12), tag = blob.subarray(12, 28), body = blob.subarray(28);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString("utf8");
}

/** An EIN is nine digits, written NN-NNNNNNN. */
export function normalizeEin(input: string): string | null {
  const d = (input ?? "").replace(/\D/g, "");
  return d.length === 9 ? `${d.slice(0, 2)}-${d.slice(2)}` : null;
}
export const maskEin = (last4: string | null | undefined) => (last4 ? `••-•••${last4}` : "Not entered");

/**
 * Short-lived signed links for private files. The signature covers the file,
 * the person and the expiry, using a key derived from AUTH_SECRET; the file
 * route also requires that person to be signed in as a NOP owner.
 */
function linkKey(): Buffer {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set.");
  return createHmac("sha256", s).update("nop-file-links-v1").digest();
}
export function signFileLink(documentId: number, actorId: number, expiresAt: number): string {
  return createHmac("sha256", linkKey()).update(`${documentId}.${actorId}.${expiresAt}`).digest("base64url");
}
export function verifyFileLink(documentId: number, actorId: number, expiresAt: number, sig: string): boolean {
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const want = Buffer.from(signFileLink(documentId, actorId, expiresAt));
  const got = Buffer.from(sig ?? "");
  return want.length === got.length && timingSafeEqual(want, got);
}
