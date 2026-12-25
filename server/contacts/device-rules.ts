// The rules a contact follows to know which devices speak for a person
// (#10243). The model and its invariants: docs/code/contact-devices.md; change
// that page first. Pure: no disk, no network, no key, no signature. The caller
// (device-list.ts) has already checked the form and every signature.
//
// `order` is the order in which this contact came to know a device or a sheet,
// `since` the reader's own time of it. No date in a list decides anything but
// how long its devices are accepted.
import { createHash } from "node:crypto";

import { canonicalJson } from "../../shared/canonical-json.ts";
import { ANSWER_WINDOW_MS, type ContactDeviceRules, type DeviceList, type DeviceListRefusal, type DeviceOut, type DevicesStanding, type KnownDevice, type KnownDevices, type KnownSheet, type SheetStanding, type SignedDeviceList } from "../../shared/contacts.ts";

/** How far two honest clocks may be apart. */
export const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;
/** What a contact keeps of one person, at most (docs/code/contact-devices.md, Limits). */
export const KEPT = { removed: 5000, devices: 1000, sheets: 100, lines: 1000 } as const;

export type DeviceRules = Pick<ContactDeviceRules, "deviceLifeMs" | "renewalNeedsSecondDevice">;
export interface Applied {
  known?: KnownDevices;
  /** Absent: the list offered is the one in force. */
  reason?: DeviceListRefusal;
  /** With `removed` and `disputed`, the devices an answer has to name. With
   * `incomplete`, the ones the list leaves out. */
  sides?: string[];
}

const DOMAIN = "sagax contact device list v1\n";
export const bytesOf = (list: DeviceList) => Buffer.from(DOMAIN + canonicalJson(list), "utf8");
/** Names one list exactly: two lists with the same version differ here. */
export const listId = (list: DeviceList): string => createHash("sha256").update(bytesOf(list)).digest("base64url");

const ahead = (time: number, now: number) => time > now + CLOCK_SKEW_MS;
const idsOf = (list: DeviceList) => list.devices.map((device) => device.id);
const union = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];

/** The devices this one came in by, nearest first (KnownDevice.from), through
 * the ones this contact forgot (KnownDevices.lines). */
function lineOf(known: KnownDevices, device: string): string[] {
  const from = new Map([...(known.lines ?? []), ...known.devices].map((entry): [string, string | undefined] => [entry.id, entry.from]));
  const line = new Set<string>();
  for (let at = from.get(device); at !== undefined && at !== device && !line.has(at); at = from.get(at)) line.add(at);
  return [...line];
}

/** `known` with these devices only. What a forgotten one came in by stays
 * (KnownDevices.lines): a line does not stop at it. */
function forget(known: KnownDevices, devices: KnownDevice[]): KnownDevices {
  const stay = new Set(devices.map((device) => device.id));
  const gone = known.devices.flatMap(({ id, from }) => (stay.has(id) || from === undefined ? [] : [{ id, from }]));
  return gone.length ? { ...known, devices, lines: [...(known.lines ?? []), ...gone] } : { ...known, devices };
}

/** Only what a device still known came in through, or was put out by (it may
 * answer by the one that came before), and KEPT.lines of it. Past that the
 * names forgotten last go, and what came in by one of them then came in by the
 * one before it: a line keeps its first device. */
function linesKept(known: KnownDevices): KnownDevices {
  const { lines: all = [], ...rest } = known;
  const here = new Set(known.devices.map((device) => device.id));
  const from = new Map(all.filter((line) => !here.has(line.id) && line.id !== line.from).map((line) => [line.id, line.from]));
  const used = new Set<string>();
  for (const device of known.devices) {
    for (const first of [device.from, ...(device.out?.by ?? [])]) for (let at = first; at !== undefined && from.has(at) && !used.has(at); at = from.get(at)) used.add(at);
  }
  let lines = [...from].filter(([id]) => used.has(id)).map(([id, by]) => ({ id, from: by }));
  let { devices } = known;
  const cut = new Map(lines.splice(KEPT.lines).map((line) => [line.id, line.from]));
  if (cut.size) {
    const before = (id: string): string => {
      const seen = new Set<string>();
      let at = id;
      for (; cut.has(at) && !seen.has(at); at = cut.get(at)!) seen.add(at);
      return at;
    };
    lines = lines.map((line) => ({ id: line.id, from: before(line.from) })).filter((line) => line.id !== line.from);
    devices = devices.map((device) => (device.from !== undefined && cut.has(device.from) ? { ...device, from: before(device.from) } : device));
  }
  return { ...rest, devices, ...(lines.length ? { lines } : {}) };
}

/** Whether this list removes a device: by its name, or by the name of one it
 * came in by when the list has neither it nor any in between. The author of
 * such a list may never have heard of it. */
function strikes(known: KnownDevices, list: DeviceList, device: string): boolean {
  if (list.removed.includes(device)) return true;
  const listed = idsOf(list);
  if (listed.includes(device)) return false;
  const near = lineOf(known, device).find((id) => listed.includes(id) || list.removed.includes(id));
  return near !== undefined && list.removed.includes(near);
}

/** A list has one of two forms: a device's, which lists its author, or a
 * recovery sheet's, which names itself as the sheet and dates its own use. */
export const madeBySheet = (list: DeviceList) => list.recovery === list.signer && list.recoveredAt === list.version && !idsOf(list).includes(list.signer);

/** A person with several settled devices needs two of them, when the rule says so. */
const needsSecond = (known: KnownDevices, rules: DeviceRules) => rules.renewalNeedsSecondDevice && known.devices.filter((device) => !device.fresh).length > 1;

const nextOrder = (known: KnownDevices) => 1 + Math.max(0, ...known.devices.map((device) => device.order), ...known.sheets.map((sheet) => sheet.order));

/** The first list a contact sees vouches for itself; a settled sheet starts
 * over in the same way, and only the sheets known before it stay. */
function start(signed: SignedDeviceList, now: number, before?: { known: KnownDevices; sheet: KnownSheet }): KnownDevices {
  const { list } = signed;
  const listed = idsOf(list);
  const order = before ? nextOrder(before.known) : 1;
  const older = (before?.known.sheets ?? []).filter((sheet) => !sheet.by && sheet.order < before!.sheet.order).map(({ id, order: known, since, usedAt }): KnownSheet => ({ id, order: known, since, ...(usedAt === undefined ? {} : { usedAt }) }));
  const own: KnownSheet[] = before
    ? [{ id: before.sheet.id, order: before.sheet.order, since: before.sheet.since, usedAt: list.version }]
    : list.recovery && !listed.includes(list.recovery) ? [{ id: list.recovery, order, since: now, ...(list.recoveredAt === undefined ? {} : { usedAt: list.recoveredAt }) }] : [];
  const sheets = [...older, ...own];
  const gone = before ? [...before.known.removed, ...before.known.devices.map((device) => device.id), ...before.known.sheets.map((sheet) => sheet.id)] : [];
  const stays = new Set([...listed, ...sheets.map((sheet) => sheet.id)]);
  return {
    signed,
    devices: listed.map((id) => ({ id, order, since: now })),
    sheets,
    removed: union(gone, list.removed).filter((id) => !stays.has(id)),
    confirmedAt: list.version,
  };
}

/** Time does three things, in the order it happens: what is new settles, what
 * was put out is gone, a replaced sheet ends. Nothing moves during a dispute. */
export function settle(saved: KnownDevices, now: number, rules: DeviceRules): KnownDevices {
  const window = ANSWER_WINDOW_MS;
  // This clock went back: a time it has not reached is now.
  const past = (time: number) => Math.min(time, now);
  let known: KnownDevices = {
    ...saved,
    devices: saved.devices.map((device) => ({ ...device, since: past(device.since), ...(device.out ? { out: { ...device.out, at: past(device.out.at) } } : {}) })),
    sheets: saved.sheets.map((sheet) => ({ ...sheet, since: past(sheet.since), ...(sheet.replaced ? { replaced: { ...sheet.replaced, at: past(sheet.replaced.at) } } : {}), ...(sheet.out ? { out: { ...sheet.out, at: past(sheet.out.at) } } : {}) })),
  };
  while (!known.disputed) {
    const alone = needsSecond(known, rules);
    const deviceDue = ({ out, fresh, since }: KnownDevice) => (out ? (alone && out.rank === 1 ? Infinity : out.at + window) : fresh && !alone ? since + window : Infinity);
    const sheetDue = ({ out, by, backed, since, replaced }: KnownSheet) => {
      if (out) return alone && out.rank === 1 ? Infinity : out.at + window;
      return Math.min(by && (backed || !alone) ? since + window : Infinity, replaced ? replaced.at + window : Infinity);
    };
    const due = Math.min(...known.devices.map(deviceDue), ...known.sheets.map(sheetDue));
    if (due > now) break;
    const ended = known.sheets.filter((sheet) => sheetDue(sheet) === due && (sheet.out || (sheet.replaced && sheet.replaced.at + window === due)));
    known = {
      ...forget(known, known.devices.filter((device) => !device.out || deviceDue(device) !== due).map((device) => (deviceDue(device) === due ? { id: device.id, order: device.order, since: device.since, ...(device.from ? { from: device.from } : {}) } : device))),
      sheets: known.sheets.filter((sheet) => !ended.includes(sheet)).map((sheet) => {
        if (sheetDue(sheet) !== due) return sheet;
        const { by: _by, backed: _backed, ...settled } = sheet;
        return settled;
      }),
      removed: union(known.removed, ended.map((sheet) => sheet.id)),
    };
    // From here on two devices are needed: the time for that starts now.
    if (!alone && needsSecond(known, rules)) known = { ...known, confirmedAt: Math.max(known.confirmedAt, due) };
  }
  return known;
}

/** Who makes a list: one device, or two settled ones that both signed it. */
interface Makers {
  ids: string[];
  /** The device that answers for the ones this list brings in. */
  from: string;
  /** Two of them: they outrank what this contact knows since the same time or later. */
  pairOrder?: number;
}
const outranks = (makers: Makers, target: { order: number }) => makers.pairOrder !== undefined && target.order >= makers.pairOrder;

/** `devices` with these put out. The time of the first one stays. */
function putOut(devices: readonly KnownDevice[], which: (device: KnownDevice) => boolean, makers: Makers, now: number): KnownDevice[] {
  return devices.map((device) => {
    if (!which(device)) return device;
    const rank = outranks(makers, device) ? 2 : 1;
    if (device.out && device.out.rank >= rank) return device;
    return { ...device, out: { at: device.out?.at ?? now, rank, by: makers.ids } };
  });
}

/** A new sheet falls with any of the devices that named it, unless the list in force
 * names it again: then it is new again, from that list's makers. */
function sheetsAfter(known: KnownDevices, next: DeviceList | undefined, makers: Makers, order: number, now: number): KnownSheet[] {
  // a device is never a sheet, whatever a list says: it keeps its own part
  const named = next?.recovery !== undefined && !known.removed.includes(next.recovery) && !known.devices.some((device) => device.id === next.recovery) ? next.recovery : undefined;
  const outOf = (id: string): DeviceOut | undefined => {
    const device = known.devices.find((entry) => entry.id === id);
    return device ? device.out : { at: now, rank: 1, by: makers.ids };
  };
  const backed = makers.pairOrder === undefined ? {} : { backed: true as const };
  let sheets = known.sheets.map((saved): KnownSheet => {
    // whoever named another sheet in its place had to stay for the whole window
    const { replaced: said, ...rest } = saved;
    const sheet: KnownSheet = said && !said.by.some(outOf) ? saved : rest;
    const gone = sheet.by?.map(outOf).find((out) => out !== undefined);
    const fell = sheet.out ?? (gone && { at: now, rank: gone.rank, by: makers.ids });
    if (sheet.id !== named) {
      const replaced = !sheet.replaced && named !== undefined && outranks(makers, sheet);
      return { ...sheet, ...(fell ? { out: fell } : {}), ...(replaced ? { replaced: { at: now, by: makers.ids } } : {}) };
    }
    if (fell) return { id: sheet.id, order, since: now, by: makers.ids, ...backed, ...(sheet.usedAt === undefined ? {} : { usedAt: sheet.usedAt }) };
    if (makers.pairOrder === undefined) return sheet;
    const { replaced: _replaced, ...kept } = sheet;
    return sheet.by ? { ...kept, by: makers.ids, ...backed } : kept;
  });
  if (named !== undefined && !sheets.some((sheet) => sheet.id === named)) {
    // one new sheet per device: the one it printed before goes
    if (makers.pairOrder === undefined) sheets = sheets.filter((sheet) => !(sheet.by?.length === 1 && sheet.by[0] === makers.ids[0] && !sheet.out));
    sheets.push({ id: named, order, since: now, by: makers.ids, ...backed });
  }
  return sheets;
}

/** Puts this list in force. `lifted`: removed devices its makers may bring back. */
function enforce(known: KnownDevices, signed: SignedDeviceList, makers: Makers, now: number, rules: DeviceRules, lifted: readonly string[] = []): KnownDevices {
  const { list } = signed;
  const listed = idsOf(list);
  const order = nextOrder(known);
  const removed = union(known.removed.filter((id) => !lifted.includes(id)), list.removed);
  const stays = (id: string) => listed.includes(id) && !removed.includes(id);
  // A device answers with the last one that listed it, unless that one came in by it.
  const line = new Set(lineOf(known, makers.from));
  const fromOf = (device: KnownDevice) => (device.from === undefined ? {} : { from: device.id === makers.from || line.has(device.id) ? device.from : makers.from });
  // The same for one this contact forgot and that is listed again.
  const before = (id: string) => (line.has(id) ? known.lines?.find((entry) => entry.id === id)?.from : undefined) ?? makers.from;
  const devices = putOut(known.devices, (device) => !stays(device.id), makers, now).map((device): KnownDevice => {
    if (!stays(device.id)) return device;
    if (device.fresh && makers.pairOrder === undefined) return device.out ? { id: device.id, order, since: now, fresh: true, ...fromOf(device) } : { ...device, ...fromOf(device) };
    return { id: device.id, order: device.order, since: device.since, ...fromOf(device) };
  });
  for (const id of listed) {
    if (stays(id) && !devices.some((device) => device.id === id)) devices.push({ id, order, since: now, from: before(id), ...(makers.pairOrder === undefined ? { fresh: true as const } : {}) });
  }
  const next = { ...known, devices, removed };
  const confirmed = makers.pairOrder !== undefined || !needsSecond(known, rules);
  return { signed, devices, sheets: sheetsAfter(next, list, makers, order, now), removed, ...(known.lines ? { lines: known.lines } : {}), confirmedAt: confirmed ? list.version : known.confirmedAt };
}

function dispute(known: KnownDevices, rank: 1 | 2, by: readonly string[], devices: readonly { id: string }[], sheet?: string): Applied {
  const sides = union(devices.map((device) => device.id), by);
  return { known: { ...known, disputed: { rank, sides, by: [...by], ...(sheet ? { sheet } : {}) } }, reason: "disputed", sides };
}

/** A recovery sheet's list. */
function applySheet(known: KnownDevices, signed: SignedDeviceList, now: number, rules: DeviceRules): Applied {
  const { list } = signed;
  const sheet = known.sheets.find((entry) => entry.id === list.signer);
  if (!sheet) return { known, reason: "unknown_signer" };
  if (sheet.usedAt !== undefined && list.version <= sheet.usedAt && !ahead(sheet.usedAt, now)) return { known, reason: "older" };
  if (!sheet.by) return { known: start(signed, now, { known, sheet }) };
  // A new sheet says no more than the device that named it.
  if (known.disputed) return { known, reason: "disputed", sides: known.disputed.sides };
  if (sheet.out) return sheet.out.rank === 1 ? dispute(known, 1, sheet.out.by, sheet.by.map((id) => ({ id })), sheet.id) : { known, reason: "removed", sides: sheet.out.by };
  // From then on it answers with the first device it brought in. Without any, it
  // stays with those that named it: a list cannot hand it to somebody else.
  const brought = idsOf(list).find((id) => !known.removed.includes(id) && !known.devices.some((device) => device.id === id));
  const next = enforce(known, signed, { ids: union(brought ? [brought] : [], sheet.by), from: sheet.by[0]! }, now, rules);
  return { known: { ...next, sheets: next.sheets.map((entry) => {
    if (entry.id !== sheet.id) return entry;
    return { ...sheet, ...(brought ? { by: [brought] } : {}), usedAt: list.version };
  }) } };
}

/** A list by one device, or by two. */
function applyDevice(known: KnownDevices, signed: SignedDeviceList, now: number, rules: DeviceRules): Applied {
  const { list, second } = signed;
  const current = known.signed.list;
  const find = (id: string) => known.devices.find((device) => device.id === id);
  const signer = find(list.signer);
  if (!signer) {
    const lastSheet = Math.max(-1, ...known.sheets.map((sheet) => sheet.usedAt ?? -1));
    if ((list.recoveredAt ?? -1) < lastSheet) return { known, reason: "older" };
    return { known, reason: known.removed.includes(list.signer) ? "removed" : "unknown_signer" };
  }
  const other = second && second.device !== list.signer && idsOf(list).includes(second.device) ? find(second.device) : undefined;
  const pair: Makers | undefined = other && !other.fresh && !signer.fresh ? { ids: [signer.id, other.id], from: signer.id, pairOrder: Math.max(signer.order, other.order) } : undefined;
  // against several that did a thing together, naming one of them is not enough
  const says = (ids: readonly string[]) => ids.length > 0 && ids.every((id) => list.removed.includes(id));
  const targets = known.devices.filter((device) => list.removed.includes(device.id));

  // Two devices, against the ones that put one of them out or that disagree.
  if (pair) {
    const outs = [signer, other!].filter((device) => device.out);
    const against = [...(known.disputed?.sides ?? []), ...outs.flatMap((device) => device.out!.by)];
    const settles = known.disputed?.rank !== 2 && outs.every((device) => device.out!.rank === 1 && says(device.out!.by))
      && targets.every((device) => outranks(pair, device) || (known.removed.includes(device.id) && !against.includes(device.id)));
    // a dispute has two sides: the list puts out the whole of one
    const { by = [], sides = [] } = known.disputed ?? {};
    if (settles && (known.disputed ? says(by) || says(sides.filter((id) => !by.includes(id))) : outs.length)) {
      const lifted = known.devices.filter((device) => device.out?.rank === 1 && idsOf(list).includes(device.id) && says(device.out.by)).map((device) => device.id);
      return { known: enforce(known, signed, pair, now, rules, lifted) };
    }
    if (!known.disputed && outs.some((device) => device.out!.rank === 2) && known.devices.some((device) => against.includes(device.id) && outranks(pair, device) && strikes(known, list, device.id))) return dispute(known, 2, against, outs);
  }
  if (known.disputed) return { known, reason: "disputed", sides: known.disputed.sides };

  // One device that was put out: only a list that removes whoever did it is an
  // answer. Any other one, late, sent twice or made without knowing, is not.
  if (signer.out) {
    if (signer.out.rank === 1 && signer.out.by.some((id) => strikes(known, list, id))) return dispute(known, 1, signer.out.by, [signer]);
    return { known, reason: "removed", sides: signer.out.by };
  }

  // a second device that was only left out is back with this list
  const makers: Makers = pair && !(other!.out && known.removed.includes(other!.id)) ? pair : { ids: [signer.id], from: signer.id };
  const same = listId(list) === listId(current);
  if (same && makers.pairOrder === undefined) return { known };
  const versions = ahead(current.version, now) ? 1 : list.version - current.version || (listId(list) > listId(current) ? 1 : -1);
  const newer = same || versions > 0;
  // A list that removes a device still accepted comes after the one in force,
  // whatever the versions, and what it leaves out is out with it.
  if (targets.some((device) => !device.out)) return { known: enforce(known, signed, makers, now, rules) };
  const missing = known.devices.filter((device) => !device.out && !idsOf(list).includes(device.id) && (idsOf(current).includes(device.id) || strikes(known, list, device.id)));
  const sides = missing.map((device) => device.id);
  // The same when all it removes was put out before, but not what that one had
  // brought in. The author had not heard of those: the answer names them, once.
  if (missing.some((device) => strikes(known, list, device.id))) return { known: enforce(known, signed, makers, now, rules), reason: "incomplete", sides };
  if (!newer) return { known: noteRemovals(known, list, makers, now), reason: list.version === current.version ? "conflict" : "older" };
  if (missing.length) return { known: noteRemovals(known, list, makers, now), reason: "incomplete", sides };
  return { known: enforce(known, signed, makers, now, rules) };
}

/** The removals of a list that is not taken: they count all the same. */
function noteRemovals(known: KnownDevices, list: DeviceList, makers: Makers, now: number): KnownDevices {
  const devices = putOut(known.devices, (device) => list.removed.includes(device.id), makers, now);
  const next = { ...known, devices, removed: union(known.removed, list.removed) };
  return { ...next, sheets: sheetsAfter(next, undefined, makers, 0, now) };
}

/** Bounded, and the devices known for longest are the last to be forgotten. */
function bounded(known: KnownDevices): KnownDevices {
  let { devices, sheets, removed } = known;
  if (devices.length > KEPT.devices) {
    const excess = new Set(devices.filter((device) => device.out).sort((a, b) => b.order - a.order).slice(0, devices.length - KEPT.devices));
    devices = devices.filter((device) => !excess.has(device));
  }
  if (sheets.length > KEPT.sheets) {
    const spare = sheets.filter((sheet) => sheet.id !== known.signed.list.recovery).sort((a, b) => Number(!!b.by) - Number(!!a.by) || b.order - a.order);
    const excess = new Set(spare.slice(0, sheets.length - KEPT.sheets));
    sheets = sheets.filter((sheet) => !excess.has(sheet));
  }
  if (removed.length > KEPT.removed) removed = removed.slice(-KEPT.removed);
  return linesKept({ ...forget(known, devices), sheets, removed });
}

/** One list over what is known. The same `known` back: nothing changed. */
export function applyList(saved: KnownDevices | undefined, signed: SignedDeviceList, now: number, rules: DeviceRules): Applied {
  const { list } = signed;
  if (ahead(list.version, now)) return { ...(saved ? { known: saved } : {}), reason: "clock_ahead" };
  if (!saved) return { known: start(signed, now) };
  const known = settle(saved, now, rules);
  const same = listId(list) === listId(known.signed.list) && !signed.second;
  const applied: Applied = same && !known.disputed ? { known } : madeBySheet(list) ? applySheet(known, signed, now, rules) : applyDevice(known, signed, now, rules);
  const kept = bounded(settle(applied.known ?? known, now, rules));
  return { ...applied, known: canonicalJson(kept) === canonicalJson(saved) ? saved : kept };
}

export type DeviceVerdict = "ok" | "not_listed" | "expired" | "disputed";

/** Whether this device speaks for the person at this moment. */
export function deviceVerdict(saved: KnownDevices, deviceId: string, now: number, rules: DeviceRules): DeviceVerdict {
  const known = settle(saved, now, rules);
  if (known.disputed) return "disputed";
  const { list } = known.signed;
  const listed = list.devices.find((device) => device.id === deviceId);
  if (!listed || !known.devices.some((device) => device.id === deviceId && !device.out)) return "not_listed";
  const from = needsSecond(known, rules) ? Math.min(known.confirmedAt, list.version) : list.version;
  return !ahead(from, now) && now < Math.min(listed.expiresAt, from + rules.deviceLifeMs) ? "ok" : "expired";
}

/** What this contact would let happen, for the two people to see: the sheets
 * that can take over, the end of one, a dispute and what opened it. */
export const sheetsStanding = (known: KnownDevices): SheetStanding[] => known.sheets.filter((sheet) => !sheet.out)
  .map(({ id, by, replaced }) => ({ id, ...(by ? { by } : {}), ...(replaced ? { endsAt: replaced.at + ANSWER_WINDOW_MS, endedBy: replaced.by } : {}) }));

export function devicesStanding(saved: KnownDevices, now: number, rules: DeviceRules): DevicesStanding {
  const known = settle(saved, now, rules);
  return { sheets: sheetsStanding(known), ...(known.disputed ? { disputed: known.disputed } : {}), renewsAlone: !needsSecond(known, rules), deviceLifeMs: rules.deviceLifeMs };
}
