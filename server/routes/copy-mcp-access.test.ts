import { expect, it, vi } from "vitest";
import type { BotsMutateEnv } from "./bots-mutate-helpers.ts";
import { appAccessPatch } from "./copy-mcp-access.ts";

const request = { source: "sky", name: "notes", account: "default" };
function fixture() {
  const bots = {
    sky: { id: "sky", owner: "ada" },
    lake: { id: "lake", owner: "ada", mcpServers: [] },
  };
  const policy = vi.fn<() => string | undefined>(() => undefined);
  const env = {
    store: { bot: (id: keyof typeof bots) => bots[id] },
    cfg: { mcpServers: { notes: { type: "http", url: "https://notes.example.test/mcp", enabled: true } } },
    sessionPrincipal: () => "ada",
    effectiveBotOwner: (bot: { owner: string }) => bot.owner,
    mcpPolicyRefusal: policy,
    mcpOAuth: { status: () => ({ auth: "connected" }) },
  } as unknown as BotsMutateEnv;
  return { bots, policy, copy: () => appAccessPatch(env, "lake", request) };
}

it("honors an organization refusal even after a successful preview", () => {
  const { policy, copy } = fixture();
  expect(copy()).toEqual({ mcpServers: ["notes"], mcpAccounts: null });
  policy.mockReturnValue("Denied");
  expect(copy()).toBeNull();
});

it.each(["sky", "lake"] as const)("requires the caller to own %s", id => {
  const { bots, copy } = fixture();
  bots[id].owner = "ben";
  expect(copy()).toBeNull();
});
