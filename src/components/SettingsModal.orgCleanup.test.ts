// Settings cleanup for organization servers (2026-10-01): Email is a solo
// server's only (Perspicax manages an organization's mail), "Local VM" reads
// "Computer", and Connected apps is an experiment, off by default.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));
import type { AppSettingsSection } from "@/state/store";
import { setLocale } from "@/lib/i18n";

const fixture = vi.hoisted(() => ({
  section: "account" as AppSettingsSection,
  subPage: null as string | null,
  org: null as null | { org: { name: string; identity: { kind: "perspicax"; issuer: string } } },
  features: {} as Record<string, boolean>,
  viewer: undefined as { role: "member" | "admin" | "owner"; operator: boolean } | undefined,
}));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: {} }) }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(),
  useStore: () => ({
    // #4457: "appearance" opens General; these tests read General > More appearance
    state: { appSettingsSection: fixture.section, appSettingsSubPage: fixture.section === "appearance" ? "general.appearance" : fixture.subPage, instances: [], bots: [], groups: [], config: { features: fixture.features, viewer: fixture.viewer, rooms: { turnTimeoutMinutes: 5 }, ...Object.fromEntries(["openai", "anthropic", "xai", "openrouter", "mistral", "openaiCompat", "box", "vps", "opencodeGo"].map((key) => [key, { configured: false }])) } },
    dispatch: vi.fn(),
  }),
}));
vi.mock("@/lib/analytics", () => ({ analyticsEnabled: () => false, setAnalyticsEnabled: vi.fn(), usageMeterEnabled: () => false, setUsageMeterEnabled: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => fixture.org,
}));
// #4360: without an organization this fixture is a person alone on the server
vi.mock("@/lib/server-alone", () => ({ useServerAlone: () => fixture.org === null }));
vi.mock("./ServerModeSettings", async (importOriginal) => ({
  ...await importOriginal<typeof import("./ServerModeSettings")>(),
  useServerMode: () => null,
}));
vi.mock("./DesktopWorkspaceSwitcher", () => ({ useDesktopWorkspace: () => ({ available: false, current: null, open: false, error: "", openMenu: () => {} }) }));
vi.mock("./LocalComputerSection", () => ({ LocalComputerSection: () => "LOCAL_COMPUTER_MARKER" }));
// D-20261211-004: Permissions > This computer draws the Mac control row, which reads the desktop app's
// capabilities (absent in this suite).
vi.mock("./settings/ComputerMacControlRow", () => ({ ComputerMacControlRow: () => null }));

beforeAll(async () => {
  // b8333c52c: these pages load on demand; static rendering runs no effects.
  const sections = await import("./lazy-settings-sections");
  await Promise.all([
    sections.AppearanceSettings.preload(),
    sections.LocalComputerSection.preload(),
    sections.DevicesSettings.preload(),
    sections.NotificationSettings.preload(),
    sections.UsageSection.preload(),
    sections.PrivacyRows.preload(),
    sections.NotificationQuickRows.preload(),
  ]);
}, 60_000);

beforeEach(() => {
  fixture.section = "account";
  fixture.subPage = null;
  fixture.org = null;
  fixture.features = {};
  fixture.viewer = undefined;
  setLocale("en");
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.stubGlobal("window", {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  setLocale("en");
});

const render = async () => {
  const { SettingsModal } = await import("./SettingsModal");
  const { AccountPage, AppearanceSettings, BotPage, LocalComputerSection, NotificationSettings, PermissionsPage, UsageSection } = await import("./lazy-settings-sections");
  await Promise.all([
    // D-20261211-004: Account, Bot and Permissions are lazy pages
    AccountPage.preload(),
    BotPage.preload(),
    PermissionsPage.preload(),
    AppearanceSettings.preload(),
    LocalComputerSection.preload(),
    NotificationSettings.preload(),
    UsageSection.preload(),
  ]);
  return renderToStaticMarkup(createElement(SettingsModal));
};
const ORG = { org: { name: "Example", identity: { kind: "perspicax" as const, issuer: "https://px.example.test" } } };

describe("Settings on an organization server", () => {
  it("leaves Email out on an organization server and keeps it on a solo server", async () => {
    const { organizationHidesSection } = await import("./SettingsModal");
    expect(organizationHidesSection("mail", true)).toBe(true);
    expect(organizationHidesSection("mail", false)).toBe(false);
    expect(organizationHidesSection("engines", true)).toBe(false);
    // Privacy (read receipts between people) exists on an organization server only
    expect(organizationHidesSection("privacy", true)).toBe(false);
    expect(organizationHidesSection("privacy", false)).toBe(true);

    // 2026-10-14: Email and Activity are hidden in the app (Sagax Business
    // manages them); Privacy is a card of Notifications
    fixture.section = "people";
    const solo = await render();
    expect(solo).not.toContain('<option value="mail"');
    expect(solo).not.toContain('<option value="activity"');
    // #4457: Privacy is a card of Permissions, beside Keep people apart
    fixture.section = "security";
    // #4360: a person alone has nobody to block and no reports: no blocked people
    const soloNotifications = await render();
    expect(soloNotifications).not.toContain(">Blocked people<");
    expect(soloNotifications).not.toContain("Send read receipts");
    expect(soloNotifications).not.toContain("Perspicax is unreachable");
    // #2080: on an organization server the card hosts blocked people
    fixture.org = ORG;
    const privacy = await render();
    expect(privacy).toContain('data-settings-card="notifications.privacy"');
    expect(privacy).toContain(">Privacy<");
    expect(privacy).toContain(">Blocked people<");
    expect(privacy).not.toContain('<option value="privacy"');
    // the organization's wording stays on More notifications
    fixture.section = "notifications";
    expect(await render()).toContain("Perspicax is unreachable");
  });

  it("names no organization in the rail or the page title for a person alone (#4360)", async () => {
    fixture.section = "organization";
    const solo = await render();
    // #4457: the page is off the rail, reached by its address; no group heading anywhere
    expect(solo).not.toContain("app-settings-nav-workspace");
    expect(solo).not.toContain('data-settings-nav-row="organization"');
    expect(solo).toMatch(/<h2[^>]*>Servers<\/h2>/);
    expect(solo).toContain("Your server, and the servers you connect to.");
    expect(solo).not.toContain("Your organization&#x27;s server");
    // Bot stays on the rail (updated for D-20261211-004: Computer is split into Bot and Permissions);
    // Backups and storage is General > System
    expect(solo).toContain('data-settings-nav-row="bot"');
    expect(solo).not.toContain('data-settings-nav-row="computer"');
    expect(solo).not.toContain('data-settings-nav-row="backups"');
    // linked: the page reads Organization, and the rail links the console
    fixture.org = ORG;
    const linked = await render();
    expect(linked).toMatch(/<h2[^>]*>Organization<\/h2>/);
    expect(linked).toContain("data-settings-console-link");
    // French, tu
    fixture.org = null;
    setLocale("fr");
    const fr = await render();
    expect(fr).toContain("Ton serveur, et les serveurs auxquels tu te connectes.");
  });

  it("opens an old Email or Activity link on the nearest page, and Privacy on its card", async () => {
    for (const section of ["mail", "activity"] as const) {
      fixture.section = section;
      const html = await render();
      expect(html, section).toContain('<option value="general" selected="">General</option>');
    }
    fixture.org = ORG;
    fixture.section = "privacy";
    expect(await render()).toContain('data-settings-card="notifications.privacy"');
  });

  // Updated for D-20261211-004: the former Computer page's id opens Bot, whose Bots' computer group holds
  // the same content one page further (Advanced, the Local VM's page), never named "Local VM" in the rail.
  it("opens the former Computer page on Bot > Bots' computer, with the same content one page further", async () => {
    fixture.section = "computer";
    const html = await render();
    expect(html).toMatch(/<h2[^>]*>Bot<\/h2>/);
    expect(html).toContain('data-settings-group="botsComputerMain"');
    expect(html).toContain('data-settings-card="computer.advanced"');
    expect(html).not.toContain(">Local VM<");
    fixture.subPage = "computer.advanced";
    expect(await render()).toContain("LOCAL_COMPUTER_MARKER");
    fixture.subPage = null;
    setLocale("fr");
    expect(await render()).toMatch(/<h2[^>]*>Bot<\/h2>/);
  });

  it("finds the Computer page by its old name", async () => {
    const { SECTIONS, sectionMatches } = await import("./SettingsModal");
    // Updated for D-20261211-004: the bots' computer is Bot's
    const computer = SECTIONS.find((entry) => entry.id === "bot")!;
    expect(sectionMatches(computer, "local vm")).toBe(true);
    expect(sectionMatches(computer, "computer")).toBe(true);
  });
});

describe("an organization member", () => {
  const member = { role: "member" as const, operator: false };

  it("does not see installation sections the server refuses", async () => {
    fixture.viewer = member;
    fixture.org = ORG;
    const { memberHidesSection } = await import("./SettingsModal");
    const hidden = { editConfig: false, manageBackups: false };
    expect(memberHidesSection("experimental", hidden)).toBe(true);
    // #1098: a person who sets their own switches sees Experimental
    expect(memberHidesSection("experimental", { ...hidden, personalSettings: true })).toBe(false);
    expect(memberHidesSection("decisionModel", hidden)).toBe(true);
    // 2026-10-15: Usage is the person's own (GET /api/me/usage): every member sees it
    expect(memberHidesSection("usage", hidden)).toBe(false);
    // #2265: Import left Settings, so Backups stays behind manageBackups (Full backup only)
    expect(memberHidesSection("backups", hidden)).toBe(true);
    expect(memberHidesSection("backups", { ...hidden, manageBackups: true })).toBe(false);
    expect(memberHidesSection("general", hidden)).toBe(false);
    expect(memberHidesSection("computer", hidden)).toBe(false);
    expect(memberHidesSection("engines", hidden)).toBe(false);

    const nav = await render();
    expect(nav).not.toContain(">Experimental<");
    expect(nav).not.toContain(">API keys<");
    expect(nav).not.toContain(">Decision model<");
    expect(nav).toContain(">Usage<");
    // #2265: no manageBackups, no Backups page (it would be empty without Import).
    expect(nav).not.toContain(">Backups<");
    // General is back in the navigation (#2430): it holds the composer and
    // system options a member sets for themself
    expect(nav).toContain(">General<");
    // #4457: Permissions holds the person's own rules. Updated for D-20261211-004: Account and Bot are pages,
    // Computer is not
    expect(nav).toContain(">Permissions<");
    expect(nav).toContain(">Account<");
    expect(nav).toContain(">Bot<");
    expect(nav).not.toContain(">Computer<");
  });

  // Updated for D-20261211-004: the devices are a group of Permissions (the reference's Devices), on a
  // remote client too
  it.each([false, true])("opens Devices for a member on a solo server (remote client: %s)", async (remoteActive) => {
    fixture.viewer = member;
    fixture.section = "security";
    vi.stubGlobal("window", remoteActive ? { ogb: { remoteClient: { active: true } } } : {});
    const computer = await render();
    expect(computer).toContain('data-settings-nav-row="security"');
    expect(computer).toContain('data-settings-card="computer.devices"');
    expect(computer).not.toContain("LOCAL_COMPUTER_MARKER");

    fixture.subPage = "computer.devices";
    expect(await render()).toContain("data-devices-page");
  });

  it("opens Usage on the member's own usage", async () => {
    fixture.viewer = member;
    fixture.org = ORG;
    fixture.section = "usage";
    const html = await render();
    expect(html).toContain('<option value="usage" selected="">Usage</option>');
    expect(html).toContain('data-settings-card="usage.plan"');
    // no shortcut to Perspicax in Usage (2026-11-05)
    expect(html).not.toContain("Open Sagax Business");
    expect(html).not.toContain("data-usage-org-link");
  });

  it("hides the General and Appearance rows that write the installation", async () => {
    fixture.viewer = member;
    fixture.section = "general";
    const general = await render();
    expect(general).not.toContain("Effort for new bots");
    expect(general).not.toContain("Defaults for new bots");
    expect(general).not.toContain("Routines in the conversation");
    expect(general).not.toContain("Group turns");
    // the member's own language stays theirs (updated for D-20261211-004: it is General > Appearance)
    fixture.section = "general";
    expect(await render()).toContain("Language");

    fixture.section = "appearance";
    const appearance = await render();
    expect(appearance).not.toContain("Tool calls");
    // Updated for #8811: the theme group heading is now Appearance (settings.group.appearance),
    // and Font lives under Appearance > Customize; the page still shows both
    expect(appearance).toMatch(/>Appearance<\/h3>/);
    expect(appearance).toContain("Customize");
  });
});

// 2026-10-15 (owner): People and Installations are hidden in the app, like
// Email, Activity and Pair devices; managing several people or
// installations is Sagax Business's job. Their server routes stay.
describe("People and Installations are hidden in the app", () => {
  it("lists neither page, for an owner or a member, solo or organization", async () => {
    const { SECTIONS } = await import("./SettingsModal");
    expect(SECTIONS.map((entry) => entry.id)).not.toContain("people");
    expect(SECTIONS.map((entry) => entry.id)).not.toContain("workspaces");
    for (const org of [null, ORG]) {
      for (const viewer of [undefined, { role: "member" as const, operator: false }]) {
        fixture.org = org;
        fixture.viewer = viewer;
        const html = await render();
        expect(html).not.toContain('<option value="people"');
        expect(html).not.toContain('<option value="workspaces"');
        expect(html).not.toContain(">People<");
        expect(html).not.toContain(">Installations<");
      }
    }
  });

  it("opens an old People, Installations or Email link on General", async () => {
    for (const section of ["people", "workspaces", "mail"] as const) {
      fixture.section = section;
      const html = await render();
      expect(html, section).toContain('<option value="general" selected="">General</option>');
      expect(html, section).not.toContain('data-settings-card="people.list"');
    }
  });
});

