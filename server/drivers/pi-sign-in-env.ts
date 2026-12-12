/** #4410: the sign-ins pi bills with (server/drivers/pi.ts PI_SIGN_IN_ENV,
 * a test keeps the two lists equal). pi reads them from its own variables
 * at each request, so they stay there; nothing pi starts for the bot (its
 * shell commands, its MCP servers) gets them. */
export const PI_SIGN_IN_VARIABLES = ["ANTHROPIC_OAUTH_TOKEN"] as const;

/** A copy of an environment without the sign-ins. */
export function withoutSignIns(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env };
  for (const name of PI_SIGN_IN_VARIABLES) delete out[name];
  return out;
}
