// @ts-nocheck
/** mountPersonalMcp (#1388). Pure move from server/index.ts. */
import { personalMcpPrecheck } from "../turns/turn-mounts.ts";
import { mountTailnetUrl } from "../people/personal-mcp-route.ts";
import { personalMcpDialUrl } from "../people/personal-mcp-path.ts";
import { openPersonalVia } from "./personalViaPath.ts";
import { START_WARM_MS, START_WARM_WAIT_PERSON_MS } from "../sandbox/sandbox-stdio-mcp.ts";
import type { PersonalMcpLeftOutReason } from "../people/person-connections.ts";
export type Host = Record<string, any>;

export function createMountPersonalMcp(getHost: () => Host): any {
async function mountPersonalMcp(   integrations: NonNullable<SendTurnInput["integrations"]>,   input: { botId: string; threadId: string; generation: string; customMcp: boolean; principal: string | null; onComputer?: boolean; ownComputerMcp?: boolean; unattended?: boolean; deadlineAt?: number; warmOnly?: boolean }, ) {
  const host = getHost();
  // GitHub servers left out: the person has no GitHub connection (the
  // turn's prompt says so, githubWithheldPrompt), as mountPluginMcp does.
  const githubWithheld: string[] = [];
  // #5976: servers still warming when this turn's wait ended; the turn's
  // note tells the bot they are starting.
  const starting: string[] = [];
  // Servers the address check left out of this turn, each with its reason (their
  // network is off, this launch has no path into it yet, their computer is away
  // or this turn does not work on it, a private address):
  // the one list the turn's MCP section says (customMcpPrompt), so a turn never
  // ends silent about a server it left out.
  const leftOut: Array<{ name: string; reason: PersonalMcpLeftOutReason }> = [];
  // Whether this turn's network leaves from the person's own computer: its
  // Workspace fixed there (the turn says so) and an egress proxy on this server
  // to carry it (turnNetworkProxy gives none without one).
  const onComputer = input.onComputer === true && Boolean(host.egressProxy);

  if (host.IDENTITY.kind !== "perspicax" || !input.principal) return { githubWithheld, starting, leftOut };
  const principalId = input.principal.trim().toLowerCase();
  // A turn that mounts none of their servers says so too: no port of their
  // computer stays open from a turn before it.
  const none = () => {
    host.egressProxy?.ownComputerPorts?.(input.threadId, principalId, input.botId, []);
    return { githubWithheld, starting, leftOut };
  };
  if (!input.customMcp) return none();
  let servers: Record<string, PersonalMcpServer>;
  try { servers = host.personConnections.servers(principalId); } catch { return none(); }
  const github = host.personGithub(principalId);
  // lot 4: a name the organization declares for this person is theirs
  // (organization > Me); mountPluginMcp mounts it next.
  const orgClaimed = host.orgCapabilities.claimedNames(principalId);
  const waitMs = input.unattended ? START_WARM_MS : START_WARM_WAIT_PERSON_MS;
  // #6000: start every warm first, then wait once on the turn's shared
  // deadline (personal and plugin mounts share one clock).
  const budgetMs = input.deadlineAt !== undefined ? Math.max(0, input.deadlineAt - Date.now()) : waitMs;
  let closed = false;
  const waitUntil = Date.now() + budgetMs;
  // the servers behind a path the person chose, being opened (#9928)
  const paths: Array<{ name: string; work: Promise<void>; settled: () => boolean }> = [];
  const pending: Array<{ name: string; spec: { argv: string[]; env: Record<string, string> | undefined } }> = [];
  // The ports of their own computer this turn mounts a server on: the only
  // ports of that computer's loopback the egress proxy will ask their desktop
  // for, and only for this person in this thread (kept per bot, checked per
  // thread and person: server/desktop/desktop-egress.ts `ownComputerPorts`).
  const computerPorts: number[] = [];
  const mount = (name: string, spec: McpServerSpec) => {
    integrations.custom = { ...integrations.custom, [name]: spec };
    const minutes = servers[name]?.callTimeoutMinutes;
    if (minutes) integrations.customTimeouts = { ...integrations.customTimeouts, [name]: minutes * 60_000 };
  };
  for (const [name, stored] of Object.entries(servers)) {
    if (!stored.enabled) continue;
    const server = host.personConnections.runtimeServer?.(principalId, name, stored) ?? stored;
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
      // #5976: mount once initialize is kept (started-once). Otherwise warm
      // and join the shared wait below.
      if (server.kind === "stdio" && host.stdioRelay && !host.stdioRelay.hasKept(principalId, input.botId, name, spec)) {
        // M-20261207-063: a warm starts nothing in the person's environment
        if (input.warmOnly) continue;
        host.stdioRelay.warm({ principalId, botId: input.botId, threadId: input.threadId, server: name, spec });
        pending.push({ name, spec });
        continue;
      }
      mount(name, host.personalStdioIntegration(input.botId, input.threadId, input.generation, principalId, name));
      continue;
    }
    if (server.kind !== "remote") continue;
    let headers = check.headers;
    if (server.via) {
      // A computer they enrolled, or their private network: the address is
      // judged, the bot's right to that computer asked and its session opened
      // beside the turn. What is not ready when the turn's wait ends is listed
      // as starting, and the next turn has it. A warm starts nothing.
      if (input.warmOnly) continue;
      let done = false;
      const open = async () => {
        const answer = await host.personalHostAnswerCached(server.url, principalId, server.via);
        if (answer.refused) return answer.reason ?? "private_address";
        const ready = await openPersonalVia(host, { principalId, botId: input.botId, threadId: input.threadId, via: server.via });
        if (ready !== true) return ready;
        return await mountTailnetUrl({ principalId, server: name, url: server.url, via: server.via, conversation: `${input.botId}\u0000${input.threadId}` }) ?? "enrolled_off";
      };
      const work = open().catch(() => "enrolled_off").then((out) => {
        if (closed) return;
        done = true;
        if (typeof out === "string") leftOut.push({ name, reason: out });
        else mount(name, { type: server.type, url: out.url, headers: { ...headers, ...out.headers } });
      });
      paths.push({ name, work, settled: () => done });
      continue;
    }
    // Checked again at each mount (cached, and per person): a name that now
    // resolves to a private address is not handed to the engine on this host,
    // and a tailnet address is handed over only for the person it belongs to.
    // The route this mount takes comes from the same answer (`answer.route`).
    const answer = await host.personalHostAnswerCached(server.url, principalId);
    if (answer.refused) {
      leftOut.push({ name, reason: answer.reason ?? "private_address" });
      continue;
    }
    // A server on the person's own computer is dialled through their desktop
    // tunnel, under a name only this turn's egress proxy answers: an engine that
    // never gets that proxy (`ownComputerMcp`) could only fail at every call, so
    // the server stays out of its turns, and the turn says why.
    if (answer.route === "computer" && input.ownComputerMcp !== true) {
      leftOut.push({ name, reason: "computer_engine" });
      continue;
    }
    // Only a turn whose network leaves from that computer has the proxy (its
    // Workspace fixed there, the egress proxy attached; an Auto turn has none).
    // On any other turn the Sagax host would dial the address itself and answer
    // it for itself, so the server stays out of that turn, and the turn says so.
    if (answer.route === "computer" && !onComputer) {
      leftOut.push({ name, reason: "computer_only" });
      continue;
    }
    if (server.auth === "oauth") {
      const manager = host.personOAuth(principalId);
      const spec = { [name]: host.personalRemoteSpec(server) };
      await manager.refreshDue(spec).catch(() => undefined);
      const signed = manager.withAuthHeaders(spec)[name]!;
      if (!("url" in signed) || !Object.keys(signed.headers).length) continue;
      headers = signed.headers;
    }
    // A server on their tailnet is dialed from inside their own environment
    // (server/people/personal-mcp-route.ts): the turn gets that loopback path
    // and its person's route key for this conversation, and their saved address stays
    // the address they see everywhere else. The route is the check's own
    // answer: the host never dials an address their node must dial.
    // A server on their own computer goes under the name their desktop tunnel
    // answers (server/desktop/desktop-egress.ts): an engine would otherwise
    // bypass the proxy for `127.0.0.1` and dial its own machine. In a lab the
    // route is always the host's, and the address is dialled as written.
    let url = answer.route === "computer" ? personalMcpDialUrl(server.url) : server.url;
    if (answer.route === "computer") computerPorts.push(Number(new URL(server.url).port || 80));
    if (answer.route === "tailnet") {
      // M-20261207-063: a warm mounts nothing that is dialled from the
      // person's environment; the real turn still does.
      if (input.warmOnly) continue;
      // the key is the conversation's, the same at every turn of it: an engine
      // kept warm keeps a key that works, however many turns it lives
      const routed = await mountTailnetUrl({ principalId, server: name, url: server.url, conversation: `${input.botId}\u0000${input.threadId}` });
      if (!routed) {
        leftOut.push({ name, reason: "route_not_ready" });
        continue;
      }
      url = routed.url;
      headers = { ...headers, ...routed.headers };
    }
    // An address the host dials itself goes with the public address its check
    // let through (cached five minutes per person, with the answer): Sagax's own
    // client connects there and never asks the name again, so a name that
    // answers a private address after the check reaches nothing private
    // (server/mcp/mcp-gate-config.ts `gateServer`, server/public-fetch.ts).
    const pinned = answer.route === "host" && answer.address ? { address: answer.address } : {};
    mount(name, { type: server.type, url, headers, ...pinned });
  }
  // said at every mount, an empty list included: a turn that mounts none of
  // them leaves no port of their computer open from the turn before
  host.egressProxy?.ownComputerPorts?.(input.threadId, principalId, input.botId, computerPorts);
  if (paths.length) {
    let timer;
    await Promise.race([Promise.all(paths.map((one) => one.work)), new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, waitUntil - Date.now())); })]);
    clearTimeout(timer);
    closed = true;
    for (const one of paths) if (!one.settled()) starting.push(one.name);
  }
  if (pending.length && host.stdioRelay) {
    // #5976: one shared deadline only (personal + plugin). No extra grace
    // after it: turn-2 relaunch no longer pays 30 s, so buying late warms
    // with another 1.5 s per mount on every turn is not worth it.
    await Promise.all(pending.map(({ name, spec }) => host.stdioRelay.waitKept(principalId, input.botId, name, spec, paths.length ? Math.max(0, waitUntil - Date.now()) : budgetMs)));
    for (const { name, spec } of pending) {
      // kept, or refused by this person's own environment (not up yet, busy):
      // mount it, its first call starts the environment (#3181).
      if (host.stdioRelay.hasKept(principalId, input.botId, name, spec)
        || host.stdioRelay.environmentRefused?.(principalId, name, spec)) {
        mount(name, host.personalStdioIntegration(input.botId, input.threadId, input.generation, principalId, name));
      } else if (!host.stdioRelay.startFailed(principalId, name, spec)) {
        starting.push(name);
      }
    }
  }
  return { githubWithheld, starting, leftOut };
}
  return mountPersonalMcp;
}
