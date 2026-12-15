// @ts-nocheck
/** mountPluginMcp (#1388). Pure move from server/index.ts. */
import { pluginMcpPrecheck, pluginSpecOnComputer } from "../capabilities/capability-plugin-mounts.ts";
import { builtinPlugin } from "../../shared/builtin-plugins.ts";
import { pluginMcpAsPerson } from "../turns/turn-mounts.ts";
import { START_WARM_MS, START_WARM_WAIT_PERSON_MS } from "../sandbox/sandbox-stdio-mcp.ts";
export type Host = Record<string, any>;

export function createMountPluginMcp(getHost: () => Host): any {
async function mountPluginMcp(   integrations: NonNullable<SendTurnInput["integrations"]>,   input: { botId: string; threadId: string; generation: string; customMcp: boolean; principal: string | null; unattended?: boolean; deadlineAt?: number; warmOnly?: boolean }, ) {
  const host = getHost();
  // GitHub servers left out: the person has no GitHub connection (the
  // turn's prompt says so, githubWithheldPrompt).
  const githubWithheld: string[] = [];
  // #5976: servers still warming when this turn's wait ended; the turn's
  // note tells the bot they are starting.
  const starting: string[] = [];
  // #4449: the servers mounted here are the person's own for this turn
  // (remote as them, or a command relayed into their own sandbox): never
  // the shared host, so their cards are never an admin's
  // (ownerScopedMcpServerFor). A turn that mounts none leaves none behind.
  const previous = host.turnPluginMcpServers.get(input.threadId);
  previous?.delete(input.botId);
  if (previous && !previous.size) host.turnPluginMcpServers.delete(input.threadId);
  if (!input.customMcp) return { githubWithheld, starting };
  const bot = host.store.bot(input.botId);
  if (!bot) return { githubWithheld, starting };
  const person = host.IDENTITY.kind === "perspicax" ? input.principal?.trim().toLowerCase() : host.localPrincipalId();
  if (!person) return { githubWithheld, starting };
  const mounted = new Set<string>();
  const waitMs = input.unattended ? START_WARM_MS : START_WARM_WAIT_PERSON_MS;
  // #6000: start every warm first, then wait once on the turn's shared
  // deadline (personal and plugin mounts share one clock).
  const budgetMs = input.deadlineAt !== undefined ? Math.max(0, input.deadlineAt - Date.now()) : waitMs;
  // Planned in scoped order so turn 1 (some pending) and turn 2 (all kept)
  // hand the engine the same key order. Reserved names cover pending rows
  // so a later plugin of the same name cannot pass the taken check (#5976).
  type Planned = { name: string; make: () => unknown | null; pending?: { spec: { argv: string[]; env: Record<string, string> | undefined } } };
  const planned: Planned[] = [];
  const reserved = new Set<string>();
  const pending: Array<{ name: string; spec: { argv: string[]; env: Record<string, string> | undefined } }> = [];
  for (const server of host.scopedPluginMcp(bot, person)) {
    const refused = pluginMcpPrecheck(server.name, server.spec, {
      taken: (name) => Object.hasOwn(integrations.custom ?? {}, name) || reserved.has(name),
      organization: host.IDENTITY.kind === "perspicax", hasEnvironment: Boolean(host.userSandbox)
    });
    if (refused) continue;
    if (!Object.hasOwn(host.managedPolicy.filterMcp({ [server.name]: server.spec }), server.name)) continue;
    let spec = server.spec;
    if ("url" in spec) {
      // On an organization server the host dials a plugin's own server itself:
      // it goes with the public address its check let through, as a person's
      // own server does (mountPersonalMcp.ts), so Sagax's own client connects
      // there and a name that answers a private address by then reaches
      // nothing private. The lab flag gives no address.
      let pinned = {};
      if (host.IDENTITY.kind === "perspicax") {
        const answer = await host.personalHostAnswerCached(spec.url);
        if (answer.refused) continue;
        if (answer.route === "host" && answer.address) pinned = { address: answer.address };
      }
      // #3385: a GitHub server carries the person's GitHub connection,
      // never its literal ${GITHUB_PERSONAL_ACCESS_TOKEN} placeholder.
      const asPerson = pluginMcpAsPerson(server.name, spec, { organization: host.IDENTITY.kind === "perspicax", githubToken: () => host.githubAccountToken(person) });
      if (!asPerson) { githubWithheld.push(server.name); continue; }
      spec = { ...asPerson, ...pinned };
    } else if (host.IDENTITY.kind === "perspicax") {
      // stopped before answering anything in the last 30 min (#3181): not mounted
      const stdioSpec = { argv: [spec.command, ...spec.args], env: spec.env };
      if (host.stdioRelay?.startFailed(person, server.name, stdioSpec)) continue;
      // #5976: mount once initialize is kept; otherwise warm (with the
      // plugin copy first, #4394) and join the shared wait below.
      if (host.stdioRelay && !host.stdioRelay.hasKept(person, input.botId, server.name, stdioSpec)) {
        // M-20261207-063: a warm (a conversation opened, a call or a run
        // about to start) starts nothing in the person's environment
        if (input.warmOnly) { reserved.add(server.name); continue; }
        host.stdioRelay.warm({
          principalId: person,
          botId: input.botId,
          threadId: input.threadId,
          server: server.name,
          spec: stdioSpec,
          // A built-in's files are on the image: nothing to copy, so its
          // start never waits on the person's plugin copy. A declared server
          // (also dir "") keeps its copy.
          ...(builtinPlugin(server.key) ? {} : { before: () => host.syncPluginsForTurn(person, input.generation, input.botId) }),
        });
        reserved.add(server.name);
        pending.push({ name: server.name, spec: stdioSpec });
        const scope = server.scope;
        const key = server.key;
        const name = server.name;
        planned.push({
          name,
          pending: { spec: stdioSpec },
          // kept: mount at once. Refused by the person's own environment
          // (not up yet, busy): mount anyway, its first call starts there
          // (#3181: the refusal is not the server's fault).
          make: () => host.stdioRelay.hasKept(person, input.botId, name, stdioSpec)
            || host.stdioRelay.environmentRefused?.(person, name, stdioSpec)
            ? host.personalStdioIntegration(input.botId, input.threadId, input.generation, person, name, { scope, key, name })
            : null,
        });
        continue;
      }
      spec = host.personalStdioIntegration(input.botId, input.threadId, input.generation, person, server.name, { scope: server.scope, key: server.key, name: server.name });
    } else spec = pluginSpecOnComputer(spec, { name: server.plugin, dir: server.dir });
    reserved.add(server.name);
    const ready = spec;
    planned.push({ name: server.name, make: () => ready });
  }
  if (pending.length && host.stdioRelay) {
    // #5976: one shared deadline only (personal + plugin). No extra grace
    // after it: turn-2 relaunch no longer pays 30 s, so buying late warms
    // with another 1.5 s per mount on every turn is not worth it.
    await Promise.all(pending.map(({ name, spec }) => host.stdioRelay.waitKept(person, input.botId, name, spec, budgetMs)));
  }
  for (const row of planned) {
    const ready = row.make();
    if (ready) {
      integrations.custom = { ...integrations.custom, [row.name]: ready };
      mounted.add(row.name);
    } else if (row.pending && host.stdioRelay && !host.stdioRelay.startFailed(person, row.name, row.pending.spec)) {
      starting.push(row.name);
    }
  }
  if (mounted.size) {
    const byBot = host.turnPluginMcpServers.get(input.threadId) ?? new Map();
    byBot.set(input.botId, { generation: input.generation, servers: mounted });
    host.turnPluginMcpServers.set(input.threadId, byBot);
  }
  return { githubWithheld, starting };
}
  return mountPluginMcp;
}
