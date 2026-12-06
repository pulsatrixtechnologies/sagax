// @ts-nocheck
/** Whether one person's own computer can be asked for a port of its own right
 * now, for a personal MCP server they saved there, or why not. Read from that
 * person's own desktop tunnel and their own option, never anyone else's.
 *
 * - `computer_off`: no desktop of theirs is connected to this server.
 * - `computer_outdated`: the app on it is from before it could open such a port
 *   (server/desktop/desktop-egress.ts, `OWN_MCP_HEADER`): it refuses every
 *   loopback, so their row says to update instead of a server that fails at
 *   every call.
 * - `computer_network_off`: their option "Route traffic through this computer"
 *   is off. The option governs every connection a bot makes through their
 *   computer; a personal MCP server there is one of them, so it stays out of
 *   their turns and their row says which switch to turn, rather than this
 *   server opening a way around a setting of theirs. */
import type { PersonalMcpComputerRefusal } from "../people/person-connections.ts";
export type Host = Record<string, any>;

export function personalOwnComputerState(host: Host, principalId: string | null | undefined): true | PersonalMcpComputerRefusal {
  if (!principalId || host.desktopTunnels?.connected?.(principalId) !== true) return "computer_off";
  if (host.desktopTunnels.opensOwnMcp?.(principalId) !== true) return "computer_outdated";
  if (host.workplacePreference?.(principalId)?.network === "off") return "computer_network_off";
  return true;
}
