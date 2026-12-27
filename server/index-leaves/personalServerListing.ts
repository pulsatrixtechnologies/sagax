// @ts-nocheck
/** personalServerListing (#1388). Pure move from server/index.ts. */
import { isGithubMcpServer } from "../github/github-mcp-token.ts";
import { personalHostRefusalReasonCached } from "./personalHostRefusalCached.ts";
import { ownEnrolledHosts } from "./personalViaPath.ts";
export type Host = Record<string, any>;

export function createPersonalServerListing(getHost: () => Host): any {
async function personalServerListing(principalId: string) {
  const host = getHost();

  const github = host.personGithub(principalId);
  const servers = host.personConnections.servers(principalId);
  return await Promise.all(host.personConnections.list(principalId).map(async (listing) => {
    const server = servers[listing.name]!;
    // A row on their tailnet or on their own computer answers with the mount's
    // own answer, not with its sign-in state: while this launch has no path into
    // their network, their node is off, or their computer is away, the mount
    // leaves the server out, so "connected" would be a promise nobody keeps.
    // Their row says which of those it is (`pathState`), once.
    let pathState: string | undefined;
    let tailnet = listing.kind === "remote" && listing.tailnet;
    if (listing.kind === "remote" && (listing.tailnet || listing.ownComputer || listing.via)) {
      // the same cached answer the turn uses, so the row and the turn never
      // disagree inside one minute; its route names the path too, so a public
      // name under ts.net (a Funnel) saved with no node of theirs reads as the
      // public address it is
      const answer = await host.personalHostAnswerCached(server.url, principalId, server.via);
      if (tailnet) tailnet = answer.route === "tailnet" || answer.reason === "tailnet_off" || answer.reason === "route_not_ready";
      if (answer.refused) pathState = personalHostRefusalReasonCached(host, principalId, server.url, server.via);
    }
    // the enrolled computer by its name, never its id
    const computer = listing.via?.path === "enrolled" ? (await ownEnrolledHosts(host, principalId)).find((one) => one.hostId === listing.via.hostId)?.hostname : undefined;
    const row = { ...listing, ...(listing.kind === "remote" ? { tailnet } : {}), ...(computer ? { computer } : {}), ...(pathState ? { pathState } : {}) };
    if (server.kind !== "remote") {
      const startError = server.kind === "stdio" && host.stdioRelay?.startFailureDetail
        ? host.stdioRelay.startFailureDetail(principalId, listing.name, { argv: [server.command, ...server.args], env: server.env })
        : undefined;
      return {
        ...row,
        auth: "none" as const,
        authState: host.userSandbox ? "ready" : "no_environment",
        ...(startError && typeof startError.status === "string" ? { startError } : {}),
      };
    }
    if (server.auth === "github") return { ...row, authState: github ? "connected" : "needs_github" };
    if (server.auth === "token") return { ...row, authState: server.token ? "connected" : "needs_token" };
    // #3392: an address on GitHub with no sign-in goes with the person's
    // GitHub connection (personalMcpPrecheck)
    if (server.auth === "none") return { ...row, authState: isGithubMcpServer({ type: server.type, url: server.url, headers: {} }) ? (github ? "connected" : "needs_github") : "ready" };
    const manager = host.personOAuth(principalId);
    const status = manager.status(listing.name, host.personalRemoteSpec(server));
    return {
      ...row,
      authState: status?.auth === "connected" ? "connected" : status?.auth === "expired" ? "expired" : status?.auth === "error" ? "error" : "needs_sign_in",
      ...(status?.authError ? { authError: status.authError } : {}),
      ...(manager.pendingFor(listing.name) ? { authPending: true } : {}),
      ...(status?.authClient === "needed" ? { authClient: "needed" } : {})
    };
  }));

}
  return personalServerListing;
}
