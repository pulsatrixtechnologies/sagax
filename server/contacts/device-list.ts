// A person's signed device list (#10243): what a contact keeps to know which
// devices speak for that person. Pure: no disk, no network, no secret kept.
//
// A list carries two signatures. The person key's says whose list it is. The
// signer's says who made it: a device that was already on the list the reader
// knows, or the recovery key that list names. So a device that was removed
// cannot write itself back for anyone who has the newer list, even when it
// still holds the person key.
//
// A device also expires. Renewing makes a new list, so a removed device stops
// working by itself for a contact who never received the newer list.
import { createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { z } from "zod";

import { canonicalJson } from "../../shared/canonical-json.ts";
import { isContactId, type DeviceList, type SignedDeviceList } from "../../shared/contacts.ts";

/** How long a device is accepted without being renewed. */
export const DEVICE_LIFE_MS = 30 * 24 * 60 * 60 * 1000;

const DOMAIN = "sagax contact device list v1\n";

const keyId = z.string().refine(isContactId);
const at = z.number().int().nonnegative();
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
// Strict: a field this version does not know is under the signatures, and
// dropping it would hide what was signed.
export const signedDeviceListSchema = z.strictObject({
  list: z.strictObject({
    person: keyId,
    version: at,
    devices: z.array(z.strictObject({ id: keyId, addedAt: at, expiresAt: at })).min(1).max(200)
      .refine((devices) => new Set(devices.map((device) => device.id)).size === devices.length),
    recovery: keyId.optional(),
    signer: keyId,
  }),
  personSignature: signature,
  signerSignature: signature,
});

export interface KeyPair {
  /** The public key, in the form of a contact id. */
  id: string;
  privateKey: KeyObject;
}

export function keyPairOf(privateKey: KeyObject): KeyPair {
  const { x } = createPublicKey(privateKey).export({ format: "jwk" });
  if (!isContactId(x)) throw new Error("not an Ed25519 key");
  return { id: x, privateKey };
}

export function newKeyPair(): KeyPair {
  return keyPairOf(generateKeyPairSync("ed25519").privateKey);
}

const bytesOf = (list: DeviceList) => Buffer.from(DOMAIN + canonicalJson(list), "utf8");

export function signDeviceList(list: DeviceList, person: KeyPair, signer: KeyPair): SignedDeviceList {
  if (person.id !== list.person || signer.id !== list.signer) throw new Error("the list names other keys");
  const bytes = bytesOf(list);
  return {
    list,
    personSignature: sign(null, bytes, person.privateKey).toString("base64url"),
    signerSignature: sign(null, bytes, signer.privateKey).toString("base64url"),
  };
}

function signedBy(id: string, bytes: Buffer, value: string): boolean {
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: id }, format: "jwk" });
    return verify(null, bytes, key, Buffer.from(value, "base64url"));
  } catch {
    return false; // 32 bytes that are no key
  }
}

const maySign = (list: DeviceList, id: string) => list.recovery === id || list.devices.some((device) => device.id === id);

export type DeviceListAnswer =
  | { ok: true; devices: SignedDeviceList }
  /** `unknown_signer`: made by a device the known list does not have. Either
   * it was removed, or the lists in between are missing. */
  | { ok: false; reason: "invalid" | "another_person" | "unknown_signer" };

/** Reads the lists a contact sent, oldest first, over the one already known.
 * All of them hold or nothing changes. A list no newer than the known one is
 * skipped: sending an old list again brings no device back. */
export function acceptDeviceLists(person: string, known: SignedDeviceList | undefined, offered: readonly unknown[]): DeviceListAnswer {
  let current = known;
  for (const value of offered) {
    const parsed = signedDeviceListSchema.safeParse(value);
    if (!parsed.success) return { ok: false, reason: "invalid" };
    const next = parsed.data;
    if (next.list.person !== person) return { ok: false, reason: "another_person" };
    const bytes = bytesOf(next.list);
    if (!signedBy(person, bytes, next.personSignature) || !signedBy(next.list.signer, bytes, next.signerSignature)) return { ok: false, reason: "invalid" };
    if (current && next.list.version <= current.list.version) continue;
    // The first list seen vouches for itself: the person key is the contact.
    if (!maySign((current ?? next).list, next.list.signer)) return { ok: false, reason: "unknown_signer" };
    current = next;
  }
  return current ? { ok: true, devices: current } : { ok: false, reason: "invalid" };
}

export type DeviceVerdict = "ok" | "not_listed" | "expired";

/** Whether this device speaks for the person at this moment. */
export function checkDevice(known: SignedDeviceList, deviceId: string, now: number): DeviceVerdict {
  const device = known.list.devices.find((entry) => entry.id === deviceId);
  if (!device) return "not_listed";
  return now < device.expiresAt ? "ok" : "expired";
}
