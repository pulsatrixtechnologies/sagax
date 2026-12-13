import { describe, expect, it, vi } from "vitest";
import { agentsListingEnv, selectAgentsListing } from "./agents-listing.ts";
import { toolPurposeLines } from "./agents-tool-cues.ts";

describe("the prompt follows the agents mount", () => {
  const base = { env: { SAGAX_BOT_ID: "wren" }, driverKind: "claudeAgent" };
  const pinned = { core: "used" as const, pinned: ["propose_page"] };

  it.each([
    ["compact", { ...pinned, pinned: [] }, undefined],
    ["pinned", pinned, undefined],
    ["merged", undefined, pinned],
  ] as const)("matches every deferred name in the %s listing", (mode, compact, knownUse) => {
    const env = agentsListingEnv({ ...base, compact, knownUse });
    const { listed } = selectAgentsListing(env);
    const deferred = listed.filter(tool => tool._meta?.["anthropic/alwaysLoad"] === false)
      .map(tool => tool.name).filter(name => !["start_thread", "coordinate_bots"].includes(name));
    expect(deferred.length).toBeGreaterThan(0);
    expect(deferred.includes("propose_page")).toBe(mode === "compact");
    expect(env.SAGAX_MERGED_TOOLS).toBe(mode === "merged" ? "1" : undefined);
    const names = toolPurposeLines(env).split("\n").slice(2).map(line => line.split(":")[0]);
    expect(names.sort()).toEqual(deferred.sort());
  });

  it("keeps guest and restricted mounts free of native deferral", () => {
    for (const options of [{ guestConfined: true }, { tools: ["Read"] }]) {
      const env = agentsListingEnv({ ...base, ...options, compact: pinned });
      expect(env.SAGAX_DEFER_RARE_TOOLS).toBeUndefined();
      expect(toolPurposeLines(env)).toBe("");
    }
  });
});

it("uses the proxy listing even when the deferral policy changes", async () => {
  const listing = await import("./agents-listing.ts");
  const env = { SAGAX_DEFER_RARE_TOOLS: "1" };
  const mount = listing.selectAgentsListing(env);
  const spy = vi.spyOn(listing, "selectAgentsListing").mockReturnValue({
    ...mount, listed: [{ name: "attach_file", _meta: { "anthropic/alwaysLoad": false } }],
  });
  try {
    expect(toolPurposeLines(env).split("\n").slice(2).map(line => line.split(":")[0])).toEqual(["attach_file"]);
  } finally {
    spy.mockRestore();
  }
});
