import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { CONTACT_DEVICE_RULES, type ContactLevel } from "../../shared/contacts.ts";
import { receiptOf, newKeyPair, signDeviceList, type KeyPair } from "./device-list.ts";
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

// Simulate delivery. Only serialized data reaches an endpoint.
function invitation(expiresAt: number) {
  const issued = ada.invite("friend", "demo", expiresAt);
  return {
    link: issued.link,
    redeem(link: typeof issued.link, peer: ContactExchange, level: ContactLevel) {
      const request = peer.requestLink(wire(link), wire(ada.offer), level);
      const reply = issued.redeem(wire(link), wire(request.offer));
      request.finish(wire(reply));
    },
  };
}

it("binds a single redemption to the issued link, grants access and awaits comparison", () => {
  const { link, redeem } = invitation(time + 100);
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
  const { link, redeem } = invitation(time + 1);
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

function introduction() {
  const { proposal, accept } = cam.introduce(wire(ada.offer), wire(ben.offer));
  const requests: ReturnType<ContactExchange["acceptIntroduction"]>[] = [];
  return (party: ContactExchange, level: ContactLevel) => {
    const request = party.acceptIntroduction(wire(proposal), level);
    const result = accept(wire(request.answer));
    requests.push(request);
    if (result) {
      for (const pending of requests) pending.ready();
      for (const pending of requests) pending.finish(wire(result));
    }
  };
}

it("requires a mutual contact and two distinct acceptances before either write", () => {
  expect(() => introduction()).toThrow();
  connectCam();
  const accept = introduction();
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
  const accept = introduction();
  accept(ben, "friend");
  const step = ben.compare(ada.offer, "friend");
  store.block(b, { id: ada.offer.id, name: "Ada" });
  expect(() => accept(ada, "friend")).toThrow();
  expect(() => step.confirm(true)).toThrow();
  const { link, redeem } = invitation(time + 1);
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
  const { link, redeem } = invitation(time + 1);
  keys.eraseOwner(a);
  expect(() => redeem(link, ben, "friend")).toThrow();
  expect(existsSync(join(dir, "principals", a, CONTACT_KEYS_FILE))).toBe(false);
  expect(store.list(b)).toEqual([]);
});

function wire<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}

function remoteBen() {
  const root = join(dir, "remote");
  const contacts = new ContactStore(root, now);
  const vault = new ContactKeyStore(root, () => ({ kind: "key", key: Buffer.alloc(32, 8) }), now);
  return { contacts, peer: new ContactExchange(b, { name: "Ben" }, contacts, vault, now) };
}

it.each([true, false])("resends first lists after comparison, staggered = %s", staggered => {
  const { link, redeem } = invitation(time + 100);
  redeem(link, ben, "friend");
  const send = (from: string, to: string) => {
    const person = keys.identity(from);
    const other = keys.identity(to).person;
    const delivery = keys.listsFor(from, store.get(from, other)?.listReceipt);
    expect(delivery.state).toBe("behind");
    const answer = store.noteDeviceLists(to, person.person, delivery.lists);
    expect(answer.ok).toBe(true);
    store.noteListReceipt(from, other, receiptOf(answer));
    expect(store.checkDevice(to, person.person, person.device)).toBe("ok");
    expect(keys.listsFor(from, store.get(from, other)?.listReceipt).state).toBe("up_to_date");
  };
  send(a, b);
  send(b, a);
  const left = ada.compare(ben.offer, "friend");
  const right = ben.compare(ada.offer, "friend");
  left.confirm(true);
  if (!staggered) right.confirm(true);
  const refresh = () => {
    for (const [from, to] of [[a, b], [b, a]]) {
      const said = store.listReceiptFor(from, keys.identity(to).person);
      store.noteListReceipt(to, keys.identity(from).person, wire(said));
    }
  };
  refresh();
  expect(store.get(b, ada.offer.id)?.listReceipt).toEqual({});
  if (staggered) {
    expect(keys.listsFor(a, store.get(a, ben.offer.id)?.listReceipt).state).toBe("up_to_date");
    send(b, a);
    time++;
    right.confirm(true);
    refresh();
    expect(keys.listsFor(b, store.get(b, ada.offer.id)?.listReceipt).state).toBe("up_to_date");
  } else send(b, a);
  expect(store.get(a, ben.offer.id)?.listReceipt).toEqual({});
  send(a, b);
});

it("shows twelve groups of four hex digits for comparison", () => {
  expect(ada.compare(ben.offer, "friend").value).toMatch(/^[a-f0-9]{4}( [a-f0-9]{4}){11}$/);
});

it("redeems across separate folders with only link and offer data", () => {
  const { contacts, peer } = remoteBen();
  const { link, redeem } = ada.invite("friend", "demo", time + 100);
  const request = peer.requestLink(wire(link), wire(ada.offer), "colleague");
  const reply = redeem(wire(link), wire(request.offer));
  expect(store.get(a, peer.offer.id)?.level).toBe("friend");
  expect(contacts.list(b)).toEqual([]);
  const other = cam.requestLink(wire(link), wire(ada.offer), "friend");
  expect(() => other.finish(wire(reply))).toThrow();
  expect(store.list(c)).toEqual([]);
  expect(() => request.finish(wire({ ...reply, issuer: cam.offer }))).toThrow();
  request.finish(wire(reply));
  expect(contacts.get(b, ada.offer.id)?.level).toBe("colleague");
  expect(store.list(b)).toEqual([]);
});

it("relays distinct acceptances across separate folders before local introduction writes", () => {
  const { contacts, peer } = remoteBen();
  for (const party of [ada, peer]) {
    cam.compare(wire(party.offer), "friend").confirm(true);
    party.compare(wire(cam.offer), "friend").confirm(true);
  }
  const { proposal, accept } = cam.introduce(wire(ada.offer), wire(peer.offer));
  const left = ada.acceptIntroduction(wire(proposal), "friend");
  const right = peer.acceptIntroduction(wire(proposal), "colleague");
  expect(accept(wire(left.answer))).toBeUndefined();
  expect(store.get(a, peer.offer.id)).toBeUndefined();
  expect(contacts.get(b, ada.offer.id)).toBeUndefined();
  const result = accept(wire(right.answer))!;
  expect(() => left.finish({ ...result, token: "other" })).toThrow();
  left.finish(wire(result));
  expect(contacts.get(b, ada.offer.id)).toBeUndefined();
  right.finish(wire(result));
  const origin = { via: "introduction", by: cam.offer.id };
  expect(store.get(a, peer.offer.id)).toMatchObject({ origin, level: "friend" });
  expect(contacts.get(b, ada.offer.id)).toMatchObject({ origin, level: "colleague" });
});
