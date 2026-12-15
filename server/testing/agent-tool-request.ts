// The headers the proxy of this app's own tools puts on each request of one
// call of a tool (server/drivers/agents-client.ts clientForTool): the tool's
// name and one id of the call, so a phone line is shown what is about to run
// before the route runs (server/voice/call-line-check.ts, #7932). One helper
// for the tests that assert the exact request a tool sends the harness.
import { expect } from "vitest";

import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";

/** The headers of a request of one call of `tool`; the call's id is random. */
export function toolRequestHeaders(tool: string): Record<string, unknown> {
  return { [AGENT_TOOL_HEADER]: tool, [AGENT_TOOL_CALL_HEADER]: expect.any(String) };
}
