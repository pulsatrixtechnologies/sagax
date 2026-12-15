// The headers the proxy of this app's own tools puts on each request it
// makes to the harness for one call of a tool (server/drivers/agents-call.ts),
// and the harness reads before the route runs (server/voice/call-line-check.ts).

/** The tool the request serves. */
export const AGENT_TOOL_HEADER = "x-sagax-agent-tool";
/** One id per call of a tool: a tool that reaches several routes is one operation. */
export const AGENT_TOOL_CALL_HEADER = "x-sagax-agent-tool-call";
