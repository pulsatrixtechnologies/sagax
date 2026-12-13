import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  footerMenuItems,
  profileInitials,
  profileLabel,
  profileMenuItems,
  updateBusy,
  updateNoteworthy,
  updateLabel,
  updatePhase,
} from "./SidebarProfileMenu";
import { APP_REPOSITORY, DOCS_URL, HELP_CENTER_URL, LICENSE_URL, platformLabel } from "@/lib/app-links";
import type { UpdaterState } from "@/lib/updater";
import { setLocale } from "@/lib/i18n";
import type { PlanRow, PlanWindow } from "@/lib/plan-usage";

const closedWindow: PlanWindow = { available: false, remainingPercent: null, usedPercent: null, resetsAt: null };
const openWindow = (used: number): PlanWindow => ({ available: true, remainingPercent: 100 - used, usedPercent: used, resetsAt: "2026-10-21T19:40:00Z" });
const planRow = (patch: Partial<PlanRow>): PlanRow => ({
  id: "claude", name: "Claude", driver: "claude", plan: "Max", state: "windows", access: "subscription", instanceId: null, instanceIds: [],
  message: null, fiveHour: closedWindow, weekly: closedWindow, extra: [], models: [], ...patch,
});

const SOURCE = readFileSync(new URL("./SidebarProfileMenu.tsx", import.meta.url), "utf8");
const state = (patch: Partial<UpdaterState>): UpdaterState => ({ status: "idle", ...patch }) as UpdaterState;

describe("profileInitials", () => {
  it("takes the first letter of the first two words", () => {
    expect(profileInitials({ name: "Milind Soni" })).toBe("MS");
    expect(profileInitials({ name: "Ada Byron Lovelace" })).toBe("AB");
  });

  it("falls back to the email, then to a placeholder", () => {
    expect(profileInitials({ email: "you@x.dev" })).toBe("Y");
    expect(profileInitials({})).toBe("?");
    expect(profileInitials(undefined)).toBe("?");
  });

  it("ignores whitespace-only names", () => {
    expect(profileInitials({ name: "   ", email: "you@x.dev" })).toBe("Y");
  });
});

describe("profileLabel", () => {
  it("prefers the name, then the email, then You", () => {
    expect(profileLabel({ name: "Omkar", email: "o@x.dev" })).toBe("Omkar");
    expect(profileLabel({ email: "o@x.dev" })).toBe("o@x.dev");
    expect(profileLabel(undefined)).toBe("You");
  });
});

describe("updatePhase", () => {
  it("reports the bridge's own in-flight states", () => {
    expect(updatePhase(state({ status: "checking" }), false)).toBe("checking");
    expect(updatePhase(state({ status: "downloading" }), false)).toBe("downloading");
    expect(updatePhase(state({ status: "preparing" }), false)).toBe("preparing");
    expect(updatePhase(state({ status: "installing" }), false)).toBe("installing");
  });

  it("acknowledges a check that found nothing", () => {
    expect(updatePhase(null, true)).toBe("up-to-date");
    expect(updatePhase(null, false)).toBe("idle");
  });

  // the acknowledgement is only for a genuinely quiet result — a found
  // update must not be papered over by a stale "up to date"
  it("lets a real status outrank the acknowledgement", () => {
    expect(updatePhase(state({ status: "downloading" }), true)).toBe("downloading");
  });
});

describe("updateLabel", () => {
  it("names the version it is ready to install", () => {
    expect(updateLabel("downloaded", state({ status: "downloaded", version: "0.2.0" }))).toBe(
      "Version 0.2.0 ready · Restart",
    );
  });

  it("shows progress only once there is a percentage", () => {
    expect(updateLabel("downloading", state({ status: "downloading" }))).toBe("Starting download…");
    expect(updateLabel("downloading", state({ status: "downloading", percent: 41.6 }))).toBe("Downloading… 42%");
  });

  it("distinguishes native preparation from restart readiness", () => {
    expect(updateLabel("preparing", state({ status: "preparing", percent: 100 }))).toBe("Preparing update…");
    expect(updateLabel("installing", state({ status: "installing", message: "Restart is taking longer than expected." })))
      .toBe("Restart is taking longer than expected.");
    expect(updateLabel("downloaded", state({ status: "downloaded", version: "0.2.0", installMode: "handoff" })))
      .toBe("Version 0.2.0 ready · Install");
    expect(updateLabel("installing", state({ status: "installing", installMode: "handoff" })))
      .toBe("Opening a terminal…");
  });

  it("carries the updater's own message when something failed", () => {
    expect(updateLabel("error", state({ status: "error", message: "Network unreachable" }))).toBe(
      "Network unreachable",
    );
    expect(updateLabel("error", state({ status: "error" }))).toBe("Update failed. Try again");
  });

  it("points a hand-off at the terminal that finishes it", () => {
    expect(updateLabel("handed-off", state({ status: "handed-off" }))).toBe(
      "Finish the update in your terminal",
    );
  });

  it("defaults to the invitation to check", () => {
    expect(updateLabel("idle", null)).toBe("Check for updates");
    expect(updateLabel("up-to-date", null)).toBe("You're up to date");
  });
});

describe("updateBusy", () => {
  it("blocks clicks while something is in flight", () => {
    expect(updateBusy("checking")).toBe(true);
    expect(updateBusy("downloading")).toBe(true);
    expect(updateBusy("preparing")).toBe(true);
    expect(updateBusy("installing")).toBe(true);
    expect(updateBusy("downloaded")).toBe(false);
    expect(updateBusy("idle")).toBe(false);
  });

  // the click starts a round-trip through main; until it lands, the status
  // still reads "downloaded" and the row would otherwise invite a second click
  it("blocks the gap between the click and the bridge catching up", () => {
    expect(updateBusy("downloaded", true)).toBe(true);
    expect(updateBusy("error", true)).toBe(true);
  });
});

describe("platformLabel", () => {
  it("names the platforms we ship, and stays quiet otherwise", () => {
    expect(platformLabel("darwin")).toBe("macOS");
    expect(platformLabel("win32")).toBe("Windows");
    expect(platformLabel("linux")).toBe("Linux");
    expect(platformLabel("freebsd")).toBeNull();
    expect(platformLabel(undefined)).toBeNull();
  });
});

describe("updateNoteworthy", () => {
  it("puts a real update on the profile row", () => {
    expect(updateNoteworthy("downloading")).toBe(true);
    expect(updateNoteworthy("preparing")).toBe(true);
    expect(updateNoteworthy("downloaded")).toBe(true);
    expect(updateNoteworthy("installing")).toBe(true);
    expect(updateNoteworthy("error")).toBe(true);
    expect(updateNoteworthy("handed-off")).toBe(true);
  });

  // a check the user started from inside the open menu is answered there;
  // badging the row for it would flash at someone already looking elsewhere
  it("leaves a quiet updater quiet", () => {
    expect(updateNoteworthy("idle")).toBe(false);
    expect(updateNoteworthy("checking")).toBe(false);
    expect(updateNoteworthy("up-to-date")).toBe(false);
  });

  it("shows the click that has not landed yet", () => {
    expect(updateNoteworthy("idle", true)).toBe(true);
  });
});

describe("outward links", () => {
  // both were pointed somewhere else once; pin them so a future tidy-up of
  // app-links does not quietly send Help back to the README
  it("sends Help Center, docs, and the license to this fork", () => {
    expect(HELP_CENTER_URL).toBe(DOCS_URL);
    expect(DOCS_URL).toBe(`${APP_REPOSITORY}/tree/main/docs`);
    // LICENSING.md maps the core's Apache 2.0 and business/'s own license (#6262)
    expect(LICENSE_URL).toBe(`${APP_REPOSITORY}/blob/main/LICENSING.md`);
    expect(APP_REPOSITORY).toBe("https://github.com/pulsatrixtechnologies/sagax");
  });
});

describe("profileMenuItems (the reference design's account menu, 2026-10-16)", () => {
  const noop = () => {};
  const handlers = {
    onSettings: noop, onShortcuts: noop, onReleaseNotes: noop, onAbout: noop,
    onViewUsage: noop, onPages: noop, onSwitch: noop, onRename: noop, onAddOrganization: noop, onSignOut: noop, onMobile: noop,
  };
  const items = (patch: Partial<Parameters<typeof profileMenuItems>[0]> = {}) => profileMenuItems({
    usagePercent: 42,
    usageRows: [planRow({ weekly: openWindow(42) })],
    monthCost: "$3.10",
    mobile: false,
    updateItem: null,
    switchTargets: [],
    canAddOrganization: false,
    signOut: false,
    handlers,
    myProfile: { active: false, onOpen: noop },
    ...patch,
  });

  it("is Usage, My profile, My apps, Settings, then Help, in that order, with no Inbox row (D-20261207-013, M-20261210-019)", () => {
    // M-20261129-029: Customize left the account menu for the right-click entry.
    expect(items().map((entry) => entry.key)).toEqual(["usage", "my-profile", "pages", "settings", "help"]);
  });

  it("hides the Usage row when hideAccountUsage is set (#5443)", () => {
    expect(items({ hideAccountUsage: true }).map((entry) => entry.key)).toEqual(["my-profile", "pages", "settings", "help"]);
  });

  it("has an entry of its own for My apps, with an icon, under My profile, that opens the page", () => {
    let opened = 0;
    const menu = items({ mobile: true, handlers: { ...handlers, onPages: () => { opened += 1; } } });
    const entry = menu.find((item) => item.key === "pages")!;
    // the name the product already gives this surface (Connections > My apps)
    expect(entry.label).toBe("My apps");
    expect(entry.icon).toBeTruthy();
    expect(entry.submenu).toBeUndefined();
    expect(menu.map((item) => item.key).slice(0, 5)).toEqual(["usage", "my-profile", "mobile", "pages", "settings"]);
    entry.onSelect!();
    expect(opened).toBe(1);
    // lit while its page is the one on screen
    expect(entry.active).toBe(false);
    expect(items({ pagesActive: true }).find((item) => item.key === "pages")!.active).toBe(true);
  });

  it("lists neither Approvals nor Code: both open from their address (#approvals, #code)", () => {
    const labels = items().flatMap((entry) => [entry.key, entry.label]);
    for (const gone of ["approvals", "code", "Approvals", "Code"]) expect(labels).not.toContain(gone);
    expect(SOURCE).not.toMatch(/showCode|data-menu-count="approvals"/);
    // The avatar dot opens the Inbox tray on Waiting; the Inbox is the foot's bell (M-20261210-019, D-20261212-052).
    expect(SOURCE).not.toMatch(/showApprovals/);
    expect(SOURCE.match(/openInboxTray\(/g)).toHaveLength(1);
  });

  // My profile (#6129, #6476): one row where Tools › was, for everyone; the
  // pages that were under Tools are its views
  it("shows one My profile row in Tools' place, with the tour's anchor and no submenu", () => {
    let opened = 0;
    const menu = items({ myProfile: { active: true, onOpen: () => { opened += 1; } } });
    expect(menu.map((entry) => entry.key)).toEqual(["usage", "my-profile", "pages", "settings", "help"]);
    const row = menu.find((entry) => entry.key === "my-profile")!;
    expect(row).toMatchObject({ label: "My profile", tourId: "nav-automations", active: true });
    expect(row.submenu).toBeUndefined();
    row.onSelect();
    expect(opened).toBe(1);
    expect(items({ myProfile: { active: false, onOpen: noop } }).find((entry) => entry.key === "my-profile")!.active).toBe(false);
    setLocale("fr");
    try {
      expect(items({ myProfile: { active: false, onOpen: noop } }).find((entry) => entry.key === "my-profile")!.label).toBe("Mon profil");
    } finally {
      setLocale("en");
    }
  });

  it("leaves Browse bots, Check for updates, Keyboard shortcuts and About out of the first level", () => {
    const update = { key: "update", label: "Check for updates", onSelect: noop };
    const keys = items({ updateItem: update }).map((entry) => entry.key);
    for (const gone of ["browse-bots", "update", "shortcuts", "about"]) expect(keys).not.toContain(gone);
  });

  it("shows the Usage label with the percent at the right (no account name), and no percent without a plan", () => {
    setLocale("fr");
    try {
      const usage = items().find((entry) => entry.key === "usage")!;
      expect(usage.label).toBe("Utilisation");
      expect(usage.value).toBe("42\u00a0%");
      expect(usage.label).toBe("Utilisation");
      // #5406, D-20261208-033: the accounts are one entry, the usage pill's
      // own dense table; View usage shares the foot line, no separator
      expect(usage.submenu!.map((entry) => entry.key)).toEqual(["accounts", "month-cost", "view-usage"]);
      expect(usage.submenu!.find((entry) => entry.key === "view-usage")).toMatchObject({ label: "Voir l'utilisation" });
      expect(usage.submenu!.find((entry) => entry.key === "view-usage")!.separatorBefore).toBeUndefined();
      const bare = items({ usagePercent: null, usageRows: [], monthCost: null }).find((entry) => entry.key === "usage")!;
      expect(bare.value).toBeUndefined();
      expect(bare.submenu!.map((entry) => entry.key)).toEqual(["view-usage"]);
    } finally {
      setLocale("en");
    }
  });

  it("shows the starred plan's percent without its name, the name in the tooltip", () => {
    const rows = [planRow({ id: "grok", name: "Grok", driver: "grok", plan: "Ultra", weekly: openWindow(87), fiveHour: openWindow(10) }), planRow({ id: "codex", name: "Codex", driver: "codex", plan: "Business", fiveHour: openWindow(100) })];
    const usage = items({ usagePercent: 87, usageName: "Grok", usageAccount: "Grok", usageRows: rows, usageFavorite: { id: "grok", onToggle: noop } }).find((entry) => entry.key === "usage")!;
    expect(usage.value).toBe("87%");
    expect(usage.label).toBe("Usage");
    expect(usage.tooltip).toBe("Usage · Grok · 87%");
    // without a favorite: the highest plan's percent, the account it is in the tooltip
    const top = items({ usagePercent: 100, usageName: null, usageAccount: "Codex Business", usageRows: rows }).find((entry) => entry.key === "usage")!;
    expect(top.value).toBe("100%");
    expect(top.tooltip).toBe("Usage · Codex Business · 100%");
  });

  it("M-20261125-084, #5406, D-20261208-033: Usage › draws the accounts as the usage pill's dense table (one row per account, never one per window); an account with no window stays in the table", () => {
    const rows = [planRow({ id: "grok", name: "Grok", driver: "grok", plan: "Ultra", weekly: openWindow(87), fiveHour: openWindow(10) }), planRow({ id: "codex", name: "Codex", driver: "codex", plan: "Business", fiveHour: openWindow(100) }), planRow({ id: "key", name: "Claude (API key)", state: "no-windows" })];
    const usage = items({ usageRows: rows, usageFavorite: { id: "grok", onToggle: noop } }).find((entry) => entry.key === "usage")!;
    expect(usage.submenu!.map((entry) => entry.key)).toEqual(["accounts", "month-cost", "view-usage"]);
    expect(usage.submenu![0]!.node, "the accounts are drawn by the usage detail (SidebarProfileMenu.usage-rows.dom.test.ts)").toBeTruthy();
    // the API-key account has no window: the table still lists it (a dash says so)
    const none = items({ usageRows: [rows[2]!], usageFavorite: { id: null, onToggle: noop } }).find((entry) => entry.key === "usage")!;
    expect(none.submenu!.map((entry) => entry.key)).toEqual(["accounts", "month-cost", "view-usage"]);
  });

  it("puts Keyboard shortcuts, Release notes, Check for updates and About under Help", () => {
    const update = { key: "update", label: "Check for updates", onSelect: noop };
    expect(items({ updateItem: update }).find((entry) => entry.key === "help")!.submenu!.map((entry) => entry.key))
      .toEqual(["shortcuts", "release-notes", "update", "about"]);
    expect(items().find((entry) => entry.key === "help")!.submenu!.map((entry) => entry.key))
      .toEqual(["shortcuts", "release-notes", "about"]);
  });

  it("offers Get Sagax on mobile only with a link", () => {
    expect(items().some((entry) => entry.key === "mobile")).toBe(false);
    expect(items({ mobile: true }).map((entry) => entry.key).indexOf("mobile")).toBe(2);
  });

  it("ends with a hairline, Switch organization and Sign out where they apply", () => {
    const menu = items({
      switchTargets: [{ id: "local", name: "Cet ordinateur (solo)", local: true, active: true }, { id: "acme", name: "Acme", local: false, active: false }],
      canAddOrganization: true,
      signOut: true,
    });
    expect(menu.map((entry) => entry.key).slice(-2)).toEqual(["switch-organization", "sign-out"]);
    expect(menu.filter((entry) => entry.separatorBefore).map((entry) => entry.key)).toEqual(["my-profile", "settings", "switch-organization"]);
    const switching = menu.find((entry) => entry.key === "switch-organization")!;
    expect(switching.submenu!.map((entry) => [entry.key, entry.checked ?? false])).toEqual([
      ["switch:local", true], ["switch:acme", false], ["add-organization", false],
    ]);
    expect(items().filter((entry) => entry.separatorBefore).map((entry) => entry.key)).toEqual(["my-profile", "settings"]);
  });

  it("opens Switch account on the accounts it was given, the current one checked", () => {
    let switched = "";
    const menu = items({
      accounts: [
        { id: "local", name: "This computer", local: true, active: false, switchable: true },
        { id: "north", name: "North office", local: false, active: true, switchable: false },
      ],
      signOut: true,
      handlers: { ...handlers, onSwitch: (id) => { switched = id; } },
    });
    expect(menu.map((entry) => entry.key).slice(-2)).toEqual(["switch-account", "sign-out"]);
    expect(menu.some((entry) => entry.key === "switch-organization")).toBe(false);
    const row = menu.find((entry) => entry.key === "switch-account")!;
    expect(row.label).toBe("Switch account");
    expect(row.submenu).toBeTruthy();
    expect(row.separatorBefore).toBe(true);
    expect(row.submenu!.map((entry) => [entry.key, entry.label, entry.checked ?? false])).toEqual([
      ["switch:local", "This computer", false],
      ["switch:north", "North office", true],
    ]);
    row.submenu![0]!.onSelect!();
    expect(switched).toBe("local");
    expect(row.submenu![1]!.onSelect).toBeUndefined();
  });

  it("offers Rename on a server row only, with its host as a quiet line", () => {
    let renamed = "";
    const menu = items({
      accounts: [
        { id: "local", name: "Personal", local: true, active: false, switchable: true, renamable: false },
        { id: "north", name: "North office", local: false, active: true, switchable: true, renamable: true, host: "bot.example.com", defaultName: "bot.example.com" },
      ],
      signOut: true,
      handlers: { ...handlers, onRename: (entry) => { renamed = `${entry.id}|${entry.name}|${entry.defaultName}`; } },
    });
    const rows = menu.find((entry) => entry.key === "switch-account")!.submenu!;
    expect(rows[0]!.rename).toBeUndefined();
    expect(rows[1]!.subtitle).toBe("bot.example.com");
    expect(rows[1]!.title).toBe("bot.example.com");
    expect(rows[1]!.rename!.label).toBe("Rename");
    rows[1]!.rename!.onRename();
    expect(renamed).toBe("north|North office|bot.example.com");
  });

  it("keeps the current account in the submenu when it is the only one, in French", () => {
    setLocale("fr");
    try {
      const menu = items({
        accounts: [{ id: "current", name: "North office", local: false, active: true, switchable: false }],
        signOut: true,
      });
      const row = menu.find((entry) => entry.key === "switch-account")!;
      expect(row.label).toBe("Changer de compte");
      expect(row.submenu).toEqual([expect.objectContaining({
        key: "switch:current", label: "North office", checked: true,
      })]);
      expect(row.submenu![0]!.onSelect).toBeUndefined();
      expect(menu.some((entry) => entry.key === "add-organization" || entry.submenu?.some((entry) => entry.key === "add-organization"))).toBe(false);
    } finally {
      setLocale("en");
    }
  });
});

describe("footerMenuItems", () => {
  const item = (key: string, separatorBefore?: boolean) => ({ key, label: key, separatorBefore, onSelect: () => {} });

  it("adds the places just above the foot's hairline", () => {
    const merged = footerMenuItems(
      [item("archived")],
      [item("usage"), item("settings"), item("team-map"), item("switch-organization", true), item("sign-out")],
    );
    expect(merged.map((entry) => entry.key)).toEqual(["usage", "settings", "team-map", "archived", "switch-organization", "sign-out"]);
  });

  it("ends with the places when there is no hairline, and is the profile menu alone without places", () => {
    expect(footerMenuItems([item("archived")], [item("usage"), item("team-map")]).map((entry) => entry.key)).toEqual(["usage", "team-map", "archived"]);
    const profile = [item("usage"), item("settings")];
    expect(footerMenuItems([], profile)).toBe(profile);
  });
});
