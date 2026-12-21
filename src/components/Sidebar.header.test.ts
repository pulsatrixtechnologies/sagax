// Density is an occasional preference chosen in Settings > Appearance; the
// Sagax sidebar head keeps only its frequent controls: the reference's
// search then New (no collapse, no panel button). The rail wears
// "Expand sidebar" in its foot. Dragging the edge collapses it too: see
// `sidebarDragTarget` in sidebar-preferences.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));

import { setLocale, t } from "@/lib/i18n";
import { resetAchievementsForTests } from "@/lib/achievements";
import type { AchievementSnapshot } from "../../shared/achievements";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { StoreProvider } from "@/state/store";

const fixture = vi.hoisted(() => ({ showLogo: true, density: "comfortable" as SidebarDensity, shortcuts: false }));

vi.mock("@/lib/sidebar-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/sidebar-preferences")>(),
  useSidebarDensity: () => fixture.density,
}));

vi.mock("@/lib/sidebar-shortcuts-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/sidebar-shortcuts-preferences")>(),
  useSidebarShortcuts: () => fixture.shortcuts,
  migrateSidebarShortcuts: () => false,
}));

vi.mock("@/lib/sidebar-logo-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/sidebar-logo-preferences")>(),
  useShowSidebarLogo: () => fixture.showLogo,
}));

import { paletteShortcutLabel, Sidebar } from "./Sidebar";

const achievementSnapshot = (): AchievementSnapshot => ({
  points: 195,
  maxPoints: 1500,
  level: { level: 2, from: 0, to: 200 },
  unlockedCount: 0,
  count: 0,
  streak: 0,
  rewards: [],
  recent: [],
  items: [],
  settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: false, title: "commander" },
});

const render = () => renderToStaticMarkup(
  createElement(StoreProvider, null, createElement(Sidebar, { open: true, onClose: () => {} })),
);

beforeEach(() => {
  vi.stubGlobal("window", { innerWidth: 1280, location: { protocol: "http:", search: "" } });
  setLocale("en");
});

afterEach(() => {
  vi.unstubAllGlobals();
  fixture.shortcuts = false;
  fixture.density = "comfortable";
  resetAchievementsForTests();
  setLocale("en");
});

describe("sidebar header", () => {
  it.each(["comfortable", "compact", "icons"] as const)(
    "keeps Collapse sidebar on the wide sidebar and Expand on the rail, with search and New, and no density menu at %s density (#5017)",
    (density) => {
      fixture.density = density;
      const html = render();
      expect(html).toContain('aria-label="New"');
      expect(html).not.toContain("data-sidebar-collapse");
      expect(html.includes('aria-label="Collapse sidebar"')).toBe(density !== "icons");
      expect(html.includes('aria-label="Expand sidebar"')).toBe(density === "icons");
      expect(html).not.toContain('aria-label="Collapse sidebar to avatars"');
      expect(html).not.toContain("Choose sidebar density");
      expect(html).not.toContain('title="Sidebar density"');
    },
  );

  it.each(["comfortable", "compact", "icons"] as const)("keeps the phone button out of the foot at %s density", (density) => {
    fixture.density = density;
    Object.assign(window, { ogb: { companion: {} } });
    const html = render();
    expect(html).toContain("data-sidebar-inbox-bell");
    expect(html).toContain("data-sidebar-connect-apps");
    expect(html).not.toContain("data-phone-status");

    Object.assign(window, { ogb: { remoteClient: { active: true } } });
    expect(render()).not.toContain("data-phone-status");
  });

  it.each(["comfortable", "compact"] as const)(
    "draws New as a round button like search, with upstream's plus glyph, at %s density",
    (density) => {
      fixture.density = density;
      const html = render();
      const news = html.match(/<button[^>]*data-sidebar-new[^>]*>[\s\S]*?<\/button>/g) ?? [];
      expect(news).toHaveLength(1);
      expect(news[0]).toContain('title="New"');
      expect(news[0]).toContain("lucide-plus");
      expect(news[0]).not.toContain("lucide-square-pen");
      const search = (html.match(/<button[^>]*data-sidebar-search[^>]*>/g) ?? [])[0] ?? "";
      const classOf = (tag: string) => /class="([^"]*)"/.exec(tag)?.[1];
      expect(classOf(news[0] ?? "")).toBe(classOf(search));
    },
  );

  it("draws bare New on the icons rail, with no search disc (M-20261130-140)", () => {
    fixture.density = "icons";
    const html = render();
    const news = html.match(/<button[^>]*data-sidebar-new[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(news).toHaveLength(1);
    expect(news[0]).toContain('data-sidebar-rail-bare=""');
    expect(news[0]).toContain("lucide-plus");
    expect(news[0]).not.toContain("rounded-full");
    expect(html.match(/<button[^>]*data-sidebar-search[^>]*>/g) ?? []).toHaveLength(0);
  });

  it.each(["comfortable", "icons"] as const)(
    "keeps the edge separator (drag, double-click) at %s density, quiet at rest",
    (density) => {
      fixture.density = density;
      const html = render();
      const handle = (html.match(/<div[^>]*role="separator"[^>]*aria-label="Resize sidebar"[^>]*>/g) ?? [])[0] ?? "";
      expect(handle).toContain("app-resize-handle");
      // the reference's 88px rail (#4093)
      expect(handle).toContain('aria-valuemin="88"');
      expect(handle).toContain(density === "icons" ? 'aria-valuenow="88"' : 'aria-valuenow="280"');
      expect(handle).not.toMatch(/bg-accent|w-3\b/);
    },
  );

  it.each(["comfortable", "compact"] as const)(
    "puts search in a round head button, not a full-width bar, at %s density",
    (density) => {
      fixture.density = density;
      const html = render();
      const buttons = html.match(/<button[^>]*data-sidebar-search[^>]*>/g) ?? [];
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toContain('aria-label="Search bots and messages"');
      expect(buttons[0]).toMatch(/aria-keyshortcuts="(Meta|Control)\+K"/);
      expect(buttons[0]).toMatch(/title="Search \((⌘K|Ctrl\+K)\)"/);
      expect(buttons[0]).toContain("rounded-full");
      expect(buttons[0]).toContain("focus-visible:ring-2");
      expect(buttons[0]).not.toContain("w-full");
      expect(html).not.toContain("Search…");
      expect(html).not.toContain("<kbd");
    },
  );

  // The foot (owner, 2026-10-27): the profile row (avatar and name, no pill, the
  // account menu) and the round apps grid button, whatever Sidebar
  // shortcuts said. No Browse Bots row: Browse Bots is in the account menu.
  it.each([true, false])("draws only the profile and the round apps grid button at the foot (shortcuts %s)", (shortcuts) => {
    fixture.density = "comfortable";
    fixture.shortcuts = shortcuts;
    resetAchievementsForTests({ status: "ready", snapshot: achievementSnapshot() });
    const html = render();
    const foot = html.slice(html.indexOf("data-sidebar-foot"));
    expect(foot).toContain("data-sidebar-account-row");
    const row = /<div data-sidebar-account-row="[^"]*" class="([^"]*)"/.exec(foot)?.[1] ?? "";
    expect(row.split(" ")).toEqual(expect.arrayContaining(["gap-1.5"]));
    expect(foot).not.toContain("data-sidebar-place=");
    expect(foot).not.toContain(">Browse Bots</span>");
    expect(foot).not.toContain("data-account-name");
    // Show my title / Show my points are on: the line sits under the name
    expect(foot).toContain("data-member-line");
    const buttons = foot.match(/<button[^>]*data-sidebar-connect-apps[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(1);
    const pill = buttons[0] ?? "";
    expect(pill).toContain('type="button"');
    expect(pill).toContain('data-tour="nav-apps"');
    // a separate round button beside the profile: the apps grid, no words,
    // no overlapping logos (nothing connected in this fixture: no dot)
    expect(pill).toContain("rounded-full");
    expect(pill).toContain("size-9");
    expect(pill.slice(0, pill.indexOf(">"))).toContain("shrink-0");
    expect(pill).toContain("data-apps-grid-icon");
    expect(pill).not.toContain("data-connect-apps-label");
    expect(pill).not.toContain("data-connected-apps-stack");
    // the account pill carries the avatar and the name
    expect(foot).toContain("data-sidebar-account-pill");
    expect(foot).toContain("data-account-pill-name");
    // the avatar comes first, then the pill
    expect(foot.indexOf("aria-haspopup")).toBeLessThan(foot.indexOf("data-sidebar-connect-apps"));
    expect(html).toMatch(/data-sidebar-foot[^>]*class="px-4 pb-4"/);
  });

  it("always draws the Plugins button, wide or collapsed (no feature flag any more)", () => {
    expect(render()).toContain("data-sidebar-connect-apps");
    fixture.density = "icons";
    expect(render()).toContain("data-sidebar-connect-apps");
    expect(render()).toContain("data-sidebar-account-rail");
  });

  it("keeps one Plugins icon on the collapsed rail", () => {
    fixture.density = "icons";
    const html = render();
    expect((html.match(/<button[^>]*data-sidebar-connect-apps[^>]*>/g) ?? [])[0]).toContain('aria-label="Connections"');
    // one entry for apps and bots: Browse Bots opens from Plugins
    expect(html).not.toContain('aria-label="Browse Bots"');
    expect(html).not.toContain('data-place-anim="grid"');
    expect(html).toContain("data-sidebar-account-rail");
  });

  it("hides the brand row when the sidebar logo is turned off, keeping search and New on the wide head", () => {
    expect(render()).toContain("data-sidebar-brand");
    fixture.showLogo = false;
    fixture.density = "comfortable";
    try {
      const html = render();
      expect(html).not.toContain("data-sidebar-brand");
      expect(html).toContain("data-sidebar-search");
      expect(html).toContain("data-sidebar-new");
    } finally {
      fixture.showLogo = true;
    }
  });

  it("spells the palette chord per platform", () => {
    expect(paletteShortcutLabel(true)).toBe("⌘K");
    expect(paletteShortcutLabel(false)).toBe("Ctrl+K");
    setLocale("fr");
    expect(t("sidebar.search")).toBe("Rechercher");
  });

  it("keeps no .sidebar-apps-pill or .connect-apps-pill rule in styles.css (the label always shows)", () => {
    const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
    expect(css).not.toContain("sidebar-apps-pill");
    expect(css).not.toContain("connect-apps-pill");
    expect(css).not.toContain("connect-apps-tile-in");
    // the equal-height foot tiles (#980) stay
    expect(css).toContain("--foot-tile-h: 2.5rem");
  });
});

describe("sidebar head has no bot panel button", () => {
  it("draws only search and New; the panel toggle lives in the chat header", () => {
    const src = readFileSync(resolve(__dirname, "Sidebar.tsx"), "utf8");
    expect(src).not.toContain("data-sidebar-bot-panel");
    expect(src).not.toContain("<Ellipsis");
    expect(src).not.toContain("<PanelRight");
    // Head order is dynamic via sidebarHeadOrder (collapse → search → new by default, #5017 / #5443).
    expect(src).toContain("data-sidebar-search");
    expect(src).toContain("data-sidebar-new");
    expect(src).toContain("data-sidebar-compact-toggle");
    expect(src).toContain("collapse: collapseButton");
    expect(src).toContain("search: searchButton");
    expect(src).toContain("new: newButton");
    expect(src).toContain("sidebarHeadOrder(sidebarZone).map((id) => wrapHead(id, headById[id] ?? null))");
    expect(render()).not.toContain("data-sidebar-bot-panel");
  });
});

describe("chat header bot panel button", () => {
  it("is a round panel icon left of the '...', same toggle as the pill, no-drag, hidden for a remote client", () => {
    const src = readFileSync(resolve(__dirname, "ChatView.tsx-parts/ChatViewHeader.tsx"), "utf8");
    expect(src).toContain("data-chat-bot-panel");
    // The icon comes from PanelIcon (the layout's gear or the open/closed
    // right-panel glyphs, #8351); the button draws it through <PanelIcon>.
    expect(src).toMatch(/const PanelIcon = .*: PanelRight;/);
    expect(src).toContain("<PanelIcon");
    expect(src).toContain("aria-expanded={pillPanelOpen}");
    expect(src).toContain('"chat.openPanel"');
    expect(src).toContain('"chat.closePanel"');
    expect(src).toContain("CIRCLE_BUTTON");
    expect(src).toContain("onClick={onTogglePanel}");
    expect(src.indexOf("data-chat-bot-panel")).toBeLessThan(src.indexOf("<ExportTranscriptMenu"));
    // Hidden for a remote client: assigned before the ordered control map so
    // UiCustomize can reorder the header without losing the remoteClient gate.
    expect(src).toMatch(/botPanelButton = !remoteClient \? \(\s*<button/);
  });
});
