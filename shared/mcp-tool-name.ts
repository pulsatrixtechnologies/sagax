/** The tool's own name, without its MCP server prefix (`mcp__<server>__<tool>`).
 * A server's own name may carry `_`, a `__` or end with `_`
 * (`mcp__claude_ai_Gmail__send_message`, `mcp__a__b__ask_user`,
 * `mcp__acme___ask_user`), so the prefix is read up to the LAST `__`: the tool
 * is the part a server cannot hide. */
export function bareMcpToolName(tool: string): string {
  return tool.replace(/^mcp__.+__/, "");
}

/** A flattened report `mcp_<server>_<tool>` (single underscores). The server
 * part may itself contain `_`, so any `_`-separated tail can be the tool.
 * A `mcp__server__tool` name is not flat. Returns the matching tail. */
export function flatMcpTail(name: string, tails: readonly string[]): string | undefined {
  const flat = name.trim().toLowerCase();
  if (!flat.startsWith("mcp_") || flat.startsWith("mcp__")) return undefined;
  return tails.find((tail) => {
    const wanted = tail.trim().toLowerCase();
    return wanted.length > 0 && flat.endsWith(`_${wanted}`);
  });
}

const FLAT_ASK_REPORT = /^Run (mcp_[\w.-]+)$/;

export function reportedMcpName(tool: string | undefined, summary?: string): string | undefined {
  const named = tool?.trim();
  if (named && named.toLowerCase() !== "other") return named;
  return FLAT_ASK_REPORT.exec(summary?.trim() ?? "")?.[1];
}
