// The keys a person is known by to their contacts (server/contacts/keys.ts)
// and the signed device list a contact checks (server/contacts/device-list.ts).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SignedDeviceList } from "../../shared/contacts.ts";
import { savedSignInPath } from "../backup/workspace-backup-policy.ts";
import { resolveVaultKey } from "../mcp/mcp-oauth.ts";
import { VAULT_SEALED_FILES } from "../vault/vault-key-reset.ts";
import { acceptDeviceLists, checkDevice, DEVICE_LIFE_MS, newKeyPair, signDeviceList, type KeyPair } from "./device-list.ts";
import { CONTACT_KEYS_FILE, ContactKeysError, ContactKeyStore } from "./keys.ts";
import { ContactStore, CONTACTS_FILE } from "./store.ts";

const ADA = "pr_00000000-0000-4000-8000-000000000001";
const ZARA = "pr_00000000-0000-4000-8000-000000000002";
const VAULT = Buffer.alloc(32, 7);
const DAY = 24 * 60 * 60 * 1000;

let dir: string;
let clock: number;
let keys: ContactKeyStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sagax-contact-keys-"));
  clock = Date.UTC(2026, 11, 24);
  keys = new ContactKeyStore(dir, () => ({ kind: "key", key: VAULT }), () => clock);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fileOf = (owner: string) => join(dir, "principals", owner, CONTACT_KEYS_FILE);
const codeOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof ContactKeysError) return error.code;
    throw error;
  }
  return "no error";
};
const accept = (person: string, known: SignedDeviceList | undefined, offered: readonly unknown[]): SignedDeviceList => {
  const answer = acceptDeviceLists(person, known, offered);
  if (!answer.ok) throw new Error(answer.reason);
  return answer.devices;
};
/** A second device of a person, which holds the person key too. */
const listBy = (person: KeyPair, signer: KeyPair, version: number, devices: KeyPair[]): SignedDeviceList =>
  signDeviceList({ person: person.id, version, signer: signer.id, devices: devices.map(({ id }) => ({ id, addedAt: 1, expiresAt: clock + DEVICE_LIFE_MS })) }, person, signer);

describe("keys made on this installation", () => {
  it("makes the person key and the device key once, with no account", () => {
    const first = keys.identity(ADA);
    expect(first.person).not.toBe(first.device);
    expect(first.devices.list).toMatchObject({ person: first.person, signer: first.device, devices: [{ id: first.device, expiresAt: clock + DEVICE_LIFE_MS }] });
    expect(new ContactKeyStore(dir, () => ({ kind: "key", key: VAULT })).identity(ADA)).toEqual(first);
    expect(keys.identity(ZARA).person).not.toBe(first.person);
  });

  it("keeps every private key out of the contact file, the signed list and the answers", () => {
    const identity = keys.identity(ADA);
    keys.recoverySheet(ADA);
    const contacts = new ContactStore(dir, () => clock);
    contacts.add(ZARA, { id: identity.person, card: { name: "Ada" }, level: "friend", origin: { via: "in_person" } });
    expect(contacts.noteDeviceLists(ZARA, identity.person, keys.listsSince(ADA)).ok).toBe(true);
    const list = keys.identity(ADA).devices.list;
    // the only 32 byte values anywhere outside the sealed file are public ones
    const known = new Set([identity.person, identity.device, list.recovery]);
    const texts = [readFileSync(join(dir, "principals", ZARA, CONTACTS_FILE), "utf8"), JSON.stringify(keys.identity(ADA)), JSON.stringify(keys.listsSince(ADA))];
    for (const text of texts) {
      const found = text.match(/"[A-Za-z0-9_-]{43}"/g) ?? [];
      expect(found.length).toBeGreaterThan(0);
      for (const value of found) expect(known).toContain(value.slice(1, -1));
      expect(text).not.toMatch(/private|seed|pkcs8/i);
    }
    // and nothing readable in the sealed file, not even the public ids
    const sealed = readFileSync(fileOf(ADA), "utf8");
    expect(Object.keys(JSON.parse(sealed) as object).sort()).toEqual(["data", "iv", "tag", "v"]);
    for (const value of known) expect(sealed).not.toContain(value);
  });

  it("does not open one person's file as another's", () => {
    keys.identity(ADA);
    mkdirSync(join(dir, "principals", ZARA), { recursive: true });
    const bytes = readFileSync(fileOf(ADA));
    writeFileSync(fileOf(ZARA), bytes);
    expect(codeOf(() => keys.identity(ZARA))).toBe("keys_unavailable");
    expect(readFileSync(fileOf(ZARA))).toEqual(bytes);
    for (const owner of ["..", "local-owner", ADA.toUpperCase()]) expect(codeOf(() => keys.identity(owner))).toBe("invalid_owner");
  });

  it("forgets one person when their account goes", () => {
    keys.identity(ADA);
    keys.identity(ZARA);
    keys.eraseOwner(ADA);
    expect(existsSync(fileOf(ADA))).toBe(false);
    expect(existsSync(fileOf(ZARA))).toBe(true);
  });
});

describe("the credential store that is already there", () => {
  it("seals with the key the desktop hands over, and with no other", () => {
    const env = (key: string) => ({ SAGAX_DESKTOP_PARENT: "1", SAGAX_MCP_OAUTH_KEY: key.repeat(64), SAGAX_DATA_DIR: dir });
    const first = new ContactKeyStore(dir, () => resolveVaultKey(dir, env("a"))).identity(ADA);
    expect(existsSync(join(dir, "mcp-oauth.key"))).toBe(false);
    const bytes = readFileSync(fileOf(ADA));
    const other = new ContactKeyStore(dir, () => resolveVaultKey(dir, env("b")));
    for (const run of [() => other.identity(ADA), () => other.listsSince(ADA), () => other.renewIfDue(ADA), () => other.recoverySheet(ADA)]) expect(codeOf(run)).toBe("keys_unavailable");
    expect(readFileSync(fileOf(ADA))).toEqual(bytes);
    expect(new ContactKeyStore(dir, () => resolveVaultKey(dir, env("a"))).identity(ADA)).toEqual(first);
  });

  it("makes no key while the desktop's store is locked", () => {
    const locked = new ContactKeyStore(dir, () => resolveVaultKey(dir, { SAGAX_DESKTOP_PARENT: "1" }));
    expect(codeOf(() => locked.identity(ADA))).toBe("keys_unavailable");
    expect(readdirSync(dir)).toEqual([]);
  });

  it("uses the owner-only key file of a server with no window", () => {
    const headless = () => new ContactKeyStore(dir, () => resolveVaultKey(dir, {}));
    const first = headless().identity(ADA);
    expect(headless().identity(ADA)).toEqual(first);
    for (const path of [join(dir, "mcp-oauth.key"), fileOf(ADA)]) {
      if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    rmSync(join(dir, "mcp-oauth.key"));
    expect(codeOf(() => headless().identity(ADA))).toBe("keys_unavailable");
  });

  it("stays out of a backup, and goes aside with the others when saved keys are reset", () => {
    expect(savedSignInPath(`principals/${ADA}/${CONTACT_KEYS_FILE}`)).toBe(true);
    expect(VAULT_SEALED_FILES.has(CONTACT_KEYS_FILE)).toBe(true);
  });
});

describe("the device list a contact holds", () => {
  it("is followed from device to device, and says who has not received it", () => {
    const { person, device } = keys.identity(ADA);
    const before = accept(person, undefined, keys.listsSince(ADA));
    expect(keys.listsSince(ADA, before.list.version)).toEqual([]);
    const phone = newKeyPair();
    const after = keys.admitDevice(ADA, phone.id).devices;
    expect(after.list).toMatchObject({ signer: device, devices: [{ id: device }, { id: phone.id }] });
    expect(after.list.version).toBeGreaterThan(before.list.version);
    // the contact with the previous version is not up to date
    const missing = keys.listsSince(ADA, before.list.version);
    expect(missing).toEqual([after]);
    expect(checkDevice(before, phone.id, clock)).toBe("not_listed");
    const now = accept(person, before, missing);
    expect(checkDevice(now, phone.id, clock)).toBe("ok");
    expect(keys.listsSince(ADA, now.list.version)).toEqual([]);
    // admitting it again publishes nothing
    expect(keys.admitDevice(ADA, phone.id).devices).toEqual(after);
  });

  it("refuses a removed device under the new list, and lists it could still sign", () => {
    const person = newKeyPair();
    const [mac, stolen, tablet] = [newKeyPair(), newKeyPair(), newKeyPair()];
    const first = listBy(person, mac, 1, [mac, stolen]);
    const known = accept(person.id, undefined, [first]);
    expect(checkDevice(known, stolen.id, clock)).toBe("ok");
    const without = accept(person.id, known, [listBy(person, mac, 2, [mac])]);
    expect(checkDevice(without, stolen.id, clock)).toBe("not_listed");
    // it still holds the person key: that is not enough, and an old list changes nothing
    expect(acceptDeviceLists(person.id, without, [listBy(person, stolen, 3, [stolen])])).toEqual({ ok: false, reason: "unknown_signer" });
    expect(accept(person.id, without, [first])).toBe(without);
    // a chain holds as a whole: the middle list is what makes the tablet a signer
    const added = listBy(person, mac, 4, [mac, tablet]);
    const byTablet = listBy(person, tablet, 5, [tablet]);
    expect(acceptDeviceLists(person.id, without, [byTablet])).toEqual({ ok: false, reason: "unknown_signer" });
    expect(accept(person.id, without, [added, byTablet])).toEqual(byTablet);
  });

  it("removes a lost device from the store, never this one", () => {
    const { device } = keys.identity(ADA);
    const phone = newKeyPair();
    keys.admitDevice(ADA, phone.id);
    expect(codeOf(() => keys.removeDevice(ADA, device))).toBe("own_device");
    expect(codeOf(() => keys.removeDevice(ADA, newKeyPair().id))).toBe("invalid_device");
    expect(codeOf(() => keys.admitDevice(ADA, "192.168.1.20"))).toBe("invalid_device");
    expect(keys.removeDevice(ADA, phone.id).devices.list.devices.map((entry) => entry.id)).toEqual([device]);
  });

  it("refuses a device past its time even when no newer list arrived", () => {
    const { person } = keys.identity(ADA);
    const phone = newKeyPair();
    keys.admitDevice(ADA, phone.id);
    const known = accept(person, undefined, keys.listsSince(ADA));
    keys.removeDevice(ADA, phone.id);
    clock += DEVICE_LIFE_MS - 1;
    expect(checkDevice(known, phone.id, clock)).toBe("ok");
    clock += 1;
    expect(checkDevice(known, phone.id, clock)).toBe("expired");
  });

  it("renews by itself, without piling lists up, and a contact away all year still follows", () => {
    const { person, device } = keys.identity(ADA);
    const old = accept(person, undefined, keys.listsSince(ADA));
    const phone = newKeyPair();
    keys.admitDevice(ADA, phone.id);
    const at = keys.identity(ADA).devices.list.version;
    clock += 10 * DAY;
    keys.renewIfDue(ADA);
    expect(keys.identity(ADA).devices.list.version).toBe(at);
    for (let day = 0; day < 365; day++) {
      clock += DAY;
      keys.renewIfDue(ADA);
      expect(checkDevice(keys.identity(ADA).devices, phone.id, clock)).toBe("ok");
    }
    const missing = keys.listsSince(ADA, old.list.version);
    expect(missing.length).toBeLessThanOrEqual(3);
    expect(checkDevice(accept(person, old, missing), device, clock)).toBe("ok");
    // asked for nobody, it makes no keys
    keys.renewIfDue(ZARA);
    expect(existsSync(fileOf(ZARA))).toBe(false);
  });

  it("signs every field: none can be changed, added or taken out afterwards", () => {
    const person = newKeyPair();
    const mac = newKeyPair();
    const base = listBy(person, mac, clock, [mac]).list;
    const signed = signDeviceList({ ...base, recovery: newKeyPair().id }, person, mac);
    const refused = (list: object) => expect(acceptDeviceLists(person.id, undefined, [{ ...signed, list }])).toEqual({ ok: false, reason: "invalid" });
    // a device's time, the recovery key replaced, and the recovery key taken out
    refused({ ...signed.list, devices: signed.list.devices.map((device) => ({ ...device, expiresAt: device.expiresAt + 1 })) });
    refused({ ...signed.list, recovery: newKeyPair().id });
    const { recovery: _taken, ...without } = signed.list;
    refused(without);
    expect(acceptDeviceLists(person.id, undefined, [signed]).ok).toBe(true);
  });

  it("refuses what was changed, unsigned, or somebody else's", () => {
    const person = newKeyPair();
    const mac = newKeyPair();
    const good = listBy(person, mac, 1, [mac]);
    const eve = newKeyPair();
    const refused = (value: unknown, reason: string) => expect(acceptDeviceLists(person.id, undefined, [value])).toEqual({ ok: false, reason });
    refused({ ...good, list: { ...good.list, version: 9 } }, "invalid");
    refused({ ...good, list: { ...good.list, devices: [{ ...good.list.devices[0]!, id: eve.id }] } }, "invalid");
    refused({ ...good, personSignature: good.signerSignature }, "invalid");
    refused({ ...good, signerSignature: good.personSignature }, "invalid");
    refused({ ...good, list: { ...good.list, note: "x" } }, "invalid");
    refused(listBy(eve, eve, 1, [eve]), "another_person");
    // signed by the person key, made by a device that is not on it
    refused(listBy(person, eve, 1, [mac]), "unknown_signer");
    expect(acceptDeviceLists(person.id, undefined, [])).toEqual({ ok: false, reason: "invalid" });
    expect(acceptDeviceLists(person.id, undefined, [good]).ok).toBe(true);
    // one bad list and the good one before it is not kept either
    const known = accept(person.id, undefined, [good]);
    expect(acceptDeviceLists(person.id, known, [listBy(person, mac, 2, [mac, eve]), { nonsense: true }]).ok).toBe(false);
  });
});

describe("the recovery sheet", () => {
  it("brings the same person back when every device is lost, for the contacts who knew of it", () => {
    const { person, device } = keys.identity(ADA);
    const early = accept(person, undefined, keys.listsSince(ADA));
    const sheet = keys.recoverySheet(ADA);
    const known = accept(person, early, keys.listsSince(ADA, early.list.version));
    // not on paper only: nothing kept says what it was
    const elsewhere = new ContactKeyStore(mkdtempSync(join(dir, "new-")), () => ({ kind: "key", key: Buffer.alloc(32, 9) }), () => clock);
    // the clock of the new computer is behind: its list still comes after
    clock -= 400 * DAY;
    const back = elsewhere.recover(ZARA, ` ${sheet.toLowerCase().replace(/-/g, " ")}\n`);
    expect(back.person).toBe(person);
    const now = accept(person, known, elsewhere.listsSince(ZARA, known.list.version));
    expect(checkDevice(now, back.device, clock)).toBe("ok");
    expect(checkDevice(now, device, clock)).toBe("not_listed");
    // a contact who never received the list that names the sheet cannot tell it from a thief's
    expect(acceptDeviceLists(person, early, elsewhere.listsSince(ZARA, early.list.version))).toEqual({ ok: false, reason: "unknown_signer" });
    // and life goes on from the new device
    const phone = newKeyPair();
    elsewhere.admitDevice(ZARA, phone.id);
    expect(checkDevice(accept(person, now, elsewhere.listsSince(ZARA, now.list.version)), phone.id, clock)).toBe("ok");
  });

  it("is offered, never required, and a new one replaces the last", () => {
    expect(keys.identity(ADA).devices.list.recovery).toBeUndefined();
    const first = keys.recoverySheet(ADA);
    const one = keys.identity(ADA).devices.list.recovery;
    const second = keys.recoverySheet(ADA);
    expect(second).not.toBe(first);
    expect(keys.identity(ADA).devices.list.recovery).not.toBe(one);
    const phone = newKeyPair();
    const kept = keys.identity(ADA).devices.list.recovery;
    expect(keys.admitDevice(ADA, phone.id).devices.list.recovery).toBe(kept);
  });

  it("refuses a misread sheet, and never replaces keys that are there", () => {
    const sheet = keys.recoverySheet(ADA);
    const wrong = `${sheet.slice(0, 20)}${sheet[20] === "A" ? "B" : "A"}${sheet.slice(21)}`;
    for (const text of ["", "SAGAX1", sheet.slice(0, -6), `${sheet}-AAAAA`, wrong, sheet.replace("SAGAX1", "SAGAX2")]) expect(codeOf(() => keys.recover(ZARA, text))).toBe("invalid_sheet");
    expect(existsSync(fileOf(ZARA))).toBe(false);
    const before = readFileSync(fileOf(ADA));
    expect(codeOf(() => keys.recover(ADA, sheet))).toBe("keys_exist");
    expect(readFileSync(fileOf(ADA))).toEqual(before);
  });
});

describe("a contact's devices, on the contact", () => {
  it("open nothing for someone removed, blocked or unknown, and keep the newest list", () => {
    const contacts = new ContactStore(dir, () => clock);
    const { person, device } = keys.identity(ADA);
    contacts.add(ZARA, { id: person, card: { name: "Ada" }, level: "friend", origin: { via: "link" } });
    expect(contacts.checkDevice(ZARA, person, device)).toBe("not_listed");
    contacts.noteDeviceLists(ZARA, person, keys.listsSince(ADA));
    expect(contacts.checkDevice(ZARA, person, device)).toBe("ok");
    const kept = contacts.get(ZARA, person)!.devices;
    expect(contacts.noteDeviceLists(ZARA, person, [{ nonsense: true }]).ok).toBe(false);
    expect(contacts.get(ZARA, person)!.devices).toEqual(kept);
    contacts.remove(ZARA, person);
    expect(contacts.checkDevice(ZARA, person, device)).toBe("not_listed");
    expect(() => contacts.noteDeviceLists(ZARA, person, keys.listsSince(ADA))).toThrow(/does not exist/);
    contacts.restore(ZARA, person);
    expect(contacts.checkDevice(ZARA, person, device)).toBe("ok");
    contacts.block(ZARA, { id: person, name: "Ada" });
    expect(contacts.checkDevice(ZARA, person, device)).toBe("not_listed");
    expect(contacts.checkDevice(ADA, person, device)).toBe("not_listed");
  });

  it("remembers which of the owner's lists they confirmed", () => {
    const contacts = new ContactStore(dir, () => clock);
    const other = newKeyPair().id;
    contacts.add(ADA, { id: other, card: { name: "Zara" }, level: "friend", origin: { via: "in_person" } });
    const version = keys.identity(ADA).devices.list.version;
    expect(contacts.noteListSeen(ADA, other, version).sawListVersion).toBe(version);
    keys.admitDevice(ADA, newKeyPair().id);
    expect(keys.listsSince(ADA, contacts.get(ADA, other)!.sawListVersion)).toHaveLength(1);
    // a late answer about an older list does not undo a newer one
    const next = keys.identity(ADA).devices.list.version;
    contacts.noteListSeen(ADA, other, next);
    expect(contacts.noteListSeen(ADA, other, version).sawListVersion).toBe(next);
  });
});
