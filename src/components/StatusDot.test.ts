import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { customTokens } from "../lib/custom-colours";
import { CUSTOM_DEFAULTS, parseCustomTint } from "../lib/custom-tint";
import { SidebarBotRowAvatar, type BotRowSignals } from "./Sidebar.tsx-parts/SidebarBotRowAvatar";
import { SIDEBAR_DOT_RING, StatusDot } from "./StatusDot";

const signals = (on: Partial<BotRowSignals>): BotRowSignals => ({
  working: false, waiting: false, teammateWait: false, teammateLabel: "Waiting on Ada", queued: false, failed: false, ...on,
});

const row = (on: Partial<BotRowSignals>, size: string) => renderToStaticMarkup(createElement(SidebarBotRowAvatar, {
  bot: { id: "nimbus", name: "Nimbus", color: "green" } as never,
  primary: false, mascot: {} as never, size: 44, iconOnly: true, dotSize: size, signals: signals(on), sharer: null,
}));

// Working and waiting must not be told apart by colour alone: in the folded
// sidebar there are no words, and both tones are dark in several light themes.
describe("StatusDot: working and waiting differ by shape", () => {
  it.each(["size-3", "size-2.5"])("waiting is a hollow ring and working a full disc (%s)", (size) => {
    const waiting = row({ waiting: true }, size);
    const working = row({ working: true }, size);
    expect(waiting).toMatch(/data-testid="waiting-dot"[^>]*>(?:(?!<\/span>).)*data-dot-hole=""/);
    expect(working).toContain('data-testid="working-dot"');
    expect(working).not.toContain("data-dot-hole");
    expect(waiting).toContain(size);
  });

  it("leaves the teammate wait and the queued dot as full discs", () => {
    expect(row({ teammateWait: true }, "size-3")).not.toContain("data-dot-hole");
    expect(row({ queued: true }, "size-3")).not.toContain("data-dot-hole");
  });

  it("draws the hole in the sidebar's ground, without changing the dot's box", () => {
    const solid = renderToStaticMarkup(createElement(StatusDot, { tone: "warning" }));
    const hollow = renderToStaticMarkup(createElement(StatusDot, { tone: "warning", hollow: true }));
    expect(solid).not.toContain("data-dot-hole");
    expect(hollow).toContain("bg-sidebar");
    // without the grid, an inline span ignores its size and the hole vanishes
    for (const token of ["grid", "place-items-center", "size-1/2"]) expect(hollow).toContain(token);
    for (const token of ["size-2.5", "border-2", "bg-warning"]) expect(hollow).toContain(token);
  });
});

// The row's fill eases under the pointer; the ring must not stay behind in the
// resting ground. Measured in scripts/testing/shared-controls-motion-ui.e2e.test.ts.
it("rings a dot on a sidebar avatar in the row's own fill, and leaves a dot beside a name or elsewhere alone", () => {
  for (const on of [{ working: true }, { waiting: true }, { teammateWait: true }, { queued: true }]) {
    expect(row(on, "size-3")).toContain(SIDEBAR_DOT_RING);
  }
  expect(SIDEBAR_DOT_RING).toContain("status-dot-cutout");
  expect(renderToStaticMarkup(createElement(StatusDot, { tone: "success", ringClassName: "border-app" }))).not.toContain("status-dot-cutout");
});

// Pulsatrix Light keeps a navy sidebar under a light page: the page's dark
// green and amber vanish on it, so its sidebar dots take the bright pair.
// A custom mood, and a custom colour at full intensity, repaint that sidebar
// light. The bright pair is for the navy sidebar only.
describe("StatusDot: Pulsatrix Light's navy sidebar", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const block = (selector: RegExp) => selector.exec(css)?.[1] ?? "";
  const hex = (body: string, name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i").exec(body)?.[1] ?? "";
  const luminance = (color: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
      .map((s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  const skin = () => block(/\n\[data-skin="pulsatrix-light"\] \{([^}]*)\}/);
  // `:not([a])` or `:not([a][b])` may sit between the skin and the band.
  const rule = () => /\[data-skin="pulsatrix-light"\]((?::not\(\[[^\]]+\](?:\[[^\]]+\])?\))*) :is\(\[data-sidebar-surface\], \[data-icon-rail\]\) \[data-status-dot\] \{([^}]*)\}/.exec(css);
  const paintsBright = (tint: string, depth: string) => {
    const guard = rule()?.[1] ?? "";
    const skipped = [...guard.matchAll(/:not\(([^)]+)\)/g)].some((not) => {
      const attrs = [...not[1]!.matchAll(/\[([a-z-]+)="([^"]+)"\]/g)];
      return attrs.length > 0 && attrs.every(([, key, value]) =>
        (key === "data-skin-tint" && value === tint) || (key === "data-skin-depth" && value === depth));
    });
    return skipped ? skin() : (rule()?.[2] ?? "");
  };

  it.each(["--color-success", "--color-warning"])("%s holds 3:1 on the sidebar", (name) => {
    const bar = hex(skin(), "--color-sidebar");
    expect(contrast(hex(rule()?.[2] ?? "", name), bar)).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ["custom mood", "custom-mood", "accent"],
    ["custom colour at full intensity", "custom", "full"],
  ] as const)("holds 3:1 when the sidebar is light (%s)", (_label, kind, depth) => {
    const tint = parseCustomTint(CUSTOM_DEFAULTS[kind]);
    const sidebar = customTokens("pulsatrix-light", tint!, depth)["--color-sidebar"] ?? "";
    const painted = paintsBright(kind, depth);
    for (const name of ["--color-success", "--color-warning"]) {
      expect(contrast(hex(painted, name), sidebar)).toBeGreaterThanOrEqual(3);
    }
  });

  it("still brightens a custom colour that leaves the sidebar navy", () => {
    const bar = hex(skin(), "--color-sidebar");
    const painted = paintsBright("custom", "accent");
    expect(painted).toBe(rule()?.[2] ?? "");
    for (const name of ["--color-success", "--color-warning"]) {
      expect(contrast(hex(painted, name), bar)).toBeGreaterThanOrEqual(3);
    }
  });

  it("marks every dot so the skin can reach it", () => {
    expect(renderToStaticMarkup(createElement(StatusDot, { tone: "success" }))).toContain('data-status-dot="success"');
  });
});
