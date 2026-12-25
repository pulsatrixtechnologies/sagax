// The model of docs/code/contact-devices.md again, with two things
// device-rules.property.test.ts leaves out: any list ever delivered may come
// back at any moment, and the person only names the devices they know. Fixed
// seeds. A red run prints every list that was given and what became of it.
import fc from "fast-check";
import { describe, it, vi } from "vitest";

import { ANSWER_WINDOW_MS, type SignedDeviceList } from "../../shared/contacts.ts";
import { knownDevicesSchema } from "./device-list.ts";
import { bySheet, Contact, DAY, key, made, NOW, type Change } from "./device-rules.fixture.ts";
import { CLOCK_SKEW_MS, settle, sheetsStanding, type Applied } from "./device-rules.ts";

// Thousands of draws each: on a busy machine one of them outlasts the usual time.
vi.setConfig({ testTimeout: 180_000 });

const [MAC, PHONE, TABLET, LOST, LOST2, F1, F2, F3] = ["mac", "phone", "tablet", "lost", "lost2", "fa", "fb", "fc"].map(key) as [string, string, string, string, string, string, string, string];
const [SHEET, FALSE, FALSE2, BACK, BACK2] = ["sheet", "false", "false2", "back", "back2"].map(key) as [string, string, string, string, string];
/** The lost computer, and devices only whoever holds it knows of. */
const THEIRS = [LOST, F1, F2, F3];
const MONTH = { deviceLifeMs: 30 * DAY, renewalNeedsSecondDevice: false };
const rulesOf = fc.record({ deviceLifeMs: fc.constantFrom(7 * DAY, 30 * DAY), renewalNeedsSecondDevice: fc.boolean() });
const some = (from: string[]) => fc.uniqueArray(fc.constantFrom(...from), { maxLength: from.length });
const run = (seed: number, numRuns = 6000) => ({ seed, numRuns });

const short = (id: string) => id.replace(/A+$/, "");
const story = ({ given }: Contact) => given.map(({ list, second }) => `${short(list.signer)}${second ? `+${short(second.device)}` : ""} day ${((list.version - NOW) / DAY).toFixed(3)} [${list.devices.map(({ id }) => short(id)).join()}] -[${list.removed.map(short).join()}] ${list.recovery ? short(list.recovery) : ""}`).join("\n");
/** An assertion that costs nothing while it holds. */
function must(contact: Contact, holds: boolean, what: string): void {
  if (!holds) throw new Error(`${what}\n${story(contact)}`);
}

interface Step { wait: number; signer: string; second?: string; listed: string[]; removed: string[]; recovery?: string; off: number; sheet?: string; again?: number }
const steps = (signers: string[], sheets: string[] = [FALSE, FALSE2], maxLength = 10) => fc.array(fc.record({
  wait: fc.constantFrom(0, 0, 1, 1, DAY, 5 * DAY, 13 * DAY),
  signer: fc.constantFrom(...signers),
  second: fc.option(fc.constantFrom(...signers), { nil: undefined, freq: 3 }),
  listed: some([MAC, PHONE, ...signers]),
  removed: some([MAC, PHONE, TABLET, ...signers]),
  recovery: fc.option(fc.constantFrom(SHEET, ...sheets), { nil: undefined }),
  off: fc.constantFrom(-1, 0, 1, CLOCK_SKEW_MS),
  sheet: sheets.length ? fc.option(fc.constantFrom(...sheets), { nil: undefined, freq: 5 }) : fc.constant(undefined),
  again: fc.option(fc.nat(40), { nil: undefined, freq: 2 }),
}) as fc.Arbitrary<Step>, { maxLength });
function listOf(contact: Contact, { signer, second, listed, removed, recovery, off, sheet, again }: Step): SignedDeviceList {
  if (again !== undefined) return contact.given[again % contact.given.length]!;
  if (sheet) return bySheet(sheet, contact.clock + off, listed.length ? listed : [signer]);
  const change: Change = { removed, ...(recovery ? { recovery } : {}), ...(second ? { second } : {}) };
  return made(signer, contact.clock + off, [...new Set([signer, ...(second ? [second] : []), ...listed])], change);
}
function step(contact: Contact, next: Step): Applied {
  contact.clock += next.wait;
  return contact.give(listOf(contact, next));
}

describe("honest devices only, whatever is late or comes twice", () => {
  const changes = fc.array(fc.record({ by: fc.nat(9), what: fc.constantFrom("add", "remove", "renew"), which: fc.nat(9), wait: fc.constantFrom(1, DAY, 6 * DAY) }), { minLength: 1, maxLength: 7 });
  const deliveries = fc.array(fc.record({ at: fc.nat(20), wait: fc.constantFrom(0, 1, 3 * DAY) }), { maxLength: 12 });
  const anyOrder = (inOrder: boolean) => fc.property(changes, deliveries, (list, late) => {
    let devices = [MAC, PHONE, TABLET];
    const removed: string[] = [];
    let at = NOW;
    const lists = list.map(({ by, what, which, wait }, index) => {
      at += wait;
      const signer = devices[by % devices.length]!;
      const others = devices.filter((id) => id !== signer);
      const other = others[which % (others.length || 1)];
      if (what === "add") devices = [...devices, key(`n${index}`)];
      if (what === "remove" && other) {
        devices = devices.filter((id) => id !== other);
        removed.push(other);
      }
      return made(signer, at, [...devices], { removed: [...removed] });
    });
    const contact = new Contact(MONTH, made(MAC, NOW, [MAC, PHONE, TABLET]));
    contact.clock = at + 1;
    for (const { at: index, wait } of [...(inOrder ? lists.map((_, index) => ({ at: index, wait: 0 })) : []), ...late]) {
      contact.clock += wait;
      must(contact, contact.give(lists[index % lists.length]!).reason !== "disputed", "every device is honest and nobody is accepted");
    }
    const last = lists.at(-1)!;
    contact.give(last);
    if (contact.give(last).reason === "unknown_signer") return; // one in between never arrived: it is asked for
    if (inOrder && contact.clock < last.list.version + 30 * DAY) must(contact, contact.ok(devices).length === devices.length, "a device of the person is refused after the current list");
    must(contact, contact.ok(removed).length === 0, "a removed device is accepted");
  });
  it("each list once in order, then copies: nothing is disputed, the current devices are accepted", () => { fc.assert(anyOrder(true), run(1)); });
  it("any order, late, twice, some never: nothing is disputed", () => { fc.assert(anyOrder(false), run(2)); });

  it("computers that do not hear each other, a removed one that was never told included: a dispute takes two that left each other out", () => {
    const own = fc.record({ by: fc.nat(4), what: fc.constantFrom("add", "remove", "renew", "hear"), which: fc.nat(9), wait: fc.constantFrom(1, DAY, 4 * DAY), late: fc.nat(6) });
    fc.assert(fc.property(fc.array(own, { minLength: 2, maxLength: 14 }), (list) => {
      const start = [MAC, PHONE, TABLET, LOST];
      const views = new Map(start.map((id) => [id, { devices: [...start], removed: [] as string[] }]));
      const contact = new Contact(MONTH, made(MAC, NOW, start));
      const waiting: { due: number; signed: SignedDeviceList }[] = [];
      const deliver = (upTo: number) => {
        for (const entry of waiting.filter(({ due }) => due <= upTo)) {
          waiting.splice(waiting.indexOf(entry), 1);
          if (contact.give(entry.signed).reason !== "disputed") continue;
          const without = (one: SignedDeviceList, id: string) => one.list.removed.length > 0 && !one.list.devices.some((device) => device.id === id);
          must(contact, contact.given.some((one) => contact.given.some((two) => without(one, two.list.signer) && without(two, one.list.signer))), "a dispute between devices that never removed each other");
          return;
        }
      };
      list.forEach(({ by, what, which, wait, late }, index) => {
        contact.clock += wait;
        const signer = start[by % start.length]!;
        const mine = views.get(signer)!;
        const others = mine.devices.filter((id) => id !== signer);
        const other = others[which % (others.length || 1)];
        if (what === "add") mine.devices.push(key(`n${index}`));
        if (what === "remove" && other) {
          mine.devices.splice(mine.devices.indexOf(other), 1);
          mine.removed.push(other);
        }
        if (what === "hear") {
          const said = views.get(start[which % start.length]!)!;
          if (!said.removed.includes(signer)) {
            mine.removed = [...new Set([...mine.removed, ...said.removed])];
            mine.devices = [...new Set([...mine.devices, ...said.devices])].filter((id) => !mine.removed.includes(id));
          }
        }
        waiting.push({ due: index + late, signed: made(signer, contact.clock, [...mine.devices], { removed: [...mine.removed] }) });
        if (!contact.known!.disputed) deliver(index);
      });
      if (!contact.known!.disputed) deliver(Infinity);
    }), run(11));
  });
});

describe("the person names only what they know", () => {
  const answered = (told: boolean) => fc.property(steps(THEIRS), (list) => {
    const contact = new Contact(MONTH, made(MAC, NOW, [MAC, LOST]));
    for (const next of list) {
      step(contact, next);
      if (contact.clock > NOW + 25 * DAY) return;
    }
    const removed = [LOST];
    for (let round = 0; round < 6; round++) {
      contact.clock += 1;
      const { sides } = contact.give(made(MAC, contact.clock + (round ? CLOCK_SKEW_MS : 0), [MAC], { removed: [...removed] }));
      if (told) removed.push(...(sides ?? []).filter((id) => id !== MAC && !removed.includes(id)));
      // the lost computer alone, by name: all it brought in stops with it, the first time
      must(contact, contact.ok(THEIRS).length === 0, "the person removed the lost computer, and one it brought in is still accepted");
    }
  });
  it("the lost computer alone: every device it brought in stops too", () => { fc.assert(answered(false), run(4)); });
  it("then every device the answers name", () => { fc.assert(answered(true), run(5)); });

  it("after any time, a device nobody told them of stops once they name what the answers name", () => {
    fc.assert(fc.property(steps(THEIRS, []), fc.integer({ min: 0, max: 200 }), (list, days) => {
      const contact = new Contact(MONTH, made(MAC, NOW, [MAC, LOST]));
      // whoever holds the lost computer never touches the other one, and is left alone
      for (const next of list) step(contact, { ...next, listed: [MAC, ...next.listed], removed: next.removed.filter((id) => id !== MAC) });
      for (let day = 0; day < days; day += 3) {
        contact.clock += 3 * DAY;
        for (const id of contact.ok(THEIRS)) contact.give(made(id, contact.clock, [...new Set([id, MAC, ...contact.known!.signed.list.devices.map((device) => device.id)])]));
      }
      const removed = [LOST];
      for (let round = 0; round < 4; round++) {
        contact.clock += 1;
        const { sides } = contact.give(made(MAC, contact.clock + CLOCK_SKEW_MS, [MAC], { removed: [...removed] }));
        removed.push(...(sides ?? []).filter((id) => id !== MAC && !removed.includes(id)));
      }
      must(contact, contact.ok(THEIRS).length === 0, "the person named all they were told, and one is still accepted");
    }), run(12, 3000));
  });

  it("their list is in force: any other sheet that works was named in that answer", () => {
    fc.assert(fc.property(steps(THEIRS), (list) => {
      const contact = new Contact(MONTH, made(MAC, NOW, [MAC, LOST]));
      for (const next of list) step(contact, next);
      contact.clock += 1;
      if (contact.give(made(MAC, contact.clock, [MAC], { removed: THEIRS })).reason) return;
      const named = sheetsStanding(contact.known!).map(({ id }) => id);
      contact.clock += 40 * DAY;
      contact.give(made(MAC, contact.clock, [MAC], { removed: THEIRS }));
      for (const sheet of [FALSE, FALSE2]) {
        const taken = contact.fork();
        taken.give(bySheet(sheet, taken.clock + 1, [F1]));
        must(taken, taken.ok(THEIRS).length === 0 || named.includes(sheet), "another sheet took over and the answer had not said so");
      }
    }), run(10));
  });
});

describe("everything delivered may come back", () => {
  it("time in steps or at once gives the same state", () => {
    fc.assert(fc.property(rulesOf, steps([MAC, PHONE, LOST, F1], [SHEET, FALSE], 8), fc.array(fc.integer({ min: 0, max: 20 * DAY }), { maxLength: 5 }), (rules, list, waits) => {
      const contact = new Contact(rules, made(MAC, NOW, [MAC, PHONE, LOST], { recovery: SHEET }));
      for (const next of list) {
        step(contact, next);
        let known = contact.known!;
        let at = contact.clock;
        for (const wait of waits) known = settle(known, (at += wait), rules);
        must(contact, JSON.stringify(knownDevicesSchema.parse(known)) === JSON.stringify(knownDevicesSchema.parse(settle(contact.known!, at, rules))), "the steps matter");
      }
    }), run(3, 4000));
  });

  it("a sheet used twice stands against all of it, and against the first computer it set", () => {
    fc.assert(fc.property(rulesOf, steps(THEIRS), steps([...THEIRS, MAC, BACK]), steps([...THEIRS, MAC, BACK]), (rules, before, between, after) => {
      const contact = new Contact(rules, made(MAC, NOW, [MAC, LOST], { recovery: SHEET }));
      const everyone = [BACK, BACK2, MAC, ...THEIRS];
      for (const next of before) step(contact, next);
      contact.clock += 1;
      contact.give(bySheet(SHEET, contact.clock, [BACK]));
      must(contact, contact.ok(everyone).join() === BACK, "the first use");
      for (const next of between) step(contact, next);
      contact.clock += 1;
      contact.give(bySheet(SHEET, contact.clock, [BACK2]));
      must(contact, contact.ok(everyone).join() === BACK2, "the second use");
      for (const next of after) {
        step(contact, next);
        must(contact, contact.ok([BACK, MAC, ...THEIRS]).length === 0 && !contact.known!.disputed, "after the second use");
      }
    }), run(6, 4000));
  });

  it("the delay changed at every moment: no removed device returns, the state reads back", () => {
    fc.assert(fc.property(steps([MAC, PHONE, LOST, F1], []), fc.array(fc.constantFrom(7, 30, 90, 365), { minLength: 12, maxLength: 12 }), (list, lives) => {
      const contact = new Contact(MONTH, made(MAC, NOW, [MAC, PHONE, LOST]));
      const out = new Set<string>();
      list.forEach((next, at) => {
        contact.rules = { ...contact.rules, deviceLifeMs: lives[at]! * DAY };
        contact.clock += next.wait;
        const signed = listOf(contact, { ...next, second: undefined });
        if (contact.ok([signed.list.signer]).length && signed.list.version <= contact.clock + CLOCK_SKEW_MS) for (const id of signed.list.removed) out.add(id);
        contact.give(signed);
        must(contact, contact.ok([...out]).length === 0, "a removed device is back");
        knownDevicesSchema.parse(JSON.parse(JSON.stringify(contact.known)));
      });
    }), run(7, 4000));
  });

  it("the delay changes neither what is disputed nor who may answer, only until when a list counts", () => {
    fc.assert(fc.property(steps([MAC, PHONE, LOST, F1], [SHEET, FALSE]), fc.array(fc.constantFrom(7, 30, 90, 365), { minLength: 12, maxLength: 12 }), (list, lives) => {
      const start = made(MAC, NOW, [MAC, PHONE, LOST], { recovery: SHEET });
      const [still, moving] = [new Contact(MONTH, start), new Contact(MONTH, start)];
      list.forEach((next, at) => {
        moving.rules = { ...moving.rules, deviceLifeMs: lives[at]! * DAY };
        const [one, two] = [step(still, next), step(moving, next)];
        must(moving, one.reason === two.reason && JSON.stringify(still.known) === JSON.stringify(moving.known), "the delay changed more than a date");
      });
    }), run(13, 4000));
  });

  it("a second device required, three devices: the lost one stops a delay after two last signed", () => {
    fc.assert(fc.property(steps(THEIRS, [FALSE], 12), fc.integer({ min: 0, max: 10 * DAY }), (list, wait) => {
      const contact = new Contact({ deviceLifeMs: 30 * DAY, renewalNeedsSecondDevice: true }, made(MAC, NOW, [MAC, PHONE, LOST], { recovery: SHEET }));
      contact.clock += wait;
      contact.give(made(MAC, contact.clock, [MAC, PHONE, LOST], { recovery: SHEET, second: LOST }));
      const end = contact.clock + 30 * DAY;
      for (const next of list) {
        step(contact, next);
        if (contact.clock >= end) must(contact, contact.ok(THEIRS).length === 0, "still accepted");
      }
    }), run(8));
  });

  it("two computers against two lost ones, with lists one of each signed before", () => {
    const lost = [LOST, LOST2, F1, F2];
    fc.assert(fc.property(rulesOf, steps(lost), steps(lost), (rules, before, after) => {
      const everyone = [MAC, PHONE, LOST, LOST2];
      const contact = new Contact(rules, made(MAC, NOW, everyone, { recovery: SHEET }));
      contact.given.push(made(MAC, NOW + 1, everyone, { recovery: SHEET, second: LOST }), made(LOST, NOW + 2, everyone, { recovery: SHEET, second: PHONE }));
      for (const next of before) {
        step(contact, next);
        if (contact.clock >= NOW + ANSWER_WINDOW_MS) return;
      }
      contact.clock += 1;
      contact.give(made(MAC, contact.clock, [MAC, PHONE], { removed: lost, recovery: SHEET, second: PHONE }));
      must(contact, contact.ok(lost).length === 0, "after the answer");
      for (const next of after) {
        step(contact, next);
        must(contact, contact.ok(lost).length === 0, "later");
      }
      contact.clock += 1;
      contact.give(bySheet(SHEET, contact.clock, [BACK]));
      must(contact, contact.ok([BACK, ...lost]).join() === BACK, "the sheet");
    }), run(9));
  });
});
