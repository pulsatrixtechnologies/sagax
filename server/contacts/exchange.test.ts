import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { CONTACT_DEVICE_RULES } from "../../shared/contacts.ts";
import { newKeyPair, signDeviceList, type KeyPair } from "./device-list.ts";
import { ContactExchange } from "./exchange.ts";
import { CONTACT_KEYS_FILE, ContactKeyStore } from "./keys.ts";
import { ContactStore } from "./store.ts";

const [a, b, c] = [1, 2, 3].map(n => `pr_00000000-0000-4000-8000-00000000000${n}`);
let dir: string;
let time: number;
let keys: ContactKeyStore;
let store: ContactStore;
let ada: ContactExchange;
let ben: ContactExchange;
let cam: ContactExchange;
const now = () => time;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "contact-exchange-"));
  time = Date.UTC(2026, 11, 24);
  store = new ContactStore(dir, now);
  keys = new ContactKeyStore(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) }), now);
  ada = new ContactExchange(a, { name: "Ada" }, store, keys, now);
  ben = new ContactExchange(b, { name: "Ben" }, store, keys, now);
  cam = new ContactExchange(c, { name: "Cam" }, store, keys, now);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("binds the QR and manual comparison to both keys and each owner's confirmation", () => {
  const left = ada.compare(JSON.parse(JSON.stringify(ben.offer)), "friend");
  const right = ben.compare(ada.offer, "colleague");
  expect(left.value).toBe(right.value);
  expect(ada.compare({ ...ben.offer, id: cam.offer.id }, "friend").value).not.toBe(left.value);
  expect(store.list(a)).toEqual([]);
  left.confirm(true);
  expect(store.get(a, ben.offer.id)).toMatchObject({ verifiedAt: time, level: "friend" });
  expect(store.list(b)).toEqual([]);
  right.confirm(true);
  expect(store.get(b, ada.offer.id)?.verifiedAt).toBe(time);
  expect(() => left.confirm(true)).toThrow();
});

it("rejects typed comparison values and negative answers", () => {
  const step = ada.compare(ben.offer, "friend");
  expect(() => step.confirm(step.value as unknown as true)).toThrow();
  expect(() => step.confirm(false as true)).toThrow();
  expect(store.list(a)).toEqual([]);
});

it("binds a single redemption to the issued link, grants access and awaits comparison", () => {
  const { link, redeem } = ada.invite("friend", "demo", time + 100);
  expect(link).toMatchObject({ id: ada.offer.id, reach: "demo" });
  expect(() => redeem({ ...link, id: cam.offer.id }, ben, "colleague")).toThrow();
  expect(() => redeem({ ...link, secret: "wrong" }, ben, "colleague")).toThrow();
  redeem(JSON.parse(JSON.stringify(link)), ben, "colleague");
  expect(() => redeem(link, cam, "friend")).toThrow();
  expect(store.list(c)).toEqual([]);
  expect(store.access(a, ben.offer.id)).not.toBeNull();
  expect(store.get(a, ben.offer.id)?.verifiedAt).toBeUndefined();
  expect(store.get(b, ada.offer.id)).toMatchObject({ level: "colleague", origin: { via: "link" } });
  expect(store.get(b, ada.offer.id)?.verifiedAt).toBeUndefined();
  ada.compare(ben.offer, "colleague").confirm(true);
  expect(store.get(a, ben.offer.id)).toMatchObject({ verifiedAt: time, level: "friend", origin: { via: "link" } });
});

it("expires at the issuer's deadline", () => {
  const { link, redeem } = ada.invite("friend", "demo", time + 1);
  time++;
  expect(() => redeem(link, ben, "friend")).toThrow();
  expect([store.list(a), store.list(b)]).toEqual([[], []]);
});

function connectCam() {
  for (const peer of [ada, ben]) {
    cam.compare(peer.offer, "friend").confirm(true);
    peer.compare(cam.offer, "friend").confirm(true);
  }
}

it("requires a mutual contact and two distinct acceptances before either write", () => {
  expect(() => cam.introduce(ada, ben)).toThrow();
  connectCam();
  const accept = cam.introduce(ada, ben);
  expect(() => accept(cam, "friend")).toThrow();
  accept(ben, "friend");
  expect(() => accept(ben, "friend")).toThrow();
  expect(store.get(a, ben.offer.id)).toBeUndefined();
  expect(store.get(b, ada.offer.id)).toBeUndefined();
  accept(ada, "colleague");
  const origin = { via: "introduction", by: cam.offer.id };
  expect(store.get(a, ben.offer.id)).toMatchObject({ origin, level: "colleague" });
  expect(store.get(b, ada.offer.id)).toMatchObject({ origin, level: "friend" });
  expect(() => accept(ada, "friend")).toThrow();
});

it("rechecks blocks and removals on both sides before committing", () => {
  connectCam();
  const accept = cam.introduce(ada, ben);
  accept(ben, "friend");
  const step = ben.compare(ada.offer, "friend");
  store.block(b, { id: ada.offer.id, name: "Ada" });
  expect(() => accept(ada, "friend")).toThrow();
  expect(() => step.confirm(true)).toThrow();
  const { link, redeem } = ada.invite("friend", "demo", time + 1);
  expect(() => redeem(link, ben, "friend")).toThrow();
  expect(store.get(a, ben.offer.id)).toBeUndefined();
  store.unblock(b, ada.offer.id);
  ben.compare(ada.offer, "friend").confirm(true);
  store.remove(b, ada.offer.id);
  expect(() => ben.compare(ada.offer, "friend").confirm(true)).toThrow();
  expect(() => redeem(link, ben, "friend")).toThrow();
  expect(store.get(a, ben.offer.id)).toBeUndefined();
});

it("starts over after a dispute even on an already verified contact", () => {
  const person = newKeyPair();
  const peer = { id: person.id, card: { name: "Lee" } };
  const [one, two, fresh] = [newKeyPair(), newKeyPair(), newKeyPair()];
  const send = (signer: KeyPair, version: number, listed: KeyPair[], gone: KeyPair[] = []) =>
    store.noteDeviceLists(a, person.id, [signDeviceList({
      person: person.id, signer: signer.id, version,
      devices: listed.map(({ id }) => ({ id, expiresAt: version + CONTACT_DEVICE_RULES.deviceLifeMs })),
      removed: gone.map(({ id }) => id),
    }, person, signer)]);
  ada.compare(peer, "friend").confirm(true);
  store.setExceptions(a, person.id, { relay: true });
  expect(send(one, time, [one, two]).ok).toBe(true);
  expect(send(two, time + 1, [two], [one]).ok).toBe(true);
  expect(send(one, time + 2, [one], [two])).toMatchObject({ reason: "disputed" });
  const check = (device: KeyPair) => store.checkDevice(a, person.id, device.id);
  expect([check(one), check(two)]).toEqual(["disputed", "disputed"]);
  ada.compare(peer, "colleague").confirm(true);
  expect(store.devicesStanding(a, person.id)).toBeUndefined();
  expect(store.get(a, person.id)).toMatchObject({ level: "friend", exceptions: { relay: true } });
  expect(send(fresh, time - 1, [fresh]).ok).toBe(true);
  expect([check(one), check(two), check(fresh)]).toEqual(["not_listed", "not_listed", "ok"]);
});

it("does not recreate erased keys when a pending link is presented", () => {
  const { link, redeem } = ada.invite("friend", "demo", time + 1);
  keys.eraseOwner(a);
  expect(() => redeem(link, ben, "friend")).toThrow();
  expect(existsSync(join(dir, "principals", a, CONTACT_KEYS_FILE))).toBe(false);
  expect(store.list(b)).toEqual([]);
});
