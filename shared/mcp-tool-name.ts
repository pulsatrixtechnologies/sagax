/** The tool's own name, without its MCP server prefix (`mcp__<server>__<tool>`).
 * A server's own name may carry `_`, a `__` or end with `_`
 * (`mcp__claude_ai_Gmail__send_message`, `mcp__a__b__ask_user`,
 * `mcp__acme___ask_user`), so the prefix is read up to the LAST `__`: the tool
 * is the part a server cannot hide. */
export function bareMcpToolName(tool: string): string {
  return tool.replace(/^mcp__.+__/, "");
}
