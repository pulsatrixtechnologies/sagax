// Where a turn starts when the bot has its own computer order (D-20261207-056).
// A list that names cloud keeps the turn on Auto, so computer_select can still
// move. A list that does not is fixed on the first usable place. Pure.
import type { FixedWorksOn } from "./auto-computer.ts";
import { effectiveBotOrder, resolveComputerOrder, VM_TOKEN, type ComputerOrderDevice, type ComputerOrderKind } from "../../shared/computer-order.ts";

export interface AdmitBotOrder {
  works: { auto: boolean; fixed?: FixedWorksOn };
  /** For autoStartTarget. `only` closes the open fallback. */
  order: { first: "this_computer" | "local_vm" | "cloud" | null; only: true } | null;
  /** A computer to pin. An offline pin is not fromOrder. */
  pinKey: string | null;
  fromOrder: boolean;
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
  const offline = !usablePin && !works.auto
    ? resolved.candidates.find((candidate) => (candidate.place === "this_computer" || candidate.place === "local_vm") && candidate.reason === "offline" && candidate.key)
    : null;
  return {
    works,
    order: works.auto ? { first: first?.place ?? null, only: true } : null,
    pinKey: usablePin ? first!.key : offline?.key ?? null,
    fromOrder: usablePin,
  };
}
