// The person's preference order of remote computers (D-20261207-056).
// One token is `computer:<device key>` or `cloud`. An absent record is not
// an order: callers keep today's rule (most recent connection, then cloud).
// The server and the app both call this, so a page says what a turn will do.

export const CLOUD_TOKEN = "cloud";

export type ComputerOrderKind = "asked" | "routine" | "unasked";

export type ComputerOrderSkip = "offline" | "never" | "ask" | "unknown" | "unavailable";

export interface ComputerOrderDevice {
  key: string;
  online: boolean;
  access: "always" | "ask" | "never";
  lastSeenAt?: number;
}

export interface ComputerOrderCandidate {
  token: string;
  place: "this_computer" | "cloud";
  /** The device key when the token is a computer. */
  key: string | null;
  usable: boolean;
  reason: ComputerOrderSkip | null;
}

export interface ComputerOrderInput {
  /** Null: no record yet. `applied` is then false and today's rule is described. */
  personOrder: readonly string[] | null;
  /** Lot 3. Accepted here and not applied until a bot order is stored. */
  botOrder?: readonly string[] | null;
  /** A cloud-only bot or a cloud routine: the start is the cloud. */
  forcedCloud?: boolean;
  devices: readonly ComputerOrderDevice[];
  kind: ComputerOrderKind;
  sandboxConfigured: boolean;
}

export interface ComputerOrderResolution {
  /** False when no record is stored: nothing here changes a turn. */
  applied: boolean;
  /** The order a page draws, cloud included. */
  tokens: string[];
  candidates: ComputerOrderCandidate[];
  /** The first place a turn of this kind would use. */
  first: ComputerOrderCandidate | null;
}

const COMPUTER_TOKEN = /^computer:(.{1,120})$/;

export function computerToken(key: string): string {
  return `computer:${key}`;
}

/** Drop blanks, duplicates and tokens that are not `cloud` or `computer:<key>`. */
export function cleanOrderTokens(order: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of order) {
    if (typeof raw !== "string") continue;
    const token = raw.trim();
    if (token !== CLOUD_TOKEN && !COMPUTER_TOKEN.test(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

/** The order a page and a turn share.
 * A computer not yet listed sits after the last listed computer.
 * When the saved list names no computer, those computers sit before cloud:
 * a machine that just appeared is preferred until the person moves it.
 * Cloud is appended when the saved list left it out. Unknown keys are ignored. */
export function expandPersonOrder(personOrder: readonly string[] | null, devices: readonly { key: string }[]): string[] {
  if (!personOrder) return [...devices.map((device) => computerToken(device.key)), CLOUD_TOKEN];
  const known = new Set(devices.map((device) => device.key));
  const listed = cleanOrderTokens(personOrder).filter((token) => token === CLOUD_TOKEN || known.has(token.slice("computer:".length)));
  const listedKeys = new Set(listed.filter((token) => token.startsWith("computer:")).map((token) => token.slice("computer:".length)));
  const extra = devices.filter((device) => !listedKeys.has(device.key)).map((device) => computerToken(device.key));
  const lastComputer = listed.reduce((at, token, index) => (token.startsWith("computer:") ? index : at), -1);
  if (lastComputer < 0) return [...extra, CLOUD_TOKEN];
  const out = [...listed.slice(0, lastComputer + 1), ...extra, ...listed.slice(lastComputer + 1)];
  if (!out.includes(CLOUD_TOKEN)) out.push(CLOUD_TOKEN);
  return out;
}

/** Computer keys in preference order, or null when the person has no record. */
export function preferredComputerKeys(personOrder: readonly string[] | null, devices: readonly { key: string }[]): string[] | null {
  if (!personOrder) return null;
  return expandPersonOrder(personOrder, devices)
    .filter((token) => token.startsWith("computer:"))
    .map((token) => token.slice("computer:".length));
}

function candidateFor(token: string, devices: ReadonlyMap<string, ComputerOrderDevice>, kind: ComputerOrderKind, sandboxConfigured: boolean): ComputerOrderCandidate {
  if (token === CLOUD_TOKEN) {
    return { token, place: "cloud", key: null, usable: sandboxConfigured, reason: sandboxConfigured ? null : "unavailable" };
  }
  const key = token.slice("computer:".length);
  const device = devices.get(key);
  if (!device) return { token, place: "this_computer", key, usable: false, reason: "unknown" };
  if (!device.online) return { token, place: "this_computer", key, usable: false, reason: "offline" };
  if (device.access === "never") return { token, place: "this_computer", key, usable: false, reason: "never" };
  if (device.access === "ask" && kind !== "asked") return { token, place: "this_computer", key, usable: false, reason: "ask" };
  return { token, place: "this_computer", key, usable: true, reason: null };
}

/** Today's pick when no record exists: the computer the bridge would call
 * now (first online, not Never), and only that one. Ask skips straight to
 * the cloud for a turn nobody can answer. Later computers are not tried. */
function todayFirst(candidates: readonly ComputerOrderCandidate[]): ComputerOrderCandidate | null {
  const current = candidates.find((candidate) => candidate.place === "this_computer" && candidate.reason !== "offline" && candidate.reason !== "never" && candidate.reason !== "unknown");
  if (current?.usable) return current;
  return candidates.find((candidate) => candidate.place === "cloud") ?? null;
}

/** The next usable place after one ordered computer failed to take the call.
 * Null when there is no saved order, the turn already moved once, or nothing
 * else is usable. The failed computer counts as offline for this pick. */
export function nextOrderPlace(input: {
  personOrder: readonly string[] | null;
  devices: readonly ComputerOrderDevice[];
  kind: ComputerOrderKind;
  sandboxConfigured: boolean;
  failedKey: string;
  alreadyMoved: boolean;
}): ComputerOrderCandidate | null {
  if (!input.personOrder || input.alreadyMoved) return null;
  const devices = input.devices.map((device) => device.key === input.failedKey ? { ...device, online: false } : device);
  const resolved = resolveComputerOrder({ personOrder: input.personOrder, devices, kind: input.kind, sandboxConfigured: input.sandboxConfigured });
  if (!resolved.applied) return null;
  return resolved.candidates.find((candidate) => candidate.usable && candidate.key !== input.failedKey) ?? null;
}

export function resolveComputerOrder(input: ComputerOrderInput): ComputerOrderResolution {
  const tokens = expandPersonOrder(input.personOrder, input.devices);
  const byKey = new Map(input.devices.map((device) => [device.key, device]));
  const candidates = tokens.map((token) => candidateFor(token, byKey, input.kind, input.sandboxConfigured));
  const applied = input.personOrder !== null;
  let first: ComputerOrderCandidate | null;
  if (input.forcedCloud) first = candidates.find((candidate) => candidate.place === "cloud" && candidate.usable) ?? null;
  else if (!applied) first = todayFirst(candidates);
  else first = candidates.find((candidate) => candidate.usable) ?? null;
  return { applied, tokens, candidates, first };
}
