// Where an unattended routine run will land (D-20261207-056).
// The page, the editor and the readiness check all call this, and this
// asks the rule the turn start itself calls (shared/turn-start.ts, #7933):
// nothing here picks a place of its own. A routine has no order of its own:
// it follows the bot, whose own order comes before the person's, and a
// routine never starts on a computer set to Ask. What is listed around the
// place a run starts on (the entries skipped before it, and why) is drawn
// from the same order walk. A computer the person names is not decided here
// (that stays in front of the order on the turn).
import { effectiveBotOrder, resolveComputerOrder, routineUsesComputer, type ComputerOrderCandidate, type ComputerOrderSkip } from "./computer-order.ts";
import { turnStart, type TurnWorksOn } from "./turn-start.ts";

export type RoutineBotComputer = "cloud" | "vm" | "local" | "browser" | "off" | null;

export interface RoutinePlaceDevice {
  key: string;
  name: string;
  online: boolean;
  access: "always" | "ask" | "never";
  /** The app on it registered a Local VM. Absent: not known, so a Local VM the bot lists is not counted as usable. */
  localVm?: boolean;
}

export interface RoutinePlaceEntry {
  token: string;
  /** A Local VM candidate reads as "vm", the place this page draws. */
  place: "this_computer" | "cloud" | "vm" | "off";
  /** Absent when the name must not be shown, or the place has none. */
  name: string | null;
  used: boolean;
  reason: ComputerOrderSkip | null;
}

export interface RoutinePlaceInput {
  /** "cloud" is the cloud only. Anything else follows the bot. */
  runOn?: string | null;
  /** Absent or "browser" is Auto. */
  botComputer?: RoutineBotComputer;
  /** The bot's own stored order. Absent: its computer setting reads as its order. */
  botOrder?: readonly string[] | null;
  /** Null: no record. The page then describes today's rule, not a full walk. */
  personOrder: readonly string[] | null;
  devices: readonly RoutinePlaceDevice[];
  sandboxConfigured: boolean;
  /** A routine that runs as someone else shows no computer names. */
  hideNames: boolean;
  /** The server holds this bot in the cloud whatever its setting says. Only the server knows. */
  cloudOnly?: boolean;
}

function deviceName(device: RoutinePlaceDevice | undefined, hideNames: boolean): string | null {
  if (hideNames || !device) return null;
  return device.name;
}

function entryFor(candidate: ComputerOrderCandidate, devices: ReadonlyMap<string, RoutinePlaceDevice>, hideNames: boolean, used: boolean): RoutinePlaceEntry {
  const device = candidate.key ? devices.get(candidate.key) : undefined;
  return {
    token: candidate.token,
    place: candidate.place === "local_vm" ? "vm" : candidate.place,
    name: candidate.place === "this_computer" ? deviceName(device, hideNames) : null,
    used,
    reason: used ? null : candidate.reason,
  };
}

/** The places the routine page lists, in the order a turn would consider them.
 * `used` is the one place this run would start. A later usable place is listed
 * only when the person saved an order; it is not marked skipped. */
export function routineRunPlace(input: RoutinePlaceInput): RoutinePlaceEntry[] {
  return walk(input).entries;
}

/** The key of the person's computer this run would start on: the computer
 * itself, or the one that hosts the Local VM. Null when the run starts in the
 * cloud, on no place, or on a place whose computer is not known here. The
 * check reads it so "Requires computer" waits for the place a run really
 * starts on, not for a cloud it would never use. */
export function routineStartComputer(input: RoutinePlaceInput): string | null {
  return walk(input).startKey;
}

/** The Works on a run of this bot comes with: its setting, with no
 * conversation pin. Browser reads as Auto here, as this page always read it. */
function worksOf(computer: RoutineBotComputer): TurnWorksOn {
  if (computer === "off" || computer === "cloud" || computer === "vm" || computer === "local") return { auto: false, fixed: computer };
  return { auto: true };
}

function walk(input: RoutinePlaceInput): { entries: RoutinePlaceEntry[]; startKey: string | null } {
  const fixed = (entry: RoutinePlaceEntry, startKey: string | null = null) => ({ entries: [entry], startKey });
  const forcedCloud = input.runOn === "cloud" || input.cloudOnly === true;
  const computer = input.botComputer ?? null;
  const bot = { computer, computerOrder: input.botOrder ?? null };
  const devices = input.devices.map(({ key, online, access, localVm }) => ({ key, online, access, ...(localVm === undefined ? {} : { localVm }) }));
  // The computer the bridge would call now: the first one connected and not
  // set to Never. With no saved order, a routine starts there only when it
  // may work with nobody to answer a card (Always allow).
  const current = input.devices.find((device) => device.online && device.access !== "never");
  const turn = turnStart({
    organization: true,
    forcedCloud,
    person: true,
    principal: true,
    bot,
    worksOn: forcedCloud ? { auto: false, fixed: "cloud" } : worksOf(computer),
    pinned: false,
    wanted: () => null,
    personOrder: input.personOrder,
    devices,
    kind: "routine",
    sandboxConfigured: input.sandboxConfigured,
    desktopConnected: () => Boolean(current),
    desktopUnattended: () => input.personOrder ? routineUsesComputer(input.personOrder, devices) : current?.access === "always",
    browserAvailable: false,
  });
  const target = turn.start ? turn.start.target
    : turn.works.fixed === "local" ? "this_computer"
    : turn.works.fixed === "vm" ? "local_vm"
    : turn.works.fixed === "cloud" ? "cloud"
    : null;
  if (forcedCloud) {
    return fixed({
      token: "cloud",
      place: "cloud",
      name: null,
      used: input.sandboxConfigured,
      reason: input.sandboxConfigured ? null : "unavailable",
    });
  }
  if (computer === "off") return fixed({ token: "off", place: "off", name: null, used: true, reason: null });
  // The computer the turn holds: the bot's own order's, the person's order's,
  // or, with neither, the one the bridge would call now.
  const key = target === "this_computer" || target === "local_vm"
    ? turn.admission ? turn.admission.pinKey : turn.order?.first === "this_computer" && turn.order.key ? turn.order.key : current?.key ?? null
    : null;
  const byKey = new Map(input.devices.map((device) => [device.key, device]));
  // A bot kept on one place: that place is the whole answer, as the turn
  // holds it. Ask is not a skip the page lists there.
  if (!turn.start && target === "local_vm") return fixed({ token: "vm", place: "vm", name: null, used: true, reason: null }, key);
  if (!turn.start && target === "this_computer") {
    return fixed({
      token: key && byKey.has(key) ? `computer:${key}` : "this_computer",
      place: "this_computer",
      name: deviceName(key ? byKey.get(key) : undefined, input.hideNames),
      used: true,
      reason: null,
    }, key);
  }
  // A Cloud bot starts in the cloud when that place can be used, even if the
  // saved order names a computer first. The order is the start only when the
  // cloud cannot be used.
  if (computer === "cloud" && target === "cloud") {
    return fixed({ token: "cloud", place: "cloud", name: null, used: true, reason: null });
  }
  // The entries the run passes on its way: the bot's own order before the
  // person's, as on a turn (#7933).
  const botOrder = effectiveBotOrder(bot);
  const resolved = resolveComputerOrder({
    personOrder: input.personOrder,
    ...(botOrder ? { botOrder } : {}),
    devices,
    kind: "routine",
    sandboxConfigured: input.sandboxConfigured,
  });
  const starts = (candidate: ComputerOrderCandidate): boolean => target !== null && candidate.place === target
    && (target === "cloud" || key === null || candidate.key === key);
  const used = resolved.candidates.find(starts) ?? null;
  let visible = resolved.candidates;
  if (!resolved.applied) {
    if (used?.place === "this_computer") {
      const index = resolved.candidates.findIndex((candidate) => candidate.token === used.token);
      visible = resolved.candidates.slice(0, Math.max(0, index) + 1);
    } else {
      // No record: only the computer today's rule looks at, then the cloud.
      // A later computer is not tried.
      const first = resolved.candidates.find((candidate) => candidate.place === "this_computer" && candidate.reason !== "offline" && candidate.reason !== "never" && candidate.reason !== "unknown");
      const cloud = resolved.candidates.find((candidate) => candidate.place === "cloud");
      visible = first ? [first, ...(cloud ? [cloud] : [])] : resolved.candidates;
    }
  }
  return {
    entries: visible.map((candidate) => entryFor(candidate, byKey, input.hideNames, candidate.token === used?.token)),
    startKey: used && used.place !== "cloud" ? used.key ?? key : null,
  };
}

/** True when an Auto routine on an organization server would start in the
 * cloud because that is the first usable entry. The readiness rows then
 * count the cloud as available (it wakes when the run needs it) instead of
 * failing because every desktop is offline. A cloud routine keeps its own
 * running probe, so this stays false for `runOn: "cloud"`. */
export function routineOrderCloudCovers(input: RoutinePlaceInput): boolean {
  const computer = input.botComputer ?? null;
  if (input.runOn === "cloud" || !input.sandboxConfigured) return false;
  if (computer !== null && computer !== "browser") return false;
  return routineRunPlace(input).some((entry) => entry.used && entry.place === "cloud");
}
