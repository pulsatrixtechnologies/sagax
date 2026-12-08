// Where a turn starts when the bot has its own computer order (D-20261207-056).
// A list that names cloud keeps the turn on Auto, so computer_select can still
// move. A list that does not is fixed on the first usable place. When nothing
// in that fixed selection can be used, the turn stays on the first computer
// that has a key, so the work does not run on a machine outside the selection.
// Pure.
import type { FixedWorksOn } from "./auto-computer.ts";
import { effectiveBotOrder, resolveComputerOrder, VM_TOKEN, type ComputerOrderCandidate, type ComputerOrderDevice, type ComputerOrderKind, type ComputerOrderResolution } from "../../shared/computer-order.ts";

export interface AdmitBotOrder {
  works: { auto: boolean; fixed?: FixedWorksOn };
  /** For autoStartTarget. `only` closes the open fallback. */
  order: { first: "this_computer" | "local_vm" | "cloud" | null; only: true } | null;
  /** A computer to pin. An unusable pin is not fromOrder. */
  pinKey: string | null;
  fromOrder: boolean;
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
  let works = input.works;
  if (tokens.includes("cloud")) works = { auto: true };
  else if (first?.place === "local_vm") works = { auto: false, fixed: "vm" };
  else if (first?.place === "this_computer") works = { auto: false, fixed: "local" };
  else works = { auto: false, fixed: tokens.length === 1 && tokens[0] === VM_TOKEN ? "vm" : "local" };
  const usablePin = Boolean(first?.usable && first.key && (first.place === "this_computer" || first.place === "local_vm"));
  const held = !usablePin && !works.auto ? heldComputer(tokens, resolved, input.devices) : null;
  return {
    works,
    order: works.auto ? { first: first?.place ?? null, only: true } : null,
    pinKey: usablePin ? first!.key : held?.key ?? null,
    fromOrder: usablePin,
  };
}
