// A person's signed device list (#10243): what a contact keeps to know which
// devices speak for that person. Pure: no disk, no network, no secret kept.
//
// A list carries two signatures. The person key's says whose list it is. The
// signer's says who made it: a device the reader knows, or the recovery sheet.
//
// The reader trusts no date and no number it is given:
// - A list dated after its clock is refused, and a device counts for at most
//   DEVICE_LIFE_MS from the date of its list, whatever the list says.
// - A removal is written in the list. It applies whenever it arrives, even
//   after newer lists the removed device made, and that device makes no list
//   from then on.
//
// Every computer of a person may hold the person key, a stolen one included, so
// a signature alone does not say which of two computers is the person's. What
// one device changes alone can be contradicted for DEVICE_LIFE_MS by who was
// there before (`before`): the sheet takes over at once, and so do two devices
// together. One device against one device: neither is accepted, and the answer
// says so.
import { createHash, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { z } from "zod";

import { canonicalJson } from "../../shared/canonical-json.ts";
import { CONTACT_RULES, isContactId, type ContactRules, type DeviceList, type DeviceListReceipt, type DeviceListRefusal, type KnownDevices, type SignedDeviceList } from "../../shared/contacts.ts";

/** How long a device is accepted without being renewed. */
export const DEVICE_LIFE_MS = CONTACT_RULES.deviceLifeMs;
/** How far two honest clocks may be apart. */
export const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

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
    devices: z.array(z.strictObject({ id: keyId, expiresAt: at })).min(1).max(200)
      .refine((devices) => new Set(devices.map((device) => device.id)).size === devices.length),
    removed: z.array(keyId).max(1000),
    recovery: keyId.optional(),
    recoveredAt: at.optional(),
    signer: keyId,
  }).refine((list) => !list.devices.some((device) => list.removed.includes(device.id))),
  personSignature: signature,
  signerSignature: signature,
  second: z.strictObject({ device: keyId, signature }).optional(),
});

export const knownDevicesSchema = z.object({
  signed: signedDeviceListSchema,
  before: z.object({ devices: z.array(keyId), recovery: keyId.optional(), recoveredAt: at.optional(), since: at }).optional(),
  confirmedAt: at,
  disputed: z.literal(true).optional(),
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

/** The same list with the word of a second device of the person. */
export function signAsSecond(signed: SignedDeviceList, device: KeyPair): SignedDeviceList {
  if (device.id === signed.list.signer) throw new Error("the second device is another one");
  return { ...signed, second: { device: device.id, signature: sign(null, bytesOf(signed.list), device.privateKey).toString("base64url") } };
}

/** Names one list exactly: two lists with the same version differ here. */
export const listId = (list: DeviceList): string => createHash("sha256").update(bytesOf(list)).digest("base64url");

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

type Trusted = Omit<NonNullable<KnownDevices["before"]>, "since">;
type SecondDeviceRule = Pick<ContactRules, "renewalNeedsSecondDevice">;

const idsOf = (list: DeviceList) => list.devices.map((device) => device.id);
/** Who may make lists, apart from what one device changed alone lately. */
const trustedBy = (known: KnownDevices): Trusted =>
  known.before ?? { devices: idsOf(known.signed.list), recovery: known.signed.list.recovery, recoveredAt: known.signed.list.recoveredAt };
const needsSecond = (known: KnownDevices, rules: SecondDeviceRule) => rules.renewalNeedsSecondDevice && trustedBy(known).devices.length > 1;
const ahead = (time: number, now: number) => time > now + CLOCK_SKEW_MS;

/** A change nobody contradicted in time is no longer open. */
function settled(known: KnownDevices, now: number, rules: SecondDeviceRule): KnownDevices {
  if (!known.before || known.disputed || now < known.before.since + DEVICE_LIFE_MS || needsSecond(known, rules)) return known;
  return { signed: known.signed, confirmedAt: now };
}

/** One list over what is known: what is known after it, or why it is refused.
 * The same object back: this list is already the one in force. */
function take(known: KnownDevices | undefined, next: SignedDeviceList, now: number, rules: SecondDeviceRule): KnownDevices | DeviceListRefusal {
  const { list, second } = next;
  if (ahead(list.version, now)) return "clock_ahead";
  const listed = idsOf(list);
  // The first list seen vouches for itself: the person key is the contact.
  if (!known) return listed.includes(list.signer) || list.recovery === list.signer ? { signed: next, confirmedAt: list.version } : "unknown_signer";

  const current = known.signed.list;
  const trusted = trustedBy(known);
  const firm: KnownDevices = { signed: next, confirmedAt: list.version };
  const same = listId(list) === listId(current);

  if (list.signer === trusted.recovery || list.signer === current.recovery) {
    if (same) return known;
    // The sheet comes after every list a device made, whatever their versions;
    // only a later use of a sheet comes after it.
    const byTrusted = list.signer === trusted.recovery;
    const last = (byTrusted ? trusted : current).recoveredAt;
    if (list.recoveredAt !== list.version) return "invalid";
    if (last !== undefined && list.version <= last && !ahead(last, now)) return "older";
    if (byTrusted) return firm;
    // a sheet one device made lately says no more than that device
    return known.disputed ? "disputed" : { signed: next, before: { ...trusted, since: now }, confirmedAt: known.confirmedAt };
  }

  const inForce = idsOf(current).includes(list.signer) && list.recoveredAt === current.recoveredAt;
  const wasThere = trusted.devices.includes(list.signer) && list.recoveredAt === trusted.recoveredAt;
  if (!inForce && !wasThere) {
    if (current.removed.includes(list.signer)) return "removed";
    return (list.recoveredAt ?? -1) < (current.recoveredAt ?? -1) ? "older" : "unknown_signer";
  }
  const removes = idsOf(current).filter((id) => list.removed.includes(id));
  const bringsBack = listed.some((id) => current.removed.includes(id));
  const comesAfter = removes.length > 0 || list.version > current.version || ahead(current.version, now);

  if (second && second.device !== list.signer && trusted.devices.includes(second.device) && trusted.devices.includes(list.signer)) {
    if (same) return known.before || known.disputed || known.confirmedAt < list.version ? firm : known;
    // two devices bring one back only against the device that removed it
    return comesAfter && (!bringsBack || list.removed.includes(current.signer)) ? firm : "older";
  }
  if (known.disputed) return "disputed";
  if (!inForce) {
    // Pushed out by one device or by its sheet. Renewing is no answer to that;
    // removing a device that change leaves in is.
    const contradicts = removes.length > 0 || trusted.devices.some((id) => list.removed.includes(id) && !current.removed.includes(id));
    return contradicts ? { ...known, disputed: true } : "removed";
  }
  if (same) return known;
  if (bringsBack) return "older";
  if (!comesAfter) return list.version === current.version ? "conflict" : "older";
  if (removes.length === 0 && idsOf(current).some((id) => !listed.includes(id))) return "incomplete";

  const changed = list.recovery !== current.recovery || listed.length !== current.devices.length || listed.some((id) => !idsOf(current).includes(id));
  const before = changed ? { ...trusted, since: now } : known.before;
  return { signed: next, ...(before ? { before } : {}), confirmedAt: needsSecond(known, rules) ? known.confirmedAt : list.version };
}

/** `known` is what to keep from now on. A refusal keeps what was known, but
 * for `disputed`, which closes every device. */
export type DeviceListAnswer =
  | { ok: true; change: "accepted" | "up_to_date"; known: KnownDevices }
  | { ok: false; reason: DeviceListRefusal; known?: KnownDevices };

/** Reads the lists a contact sent, oldest first, over what is already known.
 * The answer is about the last one: lists this side already went past are
 * stepped over, but when the last one is not in force the answer says why. */
export function acceptDeviceLists(person: string, known: KnownDevices | undefined, offered: readonly unknown[], now: number, rules: SecondDeviceRule = CONTACT_RULES): DeviceListAnswer {
  const refuse = (reason: DeviceListRefusal, state = known): DeviceListAnswer => ({ ok: false, reason, ...(state ? { known: state } : {}) });
  const start = known && settled(known, now, rules);
  let state = start;
  let refused: DeviceListRefusal | undefined = "invalid";
  for (const value of offered) {
    const parsed = signedDeviceListSchema.safeParse(value);
    if (!parsed.success) return refuse("invalid");
    if (parsed.data.list.person !== person) return refuse("another_person");
    if (!signaturesHold(parsed.data)) return refuse("invalid");
    const taken = take(state, parsed.data, now, rules);
    refused = typeof taken === "string" ? taken : undefined;
    if (typeof taken !== "string") state = taken;
    if (state?.disputed) refused = "disputed";
  }
  if (refused === "disputed") return refuse(refused, state);
  if (refused || !state) return refuse(refused ?? "invalid");
  return { ok: true, change: state === start ? "up_to_date" : "accepted", known: state };
}

/** What to send back to the person whose lists these are. */
export function receiptOf(answer: DeviceListAnswer): DeviceListReceipt {
  const list = answer.known?.signed.list;
  return { ...(list ? { version: list.version, id: listId(list) } : {}), ...(answer.ok ? {} : { refused: answer.reason }) };
}

export type DeviceVerdict = "ok" | "not_listed" | "expired" | "disputed";

/** Whether this device speaks for the person at this moment. */
export function checkDevice(saved: KnownDevices, deviceId: string, now: number, rules: SecondDeviceRule = CONTACT_RULES): DeviceVerdict {
  const known = settled(saved, now, rules);
  if (known.disputed) return "disputed";
  const { list } = known.signed;
  const device = list.devices.find((entry) => entry.id === deviceId);
  if (!device) return "not_listed";
  const from = needsSecond(known, rules) ? Math.min(known.confirmedAt, list.version) : list.version;
  return !ahead(from, now) && now < Math.min(device.expiresAt, from + DEVICE_LIFE_MS) ? "ok" : "expired";
}
