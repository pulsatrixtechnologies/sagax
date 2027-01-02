// Zone registry for customize mode (D-20261127-004, #5443).
// Zones: composerBar, sidebar, conversationHeader, botPage (whole app per D-20261127-004);
// the bot panel's sections and head buttons (M-20261203-037); a layout's
// list of places (#8300).

import { ACHIEVEMENT_CATEGORIES } from "../../../shared/achievements";
import {
  BOT_CHATS_SECTION_ID,
  BOTS_SECTION_ID,
  BUILT_IN_SECTION_ID,
  CHANNELS_SECTION_ID,
  PEOPLE_SECTION_ID,
} from "../sidebar-layout";
import { LISTED_PLACE_IDS, PLACES } from "../places";
import type { ComponentSpec, ZoneId, ZoneSpec } from "./types";
import {
  BOT_PAGE_COMPONENT_IDS,
  PANEL_BUTTONS,
  BOT_PANEL_OWN_SWITCH_SECTIONS,
  PANEL_SECTIONS,
  COMPOSER_BAR_COMPONENT_IDS,
  COMPOSER_BAR_KNOWN_IDS,
  CONVERSATION_HEADER_COMPONENT_IDS,
  SIDEBAR_KNOWN_COMPONENT_IDS,
  type BotPanelButtonId,
  type BotPanelSectionId,
} from "./types";

/** Matches Sidebar.tsx-parts/helpers GENERAL_SECTION_ID (kept here to avoid lib→components). */
const GENERAL_SECTION_ID = "builtin:general";

const composerComponents: ComponentSpec[] = COMPOSER_BAR_KNOWN_IDS.map((id) => ({
  id,
  hideable: true,
  fixed: false,
  labelKey: `settings.messageBarLayout.item.${id === "usage" ? "plan" : id}`,
}));

const sidebarKnown: ComponentSpec[] = SIDEBAR_KNOWN_COMPONENT_IDS.map((id) => ({
  id,
  hideable: true,
  fixed: false,
  labelKey: id === "create-project" ? "sidebar.places.project"
    : id === "create-markdown" ? "botPanel.library.kind.document"
    : id === "create-presentation" ? "pages.kind.presentation"
    : id === "create-design" ? "pages.kind.design"
    : id === "placesPinned" ? "sidebar.section.pinned"
    : id === "placesMore" ? "sidebar.places.more"
    : id === "placesAll" ? "sidebar.places.showAll"
    : id === "placesRecents" ? "sidebar.recents.title"
    : id === "dots-work-date" ? "approval.fact.date"
    : id === "placesInbox" ? "sidebar.account.inbox" : id === "dots-work" ? "ui.customize.item.dotsWork" : id === "dots-roster" ? "sidebar.dots.roster" : id === "projects" ? "projects.title" : id === "library" ? "botPanel.tab.library" : `ui.customize.item.${id}`,
}));

/** Built-in section ids that may appear as sidebar zone components. */
export const SIDEBAR_BUILTIN_SECTION_IDS = [
  GENERAL_SECTION_ID,
  BUILT_IN_SECTION_ID,
  BOTS_SECTION_ID,
  CHANNELS_SECTION_ID,
  BOT_CHATS_SECTION_ID,
  PEOPLE_SECTION_ID,
] as const;

const sidebarBuiltinSections: ComponentSpec[] = SIDEBAR_BUILTIN_SECTION_IDS.map((id) => ({
  id,
  hideable: true,
  fixed: false,
  labelKey: `ui.customize.item.section`,
}));

const conversationHeaderComponents: ComponentSpec[] = CONVERSATION_HEADER_COMPONENT_IDS.map((id) => ({
  id,
  hideable: true,
  fixed: false,
  labelKey: id === "share" ? "botProfile.share" : id === "watchScreen" ? "chat.watchScreen" : `ui.customize.item.${id}`,
}));

const botPageComponents: ComponentSpec[] = BOT_PAGE_COMPONENT_IDS.map((id) => ({
  id,
  hideable: true,
  fixed: false,
  labelKey: `ui.customize.item.${id.replace(":", ".")}`,
}));

/** Each panel section's name is the title the panel draws over it, so the
 * Customize mode and Settings say what the person sees (M-20261203-037). */
export const BOT_PANEL_SECTION_LABEL_KEYS: Record<BotPanelSectionId, string> = {
  dotsProfile: "persona.group.profile",
  dotsContact: "botPanel.contact",
  dotsLibrary: "botPanel.tab.library",
  dotsDelete: "common.delete",
  routines: "routines.upcoming.title",
  suggestions: "botPanel.suggestions.title",
  computer: "botPanel.tab.computer",
  desktopFolders: "desktopFolders.title",
  voiceChat: "botPanel.voiceChat.title",
  taskList: "botTasks.title",
  unfinishedWork: "botWork.title",
  coding: "botPanel.coding.title",
  remoteSessions: "remoteSession.section",
  permissions: "roles.permissions.title",
  provenance: "ui.customize.item.panelSection.provenance",
};

/** Each head button's name is its own tooltip. */
export const BOT_PANEL_BUTTON_LABEL_KEYS: Record<BotPanelButtonId, string> = {
  dotsName: "botPanel.identity.name",
  dotsWrite: "settings.messageBar.title",
  dotsMenu: "dotPanel.menu",
  dotsRead: "dotPanel.read",
  dotsDictate: "shortcuts.item.dictate",
  dotsAvatar: "botPanel.avatar.edit",
  dotsCall: "floatingBots.menu.call",
  dotsChannels: "botProfile.channels",
  dotsWork: "botWork.title",
  dotsRetry: "botProfile.retry",
  dotsPause: "botPanel.routines.pause",
  dotsResume: "botPanel.routines.resume",
  dotsDeleteTask: "task.deleteAria",
  dotsPlan: "dots.checkPlan",
  dotsVisit: "dots.visit",
  gear: "botPanel.editPersona",
  share: "botProfile.share",
  close: "common.close",
};

const botPanelSectionComponents: ComponentSpec[] = PANEL_SECTIONS.map((id) => ({
  id,
  // Suggested and Permissions keep their own switch (panel-visibility.ts).
  hideable: !(BOT_PANEL_OWN_SWITCH_SECTIONS as readonly string[]).includes(id),
  fixed: false,
  labelKey: BOT_PANEL_SECTION_LABEL_KEYS[id],
}));

const botPanelButtonComponents: ComponentSpec[] = PANEL_BUTTONS.map((id) => ({
  id,
  hideable: true,
  fixed: false,
  labelKey: BOT_PANEL_BUTTON_LABEL_KEYS[id],
}));

/** A layout's list of places, each under its own name (#8300): one hidden
 * from the list moves to its More menu. */
const placeComponents: ComponentSpec[] = LISTED_PLACE_IDS.map((id) => ({
  id,
  hideable: true,
  fixed: false,
  labelKey: PLACES[id].label,
}));

export const ZONE_REGISTRY: Record<ZoneId, ZoneSpec> = {
  composerBar: {
    id: "composerBar",
    labelKey: "ui.customize.zone.composerBar",
    components: Object.freeze(composerComponents),
  },
  composerContext: {
    id: "composerContext",
    labelKey: "ui.customize.zone.composerContext",
    components: [
      { id: "project", labelKey: "composer.context.project" },
      { id: "bot", labelKey: "ui.customize.item.contextBot" },
      { id: "place", labelKey: "ui.customize.item.contextPlace" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  // One above the box, the other under it: moving one swaps them.
  home: {
    id: "home",
    labelKey: "ui.customize.zone.home",
    components: [
      { id: "greeting", labelKey: "ui.customize.item.greeting" },
      { id: "pages", labelKey: "chat.home.pages" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  // Claude's library (LibraryView.tsx, #10941): its tools, the first beside the
  // title and the others at the end of the tabs, then the tabs and My apps.
  library: {
    id: "library",
    labelKey: "botPanel.tab.library",
    components: [
      { id: "search", labelKey: "sidebar.search" },
      { id: "view", labelKey: "library.view" },
      { id: "create", labelKey: "sidebar.new" },
      { id: "recents", labelKey: "library.tab.recents" },
      { id: "pages", labelKey: "palette.typed.pages" },
      { id: "chats", labelKey: "sidebar.places.conversations" },
      { id: "scheduled", labelKey: "sidebar.places.scheduled" },
      { id: "syncEntry", labelKey: "pageSync.title" },
      { id: "syncRepo", labelKey: "pageSync.repository" },
      { id: "syncList", labelKey: "pageSync.mine" },
      { id: "syncDetail", labelKey: "pageSync.compare" },
      { id: "syncOptions", labelKey: "pageSync.menu" },
      { id: "syncPage", labelKey: "pageSync.sync" },
      { id: "syncRecords", labelKey: "pageSync.records" },
      { id: "make", labelKey: "library.makeNew" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  sidebar: {
    id: "sidebar",
    labelKey: "ui.customize.zone.sidebar",
    components: Object.freeze([...sidebarKnown, ...sidebarBuiltinSections]),
  },
  conversationHeader: {
    id: "conversationHeader",
    labelKey: "ui.customize.zone.conversationHeader",
    components: Object.freeze(conversationHeaderComponents),
  },
  botPage: {
    id: "botPage",
    labelKey: "ui.customize.zone.botPage",
    components: Object.freeze(botPageComponents),
  },
  botPanelSections: {
    id: "botPanelSections",
    labelKey: "ui.customize.zone.botPanelSections",
    components: Object.freeze(botPanelSectionComponents),
  },
  botPanelButtons: {
    id: "botPanelButtons",
    labelKey: "ui.customize.zone.botPanelButtons",
    components: Object.freeze(botPanelButtonComponents),
  },
  teamMenu: {
    id: "teamMenu",
    labelKey: "teamMap.addAria",
    components: [
      { id: "create", labelKey: "team.create", hideable: true, fixed: false },
      { id: "import", labelKey: "pluginTeam.menu", hideable: true, fixed: false },
      { id: "computer", labelKey: "teamMap.unattendedComputer", hideable: true, fixed: false },
      { id: "vm", labelKey: "teamMap.localVm", hideable: true, fixed: false },
      { id: "removeEmpty", labelKey: "team.removeEmpty", hideable: true, fixed: false },
    ],
  },
  routineNotice: {
    id: "routineNotice",
    labelKey: "routines.status.missed",
    components: [
      { id: "count", labelKey: "routines.status.missed", hideable: true, fixed: false },
      { id: "destination", labelKey: "place.action.changeRoutine", hideable: true, fixed: false },
    ],
  },
  appForm: {
    id: "appForm",
    labelKey: "approvals.kind.form",
    components: [
      { id: "app", labelKey: "composer.mention.app", hideable: true, fixed: false },
      { id: "prompt", labelKey: "approvals.kind.question", hideable: true, fixed: false },
      { id: "field1", labelKey: "teach.field.field", hideable: true, fixed: false },
      { id: "error", labelKey: "computerScreen.state.error", hideable: true, fixed: false },
      { id: "decline", labelKey: "pages.decline", hideable: true, fixed: false },
      { id: "send", labelKey: "chat.send", hideable: true, fixed: false },
    ],
  },
  // one place, on the pinned card's top row: it hides, it does not move
  waitingActions: {
    id: "waitingActions",
    labelKey: "task.sheet.waiting",
    components: [{ id: "done", labelKey: "approvals.attention.handled", hideable: true, fixed: false }],
  },
  mascotPoint: {
    id: "mascotPoint",
    labelKey: "floatingBots.menu.point",
    components: [
      { id: "menu", labelKey: "settings.mascotPoint.menu", hideable: true, fixed: false },
      { id: "mascot", labelKey: "settings.mascotPoint.mascot", hideable: true, fixed: false },
      { id: "label", labelKey: "settings.mascotPoint.label", hideable: true, fixed: false },
      { id: "window", labelKey: "settings.mascotPoint.window", hideable: true, fixed: false },
    ],
  },
  mascotHover: {
    id: "mascotHover",
    labelKey: "settings.mascotsCard.title",
    components: [
      { id: "field", labelKey: "settings.mascotHover.field", hideable: true, fixed: false },
      { id: "badge", labelKey: "settings.mascotHover.badge", hideable: true, fixed: false },
    ],
  },
  inbox: {
    id: "inbox",
    labelKey: "sidebar.account.inbox",
    components: [
      { id: "requests", labelKey: "inbox.tray.agreement", hideable: true, fixed: false },
      { id: "messages", labelKey: "inbox.tray.read", hideable: true, fixed: false },
      { id: "work", labelKey: "inbox.tray.work", hideable: true, fixed: false },
      { id: "empty", labelKey: "inbox.tray.current", hideable: true, fixed: false },
    ],
  },
  desktopFolderControls: {
    id: "desktopFolderControls",
    labelKey: "desktopFolders.title",
    components: [
      { id: "heading", labelKey: "desktopFolders.title", fixed: false, hideable: true },
      { id: "desktop", labelKey: "place.view.vm.short", fixed: false, hideable: true },
      { id: "folders", labelKey: "vm.sharedFolder.title", fixed: false, hideable: true },
      { id: "permission", labelKey: "desktopFolders.edit", fixed: false, hideable: true },
      { id: "revoke", labelKey: "botProfile.share.remove", fixed: false, hideable: true },
      { id: "shareFolder", labelKey: "desktopFolders.add", fixed: false, hideable: true },
    ],
  },
  appearanceChoices: {
    id: "appearanceChoices",
    labelKey: "settings.group.appearance",
    components: [
      { id: "skinMode", labelKey: "settings.theme.title", fixed: false, hideable: true },
      { id: "chatAccent", labelKey: "settings.chatAccent.title", fixed: false, hideable: true },
      { id: "botAccent", labelKey: "settings.accent.app", fixed: false, hideable: true },
      { id: "interfacePresets", labelKey: "settings.group.themeColors", fixed: false, hideable: true },
      { id: "classicPalette", labelKey: "settings.presets.classic", fixed: false, hideable: true },
    ],
  },
  projectTabs: {
    id: "projectTabs",
    labelKey: "projects.title",
    components: [
      { id: "conversations", labelKey: "projects.conversations", fixed: false, hideable: true },
      { id: "creations", labelKey: "projects.creations", fixed: false, hideable: true },
    ],
  },
  creationTools: {
    id: "creationTools",
    labelKey: "projects.creations.title",
    components: [
      { id: "search", labelKey: "projects.creations.search", fixed: false, hideable: true },
      { id: "filters", labelKey: "botPanel.files.filterButton", fixed: false, hideable: true },
      { id: "results", labelKey: "projects.creations.title", fixed: false, hideable: true },
    ],
  },
  creationFilters: {
    id: "creationFilters",
    labelKey: "botPanel.files.filterButton",
    components: [
      { id: "all", labelKey: "vault.tab.all", fixed: false, hideable: true },
      { id: "artifact", labelKey: "botPanel.files.filter.document", fixed: false, hideable: true },
      { id: "file", labelKey: "projects.files", fixed: false, hideable: true },
      { id: "page", labelKey: "palette.group.artifacts", fixed: false, hideable: true },
    ],
  },
  creationRow: {
    id: "creationRow",
    labelKey: "projects.deliverables",
    components: [
      { id: "open", labelKey: "projects.creations", fixed: false, hideable: true },
      { id: "source", labelKey: "projects.conversations", fixed: false, hideable: true },
    ],
  },
  // the project pages of the Grok Bot layout (#11368)
  projectHead: {
    id: "projectHead",
    labelKey: "projects.title",
    components: [
      { id: "back", labelKey: "projects.back", fixed: false, hideable: true },
      { id: "bot", labelKey: "projects.field.bot", fixed: false, hideable: true },
      { id: "details", labelKey: "projects.details", fixed: false, hideable: true },
      { id: "more", labelKey: "chat.moreMenu.aria", fixed: false, hideable: true },
    ],
  },
  projectPage: {
    id: "projectPage",
    labelKey: "projects.title",
    components: [
      { id: "identity", labelKey: "projects.field.name", fixed: false, hideable: true },
      { id: "facts", labelKey: "projects.facts", fixed: false, hideable: true },
      { id: "content", labelKey: "projects.conversations", fixed: false, hideable: true },
      { id: "start", labelKey: "projects.startSend", fixed: false, hideable: true },
    ],
  },
  projectFacts: {
    id: "projectFacts",
    labelKey: "projects.facts",
    components: [
      { id: "place", labelKey: "projects.place.title", fixed: false, hideable: true },
      { id: "instructions", labelKey: "projects.instructions", fixed: false, hideable: true },
      { id: "files", labelKey: "projects.files", fixed: false, hideable: true },
      { id: "edit", labelKey: "projects.edit", fixed: false, hideable: true },
    ],
  },
  projectDetails: {
    id: "projectDetails",
    labelKey: "projects.details",
    components: [
      { id: "instructions", labelKey: "projects.instructions", fixed: false, hideable: true },
      { id: "files", labelKey: "projects.files", fixed: false, hideable: true },
    ],
  },
  projectList: {
    id: "projectList",
    labelKey: "projects.all",
    components: [
      { id: "title", labelKey: "projects.title", fixed: false, hideable: true },
      { id: "search", labelKey: "projects.search", fixed: false, hideable: true },
      { id: "sort", labelKey: "projects.sort", fixed: false, hideable: true },
      { id: "new", labelKey: "projects.new", fixed: false, hideable: true },
    ],
  },
  // the Inbox as a full page (#11389)
  inboxPage: {
    id: "inboxPage",
    labelKey: "sidebar.account.inbox",
    components: [
      { id: "back", labelKey: "breadcrumb.back", fixed: false, hideable: true },
      { id: "title", labelKey: "sidebar.account.inbox", fixed: false, hideable: true },
      { id: "subtitle", labelKey: "inbox.page.needsReply", fixed: false, hideable: true },
      { id: "tabs", labelKey: "inbox.page.views", fixed: false, hideable: true },
      { id: "filters", labelKey: "triggers.typed.filters", fixed: false, hideable: true },
      { id: "bot", labelKey: "projects.field.bot", fixed: false, hideable: true },
      { id: "kind", labelKey: "personProducts.key.kind", fixed: false, hideable: true },
      { id: "options", labelKey: "chat.moreMenu.aria", fixed: false, hideable: true },
      { id: "expand", labelKey: "screenPanel.expand", fixed: false, hideable: true },
    ],
  },
  inboxPanes: {
    id: "inboxPanes",
    labelKey: "sidebar.account.inbox",
    components: [
      { id: "list", labelKey: "library.view.list", fixed: false, hideable: true },
      { id: "detail", labelKey: "inbox.page.request", fixed: false, hideable: true },
    ],
  },
  emailApproval: {
    id: "emailApproval",
    labelKey: "rich.email.title",
    components: [
      { id: "sender", labelKey: "rich.email.from", fixed: false, hideable: true },
    ],
  },
  applicationGrant: {
    id: "applicationGrant",
    labelKey: "authorizeApp.launch",
    components: [
      { id: "permissions", labelKey: "settings.section.permissions", fixed: false, hideable: true },
      { id: "heading", labelKey: "settings.sub.devices", fixed: false, hideable: true },
      { id: "success", labelKey: "authorizeApp.launch", fixed: false, hideable: true },
      { id: "once", labelKey: "myDevices.application", fixed: false, hideable: true },
      { id: "key", labelKey: "routineWebhook.copyKey", fixed: false, hideable: true },
      { id: "close", labelKey: "common.close", fixed: false, hideable: true },
      { id: "copy", labelKey: "routineWebhook.copyKey", fixed: false, hideable: true },
      { id: "devices", labelKey: "myDevices.title", fixed: false, hideable: true },
      { id: "launch", labelKey: "authorizeApp.launch", fixed: false, hideable: true },
      { id: "revoke", labelKey: "remote.serverPairing.signOut", fixed: false, hideable: true },
      { id: "back", labelKey: "settings.sub.devices", fixed: false, hideable: true },
      { id: "title", labelKey: "authorizeApp.new", fixed: false, hideable: true },
      { id: "progress", labelKey: "authorizeApp.actions", fixed: false, hideable: true },
      { id: "name", labelKey: "authorizeApp.name", fixed: false, hideable: true },
      { id: "team", labelKey: "newBot.team", fixed: false, hideable: true },
      { id: "help", labelKey: "authorizeApp.choose", fixed: false, hideable: true },
      { id: "cancel", labelKey: "common.cancel", fixed: false, hideable: true },
      { id: "next", labelKey: "launch.continue", fixed: false, hideable: true },
      { id: "chosen", labelKey: "authorizeApp.chosen", fixed: false, hideable: true },
      { id: "edit", labelKey: "vault.settings.edit", fixed: false, hideable: true },
      { id: "read", labelKey: "authorizeApp.read", fixed: false, hideable: true },
      { id: "send", labelKey: "authorizeApp.send", fixed: false, hideable: true },
      { id: "summary", labelKey: "authorizeApp.actions", fixed: false, hideable: true },
      { id: "error", labelKey: "authorizeApp.failed", fixed: false, hideable: true },
      { id: "previous", labelKey: "breadcrumb.back", fixed: false, hideable: true },
      { id: "authorize", labelKey: "authorizeApp.confirm", fixed: false, hideable: true },
    ],
  },
  appAccess: {
    id: "appAccess",
    labelKey: "mcp.copy.action",
    components: [
      { id: "launch", labelKey: "mcp.copy.action", fixed: false, hideable: true },
      { id: "add", labelKey: "connectApps.detail.addAccount", fixed: false, hideable: true },
      { id: "search", labelKey: "mcp.copy.search", fixed: false, hideable: true },
      { id: "bots", labelKey: "mcp.copy.list", fixed: false, hideable: true },
      { id: "cancel", labelKey: "common.cancel", fixed: false, hideable: true },
      { id: "confirm", labelKey: "common.confirm", fixed: false, hideable: true },
    ],
  },
  planFigures: {
    id: "planFigures",
    labelKey: "usage.limits.title",
    components: [
      { id: "windows", labelKey: "composer.meter.planLimits", fixed: false, hideable: true },
      { id: "credits", labelKey: "usage.limits.credits", fixed: false, hideable: true },
    ],
  },
  botLimits: {
    id: "botLimits",
    labelKey: "settings.developer.bots",
    components: [
      { id: "global", labelKey: "settings.globalTurns", fixed: false, hideable: true },
      { id: "turns", labelKey: "settings.roomTurns.title", fixed: false, hideable: true },
      { id: "replies", labelKey: "settings.roomReplies.title", fixed: false, hideable: true },
      { id: "calls", labelKey: "settings.mcpCalls.title", fixed: false, hideable: true },
    ],
  },
  accountEmail: {
    id: "accountEmail",
    labelKey: "settings.section.account",
    components: [
      { id: "email", labelKey: "phone.signIn.email", fixed: false, hideable: true },
      { id: "copy", labelKey: "settings.account.copyEmail", fixed: false, hideable: true },
    ],
  },
  permissionRow: {
    id: "permissionRow",
    labelKey: "botPanel.access.always",
    components: [
      { id: "description", labelKey: "botPanel.access.always", fixed: false, hideable: true },
      { id: "key", labelKey: "botAccess.permission.fullKey", fixed: false, hideable: true },
    ],
  },
  appConnections: {
    id: "appConnections",
    labelKey: "connectApps.title",
    components: [
      { id: "add", labelKey: "appConnections.add", fixed: false, hideable: true },
      { id: "mine", labelKey: "appConnections.mine", fixed: false, hideable: true },
      { id: "icloud", labelKey: "appConnections.icloud", fixed: false, hideable: true },
      { id: "telegram", labelKey: "botPanel.reachMe.telegram.label", fixed: false, hideable: true },
      { id: "calendarInfo", labelKey: "appConnections.calendarInfo", fixed: false, hideable: true },
      { id: "email", labelKey: "appConnections.email", fixed: false, hideable: true },
      { id: "password", labelKey: "appConnections.password", fixed: false, hideable: true },
      { id: "help", labelKey: "appConnections.help", fixed: false, hideable: true },
      { id: "connect", labelKey: "connectApps.action.connect", fixed: false, hideable: true },
      { id: "groupInfo", labelKey: "appConnections.groupInfo", fixed: false, hideable: true },
      { id: "search", labelKey: "appConnections.search", fixed: false, hideable: true },
      { id: "choose", labelKey: "appConnections.choose", fixed: false, hideable: true },
      { id: "link", labelKey: "appConnections.link", fixed: false, hideable: true },
      { id: "refresh", labelKey: "people.refresh", fixed: false, hideable: true },
      { id: "calendarActive", labelKey: "appConnections.calendarActive", fixed: false, hideable: true },
      { id: "calendarStatus", labelKey: "appConnections.unavailable", fixed: false, hideable: true },
      { id: "calendarList", labelKey: "appConnections.calendarList", fixed: false, hideable: true },
      { id: "manage", labelKey: "appConnections.manage", fixed: false, hideable: true },
      { id: "disconnect", labelKey: "engineConnect.disconnect", fixed: false, hideable: true },
      { id: "groupActive", labelKey: "appConnections.groupActive", fixed: false, hideable: true },
      { id: "change", labelKey: "appConnections.change", fixed: false, hideable: true },
      { id: "unlink", labelKey: "task.removeLink", fixed: false, hideable: true },
    ],
  },
  drawing: {
    id: "drawing", labelKey: "pages.board.open", components: [
      { id: "boardopen", labelKey: "pages.board.open", fixed: false, hideable: true },
      { id: "boardback", labelKey: "breadcrumb.back", fixed: false, hideable: true },
      { id: "boardtitle", labelKey: "pages.label", fixed: false, hideable: true },
      { id: "boardpeople", labelKey: "pages.board.people", fixed: false, hideable: true },
      { id: "boardbot", labelKey: "pages.board.bot", fixed: false, hideable: true },
      { id: "boardmembers", labelKey: "pages.board.people", fixed: false, hideable: true },
      { id: "boardtools", labelKey: "pages.board.tools", fixed: false, hideable: true },
      { id: "boardselect", labelKey: "sidebar.select.start", fixed: false, hideable: true },
      { id: "boarddraw", labelKey: "screenMarks.tool.pen", fixed: false, hideable: true },
      { id: "boardshape", labelKey: "pages.board.shape", fixed: false, hideable: true },
      { id: "boardtext", labelKey: "approval.fact.text", fixed: false, hideable: true },
      { id: "boardimage", labelKey: "pages.board.image", fixed: false, hideable: true },
      { id: "boardundo", labelKey: "common.undo", fixed: false, hideable: true },
      { id: "boardredo", labelKey: "pages.board.redo", fixed: false, hideable: true },
      { id: "boardmove", labelKey: "memoryManager.move", fixed: false, hideable: true },
      { id: "boardcaption", labelKey: "pages.board.image", fixed: false, hideable: true },
      { id: "boardcanvas", labelKey: "pages.board.canvas", fixed: false, hideable: true },
      { id: "boardselection", labelKey: "pages.board.selection", fixed: false, hideable: true },
      { id: "boardannotate", labelKey: "pages.board.annotate", fixed: false, hideable: true },
      { id: "boardzoom", labelKey: "pages.board.zoom", fixed: false, hideable: true },
      { id: "boardout", labelKey: "canvas.zoomOut", fixed: false, hideable: true },
      { id: "boardscale", labelKey: "pages.board.zoom", fixed: false, hideable: true },
      { id: "boardin", labelKey: "canvas.zoomIn", fixed: false, hideable: true },
      { id: "boardreview", labelKey: "pages.board.review", fixed: false, hideable: true },
      { id: "boardonly", labelKey: "pages.board.only", fixed: false, hideable: true },
      { id: "boardrequest", labelKey: "pages.board.request", fixed: false, hideable: true },
      { id: "boardbefore", labelKey: "pages.board.before", fixed: false, hideable: true },
      { id: "boardafter", labelKey: "pages.board.after", fixed: false, hideable: true },
      { id: "boardreject", labelKey: "pages.board.reject", fixed: false, hideable: true },
      { id: "boardaccept", labelKey: "pages.board.accept", fixed: false, hideable: true },
      { id: "boardempty", labelKey: "pages.board.empty", fixed: false, hideable: true },
      { id: "boardhint", labelKey: "pages.board.hint", fixed: false, hideable: true },
      { id: "boardask", labelKey: "pages.board.ask", fixed: false, hideable: true },
      { id: "boarderror", labelKey: "pages.board.error", fixed: false, hideable: true },
      { id: "boardagain", labelKey: "pages.board.again", fixed: false, hideable: true },
      { id: "boardretry", labelKey: "pages.panel.retry", fixed: false, hideable: true },
    ],
  },
  achievementJournal: {
    id: "achievementJournal",
    labelKey: "achievements.menu",
    components: [
      { id: "filters", labelKey: "routineCalendar.filters", fixed: false, hideable: true },
      { id: "recent", labelKey: "achievements.recent", fixed: false, hideable: true },
      { id: "categories", labelKey: "achievements.categories", fixed: false, hideable: true },
    ],
  },
  achievementCategories: {
    id: "achievementCategories",
    labelKey: "achievements.categories",
    components: [
      { id: "summary", labelKey: "achievements.journal.summary", fixed: false, hideable: true },
      ...ACHIEVEMENT_CATEGORIES.map(id => ({ id, labelKey: `achievements.category.${id}`, fixed: false, hideable: true })),
    ],
  },
  achievementFilters: {
    id: "achievementFilters",
    labelKey: "routineCalendar.filters",
    components: [
      { id: "search", labelKey: "achievements.searchLabel", fixed: false, hideable: true },
      { id: "status", labelKey: "achievements.filter.status", fixed: false, hideable: true },
      { id: "reward", labelKey: "achievements.rewardFilter", fixed: false, hideable: true },
      { id: "reset", labelKey: "routines.scope.reset", fixed: false, hideable: true },
      { id: "cardSettings", labelKey: "achievements.cardUnlockSettings", fixed: false, hideable: true },
    ],
  },
  usageBreakdown: {
    id: "usageBreakdown",
    labelKey: "settings.section.usage",
    components: [
      { id: "segments", labelKey: "usage.breakdown.segmentAria", fixed: false, hideable: true },
      { id: "figures", labelKey: "usage.group.breakdown", fixed: false, hideable: true },
    ],
  },
  backupOptions: {
    id: "backupOptions",
    labelKey: "backup.exportAction",
    components: [
      { id: "scope", labelKey: "backup.only", fixed: false, hideable: true },
      { id: "password", labelKey: "backup.exportPassword", fixed: false, hideable: false },
    ],
  },
  reviewChoices: {
    id: "reviewChoices",
    labelKey: "approvalRules.mode.title",
    components: [
      { id: "reviewMode", labelKey: "approvalRules.mode.row", fixed: false, hideable: true },
      { id: "exceptions", labelKey: "settings.permissions.exceptions", fixed: false, hideable: true },
    ],
  },
  tableTools: {
    id: "tableTools",
    labelKey: "rich.table.region",
    components: [
      { id: "filter", labelKey: "rich.table.filter" },
      { id: "csv", labelKey: "rich.table.copyCsv" },
      { id: "markdown", labelKey: "rich.table.copyMarkdown" },
      { id: "fullscreen", labelKey: "rich.table.fullscreen" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  codeTools: {
    id: "codeTools",
    labelKey: "markdownEditor.code",
    components: [
      { id: "wrap", labelKey: "chatMarkdown.wrap" },
      { id: "copy", labelKey: "chatMarkdown.copyCode" },
      { id: "more", labelKey: "chat.moreMenu.aria" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  // the tools of a widget a bot wrote (WidgetFrame), in every layout (#10172)
  widgetTools: {
    id: "widgetTools",
    labelKey: "rich.widget.title",
    components: [
      { id: "source", labelKey: "rich.viewSource" },
      { id: "restart", labelKey: "rich.widget.restart" },
      { id: "fullscreen", labelKey: "rich.fullscreen" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  messageActions: {
    id: "messageActions",
    labelKey: "chat.messageActions",
    components: [
      { id: "react", labelKey: "reactions.add" },
      { id: "reply", labelKey: "chat.reply" },
      { id: "speak", labelKey: "chat.speak.read" },
      { id: "more", labelKey: "chat.moreMenu.aria" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  // Each of these has one place, under its message: it hides, it does not
  // move (as the header's back and forward pair).
  messageExtras: {
    id: "messageExtras",
    labelKey: "ui.customize.zone.messageExtras",
    components: [
      { id: "time", labelKey: "ui.customize.item.messageTime" },
      { id: "caption", labelKey: "ui.customize.item.caption" },
      { id: "finalCapture", labelKey: "chat.finalScreen" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  videoTools: {
    id: "videoTools",
    labelKey: "ui.customize.zone.videoTools",
    components: [
      { id: "play", labelKey: "video.play" },
      { id: "back", labelKey: "ui.customize.item.seekBack" },
      { id: "forward", labelKey: "ui.customize.item.seekForward" },
      { id: "time", labelKey: "video.seek" },
      { id: "sound", labelKey: "video.volume" },
      { id: "pip", labelKey: "video.pip" },
      { id: "popout", labelKey: "video.popOut" },
      { id: "more", labelKey: "video.moreOptions" },
      { id: "expand", labelKey: "video.expand" },
      { id: "fullscreen", labelKey: "video.fullscreen" },
      { id: "transcript", labelKey: "youtube.transcriptPanel" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  keptParts: {
    id: "keptParts", labelKey: "kept.keptParts",
    components: ["heading", "why", "files", "all"].map(id => ({ id, labelKey: `kept.${id}`, hideable: true, fixed: false })),
  },
  keptTools: {
    id: "keptTools", labelKey: "kept.keptTools",
    components: ["resend", "download", "remove"].map(id => ({ id, labelKey: `kept.${id}`, hideable: true, fixed: false })),
  },
  keptBulk: {
    id: "keptBulk", labelKey: "kept.keptBulk",
    components: ["choose", "download", "resend"].map(id => ({ id, labelKey: `kept.${id}`, hideable: true, fixed: false })),
  },
  keptRow: {
    id: "keptRow", labelKey: "kept.keptRow",
    components: ["name", "cause"].map(id => ({ id, labelKey: `kept.${id}`, hideable: true, fixed: false })),
  },
  pdfTools: {
    id: "pdfTools",
    labelKey: "attach.pdfDocument",
    components: [
      { id: "print", labelKey: "pdf.print" },
      { id: "open", labelKey: "pdf.openDefault" },
      { id: "save", labelKey: "pdf.save" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  diagramTools: {
    id: "diagramTools",
    labelKey: "diagram.title",
    components: [
      { id: "expand", labelKey: "diagram.expand" },
      { id: "source", labelKey: "chatMarkdown.showSource" },
      { id: "save", labelKey: "diagram.exportSvg" },
      { id: "copy", labelKey: "diagram.copySource" },
    ].map(item => ({ ...item, hideable: true, fixed: false })),
  },
  places: {
    id: "places",
    labelKey: "ui.customize.zone.places",
    components: Object.freeze([...placeComponents, { id: "more", labelKey: "chat.more" as const, hideable: true, fixed: false }]),
  },
};

export function zoneComponent(zoneId: ZoneId, componentId: string): ComponentSpec | undefined {
  return ZONE_REGISTRY[zoneId].components.find((entry) => entry.id === componentId);
}

export function isHideable(zoneId: ZoneId, componentId: string): boolean {
  const spec = zoneComponent(zoneId, componentId);
  if (spec) return spec.hideable && !spec.fixed;
  if (zoneId === "appForm" && /^field[0-9]+$/.test(componentId)) return true;
  // Dynamic personal sections (section:Name) are hideable in the sidebar zone.
  if (zoneId === "sidebar" && componentId.startsWith("section:")) return true;
  return false;
}

export function isFixedComponent(zoneId: ZoneId, componentId: string): boolean {
  const spec = zoneComponent(zoneId, componentId);
  return Boolean(spec?.fixed);
}

/** Default visible order for a zone (known components; sections filled at migrate/runtime). */
export function defaultZoneOrder(zoneId: ZoneId): string[] {
  if (zoneId === "composerBar") return [...COMPOSER_BAR_COMPONENT_IDS];
  if (zoneId === "sidebar") {
    return [
      "collapse",
      "search",
      "new",
      "pinnedTiles",
      "placesPinned",
      "unreadFilter",
      "projects",
      "dots-work",
      "dots-work-date",
      "dots-roster",
      "library",
      GENERAL_SECTION_ID,
      BUILT_IN_SECTION_ID,
      "accountUsage",
      "placesInbox",
    ];
  }
  if (zoneId === "conversationHeader") return [...CONVERSATION_HEADER_COMPONENT_IDS];
  if (zoneId === "botPage") return [...BOT_PAGE_COMPONENT_IDS];
  if (zoneId === "botPanelSections") return [...PANEL_SECTIONS];
  if (zoneId === "botPanelButtons") return [...PANEL_BUTTONS];
  if (zoneId === "teamMenu") return ZONE_REGISTRY.teamMenu.components.map(item => item.id);
  if (zoneId === "routineNotice") return ZONE_REGISTRY.routineNotice.components.map(item => item.id);
  return ZONE_REGISTRY[zoneId].components.map(item => item.id);
}
