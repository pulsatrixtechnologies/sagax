// A person's signed device list (#10243): its form, its signatures, and the
// answer a contact gives to the lists it is sent. What a list may change is in
// device-rules.ts; the model is docs/code/contact-devices.md.
//
// A list carries two signatures. The person key's says whose list it is. The
// signer's says who made it: a device the reader knows, or a recovery sheet.
import { createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { z } from "zod";

import { CONTACT_DEVICE_RULES, DEVICE_LIMITS, isContactId, type DeviceList, type DeviceListReceipt, type DeviceListRefusal, type KnownDevices, type SignedDeviceList } from "../../shared/contacts.ts";
import { applyList, bytesOf, deviceVerdict, listId, madeBySheet, sheetsStanding, type DeviceRules, type DeviceVerdict } from "./device-rules.ts";

const keyId = z.string().refine(isContactId);
const at = z.number().int().nonnegative();
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
// Strict: a field this version does not know is under the signatures, and
// dropping it would hide what was signed.
export const signedDeviceListSchema = z.strictObject({
  list: z.strictObject({
    person: keyId,
    version: at,
    devices: z.array(z.strictObject({ id: keyId, expiresAt: at })).min(1).max(DEVICE_LIMITS.listed)
      .refine((devices) => new Set(devices.map((device) => device.id)).size === devices.length),
    removed: z.array(keyId).max(DEVICE_LIMITS.total),
    recovery: keyId.optional(),
    recoveredAt: at.optional(),
    signer: keyId,
  }).refine((list) => {
    const listed = new Set(list.devices.map((device) => device.id));
    // and it has one of its two forms: a device's, or a recovery sheet's
    return !list.removed.some((id) => listed.has(id)) && (listed.has(list.signer) || madeBySheet(list));
  }),
  personSignature: signature,
  signerSignature: signature,
  second: z.strictObject({ device: keyId, signature }).optional(),
});

const out = z.object({ at, rank: z.union([z.literal(1), z.literal(2)]), by: z.array(keyId) });
export const deviceDisputeSchema = z.object({ rank: z.union([z.literal(1), z.literal(2)]), sides: z.array(keyId), by: z.array(keyId), sheet: keyId.optional() });
// No ceiling here: device-rules.ts bounds what is kept, and a file never stops
// opening because a ceiling changed.
export const knownDevicesSchema = z.object({
  signed: signedDeviceListSchema,
  devices: z.array(z.object({ id: keyId, order: at, since: at, fresh: z.literal(true).optional(), from: keyId.optional(), out: out.optional() })),
  sheets: z.array(z.object({ id: keyId, order: at, since: at, by: z.array(keyId).optional(), backed: z.literal(true).optional(), usedAt: at.optional(), replaced: z.object({ at, by: z.array(keyId) }).optional(), out: out.optional() })),
  removed: z.array(keyId),
  lines: z.array(z.object({ id: keyId, from: keyId })).optional(),
  confirmedAt: at,
  disputed: deviceDisputeSchema.optional(),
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

export function signDeviceList(list: DeviceList, person: KeyPair, signer: KeyPair): SignedDeviceList {
  if (person.id !== list.person || signer.id !== list.signer) throw new Error("the list names other keys");
  const bytes = bytesOf(list);
  return {
    list,
    personSignature: sign(null, bytes, person.privateKey).toString("base64url"),
    signerSignature: sign(null, bytes, signer.privateKey).toString("base64url"),
  };
}

/** The same list with the word of a second device of the person. */
export function signAsSecond(signed: SignedDeviceList, device: KeyPair): SignedDeviceList {
  if (device.id === signed.list.signer) throw new Error("the second device is another one");
  return { ...signed, second: { device: device.id, signature: sign(null, bytesOf(signed.list), device.privateKey).toString("base64url") } };
}

function signedBy(id: string, bytes: Buffer, value: string): boolean {
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: id }, format: "jwk" });
    return verify(null, bytes, key, Buffer.from(value, "base64url"));
  } catch {
    return false; // 32 bytes that are no key
  }
}

/** Whether every signature on this list is what it says it is. */
export function signaturesHold({ list, personSignature, signerSignature, second }: SignedDeviceList): boolean {
  const bytes = bytesOf(list);
  return signedBy(list.person, bytes, personSignature) && signedBy(list.signer, bytes, signerSignature) && (!second || signedBy(second.device, bytes, second.signature));
}

/** `known` is what to keep from now on, refused or not: a list that is not
 * taken may still remove a device, or open a dispute. */
export type DeviceListAnswer =
  | { ok: true; change: "accepted" | "up_to_date"; known: KnownDevices }
  | { ok: false; reason: DeviceListRefusal; known?: KnownDevices; sides?: string[] };

/** Reads the lists a contact sent, in the order given, over what is already
 * known. Each counts for itself, as if sent alone. The answer is about the last
 * one: when it is not in force the answer says why. */
export function acceptDeviceLists(person: string, known: KnownDevices | undefined, offered: readonly unknown[], now: number, rules: DeviceRules = CONTACT_DEVICE_RULES): DeviceListAnswer {
  let state = known;
  let refused: { reason: DeviceListRefusal; sides?: string[] } | undefined = { reason: "invalid" };
  for (const value of offered) {
    const parsed = signedDeviceListSchema.safeParse(value);
    if (!parsed.success) refused = { reason: "invalid" };
    else if (parsed.data.list.person !== person) refused = { reason: "another_person" };
    else if (!signaturesHold(parsed.data)) refused = { reason: "invalid" };
    else {
      const { known: next, reason, sides } = applyList(state, parsed.data, now, rules);
      state = next;
      refused = reason && { reason, ...(sides ? { sides } : {}) };
    }
  }
  if (refused || !state) return { ok: false, reason: "invalid", ...refused, ...(state ? { known: state } : {}) };
  const change = known && listId(known.signed.list) === listId(state.signed.list) && known.signed.second?.device === state.signed.second?.device ? "up_to_date" : "accepted";
  return { ok: true, change, known: state };
}

/** What to send back to the person whose lists these are. */
export function receiptOf(answer: DeviceListAnswer): DeviceListReceipt {
  const { known } = answer;
  const refusal = answer.ok ? {} : { refused: answer.reason, ...(answer.sides ? { sides: answer.sides } : {}) };
  if (!known) return refusal;
  const { list } = known.signed;
  const held = new Set([...known.devices, ...known.sheets].filter((key) => !key.out).map((key) => key.id));
  const without = [...list.devices.map((device) => device.id), ...(list.recovery ? [list.recovery] : [])].filter((id) => !held.has(id));
  const sheets = sheetsStanding(known);
  return { version: list.version, id: listId(list), ...(without.length ? { without } : {}), ...(sheets.length ? { sheets } : {}), ...(known.disputed ? { disputed: known.disputed } : {}), ...refusal };
}

/** Whether this device speaks for the person at this moment. */
export function checkDevice(known: KnownDevices, deviceId: string, now: number, rules: DeviceRules = CONTACT_DEVICE_RULES): DeviceVerdict {
  return deviceVerdict(known, deviceId, now, rules);
}
