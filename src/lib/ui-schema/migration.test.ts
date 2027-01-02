import { afterEach, expect, it, vi } from "vitest";
import { defaultUiLayout, getUiLayout, resetUiLayoutStoreForTests, serializeUiLayout } from "../ui-layout/preference";
import { ZONE_REGISTRY } from "../ui-layout/registry";
import { UI_LAYOUT_KEY, ZONE_IDS } from "../ui-layout/types";

import { PAGE_ELEMENTS } from "./pages";

const prefixes = {
  teamMenu: "work.teamMenu",
  projectTabs: "work.projectTabs",
  creationTools: "work.creationTools",
  creationFilters: "work.creationFilters",
  creationRow: "work.creationRow",
  projectHead: "work.projectHead",
  projectPage: "work.projectPage",
  projectFacts: "work.projectFacts",
  projectDetails: "work.projectDetails",
  projectList: "work.projectList",
  inboxPage: "work.inboxPage",
  inboxPanes: "work.inboxPanes",
  emailApproval: "chat.waitingActions",
  applicationGrant: "settings.applicationGrant",
  appAccess: "settings.apps",
  permissionRow: "bot.permissions",
  appConnections: "windows.connections",
  drawing: "surfaces.page",
  achievementJournal: "work.achievements",
  achievementFilters: "work.achievements",
  achievementCategories: "work.achievements",
  planFigures: "settings.usage",
  botLimits: "settings.botLimits",
  accountEmail: "settings.account", usageBreakdown: "settings.usage",
  inbox: "shell.inbox",
  mascotPoint: "settings.mascots",
  mascotHover: "settings.mascots",
  routineNotice: "chat.routineNotice", waitingActions: "chat.waitingActions", appForm: "chat.appForm",
  desktopFolderControls: "bot.folders",
  backupOptions: "settings.general",
  appearanceChoices: "settings.general", reviewChoices: "settings.security",
  tableTools: "chat.tableTools", codeTools: "chat.codeTools", widgetTools: "chat.widgetTools",
  messageActions: "chat.messageActions", messageExtras: "chat.messageExtras",
  keptParts: "chat.keptParts",
  keptTools: "chat.keptTools",
  keptBulk: "chat.keptBulk",
  keptRow: "chat.keptRow",
  videoTools: "chat.videoTools", diagramTools: "chat.diagramTools", pdfTools: "chat.pdfTools",
  composerBar: "chat.composer", composerContext: "chat.context", home: "chat.home", library: "work.library", conversationHeader: "chat.header", sidebar: "shell.sidebar",
  botPage: "bot.page", botPanelSections: "bot.sections", botPanelButtons: "bot.buttons", places: "shell.places",
};

function load(value: unknown) {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, raw: string) => data.set(key, raw),
    removeItem: (key: string) => data.delete(key),
  });
  resetUiLayoutStoreForTests();
  data.set(UI_LAYOUT_KEY, JSON.stringify(value));
  return getUiLayout();
}

afterEach(() => {
  resetUiLayoutStoreForTests();
  vi.unstubAllGlobals();
});

it("reads order and hidden elements through the preference store twice", () => {
  const layout = load({ version: 1, zones: {
    composerBar: { order: ["voice", "plus", "model"], hidden: ["usage"], left: 2, usagePlacement: "above" },
    botPage: { hidden: ["tab:general"] },
    sidebar: { hidden: ["section:Notes"] },
  } });
  expect(layout[PAGE_ELEMENTS]?.composerBar).toEqual({
    order: ["chat.composer.voice", "chat.composer.plus", "chat.composer.model"],
    hidden: ["chat.composer.usage"], left: 2, usagePlacement: "above",
  });
  expect(layout[PAGE_ELEMENTS]!.botPage.hidden).toEqual(["bot.page.tab:general"]);
  expect(layout[PAGE_ELEMENTS]!.sidebar.hidden).toEqual(["shell.sidebar.section:Notes"]);
  const saved = JSON.parse(serializeUiLayout(layout));
  expect(saved.zones.composerBar.order).toEqual(["voice", "plus", "model"]);
  expect(load(saved)[PAGE_ELEMENTS]).toEqual(layout[PAGE_ELEMENTS]);
});

it("covers every registered id and keeps default order", () => {
  const defaults = defaultUiLayout();
  const all = defaultUiLayout();
  for (const zone of ZONE_IDS) all.zones[zone].order = ZONE_REGISTRY[zone].components.map(c => c.id).reverse();
  for (const input of [defaults, all]) {
    const layout = load(input);
    for (const zone of ZONE_IDS) {
      expect(layout[PAGE_ELEMENTS]?.[zone].order).toEqual(input.zones[zone].order.map(id => `${prefixes[zone]}.${id}`));
      expect(layout[PAGE_ELEMENTS]![zone].hidden).toEqual([]);
    }
  }
});

it("accepts qualified v1 and page ids without double prefixes or loss of synced fields", () => {
  const layout = load({ version: 1, elements: { future: true }, zones: {
    composerBar: { order: ["composerBar.plus", "chat.composer.voice", "model"], hidden: ["composerBar.usage"] },
    botPage: { hidden: ["botPage.tab:general"] },
  } });
  expect(layout[PAGE_ELEMENTS]?.composerBar.order).toEqual(["chat.composer.plus", "chat.composer.voice", "chat.composer.model"]);
  expect(layout[PAGE_ELEMENTS]?.botPage.hidden).toEqual(["bot.page.tab:general"]);
  expect(JSON.parse(serializeUiLayout(layout)).elements).toEqual({ future: true });
});

it("restores the application controls in the person's order and keeps hidden controls out", () => {
  const layout = load({ version: 1, zones: {
    applicationGrant: {
      order: ["settings.applicationGrant.team", "settings.applicationGrant.name", "settings.applicationGrant.send", "settings.applicationGrant.read"],
      hidden: ["settings.applicationGrant.launch", "settings.applicationGrant.copy"],
    },
  } });
  const zone = layout.zones.applicationGrant;
  expect(zone.order.indexOf("team")).toBeLessThan(zone.order.indexOf("name"));
  expect(zone.order.indexOf("send")).toBeLessThan(zone.order.indexOf("read"));
  expect(zone.order).not.toContain("launch");
  expect(zone.order).not.toContain("copy");
  expect(zone.hidden).toEqual(["launch", "copy"]);
});

it("keeps the recovery card order and hidden actions across reloads", () => {
  expect(ZONE_IDS).toContain("keptParts");
  expect(ZONE_REGISTRY.keptTools.components.every(item => item.hideable && !item.fixed)).toBe(true);
  const layout = load({ version: 1, zones: {
    keptParts: { order: ["files", "why"], hidden: ["all"] },
    keptTools: { order: ["download", "resend"], hidden: ["remove"] },
  } });
  expect(layout.zones.keptParts.hidden).toContain("all");
  expect(layout.zones.keptTools.order.slice(0, 2)).toEqual(["download", "resend"]);
  expect(layout.zones.keptTools.hidden).toContain("remove");
});
