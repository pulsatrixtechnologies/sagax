import { ZONE_IDS, type UiLayoutV1, type ZoneId, type ZoneLayout } from "../ui-layout/types";

export const PAGE_MAP = {
  chat: ["header", "composer", "context", "home", "routineNotice", "waitingActions", "appForm", "tableTools", "codeTools", "widgetTools", "messageActions", "messageExtras", "videoTools", "keptParts", "keptTools", "keptBulk", "keptRow", "diagramTools", "pdfTools"],
  shell: ["sidebar", "places", "inbox"],
  bot: ["page", "sections", "buttons", "folders", "permissions"],
  settings: ["rail", "general", "botLimits", "header", "security", "account", "usage", "apps", "applicationGrant", "mascots"],
  work: ["achievements", "teamMenu", "routines", "room", "library", "projectTabs", "creationTools", "creationFilters", "creationRow", "projectHead", "projectPage", "projectFacts", "projectDetails", "projectList", "inboxPage", "inboxPanes"],
  windows: ["record", "connections"],
  surfaces: ["page", "browser", "computer"],
  phone: ["chat", "sidebar", "bot"],
} as const;

export type Page = keyof typeof PAGE_MAP;
export type Area = { [P in Page]: `${P}.${typeof PAGE_MAP[P][number]}` }[Page];

export const ZONE_AREAS = {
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
  teamMenu: "work.teamMenu",
  routineNotice: "chat.routineNotice",
  inbox: "shell.inbox",
  mascotPoint: "settings.mascots",
  mascotHover: "settings.mascots",
  waitingActions: "chat.waitingActions", appForm: "chat.appForm",
  tableTools: "chat.tableTools", codeTools: "chat.codeTools", widgetTools: "chat.widgetTools",
  messageActions: "chat.messageActions", messageExtras: "chat.messageExtras",
  keptParts: "chat.keptParts",
  keptTools: "chat.keptTools",
  keptBulk: "chat.keptBulk",
  keptRow: "chat.keptRow",
  videoTools: "chat.videoTools", diagramTools: "chat.diagramTools", pdfTools: "chat.pdfTools",
  composerBar: "chat.composer", composerContext: "chat.context", home: "chat.home", library: "work.library",
  conversationHeader: "chat.header",
  sidebar: "shell.sidebar",
  desktopFolderControls: "bot.folders",
  backupOptions: "settings.general",
  appearanceChoices: "settings.general",
  reviewChoices: "settings.security",
  places: "shell.places",
  botPage: "bot.page",
  botPanelSections: "bot.sections",
  botPanelButtons: "bot.buttons",
} as const satisfies Record<ZoneId, Area>;

export function elementId(zone: ZoneId, id: string): string {
  return `${ZONE_AREAS[zone]}.${id}`;
}

// A symbol cannot shadow an unknown field synced by a newer client.
export const PAGE_ELEMENTS = Symbol("pageElements");
export type LoadedLayout = UiLayoutV1 & { readonly [PAGE_ELEMENTS]?: Record<ZoneId, ZoneLayout> };

export function localIds(zone: ZoneId, raw: unknown): unknown {
  if (!Array.isArray(raw)) return raw;
  const prefixes = [zone + ".", ZONE_AREAS[zone] + "."];
  return raw.map(id => {
    if (typeof id !== "string") return id;
    const prefix = prefixes.find(value => id.startsWith(value));
    return prefix ? id.slice(prefix.length) : id;
  });
}

// Keep the synced document compatible with old clients. Derive page ids from
// normalized zones so edits, resets and dynamic sidebar sections stay in sync.
export function withElementIds(layout: UiLayoutV1): LoadedLayout {
  return Object.defineProperty(layout, PAGE_ELEMENTS, {
    configurable: true,
    enumerable: false,
    get() {
      const elements = {} as Record<ZoneId, ZoneLayout>;
      for (const zone of ZONE_IDS) {
        const current = layout.zones[zone];
        const qualify = (id: string) => elementId(zone, id);
        elements[zone] = { ...current, order: current.order.map(qualify), hidden: current.hidden.map(qualify) };
      }
      return elements;
    },
  }) as LoadedLayout;
}
