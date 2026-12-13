// #4457 (the owner, 2026-11-16), then M-20261211-002 and D-20261211-004
// (2026-12-11): Settings has the reference app's six entries with no group
// title, and every setting keeps a home. This test
// walks the settings registry (the rail, the former page ids, the cards that
// moved by themselves, the sub-pages) so no setting is orphaned: each old
// place opens its new place, each sub-page belongs to a page of the rail and
// is reachable by a row of that page.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AppSettingsSection } from "@/state/settings-section";
import { CARD_HOME, OFF_RAIL_PAGES, RAIL_PAGES, SETTINGS_SUB_PAGES, settingsTarget, type SettingsSubPageId } from "@/lib/settings-sections";
import { railSections, SECTIONS } from "./settings-nav";

const src = join(__dirname, "..", "..");
const read = (path: string) => readFileSync(join(src, path), "utf8");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

/** Every page id the Settings dialog ever had (src/state/settings-section.ts). */
function everySectionId(): AppSettingsSection[] {
  const source = read("state/settings-section.ts");
  const union = source.slice(source.indexOf("export type AppSettingsSection"), source.indexOf("export type BotSettingsSection"));
  return [...union.matchAll(/\| "(\w+)"/g)].map((match) => match[1] as AppSettingsSection);
}

/** The table of the pull request: each former page, and where it lives now.
 * Updated for D-20261211-004 (the six pages): Account and Bot are pages of
 * the rail; Providers, Computer and Updates are not, so their ids, and the
 * ids that opened them, open Account, Bot, Permissions or General. */
const MOVES: Record<AppSettingsSection, { section: AppSettingsSection; subPage?: SettingsSubPageId }> = {
  account: { section: "account" },
  bot: { section: "bot" },
  // the theme and accent are on General's Appearance card
  appearance: { section: "general" },
  notifications: { section: "general", subPage: "general.notifications" },
  general: { section: "general" },
  backups: { section: "general", subPage: "general.backups" },
  import: { section: "general", subPage: "general.backups" },
  security: { section: "security" },
  privacy: { section: "security" },
  permissions: { section: "security", subPage: "security.system" },
  credentials: { section: "credentials" },
  providers: { section: "account" },
  connections: { section: "account" },
  engines: { section: "account", subPage: "providers.models" },
  decisionModel: { section: "account", subPage: "providers.models" },
  connectedApps: { section: "account", subPage: "providers.models" },
  voice: { section: "bot", subPage: "providers.voice" },
  usage: { section: "usage" },
  computer: { section: "bot" },
  updates: { section: "general" },
  developer: { section: "general", subPage: "general.advanced" },
  experimental: { section: "general", subPage: "general.advanced" },
  about: { section: "general", subPage: "updates.about" },
  organization: { section: "organization" },
  memory: { section: "organization" },
  // #6086: the former Remote access page is the Devices page, one page further
  // on Permissions (D-20261211-004), where the pairing and the phones paired here live
  companion: { section: "security", subPage: "computer.devices" },
  // hidden since 2026-10-14 (Account then, General now)
  activity: { section: "general" },
  mail: { section: "general" },
  people: { section: "general" },
  workspaces: { section: "general" },
  // Published pages: Connect apps > Pages (openSettings), General as a section
  pages: { section: "general" },
};

const PLACES = new Set<string>([...RAIL_PAGES, ...OFF_RAIL_PAGES]);

describe("Settings: six entries (#4457, D-20261211-004)", () => {
  // Updated for D-20261211-004: the reference's six pages replace the seven.
  it("the rail is General, Account, Usage, Bot, Permissions, Vault, with no group title", () => {
    expect(railSections(SECTIONS).map((entry) => entry.id)).toEqual(["general", "account", "usage", "bot", "security", "credentials"]);
    expect(SECTIONS.find((entry) => entry.id === "security")?.labelKey).toBe("settings.section.permissions");
    // Organization is off the rail; its page stays for the search and its address
    expect(SECTIONS.map((entry) => entry.id)).toContain("organization");
    expect(read("components/SettingsModal.tsx")).not.toMatch(/data-settings-nav-group|navGroupsFor/);
  });

  // Updated for M-20261211-002: the rail is its own component now (SettingsRail.tsx), same link.
  it("the footer links to the organization console, and only when one is linked", () => {
    const modal = read("components/SettingsModal.tsx");
    expect(modal).toContain("consoleUrl={consoleIssuer ? perspicaxConsoleUrl(consoleIssuer) : undefined}");
    const rail = read("components/settings/SettingsRail.tsx");
    expect(rail).toMatch(/\{consoleUrl && \(\s*<a href=\{consoleUrl\}/);
    expect(rail).toContain('data-settings-console-link=""');
    expect(rail).toContain('t("settings.consoleLink")');
  });

  it("every former page id opens its new place (the table of the pull request)", () => {
    const ids = everySectionId();
    expect(ids.length).toBeGreaterThan(25);
    // the table names each of them: none is orphaned
    expect(Object.keys(MOVES).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const target = settingsTarget(id);
      expect(target, id).toEqual(MOVES[id]);
      expect(PLACES.has(target.section), `${id} -> ${target.section}`).toBe(true);
    }
  });

  it("every card that moved by itself lands on a page of the rail (or Organization)", () => {
    for (const card of Object.keys(CARD_HOME)) {
      const target = settingsTarget("general", card);
      expect(PLACES.has(target.section), `${card} -> ${target.section}`).toBe(true);
      if (target.subPage) expect(SETTINGS_SUB_PAGES[target.subPage].section, card).toBe(target.section);
    }
    // the keys, rules and tool access are one page further on Permissions
    expect(settingsTarget("security", "security.keys")).toEqual({ section: "security", subPage: "security.keys" });
    expect(settingsTarget("security", "myApprovalRules")).toEqual({ section: "security", subPage: "security.rules" });
    expect(settingsTarget("voice", "voice.microphone")).toEqual({ section: "general" });
  });

  it("every sub-page belongs to a page of the rail and has a row or a direct entry", () => {
    const content = read("components/settings/settings-sub-pages.tsx");
    const sources = walk(join(src, "components")).filter((path) => path.endsWith(".tsx") && !path.includes(".test.")).map((path) => readFileSync(path, "utf8")).join("\n");
    for (const [id, info] of Object.entries(SETTINGS_SUB_PAGES)) {
      expect(RAIL_PAGES as readonly string[], id).toContain(info.section);
      expect(content, id).toContain(`"${id}": {`);
      if (id === "security.rules") {
        // D-20261211-004: the Permissions page is SettingsSixPages.tsx's PermissionsPage
        expect(read("components/settings/SettingsSixPages.tsx")).toContain("<ApprovalRulesSections />");
        expect(content).toMatch(/"security.rules": \{[\s\S]*?<MyApprovalRules \/>/);
        continue;
      }
      // a "▸" row (SubPageEntry) or an Edit row (openSubPage) on its page
      expect(sources.includes(`<SubPageEntry id="${id}"`) || sources.includes(`openSubPage("${id}")`) || id === "account.crop" || id === "usage.traces", id).toBe(true);
    }
  });

  it("the old Appearance id opens General, where the theme and accent are, and the mascots open their page", async () => {
    expect(settingsTarget("appearance")).toEqual({ section: "general" });
    const general = read("components/settings/AppPage.tsx");
    expect(general).toMatch(/generalAppearance[\s\S]*<AppearanceThemeRows \/>/);
    // the mascot cards' old ids open General > Mascots
    expect(settingsTarget("appearance", "appearance.mascots")).toEqual({ section: "general", subPage: "general.mascots" });
    expect(settingsTarget("appearance", "appearance.mascots-hd")).toEqual({ section: "general", subPage: "general.mascots" });
    // the openers that still name "appearance": the Appearance command (retro skins), the achievements screen
    for (const path of ["components/retro98/RetroChrome.tsx", "components/retro-assistant/RetroAssistant.tsx", "gallery/achievements-screen.tsx"]) {
      expect(read(path), path).toContain('section: "appearance"');
    }
    const { initialState, reducer } = await import("@/state/store");
    const opened = reducer(initialState, { type: "toggleAppSettings", open: true, section: "appearance" });
    expect(opened.appSettingsSection).toBe("general");
    expect(opened.appSettingsSubPage).toBeNull();
    // a mascot's own "Settings" item opens General > Mascots
    expect(read("components/floating-bots/floating-handle.ts")).toContain('{ type: "toggleAppSettings", open: true, section: "general", subPage: "general.mascots" }');
  });

  it("the reducer opens an old page at its new place", async () => {
    const { initialState, reducer } = await import("@/state/store");
    // Updated for D-20261211-004: Voice is on Bot and Account is a page again.
    const opened = reducer(initialState, { type: "toggleAppSettings", open: true, section: "voice" });
    expect(opened.appSettingsSection).toBe("bot");
    expect(opened.appSettingsSubPage).toBe("providers.voice");
    const account = reducer(initialState, { type: "toggleAppSettings", open: true, section: "account" });
    expect(account.appSettingsSection).toBe("account");
    expect(account.appSettingsSubPage).toBeNull();
  });
});
