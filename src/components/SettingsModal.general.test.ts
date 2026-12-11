// Settings > General laid out as the reference design's (0.5.6, the owner): grey headings
// over cards of compact rows, Language as a pill menu, Updates on a page of
// its own. #4457 (the owner 2026-11-16): General holds Account, Appearance
// (with Language and Time zone), Notifications and System.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppSettingsSection } from "@/state/store";
import { setLocale } from "@/lib/i18n";

const fixture = vi.hoisted(() => ({
  section: "general" as AppSettingsSection,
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
const render = () => renderToStaticMarkup(createElement(SettingsModal));
const updater = { check: vi.fn(), install: vi.fn(), onState: vi.fn(), setPrereleases: vi.fn() };

beforeEach(() => {
  fixture.section = "general";
  fixture.config = { rooms: { turnTimeoutMinutes: 5 } };
  fixture.advanced = true;
  setLocale("en");
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.stubGlobal("window", {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  setLocale("en");
});

describe("Settings > General, the reference design's layout", () => {
  // Updated for D-20261211-004: the reference's General is Appearance, Input, Updates; Sagax's Notifications
  // and System follow; the account left for Account.
  it("draws Appearance, Input, Updates, then Notifications and System (D-20261211-004)", () => {
    const html = render();
    const order = ["generalAppearance", "generalInput", "updates", "generalNotifications", "generalSystem"].map((group) => `data-settings-group="${group}"`);
    const at = order.map((text) => html.indexOf(text));
    expect(at.every((value) => value >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(html).not.toContain('data-settings-group="account"');
    for (const heading of ["Appearance", "Input", "Updates", "Notifications", "System"]) expect(html, heading).toMatch(new RegExp(`<h3[^>]*text-ink-secondary[^>]*>${heading}</h3>`));
    expect(html).not.toContain('data-settings-group="generalMascots"');
    // no group title "Language and region" any more: the rows sit on Appearance
    expect(html).not.toContain('data-settings-group="languageRegion"');
  });

  it("Language is a select button, not a native select, with no help line, beside the theme", () => {
    const html = render();
    // Updated for D-20261211-004: Input follows Appearance, and the time zone is Bot > Personalization's
    const card = html.slice(html.indexOf('data-settings-group="generalAppearance"'), html.indexOf('data-settings-group="generalInput"'));
    expect(card).toContain('data-settings-row="language"');
    expect(html).not.toContain('data-settings-row="timeZone"');
    expect(readFileSync(new URL("./settings/SettingsSixPages.tsx", import.meta.url), "utf8")).toMatch(/groupId="botPersonalization">\s*<TimeZoneRows \/>/);
    expect(card).toContain('data-settings-card="appearance.skin"');
    expect(card).toContain('data-settings-card="general.appearance"');
    expect(card).not.toContain("<select");
    expect(card).toContain('aria-haspopup="listbox"');
    expect(html).not.toContain("Follows your system language");
    expect(html).not.toContain("Only part of the interface is translated");
  });

  it("Guided tours live on Updates > About, with two buttons and no tour paragraphs", () => {
    expect(render()).not.toContain('data-settings-row="tours"');
    fixture.section = "about";
    const html = render();
    expect(html).toContain('data-settings-subpage="updates.about"');
    const row = html.slice(html.indexOf('data-settings-row="tours"'));
    expect(row).toContain(">App tour</button>");
    expect(row).toContain(">Welcome tour</button>");
    expect(html).not.toContain("A short guided tour");
    expect(html).not.toContain("The first-run walkthrough");
  });

  // Updated for D-20261211-004: the microphone is a row of General > Input, as on the reference.
  it("Microphone permission is a row of General > Input (D-20261211-004), desktop app only", async () => {
    vi.stubGlobal("window", { ogb: { permStatus: vi.fn(async () => ({ mic: "granted" })) } });
    const html = render();
    const input = html.slice(html.indexOf('data-settings-group="generalInput"'), html.indexOf('data-settings-group="updates"'));
    expect(input).toContain('data-settings-card="connections.audio"');
    const { MicrophonePermissionRow } = await import("./settings/MicrophoneSettings");
    expect(renderToStaticMarkup(createElement(MicrophonePermissionRow))).toContain('data-settings-row="microphoneAccess"');
    vi.stubGlobal("window", { ogb: {} });
    expect(renderToStaticMarkup(createElement(MicrophonePermissionRow))).toBe("");
  });

  // #2090: the version card shows where the desktop app answers. Updated for D-20261211-004: Updates is a
  // card of General (the reference's), no page of its own; its old id opens General on that card.
  it("Updates are a card of General; the version card shows where the desktop app answers", () => {
    expect(render()).not.toContain('<option value="updates">');
    expect(render()).not.toContain("Check for updates");
    vi.stubGlobal("window", { ogb: { updater } });
    const general = render();
    const card = general.slice(general.indexOf('data-settings-card="updates"'));
    expect(card).toContain("Check for updates");
    expect(card).toContain("Update channel");
    fixture.section = "updates";
    const page = render();
    expect(page).toContain('<option value="general" selected="">General</option>');
    expect(page).toContain('data-settings-card="updates"');
  });

  it("keeps help on Updates > About; the system rows live on General", () => {
    fixture.section = "about";
    const app = render();
    expect(app).toContain('data-settings-card="about.help"');
    expect(app).toContain('data-settings-card="about.about"');
    expect(app).not.toContain('data-settings-card="general.system"');
    fixture.section = "general";
    const general = render();
    expect(general).toContain('data-settings-card="general.system"');
    expect(general).toContain('data-settings-card="general.input"');
    // #2636: the loop guard is on Developer (General > Advanced)
    expect(general).not.toContain('data-settings-card="general.loopGuard"');
  });

  it("reads in French", () => {
    setLocale("fr");
    vi.stubGlobal("window", { ogb: { updater } });
    const html = render();
    expect(html).toContain(">Apparence</h3>");
    expect(html).toContain(">Système</h3>");
    expect(html).not.toContain(">Visites guidées</div>");
    expect(html).toContain('<option value="general" selected="">Général</option>');
    // Updated for D-20261211-004: Updates is a group of General
    expect(html).toContain(">Mises à jour</h3>");
    expect(html).toContain(">Saisie</h3>");
    expect(html).not.toContain('<option value="about">');
    expect(html).not.toContain("Aide et à propos");
    expect(html).not.toMatch(/[–—]/);
  });
});

describe("Settings search after the move", () => {
  const section = (id: AppSettingsSection) => SECTIONS.find((entry) => entry.id === id)!;
  // Updated for D-20261211-004: Updates and its About sub-page are on General, so their words are General's
  // and no other page's; the account's words are Account's.
  const others = (id: AppSettingsSection) => SECTIONS.filter((entry) => entry.id !== id && entry.id !== "organization");
  it("finds updates and pre-releases on General (its Updates card), on no other page", () => {
    for (const query of ["prerelease", "pre-release", "beta", "what's new", "release notes", "update", "mise à jour"]) {
      expect(sectionMatches(section("general"), query), query).toBe(true);
      for (const other of others("general")) expect(sectionMatches(other, query), `${other.id}: ${query}`).toBe(false);
    }
  });
  it("finds About on General (Updates' About sub-page)", () => {
    for (const query of ["about", "à propos", "license", "licence", "github", "documentation"]) {
      expect(sectionMatches(section("general"), query), query).toBe(true);
    }
    for (const query of ["license", "licence", "documentation"]) {
      for (const other of others("general")) expect(sectionMatches(other, query), `${other.id}: ${query}`).toBe(false);
    }
  });
  it("finds the rows General and Account hold now (#4457 / M-20261127-068 / D-20261211-004)", () => {
    for (const query of ["theme", "thème", "dark", "sombre", "variante", "language", "langue", "open at login", "hotkey", "send key", "spellcheck", "hardware acceleration", "app icon", "tours", "send feedback", "what's new", "diagnostic", "logs", "advanced mode"]) {
      expect(sectionMatches(section("general"), query), query).toBe(true);
    }
    for (const query of ["account", "copy email"]) {
      expect(sectionMatches(section("account"), query), query).toBe(true);
      expect(sectionMatches(section("general"), query), query).toBe(false);
    }
  });
});
