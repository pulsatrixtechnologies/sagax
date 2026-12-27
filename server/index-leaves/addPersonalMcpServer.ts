// @ts-nocheck
/** addPersonalMcpServer (#1388). Pure move from server/index.ts. */
import { sharedPersonalNameRefusal } from "../mcp/mcp-personal-shared-guard.ts";
import { parsePersonalMcpInput, personalMcpAddressAnswer, personalMcpOnTailnet, personalMcpOwnComputer, personalMcpPrivateAllowed } from "../people/person-connections.ts";
import { personalTailnetConnected } from "../people/personal-tailnet.ts";
import { personalViaState } from "./personalViaPath.ts";
import { personalOwnComputerState } from "./personalOwnComputer.ts";
export type Host = Record<string, any>;

export function createAddPersonalMcpServer(getHost: () => Host): any {
/** `check`: only whether it could be added; nothing is saved. */
async function addPersonalMcpServer(principalId: string, body: unknown, keepSignIn = false, check?: true) {
  const host = getHost();
  const { PersonConnectionsError } = host;

  const { name, server } = parsePersonalMcpInput(body, Date.now(), personalMcpPrivateAllowed());
  if (server.kind === "remote") {
    // A tailnet address belongs to one person: their bots reach it through
    // their own node, so their node has to exist here and be on that network.
    // The lab flag (a test or a lab install) skips the whole private rule,
    // tailnet included. The route is the one the mount will take, from the
    // one function both read (personalMcpRoute).
    const lab = personalMcpPrivateAllowed();
    const onOwnComputer = !lab && !server.via && personalMcpOwnComputer(server.url);
    // An OAuth sign-in is probed from this host, and a loopback address is not
    // dialled from here (their computer answers it, through their own tunnel):
    // the probe would ask whatever holds that port on the Sagax host. A token is
    // what a server on their computer uses, and it rides along untouched.
    if (onOwnComputer && server.auth === "oauth") {
      throw new PersonConnectionsError("A server on your own computer signs in with a token or not at all: this server cannot probe an OAuth address that only your computer can reach.", "oauth_on_computer");
    }
    const ownComputer = onOwnComputer && personalOwnComputerState(host, principalId);
    const tailnet = !lab && personalMcpOnTailnet(server.url) && personalTailnetConnected({
      dataDir: host.DATA_DIR,
      organization: host.IDENTITY?.kind === "perspicax",
      principalId,
    });
    const answer = await personalMcpAddressAnswer(server.url, { allowPrivate: lab, tailnet, ownComputer, personal: true,
      // the path they chose, open for them now or why not
      ...(server.via ? { via: server.via, pathState: await personalViaState(host, principalId.trim().toLowerCase(), server.via) } : {}) });
    // their network, reached or not: a server with no environment can never
    // reach it, so the person hears that instead of "connect Tailscale"
    const theirNetwork = answer.route === "tailnet" || answer.refusal?.reason === "tailnet_off";
    if (theirNetwork && !host.userSandbox) {
      throw new PersonConnectionsError("A server on your Tailscale network is reached through your own server environment, and this server has none. Add an https address instead.", "no_environment", 409);
    }
    // the code is what a screen words in its own language (src/lib/my-connections.ts)
    if (answer.refusal) throw new PersonConnectionsError(answer.refusal.message, answer.refusal.reason ?? "unresolved");
  }
  // one rule for every server (shared/mcp-reserved-names.ts)
  if (host.reservedMcpName(name)) throw new PersonConnectionsError("That name is reserved by Sagax. Choose another one.", "invalid_name");
  // Lot B: a personal key must never share a name with installation config.
  const sharedClash = sharedPersonalNameRefusal(name, Object.keys(host.cfg.mcpServers ?? {}));
  if (sharedClash) throw new PersonConnectionsError(sharedClash, "name_taken", 409);
  if (server.kind === "stdio" && !host.userSandbox) {
    throw new PersonConnectionsError("This server has no server environments, so a command cannot run for you here. Add a remote host.server (an https address) instead.", "no_environment", 409);
  }
  if (check) { host.personConnections.room(principalId, name); return; }
  host.personConnections.add(principalId, name, server);
  if (server.kind === "remote" && server.auth === "oauth" && !keepSignIn) {
    const manager = host.personOAuth(principalId);
    await manager.forget(name).catch(() => undefined);
    await manager.probe(name, host.personalRemoteSpec(server), AbortSignal.timeout(10_000)).catch(() => undefined);
  }

}
  return addPersonalMcpServer;
}
