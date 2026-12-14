// Where an unattended routine run will land (D-20261207-056).
// The page and the readiness check both call this, so they match a turn.
// A routine has no order of its own: it follows the bot. The bot's own
// order comes first, walked as a turn walks it (effectiveBotOrder, then
// resolveComputerOrder: what the bot did not list is not used). A bot
// with no order follows the person's. A computer the person names is
// not decided here (that stays in front of the order on the turn).
import { cleanBotOrderTokens, effectiveBotOrder, expandBotOrder, resolveComputerOrder, type ComputerOrderCandidate, type ComputerOrderSkip } from "./computer-order.ts";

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

function walk(input: RoutinePlaceInput): { entries: RoutinePlaceEntry[]; startKey: string | null } {
  const fixed = (entry: RoutinePlaceEntry, startKey: string | null = null) => ({ entries: [entry], startKey });
  if (input.runOn === "cloud") {
    return fixed({
      token: "cloud",
      place: "cloud",
      name: null,
      used: input.sandboxConfigured,
      reason: input.sandboxConfigured ? null : "unavailable",
    });
  }
  const computer = input.botComputer ?? null;
  if (computer === "off") return fixed({ token: "off", place: "off", name: null, used: true, reason: null });
  if (computer === "vm") return fixed({ token: "vm", place: "vm", name: null, used: true, reason: null });
  // Fixed This computer: the order is not applied, and Ask is not a skip the
  // turn would make (that skip is only on the auto path).
  if (computer === "local") {
    // Only the computers the bot's own order names, in that order (#7933):
    // a bot kept on one computer never reads as another of the person's.
    const own = cleanBotOrderTokens(input.botOrder ?? []);
    const pool = own.length
      ? expandBotOrder(own, input.personOrder, input.devices).flatMap((token) => input.devices.filter((device) => token === `computer:${device.key}`))
      : input.devices;
    const current = pool.find((device) => device.online && device.access !== "never")
      ?? pool.find((device) => device.access !== "never");
    return fixed({
      token: current ? `computer:${current.key}` : "this_computer",
      place: "this_computer",
      name: deviceName(current, input.hideNames),
      used: true,
      reason: null,
    }, current?.key ?? null);
  }
  // A Cloud bot starts in the cloud when that place can be used, even if the
  // saved order names a computer first. The order is the start only when the
  // cloud cannot be used.
  if (computer === "cloud" && input.sandboxConfigured) {
    return fixed({ token: "cloud", place: "cloud", name: null, used: true, reason: null });
  }
  // The bot's own order before the person's, as on a turn (#7933): a bot
  // that lists the cloud after a place it cannot use starts in the cloud,
  // not on the computer the person's order names first.
  const botOrder = effectiveBotOrder({ computer, computerOrder: input.botOrder });
  const resolved = resolveComputerOrder({
    personOrder: input.personOrder,
    ...(botOrder ? { botOrder } : {}),
    devices: input.devices.map(({ key, online, access, localVm }) => ({ key, online, access, ...(localVm === undefined ? {} : { localVm }) })),
    kind: "routine",
    sandboxConfigured: input.sandboxConfigured,
  });
  const byKey = new Map(input.devices.map((device) => [device.key, device]));
  const used = resolved.first?.usable ? resolved.first : null;
  let visible = resolved.candidates;
  if (!resolved.applied) {
    if (used?.place === "this_computer") {
      const index = resolved.candidates.findIndex((candidate) => candidate.token === used.token);
      visible = resolved.candidates.slice(0, Math.max(0, index) + 1);
    } else {
      // No record: only the computer today's rule looks at, then the cloud.
      // A later computer is not tried.
      const current = resolved.candidates.find((candidate) => candidate.place === "this_computer" && candidate.reason !== "offline" && candidate.reason !== "never" && candidate.reason !== "unknown");
      const cloud = resolved.candidates.find((candidate) => candidate.place === "cloud");
      visible = current ? [current, ...(cloud ? [cloud] : [])] : resolved.candidates;
    }
  }
  return {
    entries: visible.map((candidate) => entryFor(candidate, byKey, input.hideNames, candidate.token === used?.token)),
    startKey: used && used.place !== "cloud" ? used.key : null,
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
