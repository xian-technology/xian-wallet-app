/** The same results as the phone's own crypto, from Node: in JavaScript they take seconds. */
import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync } from "node:crypto";

const TAG_BYTES = 16;

export const letScreenPaint = async () => undefined;
export const sha256Digest = (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest());
export const pbkdf2DeriveKey = async (password: Uint8Array, salt: Uint8Array, rounds: number) =>
  new Uint8Array(pbkdf2Sync(password, salt, rounds, 32, "sha256"));

export function aesGcmEncrypt(key: Uint8Array, iv: Uint8Array, text: Uint8Array): Uint8Array {
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  return new Uint8Array(Buffer.concat([cipher.update(text), cipher.final(), cipher.getAuthTag()]));
}

export function aesGcmDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
  const cipher = createDecipheriv("aes-256-gcm", key, iv);
  cipher.setAuthTag(data.slice(-TAG_BYTES));
  return new Uint8Array(Buffer.concat([cipher.update(data.slice(0, -TAG_BYTES)), cipher.final()]));
}
