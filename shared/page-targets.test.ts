import { afterEach, describe, expect, it } from "vitest";

import {
  builtInPageTargets,
  canonicalPageTargetId,
  FORMER_SAGAX_ARTIFACT_TARGET,
  listPageTargets,
  matchPageTargetChoice,
  pageTargetAutoResult,
  pageTargetCardResult,
  pageTargetQuestionOptions,
  parsePageTargetDefault,
  parsePageTargetIntent,
  registerPageTarget,
  resetPageTargetRegistry,
  resolvePageTargets,
  shouldShowPageTargetCard,
} from "./page-targets.ts";

afterEach(() => {
  resetPageTargetRegistry();
});

describe("page target registry", () => {
  it("lists one Sagax destination, the page, and the Claude artifact (D-20261209-036)", () => {
    const ids = builtInPageTargets().map((row) => row.id);
    expect(ids).toEqual(["sagax_page", "claude_artifact"]);
    expect(listPageTargets().map((row) => row.tool)).toEqual(["propose_page", "claude_artifact"]);
    expect(listPageTargets().map((row) => row.tool)).not.toContain("save_artifact");
  });

  it("registers an extra target without a hard-coded UI list", () => {
    registerPageTarget({
      id: "wren_canvas",
      tool: "publish_wren_canvas",
      icon: "box",
      name: "Wren canvas",
      description: "Team canvas for Osprey reviews.",
      intents: ["page", "any"],
    });
    expect(listPageTargets().some((row) => row.id === "wren_canvas")).toBe(true);
    const resolved = resolvePageTargets({ intent: "page", availability: { pages: true, claudeArtifacts: false } });
    expect(resolved.available.map((row) => row.id)).toContain("wren_canvas");
  });
});

describe("one Sagax destination (D-20261209-036, D-20261210-009)", () => {
  it.each(["page", "artifact", "any", undefined] as const)("a request for %s is the Sagax page, with no card, Claude signed in or not", (intent) => {
    for (const claudeArtifacts of [true, false]) {
      const resolved = resolvePageTargets({ ...(intent ? { intent } : {}), availability: { pages: true, claudeArtifacts } });
      expect(resolved.available.map((row) => row.id)).toEqual(["sagax_page"]);
      expect(resolved.unavailable).toEqual([]);
      expect(resolved.auto).toMatchObject({ id: "sagax_page", tool: "propose_page" });
      expect(resolved.autoReason).toBe("single");
      expect(shouldShowPageTargetCard(resolved)).toBe(false);
    }
  });

  it("reads an intent it does not know as a plain request", () => {
    expect(parsePageTargetIntent("app")).toBe("any");
    expect(parsePageTargetIntent(undefined)).toBe("any");
    expect(parsePageTargetIntent("artifact")).toBe("artifact");
    expect(parsePageTargetIntent("claude_artifact")).toBe("claude_artifact");
  });

  it("a remembered default that pointed at the Sagax artifact means the Sagax page", () => {
    expect(canonicalPageTargetId(FORMER_SAGAX_ARTIFACT_TARGET)).toBe("sagax_page");
    expect(canonicalPageTargetId("claude_artifact")).toBe("claude_artifact");
    const resolved = resolvePageTargets({ availability: { pages: true, claudeArtifacts: true }, defaultId: "sagax_artifact" });
    expect(resolved.auto).toMatchObject({ id: "sagax_page", tool: "propose_page" });
    registerPageTarget({ id: "wren_canvas", tool: "publish_wren_canvas", icon: "box", name: "Wren canvas", description: "Team canvas." });
    const among = resolvePageTargets({ availability: { pages: true, claudeArtifacts: true }, defaultId: "sagax_artifact" });
    expect(among.auto).toMatchObject({ id: "sagax_page" });
    expect(among.autoReason).toBe("default");
  });

  it("a remembered Claude default does not turn a plain request into a Claude artifact", () => {
    const resolved = resolvePageTargets({ intent: "page", availability: { pages: true, claudeArtifacts: true }, defaultId: "claude_artifact" });
    expect(resolved.auto).toMatchObject({ id: "sagax_page" });
    expect(resolved.autoReason).toBe("single");
  });
});

describe("a Claude artifact asked for by name", () => {
  it("is that destination alone when the person's Claude account is there", () => {
    const resolved = resolvePageTargets({ intent: "claude_artifact", availability: { pages: true, claudeArtifacts: true } });
    expect(resolved.available.map((row) => row.id)).toEqual(["claude_artifact"]);
    expect(resolved.auto).toMatchObject({ id: "claude_artifact", tool: "claude_artifact" });
    expect(resolved.autoReason).toBe("single");
    expect(shouldShowPageTargetCard(resolved)).toBe(false);
  });

  it("says why when it is not, and never offers another in its place", () => {
    const resolved = resolvePageTargets({
      intent: "claude_artifact",
      availability: { pages: true, claudeArtifacts: false, claudeReason: "Claude is not signed in for this person." },
    });
    expect(resolved.available).toEqual([]);
    expect(resolved.auto).toBeUndefined();
    expect(resolved.unavailable).toEqual([
      expect.objectContaining({ id: "claude_artifact", available: false, reason: "Claude is not signed in for this person." }),
    ]);
  });
});

describe("availability filtering", () => {
  it("says why the Sagax page is off in a conversation that cannot hold one", () => {
    const resolved = resolvePageTargets({ availability: { pages: false, claudeArtifacts: true } });
    expect(resolved.available).toEqual([]);
    expect(resolved.unavailable).toEqual([
      expect.objectContaining({ id: "sagax_page", reason: "Pages are not available in this conversation." }),
    ]);
  });

  it("honours per-id extra overrides for registered targets", () => {
    registerPageTarget({
      id: "wren_canvas",
      tool: "publish_wren_canvas",
      icon: "box",
      name: "Wren canvas",
      description: "Team canvas.",
    });
    const resolved = resolvePageTargets({
      availability: { extra: { wren_canvas: { available: false, reason: "Org policy." } } },
    });
    expect(resolved.unavailable.find((row) => row.id === "wren_canvas")?.reason).toBe("Org policy.");
  });
});

describe("card shown or omitted", () => {
  it("never shows a card between built-in targets", () => {
    for (const defaultId of [undefined, "sagax_page", "sagax_artifact", "claude_artifact"]) {
      const resolved = resolvePageTargets({ availability: { pages: true, claudeArtifacts: true }, defaultId });
      expect(shouldShowPageTargetCard(resolved)).toBe(false);
      expect(pageTargetAutoResult(resolved.auto!, resolved.autoReason!)).toContain("propose_page");
      expect(pageTargetAutoResult(resolved.auto!, resolved.autoReason!)).not.toMatch(/artifact/i);
    }
  });

  it("still asks when a target registered later sits beside the Sagax page", () => {
    registerPageTarget({ id: "wren_canvas", tool: "publish_wren_canvas", icon: "box", name: "Wren canvas", description: "Team canvas." });
    const resolved = resolvePageTargets({ availability: { pages: true, claudeArtifacts: true } });
    expect(resolved.auto).toBeUndefined();
    expect(shouldShowPageTargetCard(resolved)).toBe(true);
    expect(resolved.available.map((row) => row.id)).toEqual(["sagax_page", "wren_canvas"]);
    expect(pageTargetCardResult(resolved.available)).toContain("sagax_page→propose_page");
  });

  it("skips that card when the bot default is still available, and ignores one that is not", () => {
    registerPageTarget({ id: "wren_canvas", tool: "publish_wren_canvas", icon: "box", name: "Wren canvas", description: "Team canvas." });
    const kept = resolvePageTargets({ availability: { pages: true }, defaultId: "wren_canvas" });
    expect(kept.auto).toMatchObject({ id: "wren_canvas" });
    expect(kept.autoReason).toBe("default");
    const gone = resolvePageTargets({ availability: { pages: true, extra: { wren_canvas: false } }, defaultId: "wren_canvas" });
    expect(gone.auto).toMatchObject({ id: "sagax_page" });
    expect(gone.autoReason).toBe("single");
  });
});

describe("choice options and routing", () => {
  it("builds question options with id, name and description", () => {
    const resolved = resolvePageTargets({ availability: { pages: true, claudeArtifacts: false } });
    expect(pageTargetQuestionOptions(resolved.available)).toEqual([
      {
        label: "Sagax page",
        description: "Private to the person until they share or publish it.",
        id: "sagax_page",
        icon: "file-text",
      },
    ]);
  });

  it("can include unavailable rows with the reason as description", () => {
    const resolved = resolvePageTargets({
      intent: "claude_artifact",
      availability: { pages: true, claudeArtifacts: false, claudeReason: "Not signed in." },
    });
    const options = pageTargetQuestionOptions([...resolved.available, ...resolved.unavailable], true);
    expect(options.find((row) => row.id === "claude_artifact")).toMatchObject({
      disabled: true,
      description: "Not signed in.",
    });
  });

  it("matches a pick by id, name or tool for routing, a former id included", () => {
    const offers = [
      ...resolvePageTargets({ availability: { pages: true, claudeArtifacts: true } }).available,
      ...resolvePageTargets({ intent: "claude_artifact", availability: { pages: true, claudeArtifacts: true } }).available,
    ];
    expect(matchPageTargetChoice("sagax_page", offers)?.tool).toBe("propose_page");
    expect(matchPageTargetChoice("sagax_artifact", offers)?.id).toBe("sagax_page");
    expect(matchPageTargetChoice("claude_artifact", offers)?.tool).toBe("claude_artifact");
  });
});

describe("parsePageTargetDefault", () => {
  it("accepts a target id or null to clear", () => {
    expect(parsePageTargetDefault("sagax_page")).toEqual({ ok: true, value: "sagax_page" });
    expect(parsePageTargetDefault(null)).toEqual({ ok: true, value: null });
    expect(parsePageTargetDefault("")).toEqual({ ok: true, value: null });
    expect(parsePageTargetDefault("no spaces")).toMatchObject({ ok: false });
  });
});
