// #7933 review: where a routine will run, resolved on the server and read by
// the routine's pages (its Settings, the editor). A viewer who is not the
// owner sees none of the bot's computer entries: their computers are not this
// routine's, and a cloud-only bot is a server-side fact the client cannot
// know. What rides is the one entry the run starts on: its place and its
// reason when it cannot be used. No device name ever rides, whoever reads it.
import { routineRunPlace, type RoutinePlaceEntry } from "../../shared/routine-run-place.ts";
import { routinePlaceDevices } from "./routine-readiness-computers.ts";

export type Host = Record<string, any>;

/** The entry the run starts on, without any computer name, or null when the
 * server cannot read a place for it. The name is always null here; the type
 * keeps only the place a page may read. */
export type RoutineWirePlace = Omit<RoutinePlaceEntry, "name"> & { name: null };

/** The person a routine's turn works for: the bot owner, whose environment
 * and order the turn uses whatever runAs says (server/sandbox/
 * user-sandbox-routing.ts, server/turns/start-turn-prepare-admit.ts), else
 * the person it runs as. Lower case, "" when nobody is known. */
export function routineTurnPerson(host: Host, bot: unknown, routine: { botId?: string; runAs?: string }): string {
  const owner = typeof host.effectiveBotOwner === "function" ? host.effectiveBotOwner(bot) ?? "" : "";
  const runAs = typeof host.effectiveRunAs === "function" ? host.effectiveRunAs({ botId: routine.botId, ...(routine.runAs ? { runAs: routine.runAs } : {}) }) ?? "" : "";
  return String(owner || runAs).trim().toLowerCase();
}

export function routineWirePlace(host: Host, routine: { id?: string; botId?: string; runOn?: string; runAs?: string }): RoutineWirePlace | null {
  const bot = host.store?.bot?.(routine.botId);
  if (!bot) return null;
  const principal = routineTurnPerson(host, bot, routine) || null;
  const org = host.IDENTITY?.kind === "perspicax";
  const sandbox = Boolean(host.userSandbox);
  const cloudOnly = Boolean(org && sandbox && typeof host.cloudOnlyBot === "function" && host.cloudOnlyBot(bot.id));
  try {
    const order = org && sandbox && principal && typeof host.desktopBridges?.orderOf === "function" ? host.desktopBridges.orderOf(principal) : null;
    const devices = org && sandbox && principal && typeof host.desktopBridges?.devices === "function" ? routinePlaceDevices(host, principal) : [];
    if (!order && !devices.length) return null;
    const entries = routineRunPlace({
      runOn: routine.runOn ?? null,
      botComputer: bot.computer ?? null,
      botOrder: bot.computerOrder ?? null,
      personOrder: order,
      devices,
      sandboxConfigured: sandbox,
      hideNames: true,
      cloudOnly,
    });
    const used = entries.find((entry) => entry.used) ?? null;
    return used ? { token: used.token, place: used.place, name: null, used: true, reason: used.reason } : null;
  } catch {
    return null;
  }
}