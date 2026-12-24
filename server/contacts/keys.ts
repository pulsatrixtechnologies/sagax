// The keys one person is known by to their contacts (#10243):
// `principals/<owner>/contact-keys.enc`, sealed with the vault key
// (resolveVaultKey: the operating system's credential store on the desktop, a
// 0600 key file on a server with no window), like the other sealed stores.
//
// - The person key is made at first use, with no account. It signs the device
//   list and nothing else. Its public half is the id contacts know.
// - This installation has a device key of its own. No call returns either
//   private key.
// - The lists kept are what a contact who missed some needs to follow, one
//   signer after the other, from the list they have to the current one.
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

import { isContactId, type DeviceList, type ListedDevice, type SignedDeviceList } from "../../shared/contacts.ts";
import { writeFileAtomic } from "../atomic.ts";
import { isPrincipalId } from "../auth/principals.ts";
import { resolveVaultKey } from "../mcp/mcp-oauth.ts";
import { principalDir } from "../people/principal-dir.ts";
import type { VaultKeySource } from "../vault/vault-key-source.ts";
import { DEVICE_LIFE_MS, keyPairOf, newKeyPair, signDeviceList, signedDeviceListSchema, type KeyPair } from "./device-list.ts";

export const CONTACT_KEYS_FILE = "contact-keys.enc";
/** A list is renewed once a device on it has less than this left. */
const RENEW_BELOW_MS = DEVICE_LIFE_MS / 2;
const AAD = Buffer.from("sagax contact-keys v1");

export type ContactKeysErrorCode = "invalid_owner" | "invalid_device" | "own_device" | "invalid_sheet" | "keys_exist" | "keys_unavailable";
const STATUS: Record<ContactKeysErrorCode, number> = { invalid_owner: 400, invalid_device: 400, own_device: 409, invalid_sheet: 400, keys_exist: 409, keys_unavailable: 503 };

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
const documentSchema = z.object({ version: z.literal(1), person: seed, device: seed, lists: z.array(signedDeviceListSchema).min(1) });

interface Keys {
  person: KeyPair;
  device: KeyPair;
  /** Oldest first; the last one is current. */
  lists: SignedDeviceList[];
}

/** What the rest of the server may know. No private key. */
export interface ContactIdentity {
  /** The id this person's contacts know them by. */
  person: string;
  /** This installation, on the list below. */
  device: string;
  devices: SignedDeviceList;
}

// An Ed25519 private key is its 32 byte seed behind this fixed PKCS#8 header.
const PKCS8_HEADER = Buffer.from("302e020100300506032b657004220420", "hex");
const seedOf = (key: KeyObject): Buffer => key.export({ format: "der", type: "pkcs8" }).subarray(-32);
const pairFromSeed = (bytes: Buffer): KeyPair => keyPairOf(createPrivateKey({ key: Buffer.concat([PKCS8_HEADER, bytes]), format: "der", type: "pkcs8" }));

const unavailable = () => new ContactKeysError("keys_unavailable", "The keys your contacts know you by could not be opened. Nothing was changed.");
const badSheet = () => new ContactKeysError("invalid_sheet", "This is not a complete recovery sheet.");

const SHEET_PREFIX = "SAGAX1";
const SHEET_BYTES = 32 + 32 + 8;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const current = (keys: Keys): SignedDeviceList => keys.lists.at(-1)!;
const signersOf = ({ list }: SignedDeviceList): string => JSON.stringify([list.recovery ?? "", ...list.devices.map((device) => device.id).sort()]);
const identityOf = (keys: Keys): ContactIdentity => ({ person: keys.person.id, device: keys.device.id, devices: current(keys) });

export class ContactKeyStore {
  private readonly dataDir: string;
  private readonly keySource: () => VaultKeySource;
  private readonly now: () => number;

  constructor(dataDir: string, keySource: () => VaultKeySource = () => resolveVaultKey(dataDir), now: () => number = Date.now) {
    this.dataDir = dataDir;
    this.keySource = keySource;
    this.now = now;
  }

  /** Who this person is to their contacts; the keys are made the first time. */
  identity(ownerId: string): ContactIdentity {
    return identityOf(this.read(ownerId) ?? this.create(ownerId));
  }

  /** The lists a contact needs, oldest first: all newer than the version they
   * confirmed, or the current one for someone who has none. Empty: they are up
   * to date; anything else, they do not have the last change yet. */
  listsSince(ownerId: string, version?: number): SignedDeviceList[] {
    const keys = this.read(ownerId) ?? this.create(ownerId);
    return version === undefined ? [current(keys)] : keys.lists.filter(({ list }) => list.version > version);
  }

  /** Adds a device this person just paired. */
  admitDevice(ownerId: string, deviceId: string): ContactIdentity {
    if (!isContactId(deviceId)) throw new ContactKeysError("invalid_device", "This device has no usable key.");
    const keys = this.read(ownerId) ?? this.create(ownerId);
    const { devices } = current(keys).list;
    if (devices.some((device) => device.id === deviceId)) return identityOf(keys);
    return this.publish(ownerId, keys, { devices: [...devices, this.fresh(deviceId)] });
  }

  /** Takes a lost device off the list. Another device does it: a list no
   * longer has a signer when its own author is off it. */
  removeDevice(ownerId: string, deviceId: string): ContactIdentity {
    const keys = this.read(ownerId) ?? this.create(ownerId);
    if (deviceId === keys.device.id) throw new ContactKeysError("own_device", "Remove this device from another one.");
    const { devices } = current(keys).list;
    const kept = devices.filter((device) => device.id !== deviceId);
    if (kept.length === devices.length) throw new ContactKeysError("invalid_device", "This device is not on the list.");
    return this.publish(ownerId, keys, { devices: kept });
  }

  /** Gives every device on the list its full time again, once one of them is
   * halfway through. Called by whatever runs regularly; does nothing for
   * someone who has no keys. */
  renewIfDue(ownerId: string): void {
    const keys = this.read(ownerId);
    if (!keys) return;
    const { devices } = current(keys).list;
    if (devices.every((device) => device.expiresAt - this.now() > RENEW_BELOW_MS)) return;
    this.publish(ownerId, keys, { devices: devices.map((device) => ({ ...device, expiresAt: this.now() + DEVICE_LIFE_MS })) });
  }

  /** The text of a recovery sheet, for the person to print when they ask for
   * one. It is not kept: making another one replaces it. Contacts recognise it
   * from the list published here, so it works with those who received it. */
  recoverySheet(ownerId: string): string {
    const keys = this.read(ownerId) ?? this.create(ownerId);
    const recovery = newKeyPair();
    this.publish(ownerId, keys, { devices: current(keys).list.devices, recovery: recovery.id });
    const version = Buffer.alloc(8);
    version.writeBigUInt64BE(BigInt(current(keys).list.version));
    return sheetText(Buffer.concat([seedOf(keys.person.privateKey), seedOf(recovery.privateKey), version]));
  }

  /** Every device is lost: the same person again, on this one only. */
  recover(ownerId: string, sheet: string): ContactIdentity {
    const bytes = sheetBytes(sheet);
    if (this.read(ownerId)) throw new ContactKeysError("keys_exist", "This Sagax already has keys for your contacts.");
    const person = pairFromSeed(bytes.subarray(0, 32));
    const recovery = pairFromSeed(bytes.subarray(32, 64));
    const device = newKeyPair();
    const version = Math.max(this.now(), Number(bytes.readBigUInt64BE(64)) + 1);
    const list: DeviceList = { person: person.id, version, devices: [this.fresh(device.id)], recovery: recovery.id, signer: recovery.id };
    const keys: Keys = { person, device, lists: [signDeviceList(list, person, recovery)] };
    this.write(ownerId, keys);
    return identityOf(keys);
  }

  /** The owner's account is deleted: the keys go, whether they open or not. */
  eraseOwner(ownerId: string): void {
    rmSync(this.path(ownerId), { force: true });
  }

  private fresh(id: string): ListedDevice {
    return { id, addedAt: this.now(), expiresAt: this.now() + DEVICE_LIFE_MS };
  }

  private create(ownerId: string): Keys {
    const person = newKeyPair();
    const device = newKeyPair();
    const list: DeviceList = { person: person.id, version: this.now(), devices: [this.fresh(device.id)], signer: device.id };
    const keys: Keys = { person, device, lists: [signDeviceList(list, person, device)] };
    this.write(ownerId, keys);
    return keys;
  }

  private publish(ownerId: string, keys: Keys, change: Pick<DeviceList, "devices" | "recovery">): ContactIdentity {
    const last = current(keys);
    const list: DeviceList = {
      person: keys.person.id,
      // the clock, so that a recovery sheet printed long ago still comes after
      version: Math.max(last.list.version + 1, this.now()),
      recovery: last.list.recovery,
      ...change,
      signer: keys.device.id,
    };
    if (list.recovery === undefined) delete list.recovery;
    // A list that let the same keys sign as the one before it adds no link to
    // the chain a late contact follows: renewals do not pile up.
    const before = keys.lists.at(-2);
    if (before && signersOf(before) === signersOf(last)) keys.lists.pop();
    keys.lists.push(signDeviceList(list, keys.person, keys.device));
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
      return { person: pairFromSeed(Buffer.from(saved.person, "base64url")), device: pairFromSeed(Buffer.from(saved.device, "base64url")), lists: saved.lists };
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
    };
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
  let bits = "";
  for (const letter of letters.slice(SHEET_PREFIX.length)) {
    const value = ALPHABET.indexOf(letter);
    if (value < 0) throw badSheet();
    bits += value.toString(2).padStart(5, "0");
  }
  const all = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const bytes = all.subarray(0, SHEET_BYTES);
  if (all.length !== SHEET_BYTES + 4 || !checksum(bytes).equals(all.subarray(SHEET_BYTES))) throw badSheet();
  return bytes;
}

const checksum = (bytes: Buffer): Buffer => createHash("sha256").update(bytes).digest().subarray(0, 4);
