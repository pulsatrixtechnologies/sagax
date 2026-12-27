// What a contact accepts as the devices of a person (server/contacts/device-list.ts)
// when one of that person's computers is lost with everything it holds: the
// person key, its own key, and a Sagax changed at will.
import { beforeEach, describe, expect, it } from "vitest";

import { ANSWER_WINDOW_MS, CONTACT_DEVICE_RULES, type DeviceList, type KnownDevices, type SignedDeviceList } from "../../shared/contacts.ts";
import { acceptDeviceLists, checkDevice, newKeyPair, receiptOf, signAsSecond, signDeviceList, type DeviceListAnswer, type KeyPair } from "./device-list.ts";
import { CLOCK_SKEW_MS, devicesStanding, KEPT, type DeviceRules } from "./device-rules.ts";

const DAY = 24 * 60 * 60 * 1000;
const DEVICE_LIFE_MS = CONTACT_DEVICE_RULES.deviceLifeMs;
const NOW = Date.UTC(2026, 11, 24);
const FAR = Number.MAX_SAFE_INTEGER;
const person = newKeyPair();
const [mac, stolen, phone, sheet, other, tablet] = [newKeyPair(), newKeyPair(), newKeyPair(), newKeyPair(), newKeyPair(), newKeyPair()];

let clock: number;
let rules: DeviceRules;
beforeEach(() => {
  clock = NOW;
  rules = { deviceLifeMs: DEVICE_LIFE_MS, renewalNeedsSecondDevice: false };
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
    expect(DEVICE_LIFE_MS).toBe(CONTACT_DEVICE_RULES.deviceLifeMs);
    expect(CONTACT_DEVICE_RULES).toEqual({ deviceLifeMs: 30 * DAY, renewalNeedsSecondDevice: false, linkAccessBeforeCode: true });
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
      for (const devices of [[stolen], [mac, stolen]]) expect(read(after, by(stolen, version, devices))).toEqual({ ok: false, reason: "removed", known: after, sides: [mac.id] });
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
    // the list is taken without it, and the answer says so: the person is not
    // refused for what another of their devices did not know yet
    const answer = read(after, by(phone, NOW + 2, [mac, stolen, phone]));
    expect(answer.ok).toBe(true);
    expect([mac, stolen, phone].map((device) => verdict(answer.known!, device))).toEqual(["ok", "not_listed", "ok"]);
    expect(receiptOf(answer)).toMatchObject({ version: NOW + 2, without: [stolen.id] });
    // even one two devices signed before the removal
    const late = read(after, signAsSecond(by(phone, NOW + CLOCK_SKEW_MS, [mac, stolen, phone]), mac));
    expect(verdict(late.known!, stolen)).toBe("not_listed");
    expect(refused(read(after, signAsSecond(by(stolen, NOW + CLOCK_SKEW_MS, [mac, stolen, phone]), phone)))).toBe("removed");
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
      expect(read(disputed, list)).toEqual({ ok: false, reason: "disputed", known: disputed, sides: [mac.id, stolen.id] });
    }
    const back = take(disputed, bySheet(sheet, clock, [phone]));
    expect([verdict(back, phone), verdict(back, stolen), verdict(back, mac)]).toEqual(["ok", "not_listed", "not_listed"]);
    expect(refused(read(back, by(stolen, clock + 1, [stolen], { removed: [phone] })))).toBe("older");
    expect(refused(read(back, bySheet(other, clock + 1, [stolen])))).toBe("unknown_signer");
  });

  it("is out when the person removes it, though a device it added had removed it by name", () => {
    // the person knows nothing of the other one: their answer closes it, and says whom to name
    const start = take(undefined, by(mac, NOW, [mac, stolen]));
    const held = take(start, by(stolen, NOW + 1, [mac, stolen, other]), by(other, NOW + 2, [other], { removed: [mac, stolen] }));
    expect(verdict(held, other)).toBe("ok");
    const answer = read(held, by(mac, NOW + 3, [mac], { removed: [stolen] }));
    expect(receiptOf(answer)).toMatchObject({ refused: "disputed", sides: [mac.id, other.id] });
    expect(verdict(answer.known!, other)).toBe("disputed");
  });

  it("does not count for two by signing twice", () => {
    const start = take(undefined, by(mac, NOW, [mac, stolen], { recovery: sheet }));
    const twice = by(stolen, NOW + 1, [stolen], { removed: [mac] });
    const held = take(start, { ...twice, second: { device: stolen.id, signature: twice.signerSignature } });
    expect(refused(read(held, by(mac, NOW + 2, [mac], { removed: [stolen] })))).toBe("disputed");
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
    // the same number on another list: neither goes over the other's device in silence,
    // and of two that name the same ones, the same one stays whichever came first
    const twin = by(mac, NOW + 1, [mac, other]);
    const [one, two] = [read(take(known, second), twin), read(take(known, twin), second)];
    expect([refused(one), refused(two)].sort()).toEqual(["conflict", "incomplete"]);
    const renewed = by(mac, NOW + 1, [mac, phone], { expiresAt: NOW + DAY });
    const [three, four] = [read(take(known, second), renewed), read(take(known, renewed), second)];
    expect([refused(three), refused(four)].sort()).toEqual(["conflict", "taken"]);
    expect(three.known!.signed).toEqual(four.known!.signed);
    // the answer is about the last one, and each counts as if sent alone
    expect(read(known, second, first)).toEqual({ ok: false, reason: "older", known: now });
    expect(read(known, second, { nonsense: true } as unknown as SignedDeviceList)).toEqual({ ok: false, reason: "invalid", known: now });
    // made after a use of the sheet this contact missed: its author is not known here
    expect(refused(read(now, by(other, NOW + 2, [mac, phone, other], { recoveredAt: NOW + 2 })))).toBe("unknown_signer");
    expect(refused(read(now, by(mac, NOW + 2, [phone])))).toBe("invalid");
    expect(refused(read(now, by(mac, NOW + 2, [mac], { removed: [mac] })))).toBe("invalid");
  });

  it("a new sheet works beside the last one when one device names it, and in its place when two did a window ago", () => {
    const start = take(undefined, by(mac, NOW, [mac, phone], { recovery: sheet }));
    const alone = by(mac, NOW + 1, [mac, phone], { recovery: other });
    for (const [named, end] of [[alone, "taken"], [signAsSecond(alone, phone), "unknown_signer"]] as const) {
      clock = NOW;
      const known = take(start, named);
      for (const key of [sheet, other]) expect(verdict(take(known, bySheet(key, NOW + 2, [stolen])), stolen)).toBe("ok");
      clock += DEVICE_LIFE_MS;
      expect(refused(read(known, bySheet(sheet, clock, [stolen])))).toBe(end);
      expect(verdict(take(known, bySheet(other, clock, [stolen])), stolen)).toBe("ok");
    }
  });
});

describe("the reader's clock and the window", () => {
  it("a time noted while the clock was ahead counts from the day it is right", () => {
    clock = NOW + 400 * DAY;
    const early = take(undefined, by(mac, clock, [mac, stolen]), by(mac, clock + 1, [mac], { removed: [stolen] }));
    clock = NOW + DAY;
    const known = take(early, by(mac, clock, [mac], { removed: [stolen] }));
    const answer = (at: number) => { clock = at; return refused(read(known, by(stolen, clock, [stolen], { removed: [mac] }))); };
    expect(answer(NOW + DAY + DEVICE_LIFE_MS - 1)).toBe("disputed");
    expect(answer(NOW + DAY + DEVICE_LIFE_MS)).toBe("removed");
  });

  it("the need for a second device starts the day there are two, not the day it is noticed", () => {
    rules.renewalNeedsSecondDevice = true;
    const known = take(undefined, by(mac, NOW, [mac]), by(mac, NOW + 1, [mac, phone]));
    // nothing arrives for 45 days, then this computer renews alone
    clock = NOW + 45 * DAY;
    const later = take(known, by(mac, clock, [mac, phone]));
    clock = NOW + 60 * DAY - 1;
    expect(verdict(later, mac)).toBe("ok");
    clock += 1;
    expect(verdict(later, mac)).toBe("expired");
  });
});

describe("a recovery sheet over time", () => {
  const start = () => take(undefined, by(mac, NOW, [mac, phone, stolen], { recovery: sheet }));
  const named = (at: number, key: KeyPair, second = phone) => signAsSecond(by(mac, at, [mac, phone, stolen], { recovery: key }), second);

  it("ends one window after two devices first named another, however often they do", () => {
    let known = take(start(), named(NOW + 1, other));
    clock = NOW + 20 * DAY;
    known = take(known, named(clock, other));
    clock = NOW + DEVICE_LIFE_MS - 1;
    expect(refused(read(known, bySheet(sheet, clock, [phone])))).toBe("taken");
    clock += 1;
    expect(refused(read(known, bySheet(sheet, clock, [phone])))).toBe("unknown_signer");
  });

  it("falls when either of the two that named it is put out", () => {
    for (const second of [stolen, phone]) {
      clock = NOW;
      const held = take(start(), named(NOW + 1, other, second));
      const without = take(held, by(second === stolen ? phone : stolen, NOW + 2, second === stolen ? [mac, phone] : [mac, stolen], { removed: [second], recovery: sheet }));
      clock = NOW + DEVICE_LIFE_MS + DAY;
      expect(refused(read(without, bySheet(other, clock, [tablet])))).toBe("unknown_signer");
      expect(refused(read(without, bySheet(sheet, clock, [tablet])))).toBe("taken");
    }
  });

  it("two devices settle it when a second one is required, one does not", () => {
    rules.renewalNeedsSecondDevice = true;
    for (const [list, end] of [[named(NOW + 1, other), "older"], [by(mac, NOW + 1, [mac, phone, stolen], { recovery: other }), "disputed"]] as const) {
      clock = NOW;
      const known = take(start(), list);
      clock = NOW + DEVICE_LIFE_MS;
      const back = take(known, bySheet(other, clock, [tablet]));
      expect(refused(read(back, by(mac, clock + 1, [mac], { removed: [tablet] })))).toBe(end);
    }
  });

  it("one device has one new sheet at a time, a device is never one, and the oldest are the last forgotten", () => {
    const ids = (known: KnownDevices) => known.sheets.map((entry) => entry.id);
    const one = (at: number, key: KeyPair) => by(stolen, at, [mac, phone, stolen], { recovery: key });
    expect(ids(take(start(), one(NOW + 1, other), one(NOW + 2, tablet)))).toEqual([sheet.id, tablet.id]);
    expect(ids(take(start(), one(NOW + 1, mac)))).toEqual([sheet.id]);
    let known = start();
    for (let count = 1; count <= KEPT.sheets + 5; count++) known = take(known, named(NOW + count, newKeyPair()));
    expect(known.sheets).toHaveLength(KEPT.sheets);
    expect(ids(known)[0]).toBe(sheet.id);
    expect(ids(known).at(-1)).toBe(known.signed.list.recovery);
  });

  it("a list that names its own author as the sheet is a device's list like another", () => {
    const own = (at: number, removed: KeyPair[]) => by(mac, at, [mac, phone], { removed, recovery: mac, recoveredAt: at });
    expect(take(undefined, own(NOW, [])).sheets).toEqual([]);
    const after = take(start(), own(NOW + 1, [stolen]));
    expect([mac, phone, stolen].map((device) => verdict(after, device))).toEqual(["ok", "ok", "not_listed"]);
    expect(refused(read(after, by(stolen, NOW + 2, [stolen], { removed: [mac] })))).toBe("disputed");
  });

  it("keeps the devices before it out, even listed again by the one it set", () => {
    const back = take(start(), bySheet(sheet, NOW + 1, [tablet]));
    const answer = read(back, by(tablet, NOW + 2, [tablet, stolen, other], { recovery: sheet, recoveredAt: NOW + 1 }));
    expect([tablet, stolen, other].map((device) => verdict(answer.known!, device))).toEqual(["ok", "not_listed", "ok"]);
    expect(receiptOf(answer).without).toEqual([stolen.id]);
  });

  it("is not held by a use this contact dated with a clock that was ahead", () => {
    clock = NOW + 400 * DAY;
    const early = take(start(), bySheet(sheet, clock, [phone]));
    clock = NOW + DAY;
    expect(verdict(take(early, bySheet(sheet, clock, [tablet])), tablet)).toBe("ok");
  });

  it("a device left out and listed again is new again", () => {
    const added = take(start(), by(mac, NOW + 1, [mac, phone, stolen, tablet]));
    clock = NOW + 10 * DAY;
    const left = take(added, by(phone, clock, [mac, phone], { removed: [stolen] }));
    expect(verdict(left, tablet)).toBe("not_listed");
    clock = NOW + 20 * DAY;
    const again = take(left, by(mac, clock, [mac, phone, tablet], { removed: [stolen] }));
    clock = NOW + 31 * DAY;
    // it does not count for one of two yet: the sheet stays
    const pair = take(again, signAsSecond(by(mac, clock, [mac, phone, tablet], { removed: [stolen], recovery: other }), tablet));
    expect(pair.sheets.find((entry) => entry.id === sheet.id)).not.toHaveProperty("replaced");
    expect(pair.devices.find((entry) => entry.id === tablet.id)).toMatchObject({ fresh: true });
  });
});

describe("second verification", () => {
  it("V1 the recovery field names another listed device: that device's removal still counts", () => {
    const known = take(undefined, by(mac, NOW, [mac, stolen]));
    const held = take(known, by(stolen, NOW + 1, [mac, stolen], { recovery: mac }));
    const after = read(held, by(mac, NOW + 2, [mac], { removed: [stolen] }));
    expect(verdict(after.known!, stolen)).not.toBe("ok");
  });
  it("V2 a removal counts though its author still lists a device this contact holds as removed", () => {
    const known = take(undefined, by(mac, NOW, [mac, stolen, phone]));
    const held = take(known, by(stolen, NOW + 1, [mac, stolen], { removed: [phone] }));
    const after = read(held, by(mac, NOW + 2, [mac, phone], { removed: [stolen] }));
    expect(verdict(after.known!, stolen)).not.toBe("ok");
  });
  it("V3 the sheet comes after a list two devices made", () => {
    const known = take(undefined, by(mac, NOW, [mac, stolen, phone], { recovery: sheet }));
    const held = take(known, signAsSecond(by(stolen, NOW + 1, [stolen, phone], { removed: [mac], recovery: other }), phone));
    expect(refused(read(held, bySheet(sheet, NOW + 2, [mac])))).toBe("taken");
  });
  it("V4 a change the person makes later does not give a removed device more time to contradict", () => {
    let known = take(undefined, by(mac, NOW, [mac, stolen]));
    known = take(known, by(mac, NOW + 1, [mac], { removed: [stolen] }));
    clock = NOW + 25 * DAY;
    known = take(known, by(mac, clock, [mac, phone], { removed: [stolen] }));
    clock = NOW + 45 * DAY;
    expect(refused(read(known, by(stolen, clock, [stolen], { removed: [mac] })))).toBe("removed");
  });
});

describe("third verification", () => {
  it("W1 a list of an honest device, delivered again after that device was removed, closes nobody", () => {
    const old = other;
    const removal = by(old, NOW + 1, [old, mac], { removed: [tablet] });
    let known = take(undefined, by(old, NOW, [old, mac, tablet]), removal);
    clock = NOW + 5 * DAY;
    known = take(known, by(mac, clock, [mac], { removed: [tablet, old] }));
    clock += DAY;
    expect(verdict(read(known, removal).known!, mac)).toBe("ok");
  });
  it("W2 the same list, for the first time after the removal", () => {
    const old = other;
    const start = take(undefined, by(mac, NOW, [mac, old, tablet]));
    clock = NOW + DAY;
    const known = take(start, by(mac, NOW + 2, [mac], { removed: [tablet, old] }));
    expect(verdict(read(known, by(old, NOW + 1, [mac, old], { removed: [tablet] })).known!, mac)).toBe("ok");
  });
  it("W3 the answer names a device the owner never heard of", () => {
    const known = take(undefined, by(mac, NOW, [mac, stolen]), by(stolen, NOW + 1, [mac, stolen, other]), by(other, NOW + 2, [mac, other], { removed: [stolen] }));
    clock = NOW + DAY;
    expect(receiptOf(read(known, by(mac, clock, [mac], { removed: [stolen] })))).toMatchObject({ refused: "incomplete", sides: [other.id] });
  });

  it("the same for a list two devices signed, delivered again after two others removed them", () => {
    const [old, old2] = [other, stolen];
    const removal = signAsSecond(by(old, NOW + 1, [old, old2, mac, phone], { removed: [tablet] }), old2);
    const start = take(undefined, by(old, NOW, [old, old2, mac, phone, tablet]), removal);
    clock = NOW + 5 * DAY;
    const known = take(start, signAsSecond(by(mac, clock, [mac, phone], { removed: [tablet, old, old2] }), phone));
    const again = read(known, removal);
    expect([refused(again), verdict(again.known!, mac)]).toEqual(["removed", "ok"]);
    // one that removes the two who did it still opens a dispute
    expect(refused(read(known, signAsSecond(by(old, clock, [old, old2], { removed: [mac, phone] }), old2)))).toBe("disputed");
  });

  it("a computer that was never told it is out keeps renewing, repeats an older removal, and closes nobody", () => {
    let known = take(undefined, by(mac, NOW, [mac, stolen, tablet]), by(stolen, NOW + 1, [mac, stolen], { removed: [tablet] }), by(mac, NOW + 2, [mac], { removed: [tablet, stolen] }));
    for (let day = 3; day < 60; day += 3) {
      clock = NOW + day * DAY;
      known = take(known, by(mac, clock, [mac], { removed: [tablet, stolen] }));
      const answer = read(known, by(stolen, clock + 1, [mac, stolen], { removed: [tablet] }));
      expect([refused(answer), verdict(answer.known!, mac)]).toEqual(["removed", "ok"]);
    }
  });

  it("a device is out with the one that brought it in, however far, unless somebody else listed it since", () => {
    const chain = take(undefined, by(mac, NOW, [mac, phone, stolen]), by(stolen, NOW + 1, [mac, phone, stolen, other]), by(other, NOW + 2, [mac, phone, other, tablet], { removed: [stolen] }));
    // the person knows of neither: both stop, and both are named
    const answer = read(chain, by(mac, NOW + 3, [mac, phone], { removed: [stolen] }));
    expect(receiptOf(answer)).toMatchObject({ refused: "incomplete", sides: [other.id, tablet.id], version: NOW + 3 });
    expect([mac, phone, other, tablet].map((device) => verdict(answer.known!, device))).toEqual(["ok", "ok", "not_listed", "not_listed"]);
    // sent again, it is the list in force
    expect(read(answer.known, by(mac, NOW + 3, [mac, phone], { removed: [stolen] }))).toMatchObject({ ok: true, change: "up_to_date" });
    // a lower version changes nothing to that, nor the time gone by
    clock = NOW + ANSWER_WINDOW_MS + DAY;
    const settled = take(chain, by(other, clock, [mac, phone, other, tablet], { removed: [stolen] }));
    const old = read(settled, by(mac, NOW + 3, [mac, phone], { removed: [stolen] }));
    expect([refused(old), ...[other, tablet].map((device) => verdict(old.known!, device))]).toEqual(["incomplete", "not_listed", "not_listed"]);
    expect(verdict(take(old.known, by(mac, clock, [mac, phone], { removed: [stolen] })), mac)).toBe("ok");
    clock = NOW;
    // the phone listed the tablet knowingly: the first computer has to name it
    const kept = take(chain, by(phone, NOW + 3, [mac, phone, other, tablet], { removed: [stolen] }));
    const later = read(kept, by(mac, NOW + 4, [mac, phone], { removed: [stolen] }));
    expect(receiptOf(later)).toMatchObject({ refused: "incomplete", sides: [other.id, tablet.id] });
    expect(verdict(later.known!, tablet)).toBe("ok");
    expect(verdict(take(kept, by(mac, NOW + 5, [mac, phone], { removed: [stolen, other, tablet] })), tablet)).toBe("not_listed");
  });

  it("a list that keeps a device does not remove it, nor what that one brought in, by naming the one before them", () => {
    // tablet brought in other, which removes tablet and phone; phone, before it knew, had removed tablet too
    const start = take(undefined, by(mac, NOW, [mac, phone, tablet]), by(tablet, NOW + 1, [mac, phone, tablet, other]), by(other, NOW + 3, [mac, other], { removed: [tablet, phone] }));
    const late = read(start, by(phone, NOW + 2, [mac, phone, other], { removed: [tablet] }));
    expect([refused(late), verdict(late.known!, mac), verdict(late.known!, other)]).toEqual(["removed", "ok", "ok"]);
    // other brings in one more, then its earlier list comes again
    const added = take(start, by(other, NOW + 4, [mac, other, stolen], { removed: [tablet, phone] }));
    const again = read(added, by(other, NOW + 3, [mac, other], { removed: [tablet, phone] }));
    expect([refused(again), verdict(again.known!, stolen)]).toEqual(["older", "ok"]);
  });
});

describe("what the answer and the card can say", () => {
  const start = () => take(undefined, by(mac, NOW, [mac, phone, stolen], { recovery: sheet }));

  it("two devices that name another sheet in silence: said from the first day, with the day it ends", () => {
    const pair = signAsSecond(by(phone, NOW + 1, [mac, phone, stolen], { recovery: other }), stolen);
    const known = take(start(), pair);
    const ending = { id: sheet.id, endsAt: NOW + ANSWER_WINDOW_MS, endedBy: [phone.id, stolen.id] };
    const beside = { id: other.id, by: [phone.id, stolen.id] };
    expect(receiptOf(read(known, pair)).sheets).toEqual([ending, beside]);
    expect(devicesStanding(known, clock, rules)).toMatchObject({ sheets: [ending, beside] });
    // the last day, still; then it is the other one, settled
    clock = NOW + ANSWER_WINDOW_MS - 1;
    expect(devicesStanding(known, clock, rules).sheets).toEqual([ending, beside]);
    clock += 1;
    expect(devicesStanding(known, clock, rules).sheets).toEqual([{ id: other.id }]);
    // one of the two is removed in time: nothing ends any more
    clock = NOW + DAY;
    expect(devicesStanding(take(known, by(mac, clock, [mac, phone], { removed: [stolen], recovery: sheet })), clock, rules).sheets).toEqual([{ id: sheet.id }]);
  });

  it("a dispute opened by a new sheet, whose device was put out, names that sheet", () => {
    const named = take(start(), by(stolen, NOW + 1, [mac, phone, stolen], { recovery: other }), by(mac, NOW + 2, [mac, phone], { removed: [stolen], recovery: sheet }));
    const answer = read(named, bySheet(other, NOW + 3, [tablet]));
    const disputed = { rank: 1, sides: [stolen.id, mac.id], by: [mac.id], sheet: other.id };
    expect(receiptOf(answer)).toMatchObject({ refused: "disputed", sides: disputed.sides, disputed });
    expect([mac, phone, tablet].map((device) => verdict(answer.known!, device))).toEqual(["disputed", "disputed", "disputed"]);
    expect(devicesStanding(answer.known!, clock, rules).disputed).toEqual(disputed);
    // whatever is refused next, the answer still says it
    expect(receiptOf(read(answer.known, by(mac, clock + 2 * DAY, [mac])))).toMatchObject({ refused: "clock_ahead", disputed });
    // opened by a device's list, no sheet is named
    const byDevice = read(named, by(stolen, NOW + 3, [stolen], { removed: [mac] }));
    expect(devicesStanding(byDevice.known!, clock, rules).disputed).toEqual({ rank: 1, sides: [stolen.id, mac.id], by: [mac.id] });
  });

  it("a computer can renew itself alone: the default, and said; not once two are asked for", () => {
    expect(devicesStanding(start(), clock, rules)).toMatchObject({ renewsAlone: true, deviceLifeMs: DEVICE_LIFE_MS });
    expect(devicesStanding(start(), clock, { ...rules, renewalNeedsSecondDevice: true }).renewsAlone).toBe(false);
    // one device is never asked for a second
    expect(devicesStanding(take(undefined, by(mac, NOW, [mac])), clock, { ...rules, renewalNeedsSecondDevice: true }).renewsAlone).toBe(true);
  });
});

describe("what two devices, and a new sheet, may bring back or keep", () => {
  it("two devices that settle a dispute bring back what the one they remove had removed, nothing else", () => {
    const start = take(undefined, by(mac, NOW, [mac, phone, stolen, tablet]), by(mac, NOW + 1, [mac, phone, stolen], { removed: [tablet] }), by(stolen, NOW + 2, [phone, stolen], { removed: [mac, tablet] }));
    const back = read(start, signAsSecond(by(mac, NOW + 3, [mac, phone, tablet], { removed: [stolen] }), phone));
    expect([mac, phone, tablet, stolen].map((device) => verdict(back.known!, device))).toEqual(["ok", "ok", "not_listed", "not_listed"]);
    expect(receiptOf(back).without).toEqual([tablet.id]);
  });

  it("two devices end a dispute by removing the whole of one side, never one of their own", () => {
    const [friend, friend2] = [tablet, other];
    const added = take(undefined, by(mac, NOW, [mac, phone, stolen], { recovery: sheet }), by(stolen, NOW + 1, [mac, phone, stolen, friend, friend2]));
    clock = NOW + ANSWER_WINDOW_MS + DAY;
    // two of them name a sheet, and use it to leave the person out
    const strange = newKeyPair();
    const held = take(added, signAsSecond(by(stolen, clock, [mac, phone, stolen, friend, friend2], { recovery: strange }), friend2), bySheet(strange, clock + 1, [stolen]));
    const answer = read(held, by(mac, clock + 2, [mac, phone], { removed: [stolen, friend, friend2], recovery: sheet }));
    expect(receiptOf(answer)).toMatchObject({ refused: "disputed", disputed: { sides: [mac.id, stolen.id, friend2.id], by: [stolen.id, friend2.id] } });
    for (const devices of [[stolen, friend], [mac, stolen, friend]]) expect(refused(read(answer.known, signAsSecond(by(stolen, clock + 3, devices, { removed: [friend2] }), friend)))).toBe("disputed");
    // the person's two, against part of the side, then all of it
    const two = (removed: KeyPair[]) => read(answer.known, signAsSecond(by(mac, clock + 3, [mac, phone], { removed, recovery: sheet }), phone));
    expect(refused(two([stolen]))).toBe("disputed");
    expect([mac, phone, stolen, friend, friend2].map((device) => verdict(two([stolen, friend2]).known!, device))).toEqual(["ok", "ok", "not_listed", "not_listed", "not_listed"]);
  });

  it("two devices end a dispute whichever side removed first", () => {
    // the person removed the lost computer first, and it answered
    const start = take(undefined, by(mac, NOW, [mac, phone, stolen]), by(mac, NOW + 1, [mac, phone], { removed: [stolen] }));
    const answer = read(start, by(stolen, NOW + 2, [stolen], { removed: [mac] }));
    expect(receiptOf(answer)).toMatchObject({ refused: "disputed", disputed: { sides: [stolen.id, mac.id], by: [mac.id] } });
    const two = read(answer.known, signAsSecond(by(mac, NOW + 3, [mac, phone], { removed: [stolen] }), phone));
    expect([refused(two), ...[mac, phone, stolen].map((device) => verdict(two.known!, device))]).toEqual(["taken", "ok", "ok", "not_listed"]);
  });

  it("a new sheet in use goes with the device it brought in, not with the one that named it", () => {
    const used = take(undefined, by(mac, NOW, [mac, phone]), by(phone, NOW + 1, [mac, phone], { recovery: other }), bySheet(other, NOW + 2, [tablet, mac, phone]));
    expect(used.sheets).toMatchObject([{ id: other.id, by: [tablet.id] }]);
    const without = take(used, by(phone, NOW + 3, [mac, phone], { removed: [tablet] }));
    expect(refused(read(without, bySheet(other, NOW + 4, [stolen])))).toBe("disputed");
  });
});

describe("a line that goes through a device this contact forgot", () => {
  const ids = (known: KnownDevices) => known.devices.map((device) => device.id);
  /** The same list every 3 days, as a running Sagax makes it, until `day`. */
  const renewed = (known: KnownDevices, until: number, list: (version: number) => SignedDeviceList): KnownDevices => {
    let next = known;
    for (clock += 3 * DAY; clock < NOW + until * DAY; clock += 3 * DAY) next = take(next, list(clock));
    clock = NOW + until * DAY;
    return next;
  };

  const group = () => Array.from({ length: 198 }, () => newKeyPair());

  it("a device is out with the first of its line, a window after the one in between was put out", () => {
    // stolen brought other in, other brought tablet in, tablet keeps itself only
    const chain = take(undefined, by(mac, NOW, [mac, stolen]), by(stolen, NOW + 1, [mac, stolen, other]), by(other, NOW + 2, [mac, stolen, other, tablet]), by(tablet, NOW + 3, [mac, tablet], { removed: [other, stolen] }));
    const known = renewed(chain, 34, (version) => by(tablet, version, [mac, tablet], { removed: [other, stolen] }));
    expect(ids(known)).toEqual([mac.id, tablet.id]);
    // the person names the one computer they know of
    const answer = read(known, by(mac, clock, [mac], { removed: [stolen] }));
    expect(receiptOf(answer)).toMatchObject({ refused: "incomplete", sides: [tablet.id], version: clock });
    expect([mac, tablet].map((device) => verdict(answer.known!, device))).toEqual(["ok", "not_listed"]);
    // and nothing tablet publishes afterwards brings it back
    const after = read(answer.known, by(tablet, clock + 1, [mac, tablet], { removed: [other, stolen] }));
    expect([refused(after), verdict(after.known!, tablet)]).toEqual(["removed", "not_listed"]);
  });

  /** Five groups of 198 devices, each put out by the next list of stolen. */
  const crowded = (): { known: KnownDevices; version: number; last: KeyPair[] } => {
    let known = take(undefined, by(mac, NOW, [mac, stolen]));
    let [version, last]: [number, KeyPair[]] = [NOW, []];
    for (let round = 0; round < 5; round++) {
      const next = group();
      known = take(known, by(stolen, ++version, [mac, stolen, ...next], { removed: last.slice(0, 1) }));
      last = next;
    }
    return { known, version, last };
  };

  it("the same on the day itself, when more devices were put out than a contact keeps", () => {
    const { known: start, version, last } = crowded();
    const more = group();
    const known = take(start, by(stolen, version + 1, [mac, stolen, other], { removed: last.slice(0, 1) }), by(other, version + 2, [mac, stolen, other, tablet]), by(tablet, version + 3, [mac, tablet, ...more], { removed: [other, stolen] }));
    expect([known.devices.length, ids(known).includes(other.id), verdict(known, tablet), verdict(known, more[197]!)]).toEqual([KEPT.devices, false, "ok", "ok"]);
    clock = NOW + 60 * 60 * 1000;
    const answer = read(known, by(mac, clock, [mac], { removed: [stolen] }));
    expect(receiptOf(answer)).toMatchObject({ refused: "incomplete", version: clock });
    expect(receiptOf(answer).sides).toHaveLength(199);
    expect([mac, tablet, more[0]!, more[197]!].map((device) => verdict(answer.known!, device))).toEqual(["ok", "not_listed", "not_listed", "not_listed"]);
  });

  it("a device does not come in by one that came in through it, whatever was forgotten in between", () => {
    // stolen brought other in, other brought tablet in, tablet brought phone in; phone removes tablet
    const chain = take(undefined, by(mac, NOW, [mac, stolen]), by(stolen, NOW + 1, [mac, stolen, other]), by(other, NOW + 2, [mac, stolen, other, tablet]), by(tablet, NOW + 3, [mac, stolen, other, tablet, phone]), by(phone, NOW + 4, [mac, stolen, other, phone], { removed: [tablet] }));
    // phone lists other all along: other still came in by stolen
    const later = renewed(chain, 34, (version) => by(phone, version, [mac, stolen, other, phone], { removed: [tablet] }));
    expect(ids(later)).toEqual([mac.id, stolen.id, other.id, phone.id]);
    expect(later.devices.find((device) => device.id === other.id)).toMatchObject({ from: stolen.id });
    const known = take(later, by(phone, clock, [mac, other, phone], { removed: [tablet, stolen] }));
    const answer = read(known, by(mac, clock + 1, [mac], { removed: [stolen] }));
    expect(receiptOf(answer)).toMatchObject({ refused: "incomplete", sides: [other.id, phone.id] });
    expect([mac, other, phone].map((device) => verdict(answer.known!, device))).toEqual(["ok", "not_listed", "not_listed"]);
  });

  it("a forgotten device listed again by one it brought in still came in by the one before it", () => {
    // stolen brought other in, other brought tablet in; tablet leaves other out, then lists it again
    const chain = take(undefined, by(mac, NOW, [mac, stolen]), by(stolen, NOW + 1, [mac, stolen, other]), by(other, NOW + 2, [mac, stolen, other, tablet]), by(tablet, NOW + 3, [mac, tablet], { removed: [stolen] }));
    const later = renewed(chain, 34, (version) => by(tablet, version, [mac, tablet], { removed: [stolen] }));
    expect(ids(later)).toEqual([mac.id, tablet.id]);
    const known = take(later, by(tablet, clock, [mac, tablet, other], { removed: [stolen] }));
    expect(known.devices.find((device) => device.id === other.id)).toMatchObject({ from: stolen.id, fresh: true });
    // known again, it is no longer kept as a forgotten one
    expect([later.lines, known.lines]).toEqual([[{ id: other.id, from: stolen.id }], undefined]);
    const answer = read(known, by(mac, clock + 1, [mac], { removed: [stolen] }));
    expect(receiptOf(answer)).toMatchObject({ refused: "incomplete", sides: [tablet.id, other.id] });
    expect([mac, tablet, other].map((device) => verdict(answer.known!, device))).toEqual(["ok", "not_listed", "not_listed"]);
  });

  it("a device that was put out answers by the one that brought in the device that did it, forgotten or not", () => {
    // stolen brings other in; other removes the person's computer; stolen removes other
    const taken = (start: KnownDevices, version: number, last: KeyPair[], more: KeyPair[]) => take(start, by(stolen, version + 1, [mac, stolen, other], { removed: last.slice(0, 1) }), by(other, version + 2, [stolen, other], { removed: [mac] }), by(stolen, version + 3, [stolen, ...more], { removed: [other] }));
    const answered = (known: KnownDevices) => {
      const answer = read(known, by(mac, clock, [mac], { removed: [stolen] }));
      return [refused(answer), verdict(answer.known!, stolen), devicesStanding(answer.known!, clock, rules).disputed?.sides];
    };
    clock = NOW + 60 * 60 * 1000;
    const few = taken(take(undefined, by(mac, NOW, [mac, stolen])), NOW, [], []);
    expect([ids(few).includes(other.id), verdict(few, mac), verdict(few, stolen)]).toEqual([true, "not_listed", "ok"]);
    expect(answered(few)).toEqual(["disputed", "disputed", [mac.id, other.id]]);
    // the same when more devices were put out than a contact keeps, and other is forgotten
    const { known: start, version, last } = crowded();
    const many = taken(start, version, last, group());
    expect([many.devices.length, ids(many).includes(other.id), verdict(many, mac), verdict(many, stolen)]).toEqual([KEPT.devices, false, "not_listed", "ok"]);
    expect(answered(many)).toEqual(["disputed", "disputed", [mac.id, other.id]]);
    // and what was kept for that goes with the device that needed it
    clock = NOW + ANSWER_WINDOW_MS + DAY;
    expect([many.lines, take(many, by(stolen, clock, [stolen, ...many.signed.list.devices.slice(1).map(({ id }) => ({ id }) as KeyPair)], { removed: [other] })).lines]).toEqual([[{ id: other.id, from: stolen.id }], undefined]);
  });

  it("a new sheet falls with the device it brought in, when that one goes with the first of its line", () => {
    // other, brought in by stolen, names a sheet; the sheet brings tablet in, and tablet removes both
    const { known: start, version, last } = crowded();
    const more = group();
    const named = { recovery: sheet, recoveredAt: version + 3 };
    const known = take(start, by(stolen, version + 1, [mac, stolen, other], { removed: last.slice(0, 1) }), by(other, version + 2, [mac, stolen, other], { recovery: sheet }), bySheet(sheet, version + 3, [mac, stolen, other, tablet]), by(tablet, version + 4, [mac, tablet, ...more], { removed: [other, stolen], ...named }));
    expect([ids(known).includes(other.id), verdict(known, tablet)]).toEqual([false, "ok"]);
    expect(devicesStanding(known, clock, rules).sheets).toMatchObject([{ id: sheet.id, by: [tablet.id] }]);
    clock = NOW + 60 * 60 * 1000;
    const answer = read(known, by(mac, clock, [mac], { removed: [stolen] }));
    expect([refused(answer), verdict(answer.known!, mac), verdict(answer.known!, tablet)]).toEqual(["incomplete", "ok", "not_listed"]);
    expect(devicesStanding(answer.known!, clock, rules).sheets).toEqual([]);
    const used = read(answer.known, bySheet(sheet, clock + 1, [tablet]));
    expect([refused(used) === "taken", verdict(used.known!, tablet) === "ok"]).toEqual([false, false]);
  });
});
