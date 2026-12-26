// @ts-nocheck
/** The two paths a person chooses for one of their own MCP servers (#9928):
 * a port of a computer they enrolled for remote access, and an address of their
 * private network. Whether each is open for them right now, whether this bot may
 * use it, and how a call is dialed. Everything is asked for the person of the
 * turn: their own enrolled computers (never one a colleague shared), their own
 * desktop tunnel, their own rules.
 *
 * - `enrolled`: the call goes over their remote session on that computer
 *   (server/remote-support/host-computer-router.ts), under the rules a bot meets
 *   there already: Always, Ask every time or Never, and which bots may use it.
 * - `network`: the call is opened by the Sagax app on their own computer
 *   (server/desktop/desktop-egress.ts), under that computer's rule and its
 *   option "Route traffic through this computer". Never from this server. */
import type { PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { hostOwnedByPerson, unattendedHostOnline, type UnattendedHostRow } from "../../shared/remote-unattended-host.ts";
import { deviceAskContext } from "../desktop/desktop-model-grant.ts";
import type { PersonalMcpViaRefusal } from "../people/personal-mcp-address.ts";
import { attachViaRoute, viaRouteReady } from "../people/personal-mcp-route.ts";
import { withinLimit } from "../remote-support/host-gateway-bound.ts";
import { personalServerStillSaved } from "./personalTailnetRoute.ts";
export type Host = Record<string, any>;

/** A host list answers for this long, then is asked again; one that cannot be
 * read keeps the last answer a little longer than a host may stay silent. */
const HOSTS_FRESH_MS = 30_000;
const HOSTS_KEPT_MS = 5 * 60_000;
const HOSTS_WAIT_MS = 5_000;
/** An enrolled computer opens a session, waits its turn, then opens the port;
 * and on either path the person may have a card to answer first. */
const VIA_OPEN_MS = 100_000;

type Listed = { at: number; rows: UnattendedHostRow[]; asking?: Promise<void> };
const hostLists = new WeakMap<object, Map<string, Listed>>();

/** The computers this person enrolled themselves. With no Perspicax subject for
 * them nothing says whose a host is, so none is theirs. */
export async function ownEnrolledHosts(host: Host, principalId: string): Promise<UnattendedHostRow[]> {
  const source = host.unattendedHosts;
  const sub = host.perspicaxSubOf?.(principalId) ?? null;
  if (!source || !sub) return [];
  let lists = hostLists.get(source);
  if (!lists) hostLists.set(source, lists = new Map());
  const known: Listed = lists.get(principalId) ?? { at: 0, rows: [] };
  if (lists.size > 500) lists.clear();
  lists.set(principalId, known);
  if (Date.now() - known.at >= HOSTS_FRESH_MS) {
    known.asking ??= Promise.resolve().then(() => source.list({ principalId })).then((listed) => {
      if (!listed.available) return;
      known.at = Date.now();
      known.rows = listed.hosts.filter((row) => row.state === "enrolled" && !row.sharedBy && hostOwnedByPerson(row, sub));
    }).catch(() => undefined).finally(() => { known.asking = undefined; });
    await withinLimit(known.asking, HOSTS_WAIT_MS, undefined);
  }
  return Date.now() - known.at < HOSTS_KEPT_MS ? known.rows : [];
}

/** Whether the chosen path is open for this person right now, whatever the bot. */
export async function personalViaState(host: Host, principalId: string | null | undefined, via: PersonalMcpVia): Promise<true | PersonalMcpViaRefusal> {
  if (via.path === "network") {
    if (!principalId || host.desktopTunnels?.connected?.(principalId) !== true) return "network_computer_off";
    return host.workplacePreference?.(principalId)?.network === "off" ? "network_routing_off" : true;
  }
  const row = principalId ? (await ownEnrolledHosts(host, principalId)).find((one) => one.hostId === via.hostId) : undefined;
  if (!row || !unattendedHostOnline(row)) return "enrolled_off";
  return host.remoteHostAccess?.get(principalId, via.hostId) === "never" ? "path_not_allowed" : true;
}

type Caller = { principalId: string; botId: string; threadId: string; via: PersonalMcpVia };

/** The person's rule for the computer behind that path, for this bot. */
function viaAccess(host: Host, { principalId, botId, threadId, via }: Caller): "always" | "ask" | "never" {
  if (!botId || !threadId) return "never";
  if (via.path === "network") return host.desktopBridges.accessFor(principalId, host.desktopTunnels.selectedBridge(principalId));
  const scope = host.remoteHostSharing.botScope(principalId, via.hostId);
  const bot = host.store.bot(botId);
  // All bots is every bot of the person; another person's bot only by name
  if (scope ? !scope.includes(botId) : !bot || host.effectiveBotOwner(bot)?.trim().toLowerCase() !== principalId) return "never";
  return host.remoteHostAccess.get(principalId, via.hostId);
}

/** Whether a call of this bot may take that path. Ask every time raises one card
 * per computer for the turn, and its answer, a refusal too, ends with the turn:
 * the answers are the turn's own (`deviceAskContext`), so its other requests on
 * the same desktop wait on the same one. The rule itself is read at every call. */
async function personalViaAllowed(host: Host, caller: Caller): Promise<boolean> {
  const access = viaAccess(host, caller);
  if (access !== "ask") return access === "always";
  const { principalId, botId, threadId, via } = caller;
  // no context: the turn is someone else's, whom this person pays for. Paying is
  // no agreement to open their own servers to it.
  const context = deviceAskContext({ botId, threadId }, principalId);
  if (!context) return false;
  if (via.path === "network") return host.desktopBridges.allows(principalId, host.desktopTunnels.selectedBridge(principalId), context);
  const key = `${principalId}/host:${via.hostId}`;
  let answer = context.answers!.get(key);
  if (!answer) {
    answer = Promise.resolve(host.remoteHostBotGate({ botId, threadId, principalId, hostId: via.hostId })).then((refusal) => refusal === null, () => false);
    context.answers!.set(key, answer);
  }
  return answer;
}

/** Before a turn mounts such a server: the rule does not refuse this bot, and a
 * session is open on the enrolled computer, so the engine's first call does not
 * wait for one. Later turns do not wait: a call opens a session again. On Ask
 * every time nothing is opened or asked here, before the turn has begun: its
 * first call raises the card. */
const opened = new Set<string>();
export async function openPersonalVia(host: Host, caller: Caller): Promise<true | PersonalMcpViaRefusal> {
  const access = viaAccess(host, caller);
  if (access === "never") return "path_not_allowed";
  if (caller.via.path === "network" || access === "ask") return true;
  const { principalId, botId, via } = caller;
  const key = `${principalId}\u0000${via.hostId}`;
  if (host.hostComputers.hasSession(principalId, via.hostId)) { opened.add(key); return true; }
  const opening = host.hostComputers.sessionOn(principalId, botId, via.hostId).catch(() => ({ error: "" }));
  if (opened.has(key)) return true;
  if ("error" in await opening) return "enrolled_off";
  opened.add(key);
  return true;
}

/** Whether this launch can dial that path, wiring it at the first question like
 * the tailnet's (personalTailnetRoute.ts). */
export function personalViaRouteReady(host: Host, path: PersonalMcpVia["path"]): boolean {
  if (viaRouteReady(path)) return true;
  if (path === "enrolled" ? !host.hostComputers?.connectPort : !host.desktopTunnels) return false;
  const guarded = async (principalId: string, conversation: string, via: PersonalMcpVia) => {
    const [botId = "", threadId = ""] = conversation.split("\u0000");
    const state = await personalViaState(host, principalId, via);
    if (state !== true) throw new Error(state === "network_routing_off" ? "network routing through your computer is off" : "the computer that reaches your MCP server is not answering right now");
    if (!await personalViaAllowed(host, { principalId, botId, threadId, via })) throw new Error("your rule for that computer keeps this bot out of it");
    return botId;
  };
  attachViaRoute(path, {
    direct: true,
    openMs: VIA_OPEN_MS,
    ...(path === "enrolled" ? { oneAtATime: true } : {}),
    saved: (principalId, server, url, via) => personalServerStillSaved(host, principalId, server, url, via),
    dial: async ({ principalId, url, conversation, via }) => {
      const botId = await guarded(principalId, conversation, via);
      const target = new URL(url);
      const port = Number(target.port || (target.protocol === "https:" ? 443 : 80));
      if (via.path === "network") return host.desktopTunnels.open(principalId, target.hostname.replace(/^\[|\]$/g, ""), port);
      const out = await host.hostComputers.connectPort(principalId, botId, via.hostId, port);
      if ("error" in out) throw new Error(out.error);
      return out;
    },
  });
  return true;
}
