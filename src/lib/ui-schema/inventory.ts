import type { Box } from "./geometry";
import type { Area } from "./pages";

type Item = [id: string, labelKey: string, box: Box, fixed?: boolean];

// Gallery scenes: ui-customize, settings-pages, routines-overview,
// room-image-paste, lot-09-skills-rooms, record-window, page-viewer,
// screen-panel and computer-screens. Phone shares the page vocabulary.
export const inventory: Partial<Record<Area, Item[]>> = {
  "chat.composer": [
    ["field", "composer.placeholder.message", [41, 6, 301, 33], true],
    ["send", "composer.send.message", [683, 9, 28, 28], true],
  ],
  "shell.sidebar": [["accountMenu", "model.account", [10, 844, 175, 40], true]],
  "bot.page": [["close", "common.close", [672, 10, 36, 36], true]],
  "settings.rail": [
    ["search", "settings.searchAria", [45, 23, 147, 18]],
    ["changedOnly", "settings.changedOnly", [12, 58, 191, 28]],
    ...["general", "account", "usage", "bot", "security", "credentials"].map(
      (id, index): Item => [id, `settings.section.${id}`, [12, 96 + 38 * index, 191, 36]],
    ),
  ],
  "settings.header": [
    ["title", "settings.title", [46, 30, 604, 32]],
    ["close", "common.close", [638, 12, 28, 28], true],
  ],
  "settings.general": [
    ["language", "settings.language.title", [33, 237, 616, 60]],
    ["sendKey", "settings.sendKey.title", [33, 419, 616, 68]],
    ["microphone", "settings.microphone.title", [33, 487, 616, 68]],
    ["notificationInvite", "notifications.invite.title", [33, 699, 616, 60]],
    ["approvalChime", "settings.approvalChime.title", [33, 759, 616, 60]],
    ["link:appearance", "settings.sub.moreAppearance", [33, 297, 616, 68]],
    ["link:notifications", "settings.sub.moreNotifications", [33, 819, 616, 68]],
    // Measured on the gallery scene: System's title sits at 906, its first
    // drawn row (Backups) at 941 and Advanced, its last row, at 1009.
    ["link:backups", "settings.section.backupsAndStorage", [33, 941, 616, 68]],
    ["link:advanced", "settings.advanced.title", [33, 1009, 616, 68]],
    // Not drawn in the gallery sample: the Mascots group (SHOW_MASCOTS is off)
    // and the Shortcuts row (desktop only). Reserve them below the last
    // measured row, keeping the measured 68px link stride.
    ["link:mascots", "settings.mascotsCard.title", [33, 1077, 616, 68]],
    ["link:shortcuts", "settings.sub.shortcuts", [33, 1145, 616, 68]],
  ],
  // The first row of This computer, drawn in the desktop app only.
  "settings.security": [["openPrograms", "settings.openPrograms.title", [33, 617, 616, 68]]],
  "work.routines": [
    ["title", "routines.title", [24, 16, 1133, 46]],
    ["running", "routines.status.running", [1169, 16, 36, 36]],
    ["create", "routines.editor.new", [1213, 16, 115, 36]],
    ["menu", "routines.editor.more", [1336, 16, 36, 36]],
    ["close", "common.close", [1380, 16, 36, 36], true],
    ["overview", "routinesOverview.tab.overview", [27, 77, 91, 30]],
    ["logs", "routines.logs", [118, 77, 119, 30]],
    ["webhooks", "routines.webhooks", [237, 77, 98, 30]],
    ["runs", "routinesOverview.runs", [24, 151, 1392, 128]],
    ["total", "routinesOverview.total", [24, 187, 456, 92]],
    ["rate", "routinesOverview.rate", [492, 187, 456, 92]],
    ["failed", "routinesOverview.viewFailed", [1291, 196, 110, 26]],
    ["search", "routinesOverview.search", [935, 329, 165, 20]],
    ["list", "routines.list", [24, 311, 1392, 524]],
    ["groupBy", "routines.group.label", [1267, 321, 149, 36]],
  ],
  "surfaces.page": [
    ["title", "recordCard.title.label", [642, 10, 156, 36]],
    ["more", "pages.more", [1348, 10, 36, 36]],
    ["close", "common.close", [1392, 10, 36, 36], true],
    ["viewer", "pages.label", [0, 80, 1440, 804]],
  ],
  "surfaces.browser": [
    ["tab", "screenPanel.tab.browser", [12, 10, 110, 36]],
    ["new", "browser.tab.new", [126, 10, 36, 36]],
    ["places", "screenPanel.tabs", [153, 15, 228, 26]],
    ["marks", "screenMarks.toggle", [388, 10, 36, 36]],
    ["detach", "screenPanel.detach", [432, 10, 36, 36]],
    ["expand", "screenPanel.expand", [476, 10, 36, 36]],
    ["close", "screenPanel.close", [520, 10, 36, 36], true],
    ["back", "browser.nav.back", [12, 62, 36, 36]],
    ["forward", "browser.nav.forward", [52, 62, 36, 36]],
    ["reload", "browser.nav.reload", [92, 62, 36, 36]],
    ["address", "browser.address.label", [132, 65, 255, 30]],
    ["profiles", "browser.profiles.open", [391, 62, 36, 36]],
    ["menu", "browser.menu.label", [431, 62, 36, 36]],
    ["stage", "computer.tab.browser", [0, 105, 479, 755]],
  ],
  "surfaces.computer": [
    ["screen", "computerScreen.computer", [0, 0, 380, 238]],
    ["start", "computerScreen.play", [164, 165, 52, 30]],
    ["open", "computerScreen.open", [146, 101, 88, 36]],
  ],
  "work.room": [
    ["versions", "room.plan.versions", [4, 26, 832, 40]],
    ["plan", "room.plan.title", [4, 74, 832, 96]],
    ["handoff", "room.plan.handoff", [4, 202, 832, 64]],
    ["save", "room.plan.save", [4, 274, 80, 27]],
    ["attachments", "attach.gallery", [47, 613, 150, 76]],
    ["composer", "composer.placeholder.message", [36, 748, 728, 80]],
  ],
  "windows.record": [
    ["title", "recordCard.title.label", [13, 53, 1214, 24]],
    ["close", "common.close", [1197, 11, 32, 32], true],
    ["company", "recordCard.company", [17, 110, 328, 123]],
    ["status", "recordCard.edit.status", [1008, 17, 85, 28]],
    ["priority", "recordCard.edit.priority", [1099, 17, 92, 28]],
    ["owner", "recordWindow.side.owner", [30, 252, 302, 35]],
    ["team", "recordWindow.side.team", [30, 293, 302, 35]],
    ["location", "recordWindow.side.location", [30, 334, 302, 35]],
    ["board", "recordWindow.side.board", [30, 375, 302, 35]],
    ["type", "recordWindow.side.type", [30, 416, 302, 95]],
    ["time", "recordWindow.side.time", [30, 517, 302, 35]],
    ["agreement", "recordWindow.side.agreement", [30, 558, 302, 28]],
    ["open", "recordCard.open", [17, 813, 127, 30]],
    ["ask", "recordCard.ask", [152, 813, 71, 30]],
    ["copy", "recordCard.copy", [231, 814, 28, 28]],
    ["refresh", "recordCard.refresh", [1195, 814, 28, 28]],
    ["split", "recordWindow.split", [358, 94, 6, 710], true],
    ["tab:notes", "recordWindow.tabs.notes", [378, 102, 65, 26]],
    ["tab:plan", "recordWindow.tabs.plan", [445, 102, 85, 26]],
    ["tab:tasks", "recordWindow.tabs.tasks", [533, 102, 64, 26]],
    ["tab:time", "recordWindow.tabs.time", [598, 102, 129, 26]],
    ["tab:configurations", "recordWindow.tabs.configurations", [730, 102, 116, 26]],
    ["tab:attachments", "recordWindow.tabs.attachments", [848, 102, 105, 26]],
    ["tab:data", "recordWindow.tabs.data", [955, 102, 44, 26]],
    ["body", "recordCard.kindFallback", [362, 137, 877, 667]],
  ],
};
