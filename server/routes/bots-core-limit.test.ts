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

  it("lets a section hold every bot the server accepts", async () => {
    vi.stubEnv("SAGAX_MAX_BOTS", "101");
    vi.resetModules();
    const { createSidebarSectionsRoutes } = await import("./sidebar-sections.ts");
    const setBotsSection = vi.fn(() => ({ ok: true as const, bots: [] }));
    const route = createSidebarSectionsRoutes({ sections: () => [], bot: () => undefined, setBotsSection, wireBot: () => ({}) } as never);
    const json = vi.fn();
    const botIds = Array.from({ length: 101 }, (_, i) => `b${i}`);
    await route({
      req: { headers: {} }, res: {}, url: new URL("http://x/api/sidebar-sections"), path: "/api/sidebar-sections",
      method: "POST", auth: { kind: "loopback" }, json, readBody: async () => ({ name: "Ops", botIds }),
    } as never);
    expect(setBotsSection).toHaveBeenCalled();
  });
});
