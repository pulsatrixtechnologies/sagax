// The headers the proxy of this app's own tools puts on each request it
// makes to the harness for one call of a tool (server/drivers/agents-call.ts),
// and the harness reads before the route runs (server/voice/call-line-check.ts).

/** On every request the server makes for a bot (performBotActRoute). It only ever narrows what a request may do, so it
 * needs no secret: a caller that adds it restricts itself. On a bot's own `act` its value says what the turn that asks
 * answers: BOT_ACT_HANDED, the person's own words; `unproven:<source>` (shared/confined-by.ts), a request that nothing
 * proves is theirs. */
export const BOT_ACT_ROUTE_HEADER = "x-sagax-bot-act";
export const BOT_ACT_HANDED = "handed";

/** The tool the request serves. */
export const AGENT_TOOL_HEADER = "x-sagax-agent-tool";
/** One id per call of a tool: a tool that reaches several routes is one operation. */
export const AGENT_TOOL_CALL_HEADER = "x-sagax-agent-tool-call";
