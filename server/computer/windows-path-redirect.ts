// #6241: Bots on Workspace Auto start every turn in the person's server
// environment (#2670). Their first file or shell call on a path that only
// exists on the person's own computer (a Windows drive letter while the
// server environment is Linux) used to fail there with the computer_select
// refusal, on almost every turn.
//
// This module decides that move: a server environment tool call that names a
// Windows path moves the turn to this_computer before it runs, the same
// switch computer_select would have made, audited the same way, on the
// machine their words already named or the one that is connected. The call is
// one step of the work the person asked for, so the switch costs no move of
// the turn's budget (#2736 counts the bot's own moves).
//
// The move lives here, not in the sandbox route, so that route stays the size
// its line pin allows (scripts/testing/file-size-ratchet.test.ts).

import { windowsPathRedirect, type AutoComputerState } from "./auto-computer.ts";
import type { TurnComputer } from "./device-choice.ts";

/** The place record the move writes: the selection, and the machine it runs
 * on with its rows, as the turn keeps them (AutoComputerState). */
export type WindowsPathTurnRecord = Pick<AutoComputerState, "selected"> & { device?: string; computers?: readonly { key: string; name: string; online: boolean }[] };

/** What the move needs from the turn's server: the person's environment and
 * whether their desktop app is connected, their computer rows, and the two
 * records of the internal environments handlers (server/routes/internal-environments-handlers.ts). */
export interface WindowsPathMoveDeps {
  /** The person their server environment belongs to, or null. */
  ownerId: string | null;
  desktopConnected: (person: string) => boolean;
  /** The person's computer rows, live or remembered, with their access. */
  computers: () => readonly TurnComputer[];
  /** Make the switch the way computer_select makes it: audited, machine kept. */
  select: (args: { target: "this_computer"; computer?: string; reason: string }) => { ok: boolean; text?: string; target?: string; device?: string };
  /** Record the switch and the machine on the turn. */
  setTurnWorkplaceAuto: (threadId: string, next: WindowsPathTurnRecord) => void;
}

/** The move for one server environment tool call of an Auto turn:
 * null when nothing moved (the call stays where the turn is),
 * { ok: false, text } when the switch could not be made (the call answers
 * with that line), { ok: true, text } when the turn moved: the call does not
 * run in the server environment, where its path is not; it answers with the
 * line that sends it to their computer (the sagax-desktop tools). The
 * arguments of the call are what the path check reads. */
export function moveAutoTurnToWindowsPath(
  autoState: Pick<AutoComputerState, "selected" | "desktopMounted"> & WindowsPathTurnRecord | null,
  capability: { threadId: string },
  deps: WindowsPathMoveDeps,
  toolName: string,
  argumentsValue: unknown,
): { ok: boolean; text?: string } | null {
  if (!autoState) return null;
  const threadId = capability.threadId;
  // A path quoted in the file contents says nothing about where to write it.
  const destination = toolName === "write_file"
    ? (argumentsValue as { path?: unknown } | null)?.path
    : argumentsValue;
  if (!windowsPathRedirect(autoState, Boolean(deps.ownerId && deps.desktopConnected(deps.ownerId)), destination)) return null;
  // Which of their machines the work runs on: the one their words already
  // named, else the one that is connected. Never a second machine silently:
  // an offline row is said, as computer_select says it. A machine set to
  // Never allow is never chosen (D-20261129-009: the setting holds): the
  // turn does not move to it. Ask every time keeps its card at the bridge.
  const rows = deps.computers();
  const usable = (entry: TurnComputer) => entry.access !== "never";
  const machine = autoState.device
    ? rows.find((entry) => entry.key === autoState.device) ?? null
    : rows.find((entry) => entry.online && usable(entry)) ?? null;
  if (machine ? !usable(machine) : rows.some((entry) => entry.online && !usable(entry))) return null;
  // The machine goes by its device key, the identity of its one row: a name
  // may hold another's ("Nimbus", "PC de Nimbus"), a key never does.
  const moved = deps.select({
    target: "this_computer",
    ...(machine ? { computer: machine.key } : {}),
    reason: `${toolName} names a path on their computer`,
  });
  if (!moved.ok) return { ok: false, text: moved.text };
  // The switch and the machine go on the turn as one record, and the
  // caller's selection follows it.
  deps.setTurnWorkplaceAuto(threadId, {
    ...autoState,
    selected: (moved.target ?? autoState.selected) as AutoComputerState["selected"],
    ...(moved.device ? { device: moved.device, computers: rows } : {}),
  });
  autoState.selected = (moved.target ?? autoState.selected) as AutoComputerState["selected"];
  if (moved.device) autoState.device = moved.device;
  const name = rows.find((entry) => entry.key === autoState.device)?.name ?? machine?.name;
  return { ok: true, text: `${toolName} did not run in the server environment: its path is on the person's computer, and this turn now works there${name ? ` (${name})` : ""}. Call ${toolName} again with the sagax-desktop tools.` };
}