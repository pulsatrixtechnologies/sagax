// What a contact accepts as the devices of a person (server/contacts/device-list.ts)
// when one of that person's computers is lost with everything it holds: the
// person key, its own key, and a Sagax changed at will.
import { beforeEach, describe, expect, it } from "vitest";

import { CONTACT_RULES, type DeviceList, type KnownDevices, type SignedDeviceList } from "../../shared/contacts.ts";
import { acceptDeviceLists, checkDevice, CLOCK_SKEW_MS, DEVICE_LIFE_MS, newKeyPair, signAsSecond, signDeviceList, type DeviceListAnswer, type KeyPair } from "./device-list.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 24);
const FAR = Number.MAX_SAFE_INTEGER;
const person = newKeyPair();
const [mac, stolen, phone, sheet, other] = [newKeyPair(), newKeyPair(), newKeyPair(), newKeyPair(), newKeyPair()];

let clock: number;
let rules: { renewalNeedsSecondDevice: boolean };
beforeEach(() => {
  clock = NOW;
  rules = { renewalNeedsSecondDevice: false };
});

interface Extra { removed?: KeyPair[]; recovery?: KeyPair; recoveredAt?: number; expiresAt?: number }
const by = (signer: KeyPair, version: number, devices: KeyPair[], { removed = [], recovery, recoveredAt, expiresAt = Math.min(version + DEVICE_LIFE_MS, FAR) }: Extra = {}): SignedDeviceList => {
  const list: DeviceList = { person: person.id, version, signer: signer.id, devices: devices.map(({ id }) => ({ id, expiresAt })), removed: removed.map(({ id }) => id) };
  if (recovery) list.recovery = recovery.id;
  if (recoveredAt !== undefined) list.recoveredAt = recoveredAt;
  return signDeviceList(list, person, signer);
};
const bySheet = (key: KeyPair, version: number, devices: KeyPair[]) => by(key, version, devices, { recovery: key, recoveredAt: version });
const read = (known: KnownDevices | undefined, ...lists: SignedDeviceList[]): DeviceListAnswer => acceptDeviceLists(person.id, known, lists, clock, rules);
const take = (known: KnownDevices | undefined, ...lists: SignedDeviceList[]): KnownDevices => {
  const answer = read(known, ...lists);
  if (!answer.ok) throw new Error(answer.reason);
  return answer.known;
};
const verdict = (known: KnownDevices, device: KeyPair) => checkDevice(known, device.id, clock, rules);
const refused = (answer: DeviceListAnswer) => (answer.ok ? "taken" : answer.reason);

describe("the reader's own bounds", () => {
  it("refuses a list from the future, and gives a device no more than its life from the list's date", () => {
    const known = take(undefined, by(mac, NOW, [mac, stolen]));
    for (const version of [FAR, NOW + CLOCK_SKEW_MS + 1]) expect(read(known, by(stolen, version, [mac, stolen]))).toEqual({ ok: false, reason: "clock_ahead", known });
    expect(refused(read(undefined, by(stolen, FAR, [stolen])))).toBe("clock_ahead");
    // the date is honest and the expiry is not
    const greedy = take(known, by(stolen, NOW + 1, [mac, stolen], { expiresAt: FAR }));
    clock = NOW + DEVICE_LIFE_MS;
    expect(verdict(greedy, stolen)).toBe("ok");
    clock += 1;
    expect(verdict(greedy, stolen)).toBe("expired");
    // shorter than the life, the list's own word stands
    clock = NOW;
    expect(verdict(take(undefined, by(mac, NOW, [mac], { expiresAt: NOW })), mac)).toBe("expired");
  });

  it("is not held for ever by a list it took while its own clock was ahead", () => {
    clock = NOW + 1000 * DAY;
    const known = take(undefined, by(mac, clock, [mac, stolen]));
    clock = NOW;
    expect(verdict(known, stolen)).toBe("expired");
    expect(verdict(take(known, by(mac, NOW, [mac, stolen])), mac)).toBe("ok");
  });

  it("takes the 30 days from the one setting", () => {
    expect(DEVICE_LIFE_MS).toBe(CONTACT_RULES.deviceLifeMs);
    expect(CONTACT_RULES).toEqual({ deviceLifeMs: 30 * DAY, renewalNeedsSecondDevice: false, linkAccessBeforeCode: true });
  });
});

describe("a computer that was removed", () => {
  /** Left on, it renews itself every 15 days; this contact missed the removal. */
  const leftOn = (days: number): KnownDevices => {
    let known = take(undefined, by(mac, NOW, [mac, stolen]));
    for (let day = 15; day <= days; day += 15) {
      clock = NOW + day * DAY;
      const answer = read(known, by(stolen, clock, [mac, stolen]));
      if (answer.ok) known = answer.known;
    }
    clock = NOW + (days + 1) * DAY;
    return known;
  };

  it("is out on day 121, the moment the removal arrives, though every list it made is newer", () => {
    const known = leftOn(120);
    const removal = by(mac, NOW + DAY, [mac], { removed: [stolen] });
    expect(removal.list.version).toBeLessThan(known.signed.list.version);
    const after = take(known, removal);
    expect(verdict(after, stolen)).toBe("not_listed");
    // from then on nothing it renews is taken, whatever the date it gives
    for (const version of [clock, clock + CLOCK_SKEW_MS]) {
      for (const devices of [[stolen], [mac, stolen]]) expect(read(after, by(stolen, version, devices))).toEqual({ ok: false, reason: "removed", known: after });
      expect(refused(read(after, signAsSecond(by(stolen, version, [mac, stolen]), phone)))).toBe("removed");
    }
    // nor in a year
    const renewed = take(after, by(mac, clock, [mac], { removed: [stolen] }));
    clock += 365 * DAY;
    expect(refused(read(renewed, by(stolen, clock, [stolen], { removed: [mac] })))).toBe("removed");
    expect(verdict(take(renewed, by(mac, clock, [mac], { removed: [stolen] })), mac)).toBe("ok");
  });

  it("cannot be brought back by a list that did not know of the removal", () => {
    const known = take(undefined, by(mac, NOW, [mac, stolen, phone]));
    const after = take(known, by(mac, NOW + 1, [mac, phone], { removed: [stolen] }));
    expect(refused(read(after, by(phone, NOW + 2, [mac, stolen, phone])))).toBe("older");
    // even one two devices signed before the removal
    expect(refused(read(after, signAsSecond(by(stolen, NOW + CLOCK_SKEW_MS, [mac, stolen, phone]), phone)))).toBe("older");
  });

  it("is refused on day 121 without any removal when a second device must sign", () => {
    rules.renewalNeedsSecondDevice = true;
    const known = leftOn(120);
    expect(verdict(known, stolen)).toBe("expired");
    // alone, it can neither say it is the only one left nor bring a friend
    const alone = take(known, by(stolen, clock, [stolen, other], { removed: [mac] }));
    clock += 31 * DAY;
    const again = take(alone, signAsSecond(by(stolen, clock, [stolen, other], { removed: [mac] }), other));
    expect(verdict(again, stolen)).toBe("expired");
    expect(verdict(again, other)).toBe("expired");
  });
});

describe("a stolen computer that signs in the person's name", () => {
  it("cannot leave the others out without saying so, and the person's next list stands", () => {
    const known = take(undefined, by(mac, NOW, [mac, stolen]));
    expect(refused(read(known, by(stolen, NOW + CLOCK_SKEW_MS, [stolen], { expiresAt: FAR })))).toBe("incomplete");
    const after = take(known, by(mac, NOW + 1, [mac], { removed: [stolen] }));
    expect([verdict(after, mac), verdict(after, stolen)]).toEqual(["ok", "not_listed"]);
  });

  it("removes the others first: the person's answer ends it, and the sheet says who stays", () => {
    const start = take(undefined, by(mac, NOW, [mac, stolen], { recovery: sheet }));
    // it also takes the sheet away and names its own
    const held = take(start, by(stolen, NOW + CLOCK_SKEW_MS, [stolen], { removed: [mac], recovery: other, expiresAt: FAR }));
    expect(verdict(held, stolen)).toBe("ok");
    // a renewal from the other computer tells its owner; a removal closes both
    expect(refused(read(held, by(mac, NOW + 1, [mac, stolen], { recovery: sheet })))).toBe("removed");
    const answer = read(held, by(mac, NOW + 2, [mac], { removed: [stolen], recovery: sheet }));
    expect(refused(answer)).toBe("disputed");
    const disputed = answer.known!;
    expect([verdict(disputed, stolen), verdict(disputed, mac)]).toEqual(["disputed", "disputed"]);
    // no device alone reopens it, nor the sheet the stolen one made; time does not either
    clock += 40 * DAY;
    for (const list of [by(stolen, clock, [stolen], { removed: [mac], recovery: other }), by(mac, clock, [mac], { removed: [stolen], recovery: sheet }), bySheet(other, clock, [stolen])]) {
      expect(read(disputed, list)).toEqual({ ok: false, reason: "disputed", known: disputed });
    }
    const back = take(disputed, bySheet(sheet, clock, [phone]));
    expect([verdict(back, phone), verdict(back, stolen), verdict(back, mac)]).toEqual(["ok", "not_listed", "not_listed"]);
    expect(refused(read(back, by(stolen, clock + 1, [stolen], { removed: [phone] })))).toBe("older");
    expect(refused(read(back, bySheet(other, clock + 1, [stolen])))).toBe("unknown_signer");
  });

  it("loses to the sheet at once, without a word from another device, even with a sheet of its own", () => {
    const start = take(undefined, by(mac, NOW, [mac, stolen], { recovery: sheet }));
    const held = take(start, by(stolen, NOW + 1, [mac, stolen], { recovery: other }), bySheet(other, NOW + CLOCK_SKEW_MS, [stolen]));
    expect(verdict(held, stolen)).toBe("ok");
    const back = take(held, bySheet(sheet, NOW + 2, [phone]));
    expect([verdict(back, phone), verdict(back, stolen)]).toEqual(["ok", "not_listed"]);
    // the person has no sheet: the other computer's removal still ends it
    const bare = take(undefined, by(mac, NOW, [mac, stolen]));
    const taken = take(bare, by(stolen, NOW + 1, [mac, stolen], { recovery: other }), bySheet(other, NOW + 2, [stolen]));
    expect(refused(read(taken, by(mac, NOW + 3, [mac], { removed: [stolen] })))).toBe("disputed");
  });

  it("loses to two other devices together, without the sheet", () => {
    const start = take(undefined, by(mac, NOW, [mac, stolen, phone]));
    const held = take(start, by(stolen, NOW + CLOCK_SKEW_MS, [stolen], { removed: [mac, phone] }));
    const removal = by(mac, NOW + 1, [mac, phone], { removed: [stolen] });
    // a second device the contact did not know, or the stolen one's own friend, does not count
    expect(refused(read(held, signAsSecond(removal, other)))).toBe("disputed");
    const back = take(held, signAsSecond(removal, phone));
    expect([verdict(back, mac), verdict(back, phone), verdict(back, stolen)]).toEqual(["ok", "ok", "not_listed"]);
    // and that is final: nothing left to contradict
    expect(refused(read(back, by(stolen, NOW + 5, [stolen], { removed: [mac] })))).toBe("removed");
    // a wrong second signature is no signature
    const forged = { ...removal, second: { device: phone.id, signature: removal.signerSignature } };
    expect(refused(read(held, forged))).toBe("invalid");
  });

  it("after the time to contradict, the person's removal is final", () => {
    const start = take(undefined, by(mac, NOW, [mac, stolen]));
    const removal = by(mac, NOW, [mac], { removed: [stolen] });
    const answer = by(stolen, NOW + 1, [stolen], { removed: [mac] });
    const after = take(start, removal);
    // within it, the stolen computer gets nothing for itself: the contact is told the two disagree
    expect(read(after, answer)).toMatchObject({ ok: false, reason: "disputed" });
    clock += DEVICE_LIFE_MS;
    const later = take(after, by(mac, clock, [mac], { removed: [stolen] }));
    expect(read(later, answer)).toEqual({ ok: false, reason: "removed", known: later });
    expect(verdict(later, mac)).toBe("ok");
  });
});

describe("renewing alone (renewalNeedsSecondDevice)", () => {
  it("off: a computer renews every device of its person by itself", () => {
    let known = take(undefined, by(mac, NOW, [mac, phone]));
    for (let day = 0; day < 200; day += 15) {
      clock = NOW + day * DAY;
      known = take(known, by(mac, clock + 1, [mac, phone]));
    }
    expect([verdict(known, mac), verdict(known, phone)]).toEqual(["ok", "ok"]);
  });

  it("on: two devices renew together, one alone stops after the time, and starts again when the second signs", () => {
    rules.renewalNeedsSecondDevice = true;
    let known = take(undefined, by(mac, NOW, [mac, phone]));
    clock = NOW + 20 * DAY;
    known = take(known, signAsSecond(by(mac, clock, [mac, phone]), phone));
    clock = NOW + 45 * DAY;
    known = take(known, by(mac, clock, [mac, phone]));
    expect(verdict(known, mac)).toBe("ok");
    clock = NOW + 50 * DAY;
    expect([verdict(known, mac), verdict(known, phone)]).toEqual(["expired", "expired"]);
    // the same list, now with the second signature
    known = take(known, signAsSecond(known.signed, phone));
    expect(verdict(known, mac)).toBe("ok");
  });

  it("on: a person with one device is not asked for a second, and the sheet stands alone", () => {
    rules.renewalNeedsSecondDevice = true;
    let known = take(undefined, by(mac, NOW, [mac], { recovery: sheet }));
    for (let day = 15; day < 100; day += 15) {
      clock = NOW + day * DAY;
      known = take(known, by(mac, clock, [mac], { recovery: sheet }));
    }
    expect(verdict(known, mac)).toBe("ok");
    // a second device joins: from then on, both are needed within the time
    known = take(known, by(mac, clock + 1, [mac, phone], { recovery: sheet }));
    clock += 31 * DAY;
    known = take(known, by(mac, clock, [mac, phone], { recovery: sheet }));
    expect(verdict(known, phone)).toBe("ok");
    clock += 31 * DAY;
    known = take(known, by(mac, clock, [mac, phone], { recovery: sheet }));
    expect(verdict(known, phone)).toBe("expired");
    known = take(known, bySheet(sheet, clock, [other]));
    expect(verdict(known, other)).toBe("ok");
  });
});

describe("what an answer says", () => {
  it("tells the list in force from the ones that were not taken", () => {
    const first = by(mac, NOW, [mac]);
    const known = take(undefined, first);
    expect(read(known, first)).toEqual({ ok: true, change: "up_to_date", known });
    const second = by(mac, NOW + 1, [mac, phone]);
    expect(read(known, first, second)).toMatchObject({ ok: true, change: "accepted" });
    const now = take(known, second);
    expect(read(now, first)).toEqual({ ok: false, reason: "older", known: now });
    // the same number on another list
    expect(read(now, by(phone, NOW + 1, [mac, phone, other]))).toEqual({ ok: false, reason: "conflict", known: now });
    // the last one decides, and a refusal keeps nothing of the ones before it
    expect(read(known, second, first)).toEqual({ ok: false, reason: "older", known });
    expect(refused(read(now, by(mac, NOW + 2, [mac, phone], { recoveredAt: NOW + 2 })))).toBe("unknown_signer");
    expect(refused(read(now, by(mac, NOW + 2, [mac], { removed: [mac] })))).toBe("invalid");
  });

  it("a new sheet replaces the last one after the time to contradict, not before", () => {
    const known = take(undefined, by(mac, NOW, [mac], { recovery: sheet }), by(mac, NOW + 1, [mac], { recovery: other }));
    expect(verdict(take(known, bySheet(sheet, NOW + 2, [phone])), phone)).toBe("ok");
    expect(verdict(take(known, bySheet(other, NOW + 2, [phone])), phone)).toBe("ok");
    clock += DEVICE_LIFE_MS;
    expect(refused(read(known, bySheet(sheet, clock, [phone])))).toBe("unknown_signer");
    expect(verdict(take(known, bySheet(other, clock, [phone])), phone)).toBe("ok");
  });
});
