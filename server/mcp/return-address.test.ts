import { expect, it } from "vitest";
import { listMcpServers, parseMcpServerMutation } from "./mcp-registry.ts";
import { createStartMcpSignIn } from "../index-leaves/startMcpSignIn.ts";

const url = "https://nimbus.example/mcp";
const redirectUri = "https://return.example/api/mcp-oauth/callback";

it("keeps the exact registered return address and uses the default after clearing", async () => {
  const parsed = parseMcpServerMutation("nimbus", { url, redirectUri });
  if (!parsed.ok) throw new Error(parsed.error);
  expect(listMcpServers({ nimbus: parsed.server })[0]).toMatchObject({ redirectUri });
  const start = createStartMcpSignIn(() => ({
    mcpOAuthStartSchema: { safeParse: () => ({ success: true, data: {} }) },
    mcpOAuthRedirectUri: () => "default", companionRequest: () => false,
    mcpOAuth: { start: async () => ({}) },
  }));
  expect((await start({}, {}, "nimbus", parsed.server, {})).body.redirectUri).toBe(redirectUri);
  const cleared = parseMcpServerMutation("nimbus", { url, redirectUri: "" }, parsed.server);
  if (!cleared.ok) throw new Error(cleared.error);
  expect((await start({}, {}, "nimbus", cleared.server, {})).body.redirectUri).toBe("default");
  for (const address of [redirectUri + "#fragment", url, "http://return.example/api/mcp-oauth/callback"]) {
    expect(parseMcpServerMutation("nimbus", { url, redirectUri: address }).ok).toBe(false);
  }
});
