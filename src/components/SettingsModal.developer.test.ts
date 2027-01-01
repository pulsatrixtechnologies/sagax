// Settings > Developer (#2636, the owner 2026-11-07: « move every item that is
// technical into the developer section »). One page of the App group, open
// to every member in Simple and Advanced mode, holds the technical options
// that were spread over Appearance, General, Usage, Experimental, About and
// Backups. Each option lives there only; the old card ids and search words
// land on Developer.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppSettingsSection } from "@/state/store";
import { setLocale } from "@/lib/i18n";

const fixture = vi.hoisted(() => ({
  section: "developer" as AppSettingsSection,
  config: { rooms: { turnTimeoutMinutes: 5 } } as Record<string, unknown> | undefined,
  advanced: true,
}));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(),
  useStore: () => ({ state: { appSettingsSection: fixture.section, appSettingsSubPage: null, instances: [], bots: [], groups: [], config: fixture.config }, dispatch: vi.fn() }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => fixture.advanced, setAdvancedMode: () => {} }));
vi.mock("@/lib/analytics", () => ({
  analyticsEnabled: () => false,
  setAnalyticsEnabled: () => {},
  usageMeterEnabled: () => false,
  setUsageMeterEnabled: async () => false,
}));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => ({ status: "idle", allowPrerelease: false }) }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: {} }) }));

const { SettingsModal, SECTIONS, sectionMatches } = await import("./SettingsModal");
const { CARD_HOME, currentSettingsSection } = await import("@/lib/settings-sections");
const { DeveloperBotCard } = await import("./settings/DeveloperBotCard");
const lazy = await import("./lazy-settings-sections");
const render = () => renderToStaticMarkup(createElement(SettingsModal));

const DEVELOPER_CARDS = [
  "developer.conversation", "general.usage", "organization.roomTurns", "organization.roomReplies", "organization.mcpCalls",
  "general.loopGuard", "general.telemetry", "general.threadCleanup", "developer.diagnostics",
  "general.diagnostics", "general.logs", "developer.claudeCode",
];

// The settings pages load on demand; a static render shows a page only once its chunk is here.
beforeAll(async () => {
  await Promise.all(Object.values(lazy).map((screen) => (screen as { preload?: () => Promise<unknown> }).preload?.()));
});
beforeEach(() => {
  fixture.section = "developer";
  fixture.config = { rooms: { turnTimeoutMinutes: 5 } };
  fixture.advanced = true;
  setLocale("en");
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  // the desktop shell: diagnostics and logs exist (About showed them there)
  vi.stubGlobal("window", { ogb: { exportDiagnostics: async () => "", exportLogs: async () => "" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  setLocale("en");
});

describe("Settings > Developer (#2636)", () => {
  it("is General > Advanced (M-20261127-068), with no admin gate", () => {
    expect(SECTIONS.find((section) => section.id === "developer")).toBeUndefined();
    expect(currentSettingsSection("developer")).toBe("general");
    const html = render();
    expect(html).toContain('data-settings-subpage="general.advanced"');
  });

  it("holds the visible technical options in their own cards with headings", () => {
    const html = render();
    for (const card of DEVELOPER_CARDS) expect(html, card).toContain(`data-settings-card="${card}"`);
    for (const heading of ["Conversation", "Bots", "Loop guard", "OpenTelemetry", "Event log cleanup", "Diagnostics", "Claude Code"]) {
      expect(html, heading).toMatch(new RegExp(`<h3[^>]*>${heading}</h3>`));
    }
    // nothing folds away on this page: it is the technical page
    expect(html).not.toContain('data-settings-advanced=""');
    expect(html).not.toContain("developer.advancedFold");
    expect(html).not.toMatch(/[–—]/);
  });

  it("shows the default and the administrator’s saved automatic reply limit", () => {
    expect(render()).toMatch(/id="room-automatic-replies"[^>]*value="12"/);
    fixture.config = { rooms: { turnTimeoutMinutes: 5, automaticReplies: 7 }, viewer: { operator: true, role: "admin" } };
    expect(render()).toMatch(/id="room-automatic-replies"[^>]*value="7"/);
  });

  it("shows the same cards in Simple mode (no Advanced fold, no Developer mode switch)", () => {
    fixture.advanced = false;
    const html = render();
    for (const card of ["developer.conversation", "general.loopGuard", "general.telemetry", "developer.diagnostics"]) {
      expect(html, card).toContain(`data-settings-card="${card}"`);
    }
    expect(html).not.toContain("developer.advancedFold");
  });

  it("keeps the installation's options to those who may edit it; the person's own stay", () => {
    fixture.config = { rooms: { turnTimeoutMinutes: 5 }, viewer: { operator: false, role: "member" } };
    const html = render();
    expect(html).toContain('data-settings-card="developer.conversation"');
    expect(html).not.toContain('data-settings-card="developer.devPods"');
    expect(html).not.toContain('data-settings-card="general.loopGuard"');
    expect(html).not.toContain('data-settings-card="general.telemetry"');
    expect(html).not.toContain('data-settings-card="organization.mcpCalls"');
    expect(html).not.toContain('data-settings-card="organization.roomReplies"');
  });

  it("keeps technical options and the direct help link off their origin pages", () => {
    const origins: Array<[AppSettingsSection, string[]]> = [
      ["appearance", ['data-settings-group="conversationAdvanced"', 'data-settings-row="runCard"', "Inspector button", "Turn timing"]],
      ["general", ['data-settings-card="general.loopGuard"', 'data-settings-card="general.telemetry"', 'data-settings-card="organization.mcpCalls"']],
      ["usage", ['data-settings-card="general.usage"']],
      ["about", ['data-settings-card="general.diagnostics"', 'data-settings-card="general.logs"']],
      ["backups", ['data-settings-card="general.threadCleanup"']],
    ];
    for (const [section, gone] of origins) {
      fixture.section = section;
      const html = render();
      for (const text of gone) expect(html, `${section}: ${text}`).not.toContain(text);
      expect(html, section).not.toContain('data-developer-link=""');
    }
    // Send feedback stays on About; Routines in conversation stays with the bot rules
    fixture.section = "about";
    expect(render()).toContain('data-settings-card="general.feedback"');
  });

  it("sends the old card ids, deep links and search words to Developer, and nowhere else", () => {
    for (const card of ["general.loopGuard", "general.telemetry", "general.usage", "general.threadCleanup", "general.diagnostics", "general.logs", "experimental.developer", "organization.mcpCalls", "organization.roomTurns"]) {
      expect(CARD_HOME[card], card).toBe("developer");
      // M-20261127-068: Developer is General > Advanced
      expect(currentSettingsSection("general", card), card).toBe("general");
    }
    for (const card of ["developer.bot", "developer.claudeCode"]) {
      expect(CARD_HOME[card], card).toBe("developer");
    }
    for (const query of ["loop guard", "opentelemetry", "usage meter", "diagnostics", "download logs", "inspector", "run card", "turn timing", "context pods", "event log", "retention", "mcp call", "timeout",
      // #2658: the bot page's technical cards and the Claude Code switches
      "webhooks", "export zip", "embeddings", "skills folder", "working folder", "daily logs", "always allowed", "tool selection"]) {
      const found = SECTIONS.filter((entry) => sectionMatches(entry, query)).map((entry) => entry.id);
      expect(found, query).toEqual(["general"]);
    }
    // Send feedback is found on one page only: Updates' About sub-page, on General since D-20261211-004 (updated)
    expect(SECTIONS.filter((entry) => sectionMatches(entry, "send feedback")).map((entry) => entry.id)).toEqual(["general"]);
  });

  it("reads in French", () => {
    setLocale("fr");
    const html = render();
    expect(html).toContain('<option value="general" selected="">Général</option>');
    expect(html).toContain(">Avancé</li>");
    expect(html).toContain(">Garde-fou de boucle</h3>");
    expect(html).not.toContain(">Par bot</h3>");
    expect(html).not.toMatch(/[–—]/);
  });

  // #2658 (lot 2): the bot page's technical cards (working folder, tool
  // selection, webhooks, always-allowed list, memory logs and embeddings,
  // export zip) and the Claude Code switches live on Developer only.
  it("hides the per-bot controls, retaining their empty state in the card", () => {
    expect(render()).not.toContain('data-settings-card="developer.bot"');
    const html = renderToStaticMarkup(createElement(DeveloperBotCard));
    expect(html).toContain('data-settings-card="developer.bot"');
    expect(html).toContain('data-developer-bot-picker=""');
    expect(html).toContain("No bot yet");
    expect(html).not.toContain('data-bot-webhooks=""');
  });

  it("keeps the Claude Code switches for those who may edit the config", () => {
    let html = render();
    expect(html).toContain('data-settings-card="developer.claudeCode"');
    expect(html).toContain('data-settings-row="claudeUserMcp"');
    expect(html).toContain('data-settings-row="claudeUserSkills"');
    fixture.config = { rooms: { turnTimeoutMinutes: 5 }, viewer: { operator: false, role: "member" } };
    html = render();
    expect(html).not.toContain('data-settings-card="developer.claudeCode"');
  });
});
