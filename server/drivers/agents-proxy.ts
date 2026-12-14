// The "agents" MCP server — spawned inside a bot's agent process (via the
// "agents" integration). Exposes the teammate, room, routine, memory and
// skill tools, each routed back through the harness so the harness stays the
// single owner of turns, permissions, and recursion limits.
//
// Speaks raw JSON-RPC 2.0 over stdio (no MCP SDK — house style, matches
// permission-proxy). All state comes from env, injected by the harness when
// it builds the integration (catalogProfileFromEnv and
// toolCallContextFromEnv read it). The main ones:
//   SAGAX_HARNESS_URL  base URL of the harness (http://127.0.0.1:8799)
//   SAGAX_BOT_ID       the calling bot's id (excluded from list_bots; sender)
//   SAGAX_COMMS_TOKEN  shared secret for the localhost-only internal endpoints
//   SAGAX_TURN_DEPTH   this turn's comms depth (the harness refuses recursion)
//   SAGAX_EXTERNAL_RUNTIME  "1" for a standing process: peer tools and polling only
//   SAGAX_CHIEF_OF_STAFF    "1" for a Chief of Staff, the only bot shown the Chief-only tools
//
// This file is the stdio front end only. What the tools are and which a turn
// sees: agents-catalog.ts. What a call does: agents-call.ts. How the harness
// is reached: agents-client.ts. The harness spawns THIS file as its own
// process (server/proxy-paths.ts), and scripts/bundle-server.mjs inlines the
// other three into it, so a packaged build still ships one agents-proxy.js.
import { attachStdioFrameReader } from "../mcp/stdio-frame-reader.ts";

import { selectAgentsListing } from "./agents-listing.ts";
import { routeGroupCall } from "./agents-catalog-budget.ts";
import { resolveCatalogUse, routeBridgeCall } from "./catalog-bridge.ts";
import { currentAgentToolName, retiredAgentToolCallable } from "../../shared/agent-tool-renames.ts";
import { readMergedCall } from "../../shared/merged-agent-tools.ts";
import { BRIDGE_USE_TOOL } from "../../shared/searched-tool-call.ts";
import { CALL_TOOL, DESCRIBE_TOOL, SEARCH_TOOL, isDirectoryTool } from "../mcp/mcp-directory.ts";
import { callTool, capResult, toolCallContextFromEnv } from "./agents-call.ts";
import { perspicaxToolElsewhere } from "./agents-tools/perspicax.ts";
import { harnessClientFromEnv, type Json } from "./agents-client.ts";
import { auditSampleFromEnv, deniedResourcesFromEnv, guardToolCall, learnCreatedBot, permissionModeFromEnv, principalFromEnv, scopeOwnersFromEnv } from "../mcp/mcp-permissions.ts";
import { resolvedServerLog } from "../mcp/agents-tool-priority.ts";

const { available: AVAILABLE_TOOLS, listed: LISTED_TOOLS, bridge: BRIDGE,
  groups: GROUPS, searched: SEARCHED } = selectAgentsListing(process.env);
// A warm engine keeps this process across its turns; the harness keeps
// every per-turn limit, so nothing here counts.
const CONTEXT = toolCallContextFromEnv(process.env);
// Permission check and audit row for every call (docs/mcp/permissions.md).
// SAGAX_MCP_PERMISSIONS: off | shadow (default: refuses nothing, audits the
// denials and SAGAX_MCP_AUDIT_SAMPLE of the allowed calls) | enforce (audits all).
const PRINCIPAL = principalFromEnv(process.env);
const GUARD = {
  principal: PRINCIPAL,
  // 2026-10-26: the person's own bots and rooms (SAGAX_MCP_OWN_BOTS / _ROOMS)
  owners: scopeOwnersFromEnv(process.env, PRINCIPAL.id),
  mode: permissionModeFromEnv(process.env),
  ownBotId: CONTEXT.botId,
  deniedResources: deniedResourcesFromEnv(process.env),
  allowedSample: auditSampleFromEnv(process.env),
  // The server's activity log first; one JSON line on stderr when the
  // server cannot be reached. Never arguments, text or results.
  audit: (record: unknown) => {
    const line = `[mcp-audit] ${JSON.stringify(record)}\n`;
    void harnessClientFromEnv(process.env).apiResponse("/api/internal/mcp-audit", { method: "POST", body: JSON.stringify(record) })
      .then((r) => { if (!r.ok) process.stderr.write(line); })
      .catch(() => process.stderr.write(line));
  },
};

const send = (msg: Json) => process.stdout.write(JSON.stringify(msg) + "\n");
const ok = (id: unknown, result: unknown) => send({ jsonrpc: "2.0", id, result });
const rpcErr = (id: unknown, code: number, message: string) => send({ jsonrpc: "2.0", id, error: { code, message } });
const textResult = (id: unknown, text: string, isError = false) =>
  ok(id, { content: [{ type: "text", text }], isError });

async function handle(msg: Json) {
  const id = msg.id;
  const method = msg.method as string | undefined;
  if (!method) return;
  const params = (msg.params ?? {}) as Json;
  switch (method) {
    case "initialize":
      ok(id, {
        protocolVersion: (params.protocolVersion as string) ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "openmausbot-agents", version: "0.1.0" },
      });
      return;
    case "notifications/initialized":
    case "notifications/cancelled":
      return;
    case "ping":
      ok(id, {});
      return;
    case "tools/list":
      ok(id, { tools: LISTED_TOOLS });
      return;
    case "tools/call": {
      // a renamed tool's old name runs the new one (shared/agent-tool-renames.ts)
      let name = currentAgentToolName(params.name as string);
      let args = (params.arguments ?? {}) as Json;
      if (BRIDGE) {
        const routed = routeBridgeCall(AVAILABLE_TOOLS, name, args);
        if (routed.kind === "answer") return textResult(id, routed.text, routed.isError);
        name = routed.name;
        args = routed.arguments as Json;
      }
      if (GROUPS) {
        const grouped = routeGroupCall(AVAILABLE_TOOLS, name, args);
        if (grouped.kind === "answer") return textResult(id, grouped.text, grouped.isError);
        if (name === BRIDGE_USE_TOOL) {
          const resolved = resolveCatalogUse(AVAILABLE_TOOLS, args);
          if ("error" in resolved) return textResult(id, resolved.error, true);
          name = resolved.name;
          args = resolved.arguments as Json;
        }
      }
      if (SEARCHED && SEARCHED.tools.length && isDirectoryTool(name)) {
        if (name === SEARCH_TOOL) return ok(id, await SEARCHED.search(args));
        // #1935: a Perspicax account tool (api_search named it) is not here:
        // say which server runs it rather than "No tool named ...".
        const target = typeof args.name === "string" ? args.name : "";
        if ((name === DESCRIBE_TOOL || name === CALL_TOOL) && target && !SEARCHED.has(target) && !AVAILABLE_TOOLS.some((t) => t.name === target)) {
          const elsewhere = await perspicaxToolElsewhere(target, CONTEXT);
          if (elsewhere) return textResult(id, elsewhere, true);
        }
        if (name === DESCRIBE_TOOL) return ok(id, SEARCHED.describe(args));
        if (name === CALL_TOOL) {
          const call = SEARCHED.call(args);
          if ("answer" in call) return ok(id, call.answer);
          name = call.name;
          args = call.arguments as Json;
        }
      }
      // A family tool runs the tool its action names, with that tool's own
      // arguments, through the same checks as a direct call.
      const family = readMergedCall(name, args);
      if (family?.kind === "refused") return textResult(id, family.reason, true);
      if (family?.kind === "call") {
        name = family.tool;
        args = family.arguments as Json;
      }
      name = currentAgentToolName(name);
      // a retired tool is never listed and still answers (shared/agent-tool-renames.ts)
      if (!AVAILABLE_TOOLS.some((t) => t.name === name) && !retiredAgentToolCallable(name, (kept) => AVAILABLE_TOOLS.some((t) => t.name === kept))) {
        const elsewhere = await perspicaxToolElsewhere(name, CONTEXT);
        if (elsewhere) return textResult(id, elsewhere, true);
        return rpcErr(id, -32602, `Unknown tool: ${name}`);
      }
      try {
        process.stderr.write(resolvedServerLog("agents", name));
        const { text, isError, passthrough } = await guardToolCall(GUARD, name, args, () => callTool(name, args, CONTEXT)) as Awaited<ReturnType<typeof callTool>>;
        // 2026-10-27 (#1098): a bot the person just created is theirs for
        // the rest of this process (its spawn list predates it)
        if (name === "create_bot" && !isError) learnCreatedBot(GUARD.owners, text);
        if (passthrough) ok(id, passthrough);
        else textResult(id, name === "tool_result_read" ? text : await capResult(text, CONTEXT), isError);
      } catch (e) {
        textResult(id, await capResult((e as Error).message, CONTEXT), true);
      }
      return;
    }
    default:
      if (id !== undefined) rpcErr(id, -32601, `Method not found: ${method}`);
  }
}

attachStdioFrameReader(process.stdin, (line) => {
  const t = line.trim();
  if (!t) return;
  let msg: Json;
  try {
    msg = JSON.parse(t) as Json;
  } catch {
    return;
  }
  void handle(msg).catch((e) => {
    if (msg.id !== undefined) rpcErr(msg.id, -32603, (e as Error).message);
  });
}, () => process.exit(0));
