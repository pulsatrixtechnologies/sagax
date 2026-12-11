// Settings nav (#4457, the owner 2026-11-16): the reference app's rail, seven
// entries with no group title (General, Computer, Permissions, Vault,
// Providers, Usage, Updates). Updated for D-20261211-004 (2026-12-11): the
// reference's six entries, General, Account, Usage, Bot, Permissions, Vault. The headed groups of 2026-10-16 are gone; every
// former page lives on one of the seven or one page further, the search
// finds them, and Organization is off the rail (its console is linked in the
// footer when the app is linked to one).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppSettingsSection } from "@/state/store";
import { setLocale } from "@/lib/i18n";

const fixture = vi.hoisted(() => ({
  section: "general" as AppSettingsSection,
  org: null as unknown,
  config: { rooms: { turnTimeoutMinutes: 5 } } as Record<string, unknown> | undefined,
}));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(),
  useStore: () => ({ state: { appSettingsSection: fixture.section, appSettingsSubPage: null, instances: [], bots: [], groups: [], config: fixture.config }, dispatch: vi.fn() }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));
vi.mock("@/lib/analytics", () => ({ analyticsEnabled: () => false, setAnalyticsEnabled: () => {}, usageMeterEnabled: () => false, setUsageMeterEnabled: () => {} }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => ({ status: "idle", allowPrerelease: false }) }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: {} }) }));
// D-20261211-004: Permissions > This computer draws the Mac control row, which reads the desktop app's
// capabilities (absent in this suite).
vi.mock("./settings/ComputerMacControlRow", () => ({ ComputerMacControlRow: () => null }));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => fixture.org,
}));

const { SECTIONS, SettingsModal, sectionMatches } = await import("./SettingsModal");
const render = () => renderToStaticMarkup(createElement(SettingsModal));
const nav = (html: string) => html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
const railRows = (html: string) => [...nav(html).matchAll(/data-settings-nav-row="(\w+)"/g)].map((match) => match[1]);
const updater = { check: vi.fn(), install: vi.fn(), onState: vi.fn(), setPrereleases: vi.fn() };
const page = (id: string) => SECTIONS.find((entry) => entry.id === id)!;

beforeEach(() => {
  fixture.section = "general";
  fixture.org = null;
  fixture.config = { rooms: { turnTimeoutMinutes: 5 } };
  setLocale("en");
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.stubGlobal("window", { ogb: { updater } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  setLocale("en");
});

describe("Settings rail (#4457)", () => {
  // Updated for D-20261211-004: the six entries in the reference's order and words
  it("draws the six entries in the reference order, with no group heading", () => {
    const html = render();
    expect(railRows(html)).toEqual(["general", "account", "usage", "bot", "security", "credentials"]);
    const rail = nav(html);
    for (const label of ["General", "Account", "Usage", "Bot", "Permissions", "Vault"]) expect(rail, label).toContain(`${label}</button>`);
    expect(rail).not.toContain("data-settings-nav-group");
    expect(rail).not.toContain(">Settings</div>");
    for (const heading of ["Personal", "AI", "Installation", "App"]) expect(rail, heading).not.toContain(`>${heading}</div>`);
    // Organization is off the rail
    expect(rail).not.toContain('data-settings-nav-row="organization"');
    expect(rail).not.toContain("data-settings-automations");
  });

  it("the small-screen menu lists the same six pages, with no group", () => {
    const html = render();
    expect(html).not.toContain("<optgroup");
    const options = [...html.matchAll(/<option value="(\w+)"/g)].map((match) => match[1]);
    // Updated for D-20261211-004: the six pages
    expect(options).toEqual(["general", "account", "usage", "bot", "security", "credentials"]);
  });

  it("links the organization console in the footer, only when the app is linked to one", () => {
    expect(nav(render())).not.toContain("data-settings-console-link");
    fixture.org = { org: { name: "Example Org", identity: { kind: "perspicax", issuer: "https://console.example.test/" } }, link: { state: "ok" }, viewerRole: "member", settings: {} };
    const rail = nav(render());
    expect(rail).toMatch(/<a href="https:\/\/console\.example\.test\/console\/" target="_blank" rel="noreferrer" data-settings-console-link=""/);
    expect(rail).toContain("More on Perspicax");
    setLocale("fr");
    expect(nav(render())).toContain("Plus dans Perspicax");
  });

  // Updated for D-20261211-004: General is Appearance, Input, Updates (the reference's), then Notifications and
  // System; the account is Account's Profile.
  it("General holds Appearance, Input, Updates, Notifications and System, with its rows one page further", () => {
    const html = render();
    for (const group of ["generalAppearance", "generalInput", "updates", "generalNotifications", "generalSystem"]) expect(html, group).toContain(`data-settings-group="${group}"`);
    expect(html).not.toContain('data-settings-group="account"');
    for (const row of ["general.appearance", "general.notifications", "general.backups"]) expect(html, row).toContain(`data-settings-card="${row}"`);
    expect(html).not.toContain('data-settings-card="general.mascots"');
    // the owner 2026-11-17: About me left the settings (the bots keep it)
    expect(html).not.toContain('data-settings-card="general.aboutMe"');
    // the order of the cards
    const at = ["generalAppearance", "generalInput", "updates", "generalNotifications", "generalSystem"].map((group) => html.indexOf(`data-settings-group="${group}"`));
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });

  // Updated for D-20261211-004: Permissions is a lazy page holding Approvals, Exceptions, This computer,
  // Privacy, Sign-in and purchases (the keys) and Devices.
  it("Permissions holds Approvals, Privacy and Security", async () => {
    const { PermissionsPage } = await import("./lazy-settings-sections");
    await PermissionsPage.preload();
    fixture.section = "security";
    const html = render();
    for (const group of ["approval-mode", "yourComputer", "privacy", "permissionsSecurity"]) expect(html, group).toContain(`data-settings-group="${group}"`);
    for (const row of ["security.rules", "security.keys"]) expect(html, row).toContain(`data-settings-card="${row}"`);
    expect(html).not.toContain('data-settings-card="security.toolGrants"');
    expect(html).not.toContain('data-settings-card="security.peopleToolAccess"');
    expect(html).toContain(">Permissions</h2>");
    expect(html).not.toContain('data-settings-row="sidebarPeopleApart"');
  });

  // Updated for D-20261211-004: Providers is Account > Connected accounts (the Models row inside the
  // accounts, then Other services), Voice is Bot's, Updates is a card of General.
  it("Account holds the Models row inside Connected accounts, then Other services; Bot holds Voice; General's Updates holds Release notes; Advanced is on General", async () => {
    const { AccountPage, BotPage, ProvidersModelsVoice, ProvidersSettings } = await import("./lazy-settings-sections");
    await Promise.all([AccountPage.preload(), BotPage.preload(), ProvidersModelsVoice.preload(), ProvidersSettings.preload()]);
    fixture.section = "providers";
    const providers = render();
    expect(providers).toContain('<option value="account" selected="">');
    expect(providers).toContain('data-settings-card="providers.models"');
    const at = ["providers.list", "providers.models", "providers.services"].map((card) => providers.indexOf(`data-settings-card="${card}"`));
    expect(at.every((index) => index >= 0), at.join()).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(providers).not.toContain('data-settings-card="providers.advanced"');
    fixture.section = "bot";
    const bot = render();
    for (const card of ["voice.providers", "providers.voice"]) expect(bot, card).toContain(`data-settings-card="${card}"`);
    fixture.section = "updates";
    const updates = render();
    const updateCard = updates.slice(updates.indexOf('data-settings-group="updates"')).split("</section>", 1)[0];
    const updateRows = [...updateCard.matchAll(/<[^>]+data-settings-rowkind="[^"]+"[^>]*>/g)];
    expect(updateRows.at(-1)?.[0]).toContain('data-link-row="releaseNotes"');
    expect(updates).not.toContain('data-settings-card="updates.about"');
    expect(updates).not.toContain("About and advanced options");
    // Updated for D-20261211-004: "updates" opens General, so the Advanced row is checked off the Updates card
    expect(updateCard).not.toContain('data-settings-card="updates.advanced"');
    expect(updateCard).not.toContain('data-settings-card="general.advanced"');
    fixture.section = "general";
    const general = render();
    expect(general).toContain('data-settings-card="general.advanced"');
    const system = general.slice(general.indexOf('data-settings-group="generalSystem"')).split("</section>", 1)[0];
    const cards = [...system.matchAll(/data-settings-card="([^"]+)"/g)].map((match) => match[1]);
    expect(cards.at(-1)).toBe("general.advanced");
  });

  // Updated for D-20261211-004: Updates is a card of General, kept on the web with its Release notes.
  it("keeps Updates and Release notes on the web with no updater", () => {
    vi.stubGlobal("window", {});
    const general = render();
    expect(railRows(general)).not.toContain("updates");
    expect(general).toContain('data-settings-group="updates"');
    expect(general).toContain('data-link-row="releaseNotes"');
    fixture.section = "updates";
    expect(render()).toContain('data-link-row="releaseNotes"');
  });

  it("the search finds each moved option on the page that holds it now", () => {
    const where: Record<string, string[]> = {
      // Updated for D-20261211-004: the six pages (time zone and voice on Bot, the avatar and the providers
      // on Account, Updates' words on General, devices on Permissions)
      general: ["language", "open at login", "hotkey", "send key", "microphone", "notification sound", "backup", "theme", "font", "diagnostic", "advanced mode", "version", "licence", "send feedback"],
      account: ["avatar", "api key", "models", "decision model"],
      bot: ["time zone", "voice", "tts", "live calls", "disk saver"],
      security: ["security key", "passkey", "always allow", "my tool access", "people's tool access", "read receipts", "screen recording", "devices", "pairing"],
      credentials: ["vault", "1password", "one-time card"],
      organization: ["server", "obsidian"],
    };
    for (const [id, queries] of Object.entries(where)) {
      for (const query of queries) {
        const found = SECTIONS.filter((entry) => sectionMatches(entry, query)).map((entry) => entry.id);
        expect(found, query).toContain(id);
      }
    }
  });

  it("a search lists Organization in the rail, the way it lists the pages it finds", async () => {
    const { railSections } = await import("./settings/settings-nav");
    expect(railSections(SECTIONS).map((entry) => entry.id)).not.toContain("organization");
    expect(sectionMatches(page("organization"), "obsidian")).toBe(true);
  });

  it("reads in French, with no long dash", () => {
    setLocale("fr");
    const html = render();
    const rail = nav(html);
    // Updated for D-20261211-004: the six pages' French labels
    for (const label of ["Général", "Compte", "Utilisation", "Bot", "Autorisations", "Coffre"]) expect(rail, label).toContain(label);
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  // the owner 2026-11-07: one row carries the selection; the hover of the
  // others is a lighter fill than bg-selected, never the same token.
  it("marks exactly one row active, and the hover of the others stays lighter", () => {
    // Updated for D-20261211-004: six rows; Bot instead of Updates (no page of its own)
    for (const section of ["general", "bot", "security"] as AppSettingsSection[]) {
      fixture.section = section;
      const buttons = [...nav(render()).matchAll(/<button[^>]*>/g)].map((match) => match[0]);
      const rows = buttons.filter((tag) => /data-settings-nav-row="/.test(tag));
      expect(rows).toHaveLength(6);
      const active = rows.filter((tag) => tag.includes('aria-current="page"'));
      expect(active, section).toHaveLength(1);
      expect(active[0]).toContain(`data-settings-nav-row="${section}"`);
      expect(rows.filter((tag) => /\bbg-selected\b/.test(tag)), section).toHaveLength(1);
      for (const tag of rows.filter((row) => !row.includes('aria-current="page"'))) {
        expect(tag).not.toContain("hover:bg-selected");
        expect(tag).toContain("hover:bg-ink/[0.05]");
      }
    }
  });
});
