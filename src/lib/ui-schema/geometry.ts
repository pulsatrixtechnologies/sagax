// CSS pixels, English gallery at 1440 x 900. Coordinates are relative to
// each area, including its padding. Repeated rows use the measured row
// and gap even when the sample has no data for a conditional section.
export type Box = readonly [x: number, y: number, width: number, height: number];

export const boxes = {
  routineNotice: { count: [0, 4, 51, 16], destination: [59, 0, 158, 24] },
  waitingActions: { done: [0, 0, 112, 28] },
  tableTools: {
    filter: [372, 6, 173, 28], csv: [549, 7, 45, 26], markdown: [598, 7, 77, 26], fullscreen: [679, 12, 19, 15],
  },
  codeTools: {
    wrap: [608, 8, 56, 24], copy: [668, 39, 32, 32], more: [668, 8, 26, 24],
  },
  widgetTools: {
    source: [3, 3, 24, 24], restart: [29, 3, 24, 24], fullscreen: [55, 3, 24, 24],
  },
  messageActions: { react: [0, 0, 24, 24], reply: [26, 0, 24, 24], speak: [52, 0, 24, 24], more: [78, 0, 24, 24] },
  messageExtras: { time: [0, 28, 34, 16], caption: [0, 0, 536, 21], finalCapture: [0, 0, 208, 54] },
  videoTools: {
    play: [0, 0, 34, 34], back: [36, 0, 34, 34], forward: [72, 0, 34, 34], time: [108, 8, 72, 18],
    sound: [182, 0, 120, 34], pip: [304, 0, 34, 34], popout: [340, 0, 34, 34], more: [404, 0, 34, 34],
    expand: [440, 0, 34, 34], fullscreen: [476, 0, 34, 34], transcript: [300, 0, 210, 36],
  },
  diagramTools: { expand: [0, 0, 70, 20], source: [74, 0, 98, 20], save: [176, 0, 88, 20], copy: [268, 0, 50, 20] },
  composerBar: {
    plus: [9, 9, 28, 28], research: [45, 7, 115, 32], model: [346, 9, 127, 28],
    context: [480, 9, 28, 28], usage: [516, 9, 28, 28], voice: [627, 9, 48, 28],
  },
  conversationHeader: {
    historyArrows: [20, 10, 76, 36],
    title: [335, 12, 50, 34], botPanel: [491, 11, 36, 36],
    exportMenu: [535, 11, 36, 36], liveCall: [579, 18, 59, 24], tasks: [646, 15, 53, 28],
  },
  sidebar: {
    collapse: [143, 13, 36, 36], search: [187, 13, 36, 36], new: [231, 13, 36, 36],
    "dots-work": [13, 148, 254, 170], "dots-roster": [13, 318, 254, 36],
    pinnedTiles: [13, 61, 254, 35], accountUsage: [191, 846, 78, 36], placesInbox: [12, 852, 32, 32],
    threadOwner: [190, 291, 64, 16],
    projects: [13, 107, 254, 94], library: [13, 207, 254, 38],
    "builtin:general": [13, 107, 254, 38], "builtin:integrated": [13, 157, 254, 38],
    "builtin:bots": [13, 207, 254, 38], "builtin:channels": [13, 257, 254, 38],
    "builtin:bot-chats": [13, 307, 254, 38], "builtin:people": [13, 357, 254, 38],
  },
  botPage: {
    "tab:general": [17, 51, 62, 26], "tab:outcomes": [81, 51, 77, 26],
    "tab:knowledge": [160, 51, 82, 26], "tab:stats": [244, 51, 70, 26],
    "card:settings": [17, 93, 686, 38], "card:notifications": [17, 143, 686, 38],
    "card:channels": [17, 192, 686, 38], "card:accounts": [17, 242, 686, 38],
    "card:more": [17, 291, 686, 38], "panel:activity": [13, 401, 69, 28],
    "memory:pressure": [0, 0, 512, 18], "memory:meters": [0, 26, 512, 44],
    "panel:library": [86, 401, 65, 28], "panel:coding": [154, 401, 52, 28],
  },
  botPanelButtons: {
    dotsAvatar: [175, 64, 167, 36], dotsCall: [0, 143, 167, 36], dotsChannels: [175, 143, 167, 36],
    gear: [0, 0, 36, 36], share: [44, 0, 36, 36], close: [88, 0, 36, 36],
  },
  botPanelSections: {
    dotsProfile: [0, 0, 341, 100], dotsContact: [0, 116, 341, 64],
    dotsLibrary: [0, 317, 341, 33], dotsDelete: [0, 366, 65, 20],
    routines: [16, 0, 275, 136], suggestions: [16, 156, 275, 62],
    computer: [16, 238, 275, 90], voiceChat: [16, 348, 275, 153],
    taskList: [16, 521, 275, 62], coding: [16, 603, 275, 62],
    remoteSessions: [16, 685, 275, 174], permissions: [16, 879, 275, 62],
    provenance: [16, 961, 275, 62],
  },
  appearanceChoices: {
    skinMode: [0, 0, 638, 119], chatAccent: [0, 119, 638, 119], botAccent: [0, 237, 638, 44],
  },
  accountEmail: { email: [88, 57, 124, 20], copy: [216, 55, 24, 24] },
  appConnections: {
    add: [0, 0, 180, 44],
    mine: [180, 0, 180, 44],
    icloud: [0, 50, 600, 114],
    telegram: [0, 190, 600, 114],
    calendarInfo: [17, 22, 566, 40],
    email: [17, 76, 566, 70],
    password: [17, 160, 566, 70],
    help: [17, 244, 140, 32],
    connect: [480, 244, 100, 32],
    groupInfo: [17, 22, 566, 40],
    search: [17, 76, 566, 44],
    choose: [17, 134, 566, 176],
    link: [17, 324, 115, 32],
    refresh: [17, 90, 95, 32],
    calendarActive: [17, 90, 566, 40],
    manage: [17, 144, 130, 32],
    disconnect: [455, 144, 128, 32],
    groupActive: [17, 90, 566, 40],
    change: [17, 144, 154, 32],
    unlink: [460, 144, 123, 32],
  },
  usageBreakdown: { segments: [303, 14, 299, 24], figures: [14, 86, 588, 58] },
  reviewChoices: {
    reviewMode: [0, 0, 640, 279], exceptions: [0, 291, 640, 278],
  },
  places: {
    new: [8, 60, 263, 36], search: [8, 98, 263, 36], "team-map": [8, 136, 263, 36],
    pages: [8, 174, 263, 36], routines: [8, 212, 263, 36], capabilities: [8, 250, 263, 36],
  },
} as const satisfies Record<string, Record<string, Box>>;
