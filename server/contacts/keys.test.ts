// The keys a person is known by to their contacts (server/contacts/keys.ts)
// and the signed device list a contact checks (server/contacts/device-list.ts).
import { createPrivateKey } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ANSWER_WINDOW_MS, CONTACT_DEVICE_RULES, DEVICE_LIFE_RANGE, DEVICE_LIMITS, RENEW_EVERY_MS, type ContactDeviceRules, type DeviceListReceipt, type KnownDevices, type SignedDeviceList } from "../../shared/contacts.ts";
import { base32Decode } from "../auth/totp.ts";
import { savedSignInPath } from "../backup/workspace-backup-policy.ts";
import { resolveVaultKey } from "../mcp/mcp-oauth.ts";
import { VAULT_SEALED_FILES } from "../vault/vault-key-reset.ts";
import { acceptDeviceLists, checkDevice, keyPairOf, newKeyPair, receiptOf, signAsSecond, signDeviceList, type KeyPair } from "./device-list.ts";
import { listId } from "./device-rules.ts";
import { CONTACT_KEYS_FILE, ContactKeysError, ContactKeyStore } from "./keys.ts";
import { ContactStore, CONTACTS_FILE } from "./store.ts";

const ADA = "pr_00000000-0000-4000-8000-000000000001";
const ZARA = "pr_00000000-0000-4000-8000-000000000002";
const VAULT = Buffer.alloc(32, 7);
const DAY = 24 * 60 * 60 * 1000;
const DEVICE_LIFE_MS = CONTACT_DEVICE_RULES.deviceLifeMs;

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
const read = (person: string, known: KnownDevices | undefined, offered: readonly unknown[]) => acceptDeviceLists(person, known, offered, clock);
const accept = (person: string, known: KnownDevices | undefined, offered: readonly unknown[]): KnownDevices => {
  const answer = read(person, known, offered);
  if (!answer.ok) throw new Error(answer.reason);
  return answer.known;
};
/** What a contact who has this list, and refused nothing, answers. */
const holding = ({ signed: { list } }: KnownDevices): DeviceListReceipt => ({ version: list.version, id: listId(list) });
const sent = (owner: string, known?: KnownDevices, store = keys) => store.listsFor(owner, known && holding(known)).lists;
/** A list by a device of a person, which holds the person key too. */
const listBy = (person: KeyPair, signer: KeyPair, version: number, devices: KeyPair[], removed: KeyPair[] = []): SignedDeviceList =>
  signDeviceList({ person: person.id, version, signer: signer.id, devices: devices.map(({ id }) => ({ id, expiresAt: clock + DEVICE_LIFE_MS })), removed: removed.map(({ id }) => id) }, person, signer);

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
    expect(contacts.noteDeviceLists(ZARA, identity.person, sent(ADA)).ok).toBe(true);
    const list = keys.identity(ADA).devices.list;
    // the only 32 byte values anywhere outside the sealed file are public ones
    const known = new Set([identity.person, identity.device, list.recovery]);
    const texts = [readFileSync(join(dir, "principals", ZARA, CONTACTS_FILE), "utf8"), JSON.stringify(keys.identity(ADA)), JSON.stringify(sent(ADA))];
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
    for (const run of [() => other.identity(ADA), () => other.listsFor(ADA), () => other.renewIfDue(ADA), () => other.recoverySheet(ADA)]) expect(codeOf(run)).toBe("keys_unavailable");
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
    const before = accept(person, undefined, sent(ADA));
    expect(sent(ADA, before)).toEqual([]);
    const phone = newKeyPair();
    const after = keys.admitDevice(ADA, phone.id).devices;
    expect(after.list).toMatchObject({ signer: device, devices: [{ id: device }, { id: phone.id }] });
    expect(after.list.version).toBeGreaterThan(before.signed.list.version);
    // the contact with the previous version is not up to date
    const missing = sent(ADA, before);
    expect(missing).toEqual([after]);
    expect(checkDevice(before, phone.id, clock)).toBe("not_listed");
    const now = accept(person, before, missing);
    expect(checkDevice(now, phone.id, clock)).toBe("ok");
    expect(sent(ADA, now)).toEqual([]);
    // admitting it again publishes nothing
    expect(keys.admitDevice(ADA, phone.id).devices).toEqual(after);
  });

  it("refuses a removed device under the new list, and lists it could still sign", () => {
    const person = newKeyPair();
    const [mac, stolen, tablet] = [newKeyPair(), newKeyPair(), newKeyPair()];
    const first = listBy(person, mac, 1, [mac, stolen]);
    const known = accept(person.id, undefined, [first]);
    const without = accept(person.id, known, [listBy(person, mac, 2, [mac], [stolen])]);
    expect(checkDevice(without, stolen.id, clock)).toBe("not_listed");
    // it still holds the person key: that is not enough, and an old list changes nothing
    for (const list of [listBy(person, stolen, 3, [stolen]), listBy(person, stolen, 3, [mac, stolen])]) expect(read(person.id, without, [list])).toEqual({ ok: false, reason: "removed", known: without, sides: [mac.id] });
    expect(read(person.id, without, [first])).toEqual({ ok: false, reason: "older", known: without });
    // a chain holds as a whole: the middle list is what makes the tablet a signer
    const added = listBy(person, mac, 4, [mac, tablet], [stolen]);
    const byTablet = listBy(person, tablet, 5, [mac, tablet], [stolen]);
    expect(read(person.id, without, [byTablet])).toMatchObject({ ok: false, reason: "unknown_signer" });
    expect(accept(person.id, without, [added, byTablet]).signed).toEqual(byTablet);
  });

  it("removes a lost device from the store, never this one", () => {
    const { device } = keys.identity(ADA);
    const phone = newKeyPair();
    keys.admitDevice(ADA, phone.id);
    expect(codeOf(() => keys.removeDevice(ADA, device))).toBe("own_device");
    // nor a key that is no device: the person's, or a sheet's, the last one or one before
    const sheets = [1, 2].map(() => (keys.recoverySheet(ADA), keys.identity(ADA).devices.list.recovery!));
    for (const value of ["192.168.1.20", keys.identity(ADA).person, ...sheets]) expect(codeOf(() => keys.removeDevice(ADA, value))).toBe("invalid_device");
    expect(codeOf(() => keys.admitDevice(ADA, "192.168.1.20"))).toBe("invalid_device");
    expect(keys.removeDevice(ADA, phone.id).devices.list.devices.map((entry) => entry.id)).toEqual([device]);
  });

  it("refuses a device past its time even when no newer list arrived", () => {
    const { person } = keys.identity(ADA);
    const phone = newKeyPair();
    keys.admitDevice(ADA, phone.id);
    const known = accept(person, undefined, sent(ADA));
    keys.removeDevice(ADA, phone.id);
    clock += DEVICE_LIFE_MS - 1;
    expect(checkDevice(known, phone.id, clock)).toBe("ok");
    clock += 1;
    expect(checkDevice(known, phone.id, clock)).toBe("expired");
  });

  it("renews by itself, without piling lists up, and a contact away all year still follows", () => {
    const { person, device } = keys.identity(ADA);
    const old = accept(person, undefined, sent(ADA));
    const phone = newKeyPair();
    keys.admitDevice(ADA, phone.id);
    const at = keys.identity(ADA).devices.list.version;
    clock += RENEW_EVERY_MS - 1;
    keys.renewIfDue(ADA);
    expect(keys.identity(ADA).devices.list.version).toBe(at);
    for (let day = 0; day < 365; day++) {
      clock += DAY;
      keys.renewIfDue(ADA);
      expect(checkDevice(accept(person, undefined, [keys.identity(ADA).devices]), phone.id, clock)).toBe("ok");
    }
    const missing = sent(ADA, old);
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
    const refused = (list: object) => expect(read(person.id, undefined, [{ ...signed, list }])).toEqual({ ok: false, reason: "invalid" });
    // a device's time, the recovery key replaced, and the recovery key taken out
    refused({ ...signed.list, devices: signed.list.devices.map((device) => ({ ...device, expiresAt: device.expiresAt + 1 })) });
    refused({ ...signed.list, recovery: newKeyPair().id });
    const { recovery: _taken, ...without } = signed.list;
    refused(without);
    expect(read(person.id, undefined, [signed]).ok).toBe(true);
  });

  it("refuses what was changed, unsigned, or somebody else's", () => {
    const person = newKeyPair();
    const mac = newKeyPair();
    const good = listBy(person, mac, 1, [mac]);
    const eve = newKeyPair();
    const refused = (value: unknown, reason: string) => expect(read(person.id, undefined, [value])).toEqual({ ok: false, reason });
    refused({ ...good, list: { ...good.list, version: 9 } }, "invalid");
    refused({ ...good, list: { ...good.list, devices: [{ ...good.list.devices[0]!, id: eve.id }] } }, "invalid");
    refused({ ...good, personSignature: good.signerSignature }, "invalid");
    refused({ ...good, signerSignature: good.personSignature }, "invalid");
    refused({ ...good, list: { ...good.list, note: "x" } }, "invalid");
    refused(listBy(eve, eve, 1, [eve]), "another_person");
    // signed by the person key, made by a device that is not on it
    refused(listBy(person, eve, 1, [mac]), "invalid");
    expect(read(person.id, undefined, [])).toEqual({ ok: false, reason: "invalid" });
    expect(read(person.id, undefined, [good]).ok).toBe(true);
    // one bad list and the good one before it is not kept either
    const known = accept(person.id, undefined, [good]);
    expect(read(person.id, known, [listBy(person, mac, 2, [mac, eve]), { nonsense: true }]).ok).toBe(false);
  });
});

describe("the recovery sheet", () => {
  it("brings the same person back when every device is lost, for the contacts who knew of it", () => {
    const { person, device } = keys.identity(ADA);
    const early = accept(person, undefined, sent(ADA));
    const sheet = keys.recoverySheet(ADA);
    const known = accept(person, early, sent(ADA, early));
    // not on paper only: nothing kept says what it was
    const elsewhere = new ContactKeyStore(mkdtempSync(join(dir, "new-")), () => ({ kind: "key", key: Buffer.alloc(32, 9) }), () => clock);
    // the clock of the new computer is behind: its list still comes after
    clock -= 400 * DAY;
    const back = elsewhere.recover(ZARA, ` ${sheet.toLowerCase().replace(/-/g, " ")}\n`);
    expect(back.person).toBe(person);
    const now = accept(person, known, sent(ZARA, known, elsewhere));
    expect(checkDevice(now, back.device, clock)).toBe("ok");
    expect(checkDevice(now, device, clock)).toBe("not_listed");
    // a contact who never received the list that names the sheet cannot tell it from a thief's
    expect(read(person, early, sent(ZARA, early, elsewhere))).toMatchObject({ ok: false, reason: "unknown_signer" });
    // and life goes on from the new device
    const phone = newKeyPair();
    elsewhere.admitDevice(ZARA, phone.id);
    expect(checkDevice(accept(person, now, sent(ZARA, now, elsewhere)), phone.id, clock)).toBe("ok");
  });

  it("is followed by a contact who was away for its use and for all that came after", () => {
    const sheet = keys.recoverySheet(ADA);
    const { person } = keys.identity(ADA);
    const known = accept(person, undefined, sent(ADA));
    const { device } = keys.recover(ZARA, sheet);
    for (let count = 0; count < 5; count++) {
      clock += DAY;
      keys.admitDevice(ZARA, newKeyPair().id);
    }
    const missing = sent(ZARA, known);
    expect(missing.length).toBeLessThanOrEqual(3);
    const now = accept(person, known, missing);
    expect(now.signed).toEqual(keys.identity(ZARA).devices);
    expect(checkDevice(now, device, clock)).toBe("ok");
  });

  it("is offered, never required, and another one is another key", () => {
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

  it("refuses a misread sheet", () => {
    const sheet = keys.recoverySheet(ADA);
    const wrong = `${sheet.slice(0, 20)}${sheet[20] === "A" ? "B" : "A"}${sheet.slice(21)}`;
    for (const text of ["", "SAGAX1", sheet.slice(0, -6), `${sheet}-AAAAA`, wrong, sheet.replace("SAGAX1", "SAGAX2")]) expect(codeOf(() => keys.recover(ZARA, text))).toBe("invalid_sheet");
    expect(existsSync(fileOf(ZARA))).toBe(false);
  });

  it("works whatever the clock said when it was printed, and whatever list the contact holds", () => {
    const { person } = keys.identity(ADA);
    // a year ahead, for this computer and for the contact alike
    clock += 400 * DAY;
    const sheet = keys.recoverySheet(ADA);
    const known = accept(person, undefined, sent(ADA));
    clock -= 400 * DAY;
    const back = keys.recover(ZARA, sheet);
    expect(checkDevice(accept(person, known, sent(ZARA, known)), back.device, clock)).toBe("ok");
    // hours ahead, within what two honest clocks may differ: the higher version does not win either
    clock += DAY / 2;
    keys.renewIfDue(ADA);
    keys.admitDevice(ADA, newKeyPair().id);
    const later = accept(person, undefined, sent(ADA));
    clock -= DAY / 2;
    const again = keys.recover(ZARA, sheet);
    expect(again.devices.list.version).toBeLessThan(later.signed.list.version);
    expect(checkDevice(accept(person, later, sent(ZARA)), again.device, clock)).toBe("ok");
  });

  it("says why when this computer's clock is wrong, and works again once it is right", () => {
    const sheet = keys.recoverySheet(ADA);
    const { person } = keys.identity(ADA);
    const known = accept(person, undefined, sent(ADA));
    clock += 400 * DAY;
    keys.recover(ZARA, sheet);
    const early = sent(ZARA);
    clock -= 400 * DAY;
    expect(read(person, known, early)).toEqual({ ok: false, reason: "clock_ahead", known });
    const back = keys.recover(ZARA, sheet);
    const now = accept(person, known, [back.devices]);
    expect(checkDevice(now, back.device, clock)).toBe("ok");
    // its list sent again undoes nothing that came after
    keys.admitDevice(ZARA, newKeyPair().id);
    const after = accept(person, now, sent(ZARA, now));
    expect(read(person, after, [back.devices])).toEqual({ ok: false, reason: "older", known: after });
  });

  it("is taken on a computer that already made its keys, and asks before it replaces keys a contact knows", () => {
    const sheet = keys.recoverySheet(ADA);
    const { person } = keys.identity(ADA);
    // opened once, nobody saw these keys
    keys.identity(ZARA);
    const first = keys.recover(ZARA, sheet);
    expect(first.person).toBe(person);
    // the same person again: a new device key, and a list that comes after
    keys.listsFor(ZARA);
    const second = keys.recover(ZARA, sheet);
    expect(second.device).not.toBe(first.device);
    expect(second.devices.list.version).toBeGreaterThan(first.devices.list.version);
    // and on the computer that printed it: another one may speak in this person's name
    keys.listsFor(ADA);
    expect(keys.recover(ADA, sheet).person).toBe(person);

    keys.eraseOwner(ZARA);
    keys.identity(ZARA);
    keys.listsFor(ZARA);
    const before = readFileSync(fileOf(ZARA));
    expect(codeOf(() => keys.recover(ZARA, sheet))).toBe("keys_exist");
    expect(readFileSync(fileOf(ZARA))).toEqual(before);
    expect(keys.recover(ZARA, sheet, { replace: true }).person).toBe(person);
  });
});

describe("two computers of one person", () => {
  /** The person key, as another computer of the same person holds it. */
  const personOf = (sheet: string): KeyPair => {
    const seed = base32Decode(sheet.replace(/^SAGAX1/, ""))!.subarray(0, 32);
    return keyPairOf(createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" }));
  };

  it("a removed one renews nothing once it was told, though it still holds every key", () => {
    const person = personOf(keys.recoverySheet(ADA));
    const { device } = keys.identity(ADA);
    const other = newKeyPair();
    const { list } = keys.admitDevice(ADA, other.id).devices;
    const without = (removed: string[]) => signDeviceList({ ...list, version: clock + 2, devices: list.devices.filter(({ id }) => id === other.id), removed, signer: other.id }, person, other);
    expect(keys.noteRemoval(ADA, without([]))).toBe(false);
    expect(keys.noteRemoval(ADA, without([device]))).toBe(true);
    expect(keys.identity(ADA)).toMatchObject({ device, removedBy: other.id });
    const before = readFileSync(fileOf(ADA));
    clock += 200 * DAY;
    keys.renewIfDue(ADA);
    for (const run of [() => keys.admitDevice(ADA, newKeyPair().id), () => keys.recoverySheet(ADA), () => keys.signSecond(ADA, without([device]))]) expect(codeOf(run)).toBe("device_removed");
    expect(readFileSync(fileOf(ADA))).toEqual(before);
    // when the other one is the stolen one, the person at this one removes it in turn
    expect(keys.removeDevice(ADA, other.id)).not.toHaveProperty("removedBy");
    expect(keys.identity(ADA).devices.list).toMatchObject({ devices: [{ id: device }], removed: [other.id] });
  });

  it("learns it was replaced by the sheet, and believes a list of this person only", () => {
    const sheet = keys.recoverySheet(ADA);
    const { device } = keys.identity(ADA);
    const eve = newKeyPair();
    const forged = signDeviceList({ person: eve.id, version: clock, signer: eve.id, devices: [{ id: eve.id, expiresAt: clock }], removed: [device] }, eve, eve);
    const stranger = signDeviceList({ ...forged.list, person: personOf(sheet).id }, personOf(sheet), eve);
    for (const value of [forged, stranger, { ...forged, list: stranger.list }, keys.identity(ADA).devices, null]) expect(codeOf(() => keys.noteRemoval(ADA, value))).toBe("invalid_list");
    expect(keys.identity(ADA).removedBy).toBeUndefined();
    expect(keys.noteRemoval(ADA, keys.recover(ZARA, sheet).devices)).toBe(true);
  });

  it("the second signs a renewal of what it already lists, nothing else", () => {
    const person = personOf(keys.recoverySheet(ADA));
    const { device } = keys.identity(ADA);
    const other = newKeyPair();
    const { list } = keys.admitDevice(ADA, other.id).devices;
    const byOther = (change: object) => signDeviceList({ ...list, version: clock + DAY, signer: other.id, ...change }, person, other);
    const signed = keys.signSecond(ADA, byOther({}));
    expect(signed.second?.device).toBe(device);
    expect(accept(person.id, undefined, [signed]).signed).toEqual(signed);
    const devices = [...list.devices, { id: newKeyPair().id, expiresAt: clock }];
    for (const change of [{ devices }, { removed: [newKeyPair().id] }, { recovery: newKeyPair().id }, { version: clock + 2 * DAY }]) expect(codeOf(() => keys.signSecond(ADA, byOther(change)))).toBe("invalid_list");
    // the other way round: its word is kept on the list made here
    const mine = keys.identity(ADA).devices;
    expect(keys.noteSecond(ADA, signAsSecond(mine, other)).devices.second?.device).toBe(other.id);
    expect(keys.listsFor(ADA).lists[0]?.second?.device).toBe(other.id);
    expect(codeOf(() => keys.noteSecond(ADA, signAsSecond(mine, newKeyPair())))).toBe("invalid_list");
    expect(codeOf(() => keys.noteSecond(ADA, signed))).toBe("invalid_list");
  });

  it("an older use of the sheet says nothing of the computer it set last, and a sheet printed before still counts", () => {
    const sheet = keys.recoverySheet(ADA);
    const first = keys.recover(ZARA, sheet).devices;
    clock += DAY;
    const { device } = keys.recover(ADA, sheet);
    expect(keys.noteRemoval(ADA, first)).toBe(false);
    expect(keys.identity(ADA)).not.toHaveProperty("removedBy");
    expect(keys.admitDevice(ADA, newKeyPair().id).devices.list.devices[0]?.id).toBe(device);
    // another sheet is printed; the first one, used later elsewhere, still replaces this computer
    keys.recoverySheet(ADA);
    clock += DAY;
    expect(keys.noteRemoval(ADA, keys.recover(ZARA, sheet).devices)).toBe(true);
  });

  it("a removed key is not paired again", () => {
    const phone = newKeyPair().id;
    keys.admitDevice(ADA, phone);
    expect(keys.removeDevice(ADA, phone).devices.list.removed).toEqual([phone]);
    expect(codeOf(() => keys.admitDevice(ADA, phone))).toBe("invalid_device");
  });
});

describe("how many devices a person may have", () => {
  const limit = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      if (error instanceof ContactKeysError) return { code: error.code, status: error.status, message: error.message };
      throw error;
    }
    return undefined;
  };

  it("refuses the 201st with a sentence, writes nothing, and still opens", () => {
    keys.identity(ADA);
    const added = Array.from({ length: DEVICE_LIMITS.listed - 1 }, () => newKeyPair().id);
    for (const id of added) keys.admitDevice(ADA, id);
    const before = readFileSync(fileOf(ADA));
    expect(limit(() => keys.admitDevice(ADA, newKeyPair().id))).toEqual({ code: "too_many_devices", status: 409, message: "You have 200 devices, the most your contacts accept. Remove one before you add another." });
    expect(readFileSync(fileOf(ADA))).toEqual(before);
    const { person } = keys.identity(ADA);
    expect(checkDevice(accept(person, undefined, sent(ADA)), added.at(-1)!, clock)).toBe("ok");
    keys.removeDevice(ADA, added[0]!);
    expect(keys.admitDevice(ADA, newKeyPair().id).devices.list.devices).toHaveLength(DEVICE_LIMITS.listed);
  });

  it("refuses a device past 1000 listed and removed, never a removal, and the sheet starts a new count", () => {
    const small = { listed: 3, total: 6 };
    keys = new ContactKeyStore(dir, () => ({ kind: "key", key: VAULT }), () => clock, { limits: small });
    const sheet = keys.recoverySheet(ADA);
    for (let count = 1; count < small.total; count++) {
      const id = newKeyPair().id;
      keys.admitDevice(ADA, id);
      if (count < small.total - 1) keys.removeDevice(ADA, id);
    }
    expect(limit(() => keys.admitDevice(ADA, newKeyPair().id))).toMatchObject({ code: "too_many_removed", status: 409, message: expect.stringContaining("Your recovery sheet starts a new count.") });
    const last = keys.identity(ADA).devices.list.devices[1]!.id;
    expect(keys.removeDevice(ADA, last).devices.list.removed).toHaveLength(small.total - 1);
    keys.recover(ADA, sheet);
    expect(keys.admitDevice(ADA, newKeyPair().id).devices.list.removed).toEqual([]);
    expect(DEVICE_LIMITS).toEqual({ listed: 200, total: 1000 });
  });

  it("says both sentences in English and in French", () => {
    for (const [code, count] of [["tooManyDevices", "200"], ["tooManyRemoved", "1000"]] as const) {
      for (const [language, word] of [["en", "devices"], ["fr", "appareils"]] as const) {
        const text = (JSON.parse(readFileSync(new URL(`../../src/locales/${language}.json`, import.meta.url), "utf8")) as Record<string, string>)[`serverError.${code}`];
        expect(text).toContain(word);
        expect(text?.replace(/\D/g, "")).toBe(count);
      }
    }
  });
});

describe("a contact's devices, on the contact", () => {
  it("open nothing for someone removed, blocked or unknown, and keep the newest list", () => {
    const contacts = new ContactStore(dir, () => clock);
    const { person, device } = keys.identity(ADA);
    contacts.add(ZARA, { id: person, card: { name: "Ada" }, level: "friend", origin: { via: "link" } });
    expect(contacts.checkDevice(ZARA, person, device)).toBe("not_listed");
    contacts.noteDeviceLists(ZARA, person, sent(ADA));
    expect(contacts.checkDevice(ZARA, person, device)).toBe("ok");
    const kept = contacts.get(ZARA, person)!.devices;
    expect(contacts.noteDeviceLists(ZARA, person, [{ nonsense: true }]).ok).toBe(false);
    expect(contacts.get(ZARA, person)!.devices).toEqual(kept);
    contacts.remove(ZARA, person);
    expect(contacts.checkDevice(ZARA, person, device)).toBe("not_listed");
    expect(() => contacts.noteDeviceLists(ZARA, person, sent(ADA))).toThrow(/does not exist/);
    contacts.restore(ZARA, person);
    expect(contacts.checkDevice(ZARA, person, device)).toBe("ok");
    contacts.block(ZARA, { id: person, name: "Ada" });
    expect(contacts.checkDevice(ZARA, person, device)).toBe("not_listed");
    expect(contacts.checkDevice(ADA, person, device)).toBe("not_listed");
  });

  it("a computer the person removed stays out, on disk and for good, whatever it published first", () => {
    const person = newKeyPair();
    const [mac, stolen, phone] = [newKeyPair(), newKeyPair(), newKeyPair()];
    const recovering = (signer: KeyPair, version: number, devices: KeyPair[], recovery: KeyPair) => signDeviceList({ ...listBy(person, signer, version, devices).list, recovery: recovery.id }, person, signer);
    const published = [
      [recovering(stolen, clock + 1, [mac, stolen, phone], mac)],
      [listBy(person, stolen, clock + 1, [mac, stolen], [phone])],
      [listBy(person, stolen, clock + 1, [stolen], [mac, phone])],
    ];
    const from = clock;
    for (const [at, lists] of published.entries()) {
      clock = from;
      const contacts = new ContactStore(join(dir, String(at)), () => clock);
      contacts.add(ZARA, { id: person.id, card: { name: "Ada" }, level: "friend", origin: { via: "in_person" } });
      expect(contacts.noteDeviceLists(ZARA, person.id, [listBy(person, mac, clock, [mac, stolen, phone])]).ok).toBe(true);
      expect(contacts.noteDeviceLists(ZARA, person.id, lists).ok).toBe(true);
      contacts.noteDeviceLists(ZARA, person.id, [listBy(person, mac, clock + 2, [mac, phone], [stolen])]);
      expect(contacts.checkDevice(ZARA, person.id, stolen.id)).not.toBe("ok");
      for (let day = 0; day < 121; day += 11) {
        clock += 11 * DAY;
        contacts.noteDeviceLists(ZARA, person.id, [listBy(person, stolen, clock, [mac, stolen, phone])]);
        contacts.noteDeviceLists(ZARA, person.id, [listBy(person, stolen, clock + 1, [stolen], [mac, phone])]);
        expect(contacts.checkDevice(ZARA, person.id, stolen.id)).not.toBe("ok");
      }
    }
  });

  it("follows the three settings, both ways", () => {
    const { person, device } = keys.identity(ADA);
    const under = (name: string, rules: Partial<ContactDeviceRules>) => {
      const contacts = new ContactStore(join(dir, name), () => clock, { ...CONTACT_DEVICE_RULES, ...rules });
      contacts.add(ZARA, { id: person, card: { name: "Ada" }, level: "friend", origin: { via: "link" } });
      contacts.noteDeviceLists(ZARA, person, sent(ADA));
      return contacts;
    };
    // access before the codes are compared: the device follows the contact
    const [open, closed] = [under("open", { linkAccessBeforeCode: true }), under("closed", { linkAccessBeforeCode: false })];
    expect([open.access(ZARA, person) !== null, open.checkDevice(ZARA, person, device)]).toEqual([true, "ok"]);
    expect([closed.access(ZARA, person), closed.checkDevice(ZARA, person, device)]).toEqual([null, "not_listed"]);
    closed.markVerified(ZARA, person);
    expect(closed.checkDevice(ZARA, person, device)).toBe("not_listed");
    closed.noteDeviceLists(ZARA, person, sent(ADA));
    expect([closed.access(ZARA, person) !== null, closed.checkDevice(ZARA, person, device)]).toEqual([true, "ok"]);
    // the time a device lasts
    const [week, month] = [under("week", { deviceLifeMs: 7 * DAY }), under("month", {})];
    clock += 7 * DAY;
    expect([week, month].map((contacts) => contacts.checkDevice(ZARA, person, device))).toEqual(["expired", "ok"]);
    // a second device
    const phone = newKeyPair();
    keys.admitDevice(ADA, phone.id);
    const [two, one] = [under("two", { renewalNeedsSecondDevice: true }), under("one", {})];
    clock += 20 * DAY;
    keys.renewIfDue(ADA);
    for (const contacts of [two, one]) contacts.noteDeviceLists(ZARA, person, sent(ADA));
    clock += 20 * DAY;
    expect([two, one].map((contacts) => contacts.checkDevice(ZARA, person, device))).toEqual(["expired", "ok"]);
  });

  it("says when a contact holds the list without all of it, and whom an answer must name", () => {
    const { list } = keys.identity(ADA).devices;
    const [gone, side] = [newKeyPair().id, newKeyPair().id];
    const held = { version: list.version, id: listId(list) };
    expect(keys.listsFor(ADA, { ...held, without: [gone] })).toEqual({ state: "partial", without: [gone], lists: [] });
    expect(keys.listsFor(ADA, { ...held, refused: "disputed", sides: [side] })).toMatchObject({ state: "refused", reason: "disputed", sides: [side] });
    const contacts = new ContactStore(dir, () => clock);
    contacts.add(ADA, { id: gone, card: { name: "Zara" }, level: "friend", origin: { via: "in_person" } });
    const said = { ...held, refused: "disputed" as const, without: [gone], sides: [side] };
    expect(contacts.noteListReceipt(ADA, gone, said).listReceipt).toEqual(said);
  });

  it("says where a contact stands on the owner's list, from their last answer", () => {
    const contacts = new ContactStore(dir, () => clock);
    const other = newKeyPair().id;
    const { person } = keys.identity(ADA);
    for (const [owner, id] of [[ADA, other], [ZARA, person]] as const) contacts.add(owner, { id, card: { name: "Someone" }, level: "friend", origin: { via: "in_person" } });
    const standing = () => keys.listsFor(ADA, contacts.get(ADA, other)!.listReceipt);
    // Zara's Sagax reads what it is sent, and its answer goes back
    const send = () => {
      const answer = contacts.noteDeviceLists(ZARA, person, standing().lists);
      contacts.noteListReceipt(ADA, other, receiptOf(answer));
      return answer;
    };
    expect(standing()).toMatchObject({ state: "behind", lists: [{}] });
    expect(send()).toMatchObject({ ok: true, change: "accepted" });
    expect(standing()).toEqual({ state: "up_to_date", lists: [] });
    expect(contacts.noteDeviceLists(ZARA, person, sent(ADA))).toMatchObject({ ok: true, change: "up_to_date" });
    keys.admitDevice(ADA, newKeyPair().id);
    expect(standing()).toMatchObject({ state: "behind", lists: [{}] });
    send();
    expect(standing().state).toBe("up_to_date");
    // a refusal is what the owner sees, with its reason
    clock += 400 * DAY;
    keys.renewIfDue(ADA);
    const early = standing().lists;
    clock -= 400 * DAY;
    contacts.noteListReceipt(ADA, other, receiptOf(contacts.noteDeviceLists(ZARA, person, early)));
    expect(standing()).toMatchObject({ state: "refused", reason: "clock_ahead" });
    // once this clock is right, a list they take is made
    keys.renewIfDue(ADA);
    expect(send()).toMatchObject({ ok: true, change: "accepted" });
    expect(standing().state).toBe("up_to_date");
  });

  it("never calls up to date a contact who holds a list this person did not make", () => {
    const { list } = keys.identity(ADA).devices;
    const id = listId({ ...list, removed: [newKeyPair().id] });
    for (const version of [list.version, list.version + 1, Number.MAX_SAFE_INTEGER]) {
      expect(keys.listsFor(ADA, { version, id })).toMatchObject({ state: "refused", reason: "conflict", lists: [{ list }] });
    }
    keys.admitDevice(ADA, newKeyPair().id);
    expect(keys.listsFor(ADA, { version: Number.MAX_SAFE_INTEGER, id }).state).toBe("refused");
    // and their last answer replaces the one before, higher or not
    const contacts = new ContactStore(dir, () => clock);
    contacts.add(ADA, { id: newKeyPair().id, card: { name: "Zara" }, level: "friend", origin: { via: "in_person" } });
    const other = contacts.list(ADA)[0]!.id;
    contacts.noteListReceipt(ADA, other, { version: Number.MAX_SAFE_INTEGER, id });
    expect(contacts.noteListReceipt(ADA, other, { version: 5, id }).listReceipt).toEqual({ version: 5, id });
  });
});

describe("the person's own delay", () => {
  /** Ada's Sagax runs, under her delay; Zara's reads it under hers. */
  const linked = (adas: number | null, zaras: number | null) => {
    const contacts = new ContactStore(dir, () => clock);
    keys = new ContactKeyStore(dir, () => ({ kind: "key", key: VAULT }), () => clock, { deviceLife: (owner) => contacts.deviceLife(owner) });
    contacts.setDeviceLife(ADA, adas);
    contacts.setDeviceLife(ZARA, zaras);
    const { person, device } = keys.identity(ADA);
    contacts.add(ZARA, { id: person, card: { name: "Ada" }, level: "friend", origin: { via: "link" } });
    let receipt: DeviceListReceipt | undefined;
    const link = () => {
      const { lists } = keys.listsFor(ADA, receipt);
      if (lists.length) receipt = receiptOf(contacts.noteDeviceLists(ZARA, person, lists));
      return contacts.checkDevice(ZARA, person, device);
    };
    return { contacts, person, device, link, now: () => contacts.checkDevice(ZARA, person, device) };
  };
  const { min, max } = DEVICE_LIFE_RANGE;
  const LONG = 3650 * DAY;

  it("starts at 30 days, is kept per person, and refuses what is outside its range with a sentence", () => {
    const contacts = new ContactStore(dir, () => clock);
    expect(contacts.deviceLife(ADA)).toBe(30 * DAY);
    expect(contacts.setDeviceLife(ADA, min)).toBe(7 * DAY);
    expect([new ContactStore(dir, () => clock).deviceLife(ADA), contacts.deviceLife(ZARA)]).toEqual([7 * DAY, 30 * DAY]);
    for (const wanted of [min - 1, max + 1, 7.5, Number.NaN]) expect(() => contacts.setDeviceLife(ADA, wanted)).toThrow("Choose 7 days or more.");
    // the long end is theirs: ten years is a choice like another
    expect([contacts.deviceLife(ADA), contacts.setDeviceLife(ADA, LONG), contacts.setDeviceLife(ADA, max), contacts.setDeviceLife(ADA, null)]).toEqual([7 * DAY, 3650 * DAY, 36500 * DAY, 30 * DAY]);
  });

  it("never refuses a person whose Sagax runs, whatever each of the two chose", () => {
    // what a list may have aged when it arrives, against the shortest delay there is
    expect(2 * RENEW_EVERY_MS).toBeLessThan(min);
    for (const [adas, zaras] of [[min, min], [30 * DAY, min], [max, min], [min, max], [LONG, LONG]] as const) {
      const { link, now } = linked(adas, zaras);
      const refused = { before: 0, after: 0 };
      for (let day = 0; day < 60; day++) {
        if (day && now() !== "ok") refused.before++;
        if (link() !== "ok") refused.after++;
        clock += DAY;
      }
      expect({ adas, zaras, refused }).toEqual({ adas, zaras, refused: { before: 0, after: 0 } });
      // apart for longer than any delay, the first link is enough
      clock += 2 * max;
      expect([now(), link()]).toEqual(["expired", "ok"]);
      rmSync(join(dir, "principals"), { recursive: true });
    }
  });

  it("the shorter of the two counts for a contact who missed a removal", () => {
    for (const [adas, zaras, days] of [[min, null, 7], [null, min, 7], [max, null, 30], [LONG, LONG, 3650], [max, max, 36500]] as const) {
      const { link, now } = linked(adas, zaras);
      expect(link()).toBe("ok");
      clock += days * DAY - 1;
      expect(now()).toBe("ok");
      clock += 1;
      expect(now()).toBe("expired");
      rmSync(join(dir, "principals"), { recursive: true });
    }
  });

  it("changed, it is on the next list at once, both ways", () => {
    const { contacts } = linked(null, null);
    for (const wanted of [min, LONG, max, null]) {
      const life = contacts.setDeviceLife(ADA, wanted);
      keys.renewIfDue(ADA);
      expect(keys.identity(ADA).devices.list.devices[0]!.expiresAt).toBe(clock + life);
      const { version } = keys.identity(ADA).devices.list;
      keys.renewIfDue(ADA);
      expect(keys.identity(ADA).devices.list.version).toBe(version);
    }
  });

  it("made shorter, it does not end the time to answer a removal already made", () => {
    const person = newKeyPair();
    const [mac, stolen] = [newKeyPair(), newKeyPair()];
    const from = clock;
    for (const [days, reason] of [[29, "disputed"], [30, "removed"]] as const) {
      clock = from;
      const contacts = new ContactStore(join(dir, String(days)), () => clock);
      contacts.add(ZARA, { id: person.id, card: { name: "Ada" }, level: "friend", origin: { via: "in_person" } });
      contacts.noteDeviceLists(ZARA, person.id, [listBy(person, mac, clock, [mac, stolen]), listBy(person, stolen, clock + 1, [stolen], [mac])]);
      clock += 8 * DAY;
      contacts.setDeviceLife(ZARA, min);
      clock += (days - 8) * DAY;
      expect(contacts.noteDeviceLists(ZARA, person.id, [listBy(person, mac, clock, [mac], [stolen])])).toMatchObject({ ok: false, reason });
    }
    expect(ANSWER_WINDOW_MS).toBe(30 * DAY);
  });
});

describe("what a contact names, and what the owner reads", () => {
  /** The person at this Sagax, and a second computer of theirs that is lost. */
  const lost = () => {
    const contacts = new ContactStore(dir, () => clock);
    const seed = base32Decode(keys.recoverySheet(ADA).replace(/^SAGAX1/, ""))!.subarray(0, 32);
    const person = keyPairOf(createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" }));
    const [stolen, friend] = [newKeyPair(), newKeyPair()];
    const { list } = keys.admitDevice(ADA, stolen.id).devices;
    contacts.add(ZARA, { id: person.id, card: { name: "Ada" }, level: "friend", origin: { via: "in_person" } });
    let receipt: DeviceListReceipt | undefined;
    const link = () => {
      const { lists } = keys.listsFor(ADA, receipt);
      receipt = receiptOf(contacts.noteDeviceLists(ZARA, person.id, lists.length ? lists : [keys.identity(ADA).devices]));
      return keys.listsFor(ADA, receipt);
    };
    expect(link()).toEqual({ state: "up_to_date", lists: [] });
    clock += DAY;
    const { device } = keys.identity(ADA);
    const publish = (signer: KeyPair, change: Partial<typeof list>) => contacts.noteDeviceLists(ZARA, person.id, [signDeviceList({ ...list, version: ++clock, signer: signer.id, ...change }, person, signer)]);
    const on = (...ids: string[]) => ids.map((id) => ({ id, expiresAt: clock + 400 * DAY }));
    return { contacts, person, device, stolen, friend, list, link, publish, on, ok: (id: string) => contacts.checkDevice(ZARA, person.id, id) === "ok" };
  };

  it("a device the owner never heard of is named, removed by its name, and stays out", () => {
    const { device, stolen, friend, link, publish, on, ok } = lost();
    // it waited until nothing told it apart any more
    publish(stolen, { devices: on(device, stolen.id, friend.id) });
    clock += ANSWER_WINDOW_MS + DAY;
    publish(friend, { devices: on(device, friend.id) });
    clock += 1;
    const told = link();
    expect(told).toMatchObject({ state: "refused", reason: "incomplete", sides: [friend.id] });
    expect(keys.removeDevice(ADA, friend.id).devices.list.removed).toContain(friend.id);
    // nothing more is published for one already removed
    const { version } = keys.identity(ADA).devices.list;
    expect(keys.removeDevice(ADA, friend.id).devices.list.version).toBe(version);
    keys.removeDevice(ADA, stolen.id);
    expect(link()).toEqual({ state: "up_to_date", lists: [] });
    for (let day = 0; day < 120; day += 3) {
      clock += 3 * DAY;
      for (const signer of [friend, stolen]) publish(signer, { devices: on(device, signer.id) });
      link();
      expect([device, friend.id, stolen.id].map(ok)).toEqual([true, false, false]);
    }
  });

  it("a device that removed by name the computer that added it stops with that computer, and for good", () => {
    const { contacts, person, device, stolen, friend, link, publish, on, ok } = lost();
    publish(stolen, { devices: on(device, stolen.id, friend.id) });
    publish(friend, { devices: on(device, friend.id), removed: [stolen.id] });
    expect([device, friend.id, stolen.id].map(ok)).toEqual([true, true, false]);
    clock += 1;
    // the person names the one computer they know of
    keys.removeDevice(ADA, stolen.id);
    expect(link()).toMatchObject({ state: "refused", reason: "incomplete", sides: [friend.id] });
    expect([device, friend.id, stolen.id].map(ok)).toEqual([true, false, false]);
    keys.removeDevice(ADA, friend.id);
    expect(link()).toEqual({ state: "up_to_date", lists: [] });
    for (let day = 0; day < 120; day += 3) {
      clock += 3 * DAY;
      publish(friend, { devices: on(device, friend.id), removed: [stolen.id] });
      expect(link()).toEqual({ state: "up_to_date", lists: [] });
      expect([device, friend.id, stolen.id].map(ok)).toEqual([true, false, false]);
      expect(contacts.devicesStanding(ZARA, person.id)).not.toHaveProperty("disputed");
    }
  });

  it("a device stops with the first computer of its line, a window after the one in between was put out", () => {
    const { contacts, person, device, stolen, friend, link, publish, on, ok } = lost();
    const second = newKeyPair();
    // the lost computer brought one in, which brought a second in, which keeps itself only
    publish(stolen, { devices: on(device, stolen.id, friend.id) });
    publish(friend, { devices: on(device, stolen.id, friend.id, second.id) });
    const alone = () => publish(second, { devices: on(device, second.id), removed: [friend.id, stolen.id] });
    expect(alone()).toMatchObject({ ok: true });
    // 33 days: it renews by itself, and the person's Sagax links as usual
    for (let day = 3; day <= 33; day += 3) {
      clock += 3 * DAY;
      alone();
      clock += 1;
      expect(link()).toMatchObject({ state: "refused", reason: "incomplete", sides: [second.id] });
      expect([device, second.id].map(ok)).toEqual([true, true]);
    }
    expect(contacts.get(ZARA, person.id)?.devices?.devices.map(({ id }) => id)).toEqual([device, second.id]);
    // day 34: the person names the one computer they know of
    clock += DAY;
    keys.removeDevice(ADA, stolen.id);
    expect(link()).toMatchObject({ state: "refused", reason: "incomplete", sides: [second.id] });
    expect([device, second.id, friend.id, stolen.id].map(ok)).toEqual([true, false, false, false]);
    expect(link()).toEqual({ state: "up_to_date", lists: [] });
    for (let day = 0; day < 60; day += 3) {
      clock += 3 * DAY;
      expect(alone()).toMatchObject({ ok: false });
      expect(link()).toEqual({ state: "up_to_date", lists: [] });
      expect([device, second.id].map(ok)).toEqual([true, false]);
      expect(contacts.devicesStanding(ZARA, person.id)).not.toHaveProperty("disputed");
    }
  });

  it("the same within the hour, when more devices were put out than a contact keeps", () => {
    const { contacts, person, device, stolen, friend, link, publish, on, ok } = lost();
    const second = newKeyPair();
    const group = () => Array.from({ length: DEVICE_LIMITS.listed - 2 }, () => newKeyPair().id);
    // five groups of devices, each put out by the next list
    let last: string[] = [];
    for (let round = 0; round < 5; round++) {
      const next = group();
      expect(publish(stolen, { devices: on(device, stolen.id, ...next), removed: last.slice(0, 1) })).toMatchObject({ ok: true });
      last = next;
    }
    publish(stolen, { devices: on(device, stolen.id, friend.id), removed: last.slice(0, 1) });
    publish(friend, { devices: on(device, stolen.id, friend.id, second.id) });
    const more = group();
    expect(publish(second, { devices: on(device, second.id, ...more), removed: [friend.id, stolen.id] })).toMatchObject({ ok: true });
    const kept = contacts.get(ZARA, person.id)!.devices!.devices.map(({ id }) => id);
    expect([kept.length, kept.includes(friend.id), kept.includes(stolen.id)]).toEqual([1000, false, true]);
    expect([device, second.id, more[0]!, more.at(-1)!].map(ok)).toEqual([true, true, true, true]);
    clock += 60 * 60 * 1000;
    keys.removeDevice(ADA, stolen.id);
    const told = link();
    expect(told).toMatchObject({ state: "refused", reason: "incomplete" });
    expect([...(told.sides ?? [])].sort()).toEqual([second.id, ...more].sort());
    expect([device, second.id, more[0]!, more.at(-1)!, friend.id, stolen.id].map(ok)).toEqual([true, false, false, false, false, false]);
    expect(link()).toEqual({ state: "up_to_date", lists: [] });
    // what it publishes afterwards changes nothing, and the file reads back the same
    expect(publish(second, { devices: on(device, second.id, ...more), removed: [friend.id, stolen.id] })).toMatchObject({ ok: false, reason: "removed" });
    expect(new ContactStore(dir, () => clock).checkDevice(ZARA, person.id, second.id)).toBe("not_listed");
    expect(ok(device)).toBe(true);
  });

  it("a forgotten device listed again by the one it brought in does not take it out of the line", () => {
    const { device, stolen, friend, link, publish, on, ok } = lost();
    const second = newKeyPair();
    publish(stolen, { devices: on(device, stolen.id, friend.id) });
    publish(friend, { devices: on(device, stolen.id, friend.id, second.id) });
    // the second leaves the first out without naming it, and lists it again once it is forgotten
    publish(second, { devices: on(device, second.id), removed: [stolen.id] });
    for (let day = 3; day <= 33; day += 3) {
      clock += 3 * DAY;
      publish(second, { devices: on(device, second.id), removed: [stolen.id] });
    }
    expect(publish(second, { devices: on(device, second.id, friend.id), removed: [stolen.id] })).toMatchObject({ ok: true });
    expect([device, second.id, friend.id].map(ok)).toEqual([true, true, true]);
    clock += DAY;
    keys.removeDevice(ADA, stolen.id);
    const told = link();
    expect([device, second.id, friend.id, stolen.id].map(ok)).toEqual([true, false, false, false]);
    // the removal left with the renewal that was due: the answer is about the last of the two
    expect(told).toEqual({ state: "up_to_date", lists: [] });
  });

  it("a list a computer made before it was replaced, delivered again at any time, closes nobody", () => {
    const { contacts, person, device, stolen: old, link, on, ok } = lost();
    const tablet = newKeyPair().id;
    keys.admitDevice(ADA, tablet);
    link();
    const { list } = keys.identity(ADA).devices;
    const earlier = signDeviceList({ ...list, version: ++clock, signer: old.id, devices: on(device, old.id), removed: [tablet] }, person, old);
    expect(contacts.noteDeviceLists(ZARA, person.id, [earlier])).toMatchObject({ ok: true });
    clock += 5 * DAY;
    keys.removeDevice(ADA, tablet);
    keys.removeDevice(ADA, old.id);
    expect(link()).toEqual({ state: "up_to_date", lists: [] });
    for (let day = 0; day < 60; day += 3) {
      expect(contacts.noteDeviceLists(ZARA, person.id, [earlier])).toMatchObject({ ok: false, reason: "removed" });
      expect(link()).toEqual({ state: "up_to_date", lists: [] });
      expect([device, old.id, tablet].map(ok)).toEqual([true, false, false]);
      expect(contacts.devicesStanding(ZARA, person.id)).not.toHaveProperty("disputed");
      clock += 3 * DAY;
    }
  });

  it("removing one that was never listed keeps room for the ones that are", () => {
    keys = new ContactKeyStore(dir, () => ({ kind: "key", key: VAULT }), () => clock, { limits: { listed: 3, total: 4 } });
    const phone = newKeyPair().id;
    keys.admitDevice(ADA, phone);
    for (let count = 0; count < 2; count++) keys.removeDevice(ADA, newKeyPair().id);
    const before = readFileSync(fileOf(ADA));
    expect(codeOf(() => keys.removeDevice(ADA, newKeyPair().id))).toBe("too_many_removed");
    expect(readFileSync(fileOf(ADA))).toEqual(before);
    expect(keys.removeDevice(ADA, phone).devices.list.removed).toHaveLength(3);
  });

  it("a sheet this computer did not print is named to the owner, new or settled, never under up to date", () => {
    const { contacts, person, device, stolen, friend, list, link, publish, on } = lost();
    const strange = newKeyPair();
    publish(stolen, { recovery: strange.id, devices: on(device, stolen.id) });
    clock += 1;
    keys.admitDevice(ADA, newKeyPair().id);
    expect(link()).toEqual({ state: "partial", strangeSheets: [{ id: strange.id, by: [stolen.id] }], lists: [] });
    clock += ANSWER_WINDOW_MS + DAY;
    keys.removeDevice(ADA, stolen.id);
    expect(link()).toEqual({ state: "partial", strangeSheets: [{ id: strange.id }], lists: [] });
    expect(contacts.devicesStanding(ZARA, person.id)).toMatchObject({ sheets: [{ id: list.recovery }, { id: strange.id }], renewsAlone: true, deviceLifeMs: 30 * DAY });
    // what it warned of
    clock += 100 * DAY;
    const version = clock;
    contacts.noteDeviceLists(ZARA, person.id, [signDeviceList({ person: person.id, version, devices: on(friend.id), removed: [], recovery: strange.id, recoveredAt: version, signer: strange.id }, person, strange)]);
    expect(contacts.checkDevice(ZARA, person.id, friend.id)).toBe("ok");
  });

  it("a sheet the person printed before the last one is theirs, not a strange one", () => {
    const { contacts, person, list, link } = lost();
    keys.recoverySheet(ADA);
    expect(link()).toEqual({ state: "up_to_date", lists: [] });
    expect(contacts.devicesStanding(ZARA, person.id)!.sheets.map(({ id }) => id)).toEqual([list.recovery, keys.identity(ADA).devices.list.recovery]);
  });

  it("the owner's own sheet that two devices replace is said while there is time to keep it", () => {
    const { contacts, person, device, stolen, list, link, on } = lost();
    const phone = newKeyPair();
    keys.admitDevice(ADA, phone.id);
    link();
    clock += ANSWER_WINDOW_MS;
    const strange = newKeyPair();
    // both were added after the sheet: it stays, whatever they name
    const pair = (at: number) => signAsSecond(signDeviceList({ ...list, version: at, signer: phone.id, recovery: strange.id, devices: on(device, stolen.id, phone.id) }, person, phone), stolen);
    contacts.noteDeviceLists(ZARA, person.id, [pair(clock)]);
    clock += DAY;
    expect(link()).toMatchObject({ state: "partial", strangeSheets: [{ id: strange.id }] });
    expect(link()).not.toHaveProperty("ending");
    // known since the first list, they can end it: another contact, added when all were there
    contacts.add(ADA, { id: person.id, card: { name: "Ada" }, level: "friend", origin: { via: "in_person" } });
    contacts.noteDeviceLists(ADA, person.id, [keys.identity(ADA).devices]);
    contacts.noteDeviceLists(ADA, person.id, [pair(++clock)]);
    const at = clock;
    clock += 1;
    keys.admitDevice(ADA, newKeyPair().id);
    const receipt = receiptOf(contacts.noteDeviceLists(ADA, person.id, [keys.identity(ADA).devices]));
    const said = keys.listsFor(ADA, receipt);
    expect(said).toMatchObject({ state: "partial", ending: { id: list.recovery, endsAt: at + ANSWER_WINDOW_MS, endedBy: [phone.id, stolen.id] }, strangeSheets: [{ id: strange.id }] });
    // it is kept on the contact as it was said
    const other = newKeyPair().id;
    contacts.add(ADA, { id: other, card: { name: "Zara" }, level: "friend", origin: { via: "in_person" } });
    expect(contacts.noteListReceipt(ADA, other, receipt).listReceipt).toEqual(receipt);
  });

  it("a dispute is told to the owner whatever else the answer says", () => {
    const { list } = keys.identity(ADA).devices;
    const [one, two, sheet] = [newKeyPair().id, newKeyPair().id, newKeyPair().id];
    const disputed = { rank: 1 as const, sides: [one, two], by: [two], sheet };
    const held = { version: list.version, id: listId(list), disputed };
    expect(keys.listsFor(ADA, held)).toMatchObject({ state: "refused", reason: "disputed", sides: [one, two], disputed });
    expect(keys.listsFor(ADA, { ...held, version: list.version - 1 })).toMatchObject({ state: "refused", reason: "disputed", sides: [one, two] });
    expect(keys.listsFor(ADA, { ...held, refused: "clock_ahead" })).toMatchObject({ state: "refused", reason: "clock_ahead", disputed });
  });
});
