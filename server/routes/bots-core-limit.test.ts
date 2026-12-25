// The bot limit of a self-hosted server (SAGAX_MAX_BOTS).
import { afterEach, describe, expect, it, vi } from "vitest";

import { workspaceBotLimit } from "../bots/workspace-bot-limit.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** Every module that enforces the limit, loaded as a server started with `value`. */
async function limitsWith(value: string) {
  vi.stubEnv("SAGAX_MAX_BOTS", value);
  vi.resetModules();
  return [
    (await import("./bots-core-deps.ts")).MAX_WORKSPACE_BOTS,
    (await import("./internal-rooms-types.ts")).MAX_WORKSPACE_BOTS,
  ];
}

describe("the workspace bot limit", () => {
  it("accepts the 101st bot and refuses the next with a limit of 101", async () => {
    expect(await limitsWith("101")).toEqual([101, 101]);
  });

  it("keeps 100 for a missing or invalid value", async () => {
    for (const value of [undefined, "", "  ", "0", "-5", "101.5", "1e3", "0x10", "many", "9".repeat(30)]) {
      expect(workspaceBotLimit(value), String(value)).toBe(100);
    }
    expect(await limitsWith("many")).toEqual([100, 100]);
  });

  /** The sidebar section routes of a server started with `limit` that holds `bots` bots. */
  async function sections(limit: string, bots: number, method: "POST" | "PUT", sent: number) {
    vi.stubEnv("SAGAX_MAX_BOTS", limit);
    vi.resetModules();
    const { createSidebarSectionsRoutes } = await import("./sidebar-sections.ts");
    const route = createSidebarSectionsRoutes({
      sections: () => ["Ops"], botCount: () => bots, bot: () => undefined,
      setBotsSection: () => ({ ok: true, bots: [] }), updateTeamMembers: () => ({ ok: true, bots: [] }), wireBot: () => ({}),
    } as never);
    const json = vi.fn();
    const ids = Array.from({ length: sent }, (_, i) => `b${i}`);
    await route({
      req: { headers: {} }, res: {}, url: new URL("http://x/api/sidebar-sections?section=Ops"), path: "/api/sidebar-sections",
      method, auth: { kind: "loopback" }, json,
      readBody: async () => (method === "POST" ? { name: "Ops", botIds: ids } : { addBotIds: ids, removeBotIds: [] }),
    } as never);
    return json.mock.calls[0]?.slice(1) as [number, { error?: string }];
  }

  it("lets a section hold every bot the server accepts, and names that number when refusing", async () => {
    expect((await sections("101", 101, "POST", 101))[0]).toBe(200);
    expect(await sections("101", 101, "POST", 102)).toEqual([400, { error: "Provide a team name and up to 101 valid botIds" }]);
  });

  it("never narrows how bots already there are grouped when the limit is lower", async () => {
    for (const method of ["POST", "PUT"] as const) {
      expect((await sections("10", 101, method, 15))[0], method).toBe(200);
      // More bots than the default, from a limit that was higher before.
      expect((await sections("10", 150, method, 150))[0], method).toBe(200);
    }
    expect(await sections("10", 15, "POST", 101)).toEqual([400, { error: "Provide a team name and up to 100 valid botIds" }]);
  });
});
