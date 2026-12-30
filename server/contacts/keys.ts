// The keys one person is known by to their contacts (#10243):
// `principals/<owner>/contact-keys.enc`, sealed with the vault key
// (resolveVaultKey: the operating system's credential store on the desktop, a
// 0600 key file on a server with no window), like the other sealed stores.
//
// - The person key is made at first use, with no account. It signs the device
//   list and nothing else. Its public half is the id contacts know.
// - This installation has a device key of its own. No call returns either
//   private key, but for recoverySheet: the sheet IS the person key and its own
//   key. The route that will call it asks for a fresh sign-in.
// - Three lists are kept at most: the one a recovery sheet made here, which says
//   why this device speaks for the person, the current one, which says the rest,
//   and the one before it, for the day a clock that was ahead is set right. A
//   contact who missed any number of lists in between needs no other.
//
// A file that does not open (key locked, damaged) is never replaced: a new
// person key would make this person a stranger to every contact. `.enc` keeps
// it out of workspace backups (server/backup/workspace-backup-policy.ts); a
// person who lost every device has the recovery sheet, when they made one.
//
// Nothing here opens a route or a screen. The lot that wires the contact store
// also calls eraseOwner from the account deletion.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, randomBytes, type KeyObject } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import { CONTACT_DEVICE_RULES, DEVICE_LIMITS, isContactId, RENEW_EVERY_MS, type DeviceDispute, type DeviceList, type DeviceListReceipt, type DeviceListRefusal, type ListedDevice, type SheetStanding, type SignedDeviceList } from "../../shared/contacts.ts";
import { writeFileAtomic } from "../atomic.ts";
import { isPrincipalId } from "../auth/principals.ts";
import { base32Decode } from "../auth/totp.ts";
import { resolveVaultKey } from "../mcp/mcp-oauth.ts";
import { principalDir } from "../people/principal-dir.ts";
import type { VaultKeySource } from "../vault/vault-key-source.ts";
import { keyPairOf, newKeyPair, signAsSecond, signaturesHold, signDeviceList, signedDeviceListSchema, type KeyPair } from "./device-list.ts";
import { CLOCK_SKEW_MS, KEPT, listId, madeBySheet } from "./device-rules.ts";

export const CONTACT_KEYS_FILE = "contact-keys.enc";
const AAD = Buffer.from("sagax contact-keys v1");

export type ContactKeysErrorCode = "invalid_owner" | "invalid_device" | "own_device" | "device_removed" | "too_many_devices" | "too_many_removed" | "invalid_list" | "invalid_sheet" | "keys_exist" | "keys_unavailable";
const STATUS: Record<ContactKeysErrorCode, number> = { invalid_owner: 400, invalid_device: 400, own_device: 409, device_removed: 409, too_many_devices: 409, too_many_removed: 409, invalid_list: 400, invalid_sheet: 400, keys_exist: 409, keys_unavailable: 503 };

export class ContactKeysError extends Error {
  readonly code: ContactKeysErrorCode;
  readonly status: number;
  constructor(code: ContactKeysErrorCode, message: string) {
    super(message);
    this.name = "ContactKeysError";
    this.code = code;
    this.status = STATUS[code];
  }
}

const envelopeSchema = z.object({ v: z.literal(1), iv: z.string(), tag: z.string(), data: z.string() });
const seed = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const documentSchema = z.object({ version: z.literal(1), person: seed, device: seed, lists: z.array(signedDeviceListSchema).min(1), shown: z.literal(true).optional(), sheets: z.array(z.string().refine(isContactId)).optional(), removedBy: signedDeviceListSchema.optional() });

interface Keys {
  person: KeyPair;
  device: KeyPair;
  /** A sheet's list first, when one made this device; the last one is current. */
  lists: SignedDeviceList[];
  /** Public halves of the sheets named before the current one: contacts still
   * take them, so this device believes them too. */
  sheets?: string[];
  /** A list left for a contact: from then on, someone may know these keys. */
  shown?: true;
  /** The list by which another device of this person took this one off. */
  removedBy?: SignedDeviceList;
}

/** What the rest of the server may know. No private key. */
export interface ContactIdentity {
  /** The id this person's contacts know them by. */
  person: string;
  /** This installation, on the list below. */
  device: string;
  devices: SignedDeviceList;
  /** The device that took this one off: it renews nothing by itself. */
  removedBy?: string;
}

/** Where a contact stands on the owner's list, from their own answer. */
export interface ListDelivery {
  /** `partial`: they hold the very list in force here, and something this
   * computer did not decide goes with it: `without`, `strangeSheets` or `ending`. */
  state: "up_to_date" | "partial" | "behind" | "refused";
  /** Keys of that list they do not accept: devices another of this person's
   * computers removed, or a sheet that was replaced. */
  without?: string[];
  /** Recovery sheets they would follow that this computer does not know:
   * printed by another one, by whoever holds it. Once settled (no `by`), such a
   * sheet takes over from every device, and no list here ends it: only comparing
   * the codes again does. */
  strangeSheets?: SheetStanding[];
  /** The sheet named here stops working with them at `endsAt`: two other devices
   * named another one. Removing one of `endedBy` before then keeps it. */
  ending?: SheetStanding;
  /** They accept no device of this person, and what opened it. */
  disputed?: DeviceDispute;
  /** With `removed` and `disputed`, the devices to remove, one at least, for an
   * answer to count. With `incomplete`, the ones missing from the list. */
  sides?: string[];
  /** With `refused`: their reason, or `conflict` when the list they hold was
   * not made here. */
  reason?: DeviceListRefusal;
  /** What to send them, oldest first. */
  lists: SignedDeviceList[];
}

// An Ed25519 private key is its 32 byte seed behind this fixed PKCS#8 header.
const PKCS8_HEADER = Buffer.from("302e020100300506032b657004220420", "hex");
const seedOf = (key: KeyObject): Buffer => key.export({ format: "der", type: "pkcs8" }).subarray(-32);
const pairFromSeed = (bytes: Buffer): KeyPair => keyPairOf(createPrivateKey({ key: Buffer.concat([PKCS8_HEADER, bytes]), format: "der", type: "pkcs8" }));

const unavailable = () => new ContactKeysError("keys_unavailable", "The keys your contacts know you by could not be opened. Nothing was changed.");
const badSheet = () => new ContactKeysError("invalid_sheet", "This is not a complete recovery sheet.");

const badList = () => new ContactKeysError("invalid_list", "This is not a list one of your devices made.");
const removedHere = () => new ContactKeysError("device_removed", "Another of your devices removed this one. Remove that device, or use your recovery sheet.");

const SHEET_PREFIX = "SAGAX1";
const SHEET_BYTES = 32 + 32;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const current = (keys: Keys): SignedDeviceList => keys.lists.at(-1)!;
const signersOf = ({ list }: SignedDeviceList): string => JSON.stringify([list.recovery ?? "", list.recoveredAt ?? 0, list.devices.map((device) => device.id).sort(), [...list.removed].sort()]);
const identityOf = (keys: Keys): ContactIdentity => ({ person: keys.person.id, device: keys.device.id, devices: current(keys), ...(keys.removedBy ? { removedBy: keys.removedBy.list.signer } : {}) });

export class ContactKeyStore {
  private readonly dataDir: string;
  private readonly keySource: () => VaultKeySource;
  private readonly now: () => number;
  private readonly deviceLife: (ownerId: string) => number;
  private readonly limits: { listed: number; total: number };

  constructor(dataDir: string, keySource: () => VaultKeySource = () => resolveVaultKey(dataDir), now: () => number = Date.now, { deviceLife = () => CONTACT_DEVICE_RULES.deviceLifeMs, limits = DEVICE_LIMITS }: { /** The person's own delay: ContactStore.deviceLife. */ deviceLife?: (ownerId: string) => number; limits?: { listed: number; total: number } } = {}) {
    this.dataDir = dataDir;
    this.keySource = keySource;
    this.now = now;
    this.deviceLife = deviceLife;
    this.limits = limits;
  }

  /** Who this person is to their contacts; the keys are made the first time. */
  identity(ownerId: string): ContactIdentity {
    return identityOf(this.read(ownerId) ?? this.create(ownerId));
  }

  /** A pending exchange must never create keys after account erasure. */
  holdsIdentity(ownerId: string, person: string): boolean {
    const keys = this.read(ownerId);
    return keys !== null && !keys.removedBy && keys.person.id === person;
  }

  /** What a contact who gave this answer still needs. No answer yet: the
   * current list. `up_to_date` only for the very list in force here: a version
   * this side never made, or the same version with another content, is a list
   * somebody else made in this person's name. It is as fresh as the answer: a
   * contact who took another computer's list since says so at the next one.
   *
   * Renews first when it is due: what is sent is never older than
   * RENEW_EVERY_MS, so no delay a contact may choose refuses it. */
  listsFor(ownerId: string, receipt?: DeviceListReceipt): ListDelivery {
    this.renewIfDue(ownerId);
    const keys = this.read(ownerId) ?? this.create(ownerId);
    const last = current(keys);
    const held = receipt?.version;
    const mine = new Set([...(keys.sheets ?? []), last.list.recovery]);
    const strangeSheets = receipt?.sheets?.filter((sheet) => !mine.has(sheet.id)) ?? [];
    const ending = receipt?.sheets?.find((sheet) => sheet.id === last.list.recovery && sheet.endsAt !== undefined);
    // said in every state: a list that is refused hides none of it
    const said = {
      ...(receipt?.without?.length ? { without: receipt.without } : {}),
      ...(strangeSheets.length ? { strangeSheets } : {}),
      ...(ending ? { ending } : {}),
      ...(receipt?.disputed ? { disputed: receipt.disputed } : {}),
    };
    if (receipt && !receipt.refused && !receipt.disputed && receipt.id === listId(last.list)) {
      return { state: Object.keys(said).length ? "partial" : "up_to_date", ...said, lists: [] };
    }
    if (!keys.shown) {
      keys.shown = true;
      this.write(ownerId, keys);
    }
    if (receipt?.refused || receipt?.disputed || (held !== undefined && held >= last.list.version)) {
      const sides = receipt?.sides ?? receipt?.disputed?.sides;
      return { state: "refused", reason: receipt?.refused ?? (receipt?.disputed ? "disputed" : "conflict"), ...said, ...(sides ? { sides } : {}), lists: held === undefined ? [last] : keys.lists };
    }
    // a sheet's list comes after every device's, whatever its version
    return { state: "behind", ...said, lists: held === undefined ? [last] : keys.lists.filter(({ list }) => madeBySheet(list) || list.version > held) };
  }

  /** Adds a device this person just paired. */
  admitDevice(ownerId: string, deviceId: string): ContactIdentity {
    if (!isContactId(deviceId)) throw new ContactKeysError("invalid_device", "This device has no usable key.");
    const keys = this.read(ownerId) ?? this.create(ownerId);
    const { devices, removed } = current(keys).list;
    if (devices.some((device) => device.id === deviceId)) return identityOf(keys);
    if (removed.includes(deviceId)) throw new ContactKeysError("invalid_device", "This device was removed. Pair it again so that it gets a new key.");
    // Refused before anything is written. The total leaves room to remove every
    // device that is listed: a removal is never refused for want of room.
    if (devices.length >= this.limits.listed) throw new ContactKeysError("too_many_devices", `You have ${this.limits.listed} devices, the most your contacts accept. Remove one before you add another.`);
    if (devices.length + removed.length >= this.limits.total) throw this.tooManyRemoved();
    return this.publish(ownerId, keys, { devices: [...devices, this.fresh(ownerId, deviceId)] });
  }

  /** Takes a lost device off the list. Another device does it: a list no
   * longer has a signer when its own author is off it.
   *
   * It may never have been on this list: a contact names the devices it knows
   * and this computer does not (`sides`), and naming one is the only way to end
   * it there. The person decides: a contact's word removes nothing by itself. */
  removeDevice(ownerId: string, deviceId: string): ContactIdentity {
    const keys = this.read(ownerId) ?? this.create(ownerId);
    if (deviceId === keys.device.id) throw new ContactKeysError("own_device", "Remove this device from another one.");
    const { devices, removed, recovery } = current(keys).list;
    if (removed.includes(deviceId)) return identityOf(keys);
    if (!isContactId(deviceId) || deviceId === keys.person.id || deviceId === recovery || keys.sheets?.includes(deviceId)) throw new ContactKeysError("invalid_device", "This device has no usable key.");
    const kept = devices.filter((device) => device.id !== deviceId);
    // Room is kept to remove every listed device, never for one that was not.
    if (kept.length === devices.length && devices.length + removed.length >= this.limits.total) throw this.tooManyRemoved();
    // Removing the device that took this one off is this one's answer to it.
    if (keys.removedBy?.list.signer === deviceId) delete keys.removedBy;
    return this.publish(ownerId, keys, { devices: kept, removed: [...removed, deviceId] });
  }

  /** Gives every device on the list its full time again, RENEW_EVERY_MS after
   * the last time, and at once when the person changed their delay. Called by
   * whatever runs regularly; does nothing for someone who has no keys, nor on a
   * device that knows it was removed. */
  renewIfDue(ownerId: string): void {
    const keys = this.read(ownerId);
    if (!keys || keys.removedBy) return;
    const { devices, version } = current(keys).list;
    const full = this.now() + this.deviceLife(ownerId);
    // a list made while this clock was ahead is refused everywhere: another one
    if (!this.ahead(version) && devices.every(({ expiresAt }) => expiresAt <= full && expiresAt > full - RENEW_EVERY_MS)) return;
    this.publish(ownerId, keys, { devices: devices.map(({ id }) => this.fresh(ownerId, id)) });
  }

  /** Another device of this person, or the sheet, took this one off: from then
   * on it renews nothing. False: the list does not say so. */
  noteRemoval(ownerId: string, offered: unknown): boolean {
    const { keys, signed } = this.ownList(ownerId, offered);
    const { devices, removed, version } = signed.list;
    // an older use of a sheet than the one that made this device says nothing of it
    const bySheet = madeBySheet(signed.list) && version > (current(keys).list.recoveredAt ?? -1) && !devices.some((device) => device.id === keys.device.id);
    if (!bySheet && !removed.includes(keys.device.id)) return false;
    keys.removedBy = signed;
    this.write(ownerId, keys);
    return true;
  }

  /** This device's word on a list another device of this person made
   * (renewalNeedsSecondDevice): only a renewal of what is already listed here. */
  signSecond(ownerId: string, offered: unknown): SignedDeviceList {
    const { keys, signed } = this.ownList(ownerId, offered);
    if (keys.removedBy) throw removedHere();
    if (signersOf(signed) !== signersOf(current(keys)) || this.ahead(signed.list.version)) throw badList();
    return signAsSecond(signed, keys.device);
  }

  /** Keeps the word of the second device on the current list. */
  noteSecond(ownerId: string, offered: unknown): ContactIdentity {
    const keys = this.read(ownerId);
    const parsed = signedDeviceListSchema.safeParse(offered);
    if (!keys || !parsed.success || !parsed.data.second || !signaturesHold(parsed.data)) throw badList();
    const { list, second } = parsed.data;
    const last = current(keys);
    if (listId(list) !== listId(last.list) || second.device === list.signer || !list.devices.some((device) => device.id === second.device)) throw badList();
    keys.lists[keys.lists.length - 1] = { ...last, second };
    this.write(ownerId, keys);
    return identityOf(keys);
  }

  /** The text of a recovery sheet, for the person to print when they ask for
   * one. It is not kept. Contacts recognise it from the list published here, so
   * it works with those who received it. Another one works beside it: contacts
   * let go of the first only when two devices as old as it name the second
   * (docs/code/contact-devices.md). */
  recoverySheet(ownerId: string): string {
    const keys = this.read(ownerId) ?? this.create(ownerId);
    const recovery = newKeyPair();
    const { devices, recovery: named } = current(keys).list;
    if (named) keys.sheets = [...(keys.sheets ?? []), named].slice(-KEPT.sheets);
    this.publish(ownerId, keys, { devices, recovery: recovery.id });
    return sheetText(Buffer.concat([seedOf(keys.person.privateKey), seedOf(recovery.privateKey)]));
  }

  /** The same person again, on this installation only: every device is lost, or
   * another one speaks in this person's name. It works where Sagax already made
   * keys: they are replaced when they are the same person's, or when no list
   * ever left for a contact. Otherwise the contacts made here would lose this
   * person, so the caller asks first, then passes `replace`.
   *
   * No date on the sheet: contacts put a sheet before every list a device made.
   * If this clock is wrong they answer `clock_ahead`; set right, the sheet is
   * used again. */
  recover(ownerId: string, sheet: string, options: { replace?: boolean } = {}): ContactIdentity {
    const bytes = sheetBytes(sheet);
    const person = pairFromSeed(bytes.subarray(0, 32));
    const recovery = pairFromSeed(bytes.subarray(32, 64));
    const here = this.read(ownerId);
    const samePerson = here?.person.id === person.id;
    if (here?.shown && !samePerson && !options.replace) {
      throw new ContactKeysError("keys_exist", "This Sagax already has contacts under other keys. Using the sheet replaces those keys: these contacts will have to be added again.");
    }
    const device = newKeyPair();
    const last = samePerson ? current(here!).list.recoveredAt : undefined;
    // the sheets printed before this one still come first
    const printed = samePerson ? [...(here!.sheets ?? []), current(here!).list.recovery ?? recovery.id] : [];
    const sheets = printed.slice(0, Math.max(0, printed.indexOf(recovery.id)));
    const version = last !== undefined && !this.ahead(last) ? Math.max(this.now(), last + 1) : this.now();
    const list: DeviceList = { person: person.id, version, devices: [this.fresh(ownerId, device.id)], removed: [], recovery: recovery.id, recoveredAt: version, signer: recovery.id };
    const keys: Keys = { person, device, lists: [signDeviceList(list, person, recovery)], ...(sheets.length ? { sheets } : {}) };
    this.write(ownerId, keys);
    return identityOf(keys);
  }

  /** The owner's account is deleted: the keys go, whether they open or not. */
  eraseOwner(ownerId: string): void {
    rmSync(this.path(ownerId), { force: true });
  }

  private fresh(ownerId: string, id: string): ListedDevice {
    return { id, expiresAt: this.now() + this.deviceLife(ownerId) };
  }

  private tooManyRemoved(): ContactKeysError {
    return new ContactKeysError("too_many_removed", `You added and removed ${this.limits.total} devices, the most your contacts keep count of. Your recovery sheet starts a new count.`);
  }

  private ahead(time: number): boolean {
    return time > this.now() + CLOCK_SKEW_MS;
  }

  /** A list of this very person, made by a device or the sheet they know. */
  private ownList(ownerId: string, offered: unknown): { keys: Keys; signed: SignedDeviceList } {
    const keys = this.read(ownerId);
    const parsed = signedDeviceListSchema.safeParse(offered);
    if (!keys || !parsed.success || parsed.data.list.person !== keys.person.id || !signaturesHold(parsed.data)) throw badList();
    const { signer } = parsed.data.list;
    const known = current(keys).list;
    const sheet = madeBySheet(parsed.data.list) && (signer === known.recovery || !!keys.sheets?.includes(signer));
    if (signer === keys.device.id || (!sheet && !known.devices.some((device) => device.id === signer))) throw badList();
    return { keys, signed: parsed.data };
  }

  private create(ownerId: string): Keys {
    const person = newKeyPair();
    const device = newKeyPair();
    const list: DeviceList = { person: person.id, version: this.now(), devices: [this.fresh(ownerId, device.id)], removed: [], signer: device.id };
    const keys: Keys = { person, device, lists: [signDeviceList(list, person, device)] };
    this.write(ownerId, keys);
    return keys;
  }

  private publish(ownerId: string, keys: Keys, change: Pick<DeviceList, "devices" | "recovery"> & { removed?: string[] }): ContactIdentity {
    if (keys.removedBy) throw removedHere();
    const last = current(keys);
    // Lists made while this clock was ahead: contacts refused them, and would
    // refuse everything that comes after them.
    const taken = keys.lists.filter((kept) => !this.ahead(kept.list.version));
    const list: DeviceList = {
      person: keys.person.id,
      version: Math.max((taken.at(-1)?.list.version ?? 0) + 1, this.now()),
      removed: last.list.removed,
      recovery: last.list.recovery,
      recoveredAt: last.list.recoveredAt,
      ...change,
      signer: keys.device.id,
    };
    if (list.recovery === undefined) delete list.recovery;
    if (list.recoveredAt === undefined) delete list.recoveredAt;
    keys.lists = [...taken.filter((kept, at) => madeBySheet(kept.list) || at === taken.length - 1), signDeviceList(list, keys.person, keys.device)];
    this.write(ownerId, keys);
    return identityOf(keys);
  }

  private path(ownerId: string): string {
    if (!isPrincipalId(ownerId)) throw new ContactKeysError("invalid_owner", "Contact keys belong to a person.");
    return join(principalDir(this.dataDir, ownerId), CONTACT_KEYS_FILE);
  }

  private vaultKey(): Buffer {
    const source = this.keySource();
    if (source.kind !== "key") throw unavailable();
    return source.key;
  }

  /** Null only when this owner has no file at all. */
  private read(ownerId: string): Keys | null {
    const path = this.path(ownerId);
    try {
      if (!lstatSync(path).isFile()) throw unavailable();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw unavailable();
    }
    const key = this.vaultKey();
    try {
      const envelope = envelopeSchema.parse(JSON.parse(readFileSync(path, "utf8")));
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"), { authTagLength: 16 });
      decipher.setAAD(sealedFor(ownerId));
      decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
      const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
      const saved = documentSchema.parse(JSON.parse(plain));
      return { person: pairFromSeed(Buffer.from(saved.person, "base64url")), device: pairFromSeed(Buffer.from(saved.device, "base64url")), lists: saved.lists, ...(saved.sheets ? { sheets: saved.sheets } : {}), ...(saved.shown ? { shown: true as const } : {}), ...(saved.removedBy ? { removedBy: saved.removedBy } : {}) };
    } catch {
      throw unavailable();
    }
  }

  private write(ownerId: string, keys: Keys): void {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.vaultKey(), iv);
    cipher.setAAD(sealedFor(ownerId));
    const saved: z.infer<typeof documentSchema> = {
      version: 1,
      person: seedOf(keys.person.privateKey).toString("base64url"),
      device: seedOf(keys.device.privateKey).toString("base64url"),
      lists: keys.lists,
      shown: keys.shown,
      sheets: keys.sheets,
      removedBy: keys.removedBy,
    };
    // Never a file that would not open again.
    if (!documentSchema.safeParse(saved).success) throw unavailable();
    const data = Buffer.concat([cipher.update(JSON.stringify(saved), "utf8"), cipher.final()]);
    const path = this.path(ownerId);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const envelope = { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
    writeFileAtomic(path, `${JSON.stringify(envelope)}\n`, { mode: 0o600 });
  }
}

/** The seal names its owner: one person's file does not open as another's. */
const sealedFor = (ownerId: string) => Buffer.concat([AAD, Buffer.from(`\n${ownerId}`)]);

/** Groups of five letters and digits, to print and to type back; the last
 * group catches a misread letter. */
function sheetText(bytes: Buffer): string {
  const checked = Buffer.concat([bytes, checksum(bytes)]);
  let bits = "";
  for (const byte of checked) bits += byte.toString(2).padStart(8, "0");
  const letters = (bits.match(/.{1,5}/g) ?? []).map((five) => ALPHABET[Number.parseInt(five.padEnd(5, "0"), 2)]).join("");
  return `${SHEET_PREFIX}-${letters.match(/.{1,5}/g)!.join("-")}`;
}

function sheetBytes(text: string): Buffer {
  const letters = text.toUpperCase().replace(/[\s-]+/g, "");
  if (!letters.startsWith(SHEET_PREFIX)) throw badSheet();
  const all = base32Decode(letters.slice(SHEET_PREFIX.length));
  const bytes = all?.subarray(0, SHEET_BYTES);
  if (!all || !bytes || all.length !== SHEET_BYTES + 4 || !checksum(bytes).equals(all.subarray(SHEET_BYTES))) throw badSheet();
  return bytes;
}

const checksum = (bytes: Buffer): Buffer => createHash("sha256").update(bytes).digest().subarray(0, 4);
