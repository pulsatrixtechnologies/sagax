// #4410: the sign-in pi bills with, by variable, and the copy of an
// environment without it. Both the pi extension (server/drivers/pi-mcp-extension.ts)
// and the stdio MCP client (server/mcp/stdio-mcp-client.ts) need it; it lives
// below both so neither has to import the other's module for this one list
// (the cycle #7429 found). A test in drivers/acp/org-access.test.ts keeps this
// list equal to server/drivers/pi.ts PI_SIGN_IN_ENV.
export const PI_SIGN_IN_VARIABLES = ["ANTHROPIC_OAUTH_TOKEN"] as const;

/** A copy of an environment without the sign-ins. */
export function withoutSignIns(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env };
  for (const name of PI_SIGN_IN_VARIABLES) delete out[name];
  return out;
}