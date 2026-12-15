// Where a turn starts when the bot has its own computer order (D-20261207-056).
// One place stays fixed there: the desktop proxy stays, and the cloud is not
// mounted beside it. Several places stay Auto. The order chooses the start,
// and computer_select may move only to a place the order names. When nothing
// in the selection can be used, the turn stays on the first computer that has
// a key, so the work does not run on a machine outside the selection and does
// not fall through to the cloud. Pure.
import type { FixedWorksOn } from "./auto-computer.ts";
import { effectiveBotOrder, resolveComputerOrder, VM_TOKEN, type ComputerOrderCandidate, type ComputerOrderDevice, type ComputerOrderKind, type ComputerOrderResolution } from "../../shared/computer-order.ts";

export interface AdmitBotOrder {
  works: { auto: boolean; fixed?: FixedWorksOn };
  /** For autoStartTarget. `only` closes the open fallback. */
  order: { first: "this_computer" | "local_vm" | "cloud" | null; only: true } | null;
  /** A computer to pin. An unusable pin is not fromOrder. */
  pinKey: string | null;
  fromOrder: boolean;
  /** Places computer_select may move to. The rest of the turn stays closed. */
  places: Array<"this_computer" | "local_vm" | "cloud">;
}

const HELD_REASONS = new Set(["offline", "never", "ask", "unknown"]);

function heldReason(candidate: ComputerOrderCandidate | undefined): candidate is ComputerOrderCandidate {
  return Boolean(candidate?.key && candidate.reason && HELD_REASONS.has(candidate.reason));
}

/** The first computer of a closed selection that cannot be used, in list order.
 * An unregistered computer key is kept: expansion drops it, and dropping it
 * used to leave the turn with no pin. */
function heldComputer(
  tokens: readonly string[],
  resolved: ComputerOrderResolution,
  devices: readonly ComputerOrderDevice[],
): ComputerOrderCandidate | null {
  const known = new Set(devices.map((device) => device.key));
  const pending = [...resolved.candidates];
  for (const token of tokens) {
    if (token.startsWith("computer:") && !known.has(token.slice("computer:".length))) {
      const key = token.slice("computer:".length);
      return { token, place: "this_computer", key, usable: false, reason: "unknown" };
    }
    if (token.startsWith("computer:")) {
      const candidate = pending[0]?.token === token ? pending.shift() : undefined;
      if (heldReason(candidate)) return candidate;
      continue;
    }
    if (token === "computers") {
      while (pending[0]?.token.startsWith("computer:")) {
        const candidate = pending.shift();
        if (heldReason(candidate)) return candidate;
      }
      continue;
    }
    if (token === VM_TOKEN) {
      const candidate = pending[0]?.token === token ? pending.shift() : undefined;
      if (heldReason(candidate) && (candidate.place === "this_computer" || candidate.place === "local_vm")) return candidate;
    }
  }
  return null;
}

/** Places the order names, in list order, without duplicates. */
function placesOf(tokens: readonly string[]): Array<"this_computer" | "local_vm" | "cloud"> {
  const places: Array<"this_computer" | "local_vm" | "cloud"> = [];
  const push = (place: "this_computer" | "local_vm" | "cloud") => { if (!places.includes(place)) places.push(place); };
  for (const token of tokens) {
    if (token === "computers" || token.startsWith("computer:")) push("this_computer");
    else if (token === VM_TOKEN) push("local_vm");
    else if (token === "cloud") push("cloud");
  }
  return places;
}

/** Where a selection with no usable place still starts, so Auto does not
 * fall through to a place the order left out. */
function closedStart(tokens: readonly string[]): "this_computer" | "local_vm" | null {
  if (tokens.includes("cloud")) return null;
  if (tokens.includes("computers") || tokens.some((token) => token.startsWith("computer:"))) return "this_computer";
  if (tokens.includes(VM_TOKEN)) return "local_vm";
  return null;
}

/** Null: this turn keeps the person's order. Off, a forced cloud, and a turn
 * with no bot selection stay on that path. */
export function admitBotOrder(input: {
  bot: { computer?: string | null; computerOrder?: readonly string[] | null };
  works: { auto: boolean; fixed?: FixedWorksOn };
  personOrder: readonly string[] | null;
  devices: readonly ComputerOrderDevice[];
  kind: ComputerOrderKind;
  sandboxConfigured: boolean;
}): AdmitBotOrder | null {
  if (input.works.fixed === "off" || input.works.fixed === "browser") return null;
  const tokens = effectiveBotOrder(input.bot);
  if (!tokens) return null;
  const resolved = resolveComputerOrder({
    personOrder: input.personOrder,
    botOrder: tokens,
    devices: input.devices,
    kind: input.kind,
    sandboxConfigured: input.sandboxConfigured,
  });
  const first = resolved.first;
  const places = placesOf(tokens);
  // One place is that place. Several places, or any list that names cloud,
  // stay Auto so the next listed place can be reached.
  let works: { auto: boolean; fixed?: FixedWorksOn } = { auto: true };
  if (!tokens.includes("cloud") && places.length < 2) {
    if (first?.place === "local_vm" || (tokens.length === 1 && tokens[0] === VM_TOKEN)) works = { auto: false, fixed: "vm" };
    else works = { auto: false, fixed: "local" };
  }
  const usablePin = Boolean(first?.usable && first.key && (first.place === "this_computer" || first.place === "local_vm"));
  const held = !usablePin && !first ? heldComputer(tokens, resolved, input.devices) : null;
  return {
    works,
    order: works.auto ? { first: first?.place ?? held?.place ?? closedStart(tokens), only: true } : null,
    pinKey: usablePin ? first!.key : held?.key ?? null,
    // The person's open-order move would add cloud and computers this
    // selection left out. computer_select moves inside `places` instead.
    fromOrder: false,
    places,
  };
}
