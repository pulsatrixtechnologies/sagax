// @ts-nocheck
/** mountPersonalMcp (#1388). Pure move from server/index.ts. */
import { personalMcpPrecheck } from "../turns/turn-mounts.ts";
export type Host = Record<string, any>;

export function createMountPersonalMcp(getHost: () => Host): any {
async function mountPersonalMcp(   integrations: NonNullable<SendTurnInput["integrations"]>,   input: { botId: string; threadId: string; generation: string; customMcp: boolean; principal: string | null }, ) {
  const host = getHost();
  // GitHub servers left out: the person has no GitHub connection (the
  // turn's prompt says so, githubWithheldPrompt), as mountPluginMcp does.
  const githubWithheld: string[] = [];

  if (host.IDENTITY.kind !== "perspicax" || !input.customMcp || !input.principal) return { githubWithheld };
  const principalId = input.principal.trim().toLowerCase();
  let servers: Record<string, PersonalMcpServer>;
  try { servers = host.personConnections.servers(principalId); } catch { return { githubWithheld }; }
  const github = host.personGithub(principalId);
  // lot 4: a name the organization declares for this person is theirs
  // (organization > Me); mountPluginMcp mounts it next.
  const orgClaimed = host.orgCapabilities.claimedNames(principalId);
  for (const [name, server] of Object.entries(servers)) {
    // server/turns/turn-mounts.ts, shared with the capabilities resolver: off, a
    // name the turn already has, a reserved name, no environment for a
    // command, no GitHub connection or token: not mounted
    const check = personalMcpPrecheck(name, server, { taken: (taken) => Object.hasOwn(integrations.custom ?? {}, taken) || orgClaimed.has(taken), hasEnvironment: Boolean(host.userSandbox), github });
    if ("skip" in check) {
      if (check.skip === "needs_github") githubWithheld.push(name);
      continue;
    }
    if (check.mount === "stdio") {
      // stopped before answering anything in the last 30 min (#3181): not mounted
      const spec = { argv: [server.command, ...server.args], env: server.env };
      if (server.kind === "stdio" && host.stdioRelay?.startFailed(principalId, name, spec)) continue;
      // #5976: a turn never waits on a relayed server's start. Mount only
      // when a kept initialize and tool list are ready; otherwise warm in
      // the background and the late server joins the next turn.
      if (server.kind === "stdio" && host.stdioRelay && !host.stdioRelay.hasKept(principalId, input.botId, name, spec)) {
        host.stdioRelay.warm({ principalId, botId: input.botId, threadId: input.threadId, server: name, spec });
        continue;
      }
      integrations.custom = { ...integrations.custom, [name]: host.personalStdioIntegration(input.botId, input.threadId, input.generation, principalId, name) };
      continue;
    }
    if (server.kind !== "remote") continue;
    let headers = check.headers;
    // Checked again at each mount (cached): a name that now resolves to a
    // private address is not handed to the engine on this host.
    if (await host.personalHostRefusalCached(server.url)) continue;
    if (server.auth === "oauth") {
      const manager = host.personOAuth(principalId);
      const spec = { [name]: host.personalRemoteSpec(server) };
      await manager.refreshDue(spec).catch(() => undefined);
      const signed = manager.withAuthHeaders(spec)[name]!;
      if (!("url" in signed) || !Object.keys(signed.headers).length) continue;
      headers = signed.headers;
    }
    integrations.custom = { ...integrations.custom, [name]: { type: server.type, url: server.url, headers } };
  }
  return { githubWithheld };
}
  return mountPersonalMcp;
}
