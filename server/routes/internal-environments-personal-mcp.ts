// The personal MCP route of the environments handlers, split out of
// internal-environments-handlers.ts so that file stays under its line pin.
import { placeConnectorFiles } from "../attachments/connector-files.ts";
import type { PersonalMcpServer } from "../people/person-connections.ts";
import { misuseToolFrameText } from "../safety/misuse-guardrails.ts";
import { StdioRelayError, type StdioRelayPart } from "../sandbox/sandbox-stdio-mcp.ts";
import { UserSandboxUnavailable } from "../sandbox/user-sandbox-manager.ts";
import { noteTurnServedPart, turnServedMount } from "../turns/turn-trace.ts";
import type { InternalEnvironmentsDeps } from "./internal-environments-handlers.ts";
import type { InternalRouteContext } from "./internal-route.ts";
import { PASS } from "./table.ts";

type EnvironmentAnswer = typeof PASS | Promise<void>;

export function routePersonalMcp(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): EnvironmentAnswer {
  const { path, method } = ctx;
  if (!(method === "POST" && path === "/api/internal/personal-mcp")) return PASS;
  return handlePersonalMcp(deps, ctx);
}

async function handlePersonalMcp(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): Promise<void> {
  const { res, json, capability, readBody } = ctx;
  if (!deps.isPerspicax() || !deps.userSandboxAvailable()) {
    return json(res, 404, { error: "unknown internal endpoint" });
  }
  const body = await readBody() as { message?: { id?: unknown; method?: unknown } } | null;
  const person = capability.sandboxPrincipalId;
  const name = capability.personalMcpServer;
  if (!person || !name) return json(res, 403, { error: "this capability names no MCP server" });
  const frame = body?.message;
  const answerError = (message: string) => {
    if (!frame || frame.id === undefined || frame.id === null || typeof frame.method !== "string") return { message: null };
    return frame.method === "tools/call"
      ? { message: { jsonrpc: "2.0", id: frame.id, result: { content: [{ type: "text", text: message }], isError: true } } }
      : { message: { jsonrpc: "2.0", id: frame.id, error: { code: -32603, message } } };
  };
  const personalFrame = deps.misuseToolFrameText(frame) ?? misuseToolFrameText(frame);
  if (personalFrame) {
    const personalMisuse = deps.misuseTextRefusal(
      personalFrame,
      person,
      personalFrame.includes("flow_action") ? "flow" : "mcp",
      { botId: capability.botId, threadId: capability.threadId, tool: "personal-mcp" },
    );
    if (personalMisuse) return json(res, 200, answerError(personalMisuse));
    const who = deps.safetyPrincipal(capability.threadId);
    // full-access: safety-review
    const personalHeld = await deps.safetyToolHold({
      text: personalFrame,
      surface: personalFrame.includes("flow_action") ? "flow" : "mcp",
      tool: "personal-mcp",
      known: true,
      triage: who.triage || deps.misuseActor(person).triage,
      principalId: who.principalId ?? person,
      threadId: capability.threadId,
      botId: capability.botId,
      review: deps.safetyReviewer(capability.botId),
    });
    if (personalHeld) return json(res, 200, answerError(personalHeld));
  }
  let server: PersonalMcpServer | undefined;
  if (capability.pluginMcp) {
    const plugin = capability.pluginMcp;
    const bot = deps.bot(capability.botId);
    const current = bot
      ? deps.scopedPluginMcp(bot, person).find((entry) =>
        entry.scope === plugin.scope && entry.key === plugin.key && entry.name === plugin.name)
      : undefined;
    if (current && !("url" in current.spec)) {
      server = { kind: "stdio", ...current.spec, runsIn: "environment", enabled: true, addedAt: 0 } as PersonalMcpServer;
    }
  } else {
    server = deps.personalMcpServer(person, name);
  }
  if (!server || server.kind !== "stdio" || !server.enabled) {
    return json(res, 200, answerError("This MCP server was removed or turned off in Settings > Mes connexions."));
  }
  // #3623: the parts of this mount's tool list, on the turn's latency line
  // while the engine's setup waits for it (names and numbers only)
  const mount = turnServedMount("personal-mcp");
  const onPart: StdioRelayPart | undefined = mount
    ? (part, value) => noteTurnServedPart(capability.threadId, mount, part, value)
    : undefined;
  // #4394: a plugin's server starts once its plugin is in the environment;
  // its kept initialize and tool list are answered without that copy
  const before = capability.pluginMcp
    ? async () => {
      const at = Date.now();
      await deps.syncPluginsForTurn(person, capability.generation, capability.botId);
      onPart?.("env", Date.now() - at);
    }
    : undefined;
  try {
    if (frame?.method === "tools/call") await deps.syncGithubForTurn(person, capability.generation, capability.botId);
    const answer = await deps.stdioRelay({
      principalId: person,
      botId: capability.botId,
      threadId: capability.threadId,
      server: name,
      spec: { argv: [server.command, ...server.args], env: server.env },
      frame,
      ...(onPart ? { onPart } : {}),
      ...(before ? { before } : {}),
    });
    deps.requireActive(capability);
    // #5138 (M-20261120-008): a file the server returned goes to the
    // person's own place, never to the engine on the Sagax server
    const places = deps.connectorFilePlaces;
    return json(res, 200, { message: places ? await placeConnectorFiles(answer, () => places(capability)) : answer });
  } catch (error) {
    if (error instanceof StdioRelayError || error instanceof UserSandboxUnavailable) {
      return json(res, 200, answerError(error.message));
    }
    const status = (error as { status?: number }).status;
    if (status === 409 || status === 410) {
      return json(res, status, { error: error instanceof Error ? error.message : "the turn ended" });
    }
    return json(res, 200, answerError("Your MCP server could not be reached in your server environment."));
  }
}
