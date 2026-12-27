/** The keys and tokens of an install that waits for the person's yes (confined-writes.ts), sealed with the vault key while
 * it waits: AES-256-GCM, never in the clear on disk, in a log or on a card. */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

import { canonicalJson } from "../../shared/canonical-json.ts";

const AAD = Buffer.from("sagax confined install v1");

export function sealPrivate(value: Record<string, unknown>, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64")).join(".");
}

export function openPrivate(sealed: string, key: Buffer): Record<string, unknown> {
  const [iv, tag, body] = sealed.split(".").map((part) => Buffer.from(part, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv!);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag!);
  return JSON.parse(Buffer.concat([decipher.update(body!), decipher.final()]).toString("utf8")) as Record<string, unknown>;
}

/** Tells two such values apart without saying what they are. */
export const printOf = (value: Record<string, unknown>, key: Buffer): string =>
  createHmac("sha256", key).update(AAD).update(canonicalJson(value)).digest("hex").slice(0, 32);
