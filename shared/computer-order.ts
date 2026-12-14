// The person's preference order of remote computers (D-20261207-056).
// One token is `computer:<device key>` or `cloud`. An absent record is not
// an order: callers keep today's rule (most recent connection, then cloud).
// A bot's own order is a selection: what is not listed is not used.
// The server and the app both call this, so a page says what a turn will do.

export const CLOUD_TOKEN = "cloud";
export const COMPUTERS_TOKEN = "computers";
export const VM_TOKEN = "vm";

export type ComputerOrderKind = "asked" | "routine" | "unasked";

export type ComputerOrderSkip = "offline" | "never" | "ask" | "unknown" | "unavailable";

export interface ComputerOrderDevice {
  key: string;
  online: boolean;
  access: "always" | "ask" | "never";
  lastSeenAt?: number;
  /** The app registered a Local VM. Absent: the caller does not know, so vm is not offered here. */
  localVm?: boolean;
}

export interface ComputerOrderCandidate {
  token: string;
  place: "this_computer" | "local_vm" | "cloud";
  /** The device key when the token is a computer or a Local VM on one. */
  key: string | null;
  usable: boolean;
  reason: ComputerOrderSkip | null;
}

export interface ComputerOrderInput {
  /** Null: no record yet. `applied` is then false and today's rule is described. */
  personOrder: readonly string[] | null;
  /** The bot's own selection. Absent: follow the person's order. */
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
const MAX_BOT_TOKENS = 40;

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

/** A bot selection: `computers`, `vm`, `cloud`, or `computer:<key>`. Duplicates and unknown tokens drop. */
export function cleanBotOrderTokens(order: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of order) {
    if (typeof raw !== "string") continue;
    const token = raw.trim();
    if (token !== COMPUTERS_TOKEN && token !== VM_TOKEN && token !== CLOUD_TOKEN && !COMPUTER_TOKEN.test(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= MAX_BOT_TOKENS) break;
  }
  return out;
}

/** How a stored Works on reads when the bot has no order of its own. Off and Auto are not orders. */
export function orderFromComputer(computer: string | null | undefined): string[] | null {
  if (computer === "cloud") return [CLOUD_TOKEN, COMPUTERS_TOKEN];
  if (computer === "local") return [COMPUTERS_TOKEN];
  if (computer === "vm") return [VM_TOKEN];
  return null;
}

/** The computer field an order mirrors, so an older client still reads a place.
 * Cloud first is cloud. `vm` alone is the Local VM. No cloud is this computer.
 * Anything else, including cloud after another row, is Auto. */
export function computerFromOrder(order: readonly string[] | null | undefined): "cloud" | "vm" | "local" | undefined {
  const tokens = cleanBotOrderTokens(order ?? []);
  if (!tokens.length) return undefined;
  if (tokens[0] === CLOUD_TOKEN) return "cloud";
  if (tokens.length === 1 && tokens[0] === VM_TOKEN) return "vm";
  if (!tokens.includes(CLOUD_TOKEN)) return "local";
  return undefined;
}

/** The selection a turn walks. Off is not an order. A stored list wins. Otherwise the stored computer reads as its order. */
export function effectiveBotOrder(bot: { computer?: string | null; computerOrder?: readonly string[] | null }): string[] | null {
  if (bot.computer === "off") return null;
  const stored = cleanBotOrderTokens(bot.computerOrder ?? []);
  if (stored.length) return stored;
  return orderFromComputer(bot.computer ?? undefined);
}

export interface ComputerPlaceState {
  computer?: string | null;
  computerOrder?: readonly string[] | null;
}

export interface ComputerPlaceNext {
  computer: "off" | "local" | "vm" | "cloud" | "browser" | undefined;
  computerOrder: string[] | undefined;
}

function storedPlace(computer: string | null | undefined): "off" | "local" | "vm" | "cloud" | "browser" | undefined {
  if (computer === "off" || computer === "local" || computer === "vm" || computer === "cloud" || computer === "browser") return computer;
  return undefined;
}

/** What a bot PATCH stores. A written order wins and the computer field becomes its mirror.
 * An older client that writes `computer` replaces the order, except when the value equals the current mirror. */
export function reconcileComputerPlace(
  stored: ComputerPlaceState,
  body: { computer?: unknown; computerOrder?: unknown },
  fields: { computer: boolean; order: boolean },
): ComputerPlaceNext | { error: string } {
  const storedComputer = storedPlace(stored.computer);
  const storedOrder = cleanBotOrderTokens(stored.computerOrder ?? []);
  let computer = storedComputer;
  let order: string[] | undefined = storedOrder.length ? storedOrder : undefined;
  const applyComputer = (value: unknown): string | null => {
    if (value === null || value === "auto") {
      computer = undefined;
      order = undefined;
      return null;
    }
    if (value === "browser") {
      computer = "browser";
      order = undefined;
      return null;
    }
    if (value === "off") {
      computer = "off";
      order = undefined;
      return null;
    }
    if (value === "cloud") { computer = "cloud"; order = [CLOUD_TOKEN, COMPUTERS_TOKEN]; return null; }
    if (value === "local") { computer = "local"; order = [COMPUTERS_TOKEN]; return null; }
    if (value === "vm") { computer = "vm"; order = [VM_TOKEN]; return null; }
    return "computer must be null, auto, local, vm, cloud, or off";
  };
  if (fields.order) {
    const raw = body.computerOrder;
    if (raw === null || (Array.isArray(raw) && raw.length === 0)) {
      order = undefined;
      if (fields.computer) {
        const error = applyComputer(body.computer);
        if (error) return { error };
      } else computer = undefined;
    } else if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string")) {
      return { error: "computerOrder must be a list of computers, vm, cloud, or computer:<name>, or null" };
    } else {
      const cleaned = cleanBotOrderTokens(raw);
      if (!cleaned.length) return { error: "computerOrder must list computers, vm, cloud, or computer:<name>" };
      order = cleaned;
      computer = computerFromOrder(cleaned);
    }
  } else if (fields.computer) {
    const value = body.computer;
    const requested = value === null || value === "auto" ? undefined : storedPlace(typeof value === "string" ? value : undefined);
    if (value !== null && value !== "auto" && requested === undefined) {
      return { error: "computer must be null, auto, local, vm, cloud, or off" };
    }
    const mirror = stored.computer === "off" ? "off" as const : storedOrder.length ? computerFromOrder(storedOrder) : storedComputer;
    if ((mirror ?? undefined) === (requested ?? undefined)) computer = requested;
    else {
      const error = applyComputer(value);
      if (error) return { error };
    }
  }
  return { computer, computerOrder: order };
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

function personComputerKeys(personOrder: readonly string[] | null, devices: readonly { key: string }[]): string[] {
  if (!personOrder) return devices.map((device) => device.key);
  return expandPersonOrder(personOrder, devices)
    .filter((token) => token.startsWith("computer:"))
    .map((token) => token.slice("computer:".length));
}

/** The bot's selection, expanded. `computers` becomes the person's computers in the person's order.
 * Unknown computer keys are ignored. Nothing unlisted is added. */
export function expandBotOrder(botOrder: readonly string[], personOrder: readonly string[] | null, devices: readonly { key: string }[]): string[] {
  const known = new Set(devices.map((device) => device.key));
  const keys = personComputerKeys(personOrder, devices);
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (token: string) => {
    if (seen.has(token)) return;
    seen.add(token);
    out.push(token);
  };
  for (const token of cleanBotOrderTokens(botOrder)) {
    if (token === COMPUTERS_TOKEN) for (const key of keys) push(computerToken(key));
    else if (token === VM_TOKEN || token === CLOUD_TOKEN) push(token);
    else if (known.has(token.slice("computer:".length))) push(token);
  }
  return out;
}

function deviceSkip(device: ComputerOrderDevice, kind: ComputerOrderKind): ComputerOrderSkip | null {
  if (!device.online) return "offline";
  if (device.access === "never") return "never";
  if (device.access === "ask" && kind !== "asked") return "ask";
  return null;
}

function candidateFor(token: string, devices: ReadonlyMap<string, ComputerOrderDevice>, kind: ComputerOrderKind, sandboxConfigured: boolean): ComputerOrderCandidate {
  if (token === CLOUD_TOKEN) {
    return { token, place: "cloud", key: null, usable: sandboxConfigured, reason: sandboxConfigured ? null : "unavailable" };
  }
  const key = token.slice("computer:".length);
  const device = devices.get(key);
  if (!device) return { token, place: "this_computer", key, usable: false, reason: "unknown" };
  const reason = deviceSkip(device, kind);
  if (reason) return { token, place: "this_computer", key, usable: false, reason };
  return { token, place: "this_computer", key, usable: true, reason: null };
}

function vmCandidate(devices: readonly ComputerOrderDevice[], kind: ComputerOrderKind, keyOrder: readonly string[]): ComputerOrderCandidate {
  const capable = devices.filter((device) => device.localVm === true);
  if (!capable.length) return { token: VM_TOKEN, place: "local_vm", key: null, usable: false, reason: "unavailable" };
  const ranked = [
    ...keyOrder.flatMap((key) => capable.filter((device) => device.key === key)),
    ...capable.filter((device) => !keyOrder.includes(device.key)),
  ];
  let firstSkip: ComputerOrderCandidate | null = null;
  for (const device of ranked) {
    const reason = deviceSkip(device, kind);
    if (!reason) return { token: VM_TOKEN, place: "local_vm", key: device.key, usable: true, reason: null };
    if (!firstSkip) firstSkip = { token: VM_TOKEN, place: "local_vm", key: device.key, usable: false, reason };
  }
  return firstSkip ?? { token: VM_TOKEN, place: "local_vm", key: null, usable: false, reason: "unavailable" };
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
  const byKey = new Map(input.devices.map((device) => [device.key, device]));
  if (input.forcedCloud) {
    const tokens = expandPersonOrder(input.personOrder, input.devices);
    const candidates = tokens.map((token) => candidateFor(token, byKey, input.kind, input.sandboxConfigured));
    const first = candidates.find((candidate) => candidate.place === "cloud" && candidate.usable) ?? null;
    return { applied: input.personOrder !== null, tokens, candidates, first };
  }
  const botOrder = cleanBotOrderTokens(input.botOrder ?? []);
  if (botOrder.length) {
    const tokens = expandBotOrder(botOrder, input.personOrder, input.devices);
    const candidates = tokens.map((token) => token === VM_TOKEN
      ? vmCandidate(input.devices, input.kind, personComputerKeys(input.personOrder, input.devices))
      : candidateFor(token, byKey, input.kind, input.sandboxConfigured));
    return { applied: true, tokens, candidates, first: candidates.find((candidate) => candidate.usable) ?? null };
  }
  const tokens = expandPersonOrder(input.personOrder, input.devices);
  const candidates = tokens.map((token) => candidateFor(token, byKey, input.kind, input.sandboxConfigured));
  const applied = input.personOrder !== null;
  const first = applied ? candidates.find((candidate) => candidate.usable) ?? null : todayFirst(candidates);
  return { applied, tokens, candidates, first };
}

/** The step a person's saved order gives a turn. Null: no saved order. */
export function turnOrderChoice(order: readonly string[] | null, devices: readonly ComputerOrderDevice[], kind: ComputerOrderKind, sandboxConfigured: boolean): { first: "this_computer" | "cloud" | null; key: string | null } | null {
  if (!order) return null;
  const resolved = resolveComputerOrder({ personOrder: order, devices, kind, sandboxConfigured });
  // A person's order never names a Local VM. That place belongs to a bot's own order.
  const place = resolved.first?.place === "this_computer" || resolved.first?.place === "cloud" ? resolved.first.place : null;
  return { first: place, key: place === "this_computer" ? resolved.first?.key ?? null : null };
}

/** True when a routine's first usable entry is a computer. Cloud counts as
 * available here; the turn itself passes the real sandbox flag. */
export function routineUsesComputer(order: readonly string[], devices: readonly ComputerOrderDevice[]): boolean {
  return resolveComputerOrder({ personOrder: order, devices, kind: "routine", sandboxConfigured: true }).first?.place === "this_computer";
}
