// The invariants of docs/code/contact-devices.md, on random sequences of lists:
// added, removed, renewed, signed by two, made by a sheet, late, out of order,
// twice or never delivered. The seeds are fixed: a red run is the same every time.
//
// No key and no signature here: the rules read a list whose signatures were
// already checked (device-list.test.ts covers those). What each test expects is
// worked out from what was delivered, never from what the rules kept.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { DeviceList, KnownDevices, SignedDeviceList } from "../../shared/contacts.ts";
import { knownDevicesSchema } from "./device-list.ts";
import { applyList, CLOCK_SKEW_MS, deviceVerdict, KEPT, listId, type Applied, type DeviceRules } from "./device-rules.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 24);
const key = (name: string) => name.padEnd(43, "A");
const [MAC, PHONE, TABLET, LOST, LOST2, FRIEND, FRIEND2, FRIEND3] = ["mac", "phone", "tablet", "lost", "lost2", "friend", "friend2", "friend3"].map(key) as [string, string, string, string, string, string, string, string];
const [SHEET, SHEET2, FALSE_SHEET, FALSE_SHEET2, BACK] = ["sheet", "sheet2", "false", "false2", "back"].map(key) as [string, string, string, string, string];
const PERSON = key("person");
/** Everything whoever holds the lost computer can sign with. */
const THEIRS = [LOST, FRIEND, FRIEND2, FRIEND3];
const SIGNATURE = "A".repeat(86);

interface Change { removed?: string[]; recovery?: string; recoveredAt?: number; second?: string; expiresAt?: number }
function made(signer: string, version: number, devices: string[], { removed = [], recovery, recoveredAt, second, expiresAt = version + 400 * DAY }: Change = {}): SignedDeviceList {
  const list: DeviceList = { person: PERSON, version, signer, devices: devices.map((id) => ({ id, expiresAt })), removed: removed.filter((id) => !devices.includes(id)) };
  if (recovery) list.recovery = recovery;
  if (recoveredAt !== undefined) list.recoveredAt = recoveredAt;
  return { list, personSignature: SIGNATURE, signerSignature: SIGNATURE, ...(second ? { second: { device: second, signature: SIGNATURE } } : {}) };
}
const bySheet = (sheet: string, version: number, devices: string[]) => made(sheet, version, devices, { recovery: sheet, recoveredAt: version });

const rulesOf = fc.record({ deviceLifeMs: fc.constantFrom(7 * DAY, 30 * DAY), renewalNeedsSecondDevice: fc.boolean() });
const some = (from: string[], minLength = 0) => fc.uniqueArray(fc.constantFrom(...from), { minLength, maxLength: from.length });

/** One contact, and the reader's clock. */
class Contact {
  known: KnownDevices | undefined;
  clock = NOW;
  readonly rules: DeviceRules;
  constructor(rules: DeviceRules, first: SignedDeviceList) {
    this.rules = rules;
    this.give(first);
  }
  give(signed: SignedDeviceList): Applied {
    const applied = applyList(this.known, signed, this.clock, this.rules);
    this.known = applied.known;
    return applied;
  }
  /** The same contact, to try something without a trace. */
  fork(): Contact {
    const copy = Object.assign(Object.create(Contact.prototype) as Contact, this);
    copy.known = structuredClone(this.known);
    return copy;
  }
  ok(ids: readonly string[]): string[] {
    return ids.filter((id) => deviceVerdict(this.known!, id, this.clock, this.rules) === "ok");
  }
}

/** What someone who holds the person key and a few devices may publish: any
 * content, any date, one signature or two, a sheet of their own. */
const hostile = (signers: string[], sheets: string[] = [FALSE_SHEET, FALSE_SHEET2], pairs = signers) => {
  const all = [MAC, PHONE, TABLET, LOST2, ...THEIRS];
  return fc.record({
    wait: fc.constantFrom(0, 0, 1, DAY, 5 * DAY, 13 * DAY, 31 * DAY),
    signer: fc.constantFrom(...signers),
    second: fc.option(fc.constantFrom(...pairs), { nil: undefined, freq: 3 }),
    listed: some(all),
    removed: some(all),
    recovery: fc.option(fc.constantFrom(SHEET, MAC, ...sheets), { nil: undefined }),
    off: fc.constantFrom(-20 * DAY, -1, 0, 1, 2, CLOCK_SKEW_MS, CLOCK_SKEW_MS + 1, 900 * DAY),
    sheet: sheets.length ? fc.option(fc.constantFrom(...sheets), { nil: undefined, freq: 3 }) : fc.constant(undefined),
  });
};
type Step = { wait: number; signer: string; second: string | undefined; listed: string[]; removed: string[]; recovery: string | undefined; off: number; sheet: string | undefined };
function publish({ signer, second, listed, removed, recovery, off, sheet }: Step, now: number): SignedDeviceList {
  if (sheet) return bySheet(sheet, now + off, listed.length ? listed : [signer]);
  // a device may sign twice, or a sheet be named after a device: neither counts
  const devices = [...new Set([signer, ...(second ? [second] : []), ...listed])];
  return made(signer, now + off, devices, { removed, ...(recovery ? { recovery } : {}), ...(second ? { second } : {}) });
}
const steps = (signers: string[], sheets?: string[], pairs?: string[]) => fc.array(hostile(signers, sheets, pairs), { minLength: 1, maxLength: 12 });

const first = (devices: string[], change: Change = { recovery: SHEET }) => made(MAC, NOW, devices, change);
const run = (numRuns: number, seed: number) => ({ numRuns, seed });

describe("1. removals add up", () => {
  it("a device removed by one in force never comes back by one device's word", () => {
    const owned = [MAC, PHONE, LOST];
    fc.assert(fc.property(rulesOf, steps([...owned, FRIEND, FRIEND2], [], [TABLET]), (rules, list) => {
      const contact = new Contact(rules, first(owned));
      const out = new Set<string>();
      for (const step of list) {
        contact.clock += step.wait;
        const signed = publish(step, contact.clock);
        // its author had access a moment ago: the removal counts, taken or not
        if (contact.ok([signed.list.signer]).length && signed.list.version <= contact.clock + CLOCK_SKEW_MS) for (const id of signed.list.removed) out.add(id);
        contact.give(signed);
        expect(contact.ok([...out])).toEqual([]);
      }
    }), run(4000, 10243));
  });

  it("the person's lists reach the same state in any order, twice, among the lost computer's renewals", () => {
    const order = fc.record({ cut: fc.integer({ min: 0, max: 5 }), by: fc.array(fc.constantFrom(MAC, PHONE), { minLength: 6, maxLength: 6 }), adds: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }), deliveries: fc.array(fc.integer({ min: 0, max: 11 }), { maxLength: 24 }), lead: fc.constantFrom(0, 1, 100, CLOCK_SKEW_MS) });
    fc.assert(fc.property(rulesOf, order, (rules, { cut, by, adds, deliveries, lead }) => {
      const devices = [MAC, PHONE, LOST];
      const removed: string[] = [];
      // six lists of the person, each made over the one before; one removes the lost computer
      const own = by.map((signer, at) => {
        if (at === cut) removed.push(...devices.splice(devices.indexOf(LOST), 1));
        else if (adds[at]) devices.push(key(`added${at}`));
        return made(signer, NOW + 1 + at, [...devices], { removed: [...removed], recovery: SHEET });
      });
      const renewals = own.map((_, at) => made(LOST, NOW + 1 + at + lead, [MAC, PHONE, LOST], { recovery: SHEET }));
      const contact = new Contact(rules, first([MAC, PHONE, LOST]));
      contact.clock += 10;
      // whatever arrived, in whatever order; every list of the person arrives once
      for (const at of [...deliveries, 0, 1, 2, 3, 4, 5]) contact.give([...own, ...renewals][at]!);
      // a removal that came late put its own, older list in force: the person's
      // side sees it in the answer and sends the current one again
      contact.give(own[5]!);
      expect(listId(contact.known!.signed.list)).toBe(listId(own[5]!.list));
      expect(contact.known!.removed).toEqual([LOST]);
      expect(contact.ok([LOST, ...devices]).sort()).toEqual([...devices].sort());
    }), run(3000, 10244));
  });
});

describe("2. the right to answer", () => {
  /** When the owner's devices were first left off a list, at the earliest. */
  const watch = () => {
    let since: number | undefined;
    const named = new Map<string, number>();
    return {
      see(signed: SignedDeviceList, now: number, whose: string[]) {
        const { list } = signed;
        if (whose.some((id) => !list.devices.some((device) => device.id === id))) since ??= now;
        if (list.recovery && !named.has(list.recovery)) named.set(list.recovery, now);
      },
      /** Within the window, and no false sheet had a whole window to settle. */
      open: (now: number, life: number) => (since === undefined || now < since + life) && ![FALSE_SHEET, FALSE_SHEET2].some((id) => now >= (named.get(id) ?? Infinity) + life),
    };
  };

  it("one computer ends the access of a lost one and of all it added, whatever they published before and after", () => {
    fc.assert(fc.property(rulesOf, steps(THEIRS), steps(THEIRS), (rules, before, after) => {
      const contact = new Contact(rules, first([MAC, LOST]));
      const seen = watch();
      for (const step of before) {
        contact.clock += step.wait;
        const signed = publish(step, contact.clock);
        contact.give(signed);
        seen.see(signed, contact.clock, [MAC]);
        if (!seen.open(contact.clock, rules.deviceLifeMs)) return;
        const answered = contact.fork();
        // the list the person's computer makes: it knows nothing of what was published
        answered.give(made(MAC, contact.clock, [MAC], { removed: THEIRS, recovery: SHEET }));
        expect(answered.ok(THEIRS)).toEqual([]);
        for (const next of after) {
          answered.clock += next.wait;
          answered.give(publish(next, answered.clock));
          expect(answered.ok(THEIRS)).toEqual([]);
        }
      }
    }), run(4000, 10245));
  });

  it("two computers end the access of two lost ones", () => {
    const lost = [LOST, LOST2, FRIEND, FRIEND2];
    fc.assert(fc.property(rulesOf, steps(lost), steps(lost), (rules, before, after) => {
      const contact = new Contact(rules, first([MAC, PHONE, LOST, LOST2]));
      const seen = watch();
      for (const step of before) {
        contact.clock += step.wait;
        const signed = publish(step, contact.clock);
        contact.give(signed);
        seen.see(signed, contact.clock, [MAC, PHONE]);
        if (!seen.open(contact.clock, rules.deviceLifeMs)) return;
        const answered = contact.fork();
        answered.give(made(MAC, contact.clock, [MAC, PHONE], { removed: lost, recovery: SHEET, second: PHONE }));
        expect(answered.ok(lost)).toEqual([]);
        for (const next of after) {
          answered.clock += next.wait;
          answered.give(publish(next, answered.clock));
          expect(answered.ok(lost)).toEqual([]);
        }
      }
    }), run(4000, 10246));
  });
});

describe("3. the window does not slide", () => {
  const own = fc.array(fc.record({ wait: fc.integer({ min: 0, max: 9 * DAY }), add: fc.boolean(), two: fc.boolean(), recovery: fc.constantFrom(SHEET, SHEET2) }), { maxLength: 12 });
  it("a removed computer has one window from the first removal, whatever the person changes meanwhile", () => {
    fc.assert(fc.property(rulesOf.map((rules) => ({ ...rules, renewalNeedsSecondDevice: false })), own, steps([LOST, LOST2], []), fc.boolean(), (rules, changes, late, first2) => {
      const contact = new Contact(rules, first([MAC, PHONE, LOST, LOST2]));
      const devices = [MAC, PHONE];
      let paired = first2;
      const renew = (recovery: string) => contact.give(made(MAC, contact.clock, [...devices], { removed: [LOST, LOST2], recovery, ...(paired ? { second: PHONE } : {}) }));
      renew(SHEET);
      const end = contact.clock + rules.deviceLifeMs;
      changes.forEach(({ wait, add, two, recovery }, at) => {
        contact.clock += wait;
        if (add) devices.push(key(`added${at}`));
        // confirmed by two at some point: still the same window
        paired ||= two;
        renew(recovery);
        const both = contact.fork().give(made(LOST, contact.clock, [LOST, LOST2], { removed: [MAC, PHONE], second: LOST2 }));
        expect(both.reason === "removed").toBe(contact.clock >= end);
        // the same answer: open before the end when one device removed it, never after
        const answer = contact.fork();
        const { reason } = answer.give(made(LOST, contact.clock, [LOST], { removed: [MAC] }));
        expect(reason).toBe(!paired && contact.clock < end ? "disputed" : "removed");
      });
      contact.clock = Math.max(contact.clock, end);
      renew(SHEET);
      for (const step of late) {
        const signed = publish(step, contact.clock);
        const { known } = contact;
        contact.give(signed);
        expect(contact.known).toEqual(known);
      }
    }), run(3000, 10247));
  });
});

describe("4. the recovery sheet", () => {
  const probe = (contact: Contact, theirs: string[], after: Step[]) => {
    const back = contact.fork();
    expect(back.give(bySheet(SHEET, back.clock, [BACK])).reason).toBeUndefined();
    expect(back.ok([BACK, MAC, PHONE, ...theirs])).toEqual([BACK]);
    for (const next of after) {
      const signed = publish(next, back.clock);
      const refused = back.give(signed);
      expect(refused.reason).toBeDefined();
      expect(back.ok([BACK, MAC, PHONE, ...theirs])).toEqual([BACK]);
    }
  };

  it("takes over at any time from one lost computer and all it added, by twos or with sheets of its own", () => {
    fc.assert(fc.property(rulesOf, steps(THEIRS), steps(THEIRS), (rules, before, after) => {
      const contact = new Contact(rules, first([MAC, LOST]));
      for (const step of before) {
        contact.clock += step.wait;
        contact.give(publish(step, contact.clock));
        probe(contact, THEIRS, after);
      }
    }), run(4000, 10248));
  });

  it("takes over from two lost computers for one window after they first named another", () => {
    const lost = [LOST, LOST2, FRIEND, FRIEND2];
    fc.assert(fc.property(rulesOf, steps(lost), steps(lost), (rules, before, after) => {
      const contact = new Contact(rules, first([MAC, PHONE, LOST, LOST2]));
      let replaced = Infinity;
      for (const step of before) {
        contact.clock += step.wait;
        const signed = publish(step, contact.clock);
        contact.give(signed);
        if (signed.second && signed.list.recovery !== SHEET) replaced = Math.min(replaced, contact.clock);
        if (contact.clock >= replaced + rules.deviceLifeMs) return;
        probe(contact, lost, after);
      }
    }), run(4000, 10249));
  });

  it("outlasts two lost computers once the person answered them in time, whatever they named", () => {
    const lost = [LOST, LOST2, FRIEND, FRIEND2];
    fc.assert(fc.property(rulesOf, steps(lost), steps(lost), fc.boolean(), (rules, before, after, two) => {
      const contact = new Contact(rules, first([MAC, PHONE, LOST, LOST2]));
      for (const step of before) {
        contact.give(publish({ ...step, sheet: undefined }, contact.clock));
        contact.clock += 1;
      }
      const { disputed } = contact.known!;
      const had = contact.ok([MAC]).length;
      contact.give(made(MAC, contact.clock, [MAC, PHONE], { removed: lost, recovery: SHEET, ...(two ? { second: PHONE } : {}) }));
      if (!two && !disputed && !had && contact.known!.disputed === undefined) return; // two put it out, one answered
      probe(contact, lost, after);
      contact.clock += 400 * DAY;
      probe(contact, lost, after);
    }), run(3000, 10255));
  });

  it("is replaced by two devices as old as it after a window, never by one or by younger ones", () => {
    fc.assert(fc.property(rulesOf, fc.constantFrom("one", "two", "younger"), fc.integer({ min: 0, max: 40 * DAY }), (rules, who, wait) => {
      const contact = new Contact(rules, first([MAC, PHONE]));
      const everyone = [MAC, PHONE, TABLET];
      if (who === "younger") contact.give(made(MAC, NOW + 1, everyone, { recovery: SHEET, second: PHONE }));
      const second = { one: undefined, two: PHONE, younger: TABLET }[who];
      contact.give(made(MAC, NOW + 2, who === "younger" ? everyone : [MAC, PHONE], { recovery: SHEET2, ...(second ? { second } : {}) }));
      contact.clock += wait;
      const reason = contact.fork().give(bySheet(SHEET, contact.clock + 3, [BACK])).reason;
      expect(reason).toBe(who === "two" && wait >= rules.deviceLifeMs ? "unknown_signer" : undefined);
      // the other one works beside it, at once
      expect(contact.fork().give(bySheet(SHEET2, contact.clock + 3, [BACK])).reason).toBeUndefined();
    }), run(1000, 10250));
  });
});

describe("5, 6, 7. dates, disputes, ceilings", () => {
  const everyone = [MAC, PHONE, LOST, FRIEND, FRIEND2];
  const anything = steps(everyone, [SHEET, FALSE_SHEET]);

  it("no list gives more than a window from its date, nor counts before it", () => {
    fc.assert(fc.property(rulesOf, anything, fc.integer({ min: 0, max: 40 * DAY }), (rules, list, wait) => {
      const contact = new Contact(rules, first([MAC, PHONE, LOST]));
      const given = [contact.known!.signed.list];
      for (const step of list) {
        contact.clock += step.wait;
        const signed = publish(step, contact.clock);
        contact.give(signed);
        given.push(signed.list);
        const later = contact.fork();
        for (const at of [contact.clock, contact.clock + wait]) {
          later.clock = at;
          for (const id of later.ok(everyone)) {
            expect(given.some(({ version, devices }) => version <= at + CLOCK_SKEW_MS && at < version + rules.deviceLifeMs && devices.some((device) => device.id === id))).toBe(true);
          }
        }
      }
    }), run(4000, 10251));
  });

  it("a dispute accepts nobody and time does not end it; the same list twice changes nothing; the state reads back", () => {
    fc.assert(fc.property(rulesOf, anything, (rules, list) => {
      const contact = new Contact(rules, first([MAC, PHONE, LOST]));
      for (const step of list) {
        contact.clock += step.wait;
        const signed = publish(step, contact.clock);
        const { reason } = contact.give(signed);
        const { known } = contact;
        expect(knownDevicesSchema.parse(JSON.parse(JSON.stringify(known)))).toEqual(JSON.parse(JSON.stringify(known)));
        if (reason === "disputed") {
          const later = contact.fork();
          later.clock += 400 * DAY;
          expect([...contact.ok(everyone), ...later.ok(everyone)]).toEqual([]);
        }
        const again = contact.give(signed);
        expect(contact.known).toBe(known);
        if (reason === undefined) expect(again.reason).toBeUndefined();
      }
    }), run(4000, 10252));
  });

  it("keeps a bounded state, and the person's devices, whatever the number of keys published", () => {
    const rules = { deviceLifeMs: 30 * DAY, renewalNeedsSecondDevice: false };
    const contact = new Contact(rules, first([MAC, PHONE, LOST]));
    for (let round = 0; round < 40; round++) {
      const named = Array.from({ length: 190 }, (_, at) => key(`k${round}x${at}x`));
      const junk = Array.from({ length: 900 }, (_, at) => key(`j${round}x${at}x`));
      contact.clock += 1;
      contact.give(made(LOST, contact.clock, [LOST, ...named], { removed: [MAC, PHONE, ...junk], recovery: key(`s${round}x`) }));
      contact.give(made(LOST, contact.clock, [LOST], { removed: named }));
      const known = contact.known!;
      expect([known.devices.length <= KEPT.devices, known.removed.length <= KEPT.removed, known.sheets.length <= KEPT.sheets]).toEqual([true, true, true]);
    }
    expect(contact.fork().give(bySheet(SHEET, contact.clock, [BACK])).reason).toBeUndefined();
    contact.give(made(MAC, contact.clock, [MAC], { removed: [LOST] }));
    expect(contact.ok([LOST])).toEqual([]);
  });
});

describe("8. renewalNeedsSecondDevice", () => {
  const nine = fc.array(hostile(THEIRS), { minLength: 1, maxLength: 12 });
  it("on: one lost computer, with all it adds, stops one window after two devices last signed", () => {
    fc.assert(fc.property(nine, (list) => {
      const contact = new Contact({ deviceLifeMs: 30 * DAY, renewalNeedsSecondDevice: true }, first([MAC, LOST]));
      for (const step of list) {
        contact.clock += step.wait;
        contact.give(publish(step, contact.clock));
        if (contact.clock >= NOW + 30 * DAY) expect(contact.ok(THEIRS)).toEqual([]);
      }
    }), run(4000, 10253));
  });

  it("off: the person's own changes are all taken, by any of their devices, and nothing is ever disputed", () => {
    const change = fc.record({ wait: fc.integer({ min: 1, max: 14 * DAY }), by: fc.nat(), what: fc.constantFrom("add", "remove", "renew", "sheet", "two"), which: fc.nat() });
    fc.assert(fc.property(fc.array(change, { minLength: 1, maxLength: 20 }), (list) => {
      const contact = new Contact({ deviceLifeMs: 30 * DAY, renewalNeedsSecondDevice: false }, first([MAC, PHONE]));
      let devices = [MAC, PHONE];
      const removed: string[] = [];
      let recovery = SHEET;
      list.forEach(({ wait, by, what, which }, at) => {
        contact.clock += wait;
        const signer = devices[by % devices.length]!;
        const others = devices.filter((id) => id !== signer);
        const other = others[which % (others.length || 1)];
        if (what === "add") devices = [...devices, key(`added${at}`)];
        if (what === "remove" && other) { devices = devices.filter((id) => id !== other); removed.push(other); }
        if (what === "sheet") recovery = key(`printed${at}`);
        expect(contact.give(made(signer, contact.clock, devices, { removed: [...removed], recovery, ...(what === "two" && other ? { second: other } : {}) })).reason).toBeUndefined();
        expect(contact.ok([...devices, ...removed])).toEqual(devices);
      });
    }), run(3000, 10254));
  });
});
