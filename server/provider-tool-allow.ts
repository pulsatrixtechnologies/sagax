// Durable, exact grants for read, file and code tools from configured MCP servers.
//
// The key binds the person's approval to the provider instance, the exact
// MCP server/tool pair and that server's current configuration. Editing the
// server invalidates the grant instead of silently transferring authority to
// a different endpoint or command that happens to reuse the same name.
import { createHash } from "node:crypto";

import type { ApprovalWords } from "../shared/approval-describe.ts";
import { reportedMcpName } from "../shared/mcp-tool-name.ts";
import { RESERVED_MCP_NAMES } from "../shared/mcp-reserved-names.ts";
import { isReadOnlyTool } from "../shared/outbound.ts";
import { FILE_WRITE_TOOL } from "../shared/step-up.ts";

export interface ProviderMcpTool {
  server: string;
  tool: string;
}

/** The MCP tool a request names. A `mcp__server__tool` name parses directly.
 * A flattened `mcp_<server>_<tool>` (or a summary `Run mcp_…`) resolves only
 * when exactly one mounted or reserved server fits, because the server's own
 * name may contain `_`. */
export function providerRequestTool(
  name: string,
  summary: string | undefined,
  servers: Record<string, unknown>,
): ProviderMcpTool | null {
  const reported = reportedMcpName(name, summary);
  if (!reported) return null;
  const parsed = providerMcpTool(reported);
  if (parsed) return parsed;
  const flattened = reported.toLowerCase();
  if (!flattened || !flattened.startsWith("mcp_") || flattened.startsWith("mcp__")) return null;
  const rest = flattened.slice("mcp_".length);
  const matches = [...new Set([...Object.keys(servers), ...RESERVED_MCP_NAMES])].filter((candidate) => {
    const server = candidate.toLowerCase();
    return server.length > 0 && rest.length > server.length + 1 && rest.startsWith(`${server}_`);
  });
  if (matches.length !== 1) return null;
  const server = matches[0]!;
  const tool = rest.slice(server.toLowerCase().length + 1);
  return tool ? { server, tool } : null;
}

/** Provider-facing MCP tool names are mcp__<server>__<tool>. */
export function providerMcpTool(name: string): ProviderMcpTool | null {
  if (!name.startsWith("mcp__")) return null;
  const parts = name.split("__");
  if (parts.length < 3 || parts[0] !== "mcp" || !parts[1] || !parts.slice(2).join("__")) return null;
  return { server: parts[1], tool: parts.slice(2).join("__") };
}

/** Match the entire app tool name, never a verb inside an unrelated action. */
export function isFileOrCodeTool(tool: string): boolean {
  return FILE_WRITE_TOOL.test(tool) || /^(?:create_directory|run_code|execute_code|code_execution)$/i.test(tool);
}

/** Offered alongside the exact owner rule, through the same choice as a mail tool. */
export function providerToolRule(candidate: { tool: string; from?: "hold" | "origin" }, parsed: ProviderMcpTool, key: string, bot: string, words: ApprovalWords) {
  const description = words.t("approval.rule.providerTool", { bot, app: parsed.server, tool: parsed.tool });
  return { tool: candidate.tool, scope: { providerTool: key }, description, ...(candidate.from ? { from: candidate.from } : {}) };
}

export function providerToolAllowKey(
  providerInstanceId: string,
  name: string,
  serverConfig: unknown,
): string | null {
  const parsed = providerMcpTool(name);
  if (!parsed || !providerInstanceId || (!isReadOnlyTool(name) && !isFileOrCodeTool(parsed.tool))) return null;
  const fingerprint = createHash("sha256").update(JSON.stringify(serverConfig)).digest("hex").slice(0, 16);
  return `provider-tool:${providerInstanceId}:${parsed.server}:${parsed.tool}:${fingerprint}`;
}
