import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SendKey } from "@/lib/send-key";
import { SHORTCUT_GROUPS } from "@/lib/keyboard-shortcuts";

// `layout`: the layout the sheet is drawn in (#8697); static markup has no storage to read it from
const fixture = vi.hoisted(() => ({ sendKey: "enter" as SendKey, layout: "sagax" as "sagax" | "claude" | "grok" | "dots" }));
vi.mock("@/lib/interface-layout", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/interface-layout")>();
  return { ...real, useInterfaceLayout: () => real.INTERFACE_LAYOUTS[fixture.layout] };
});
vi.mock("@/lib/send-key", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/send-key")>(),
  useSendKey: () => fixture.sendKey,
}));

import { KeyboardShortcutsModal, shortcutSheetGroups, splitShortcutColumns } from "./KeyboardShortcutsModal";

const render = () => renderToStaticMarkup(createElement(KeyboardShortcutsModal, { open: true, onClose: vi.fn() }));

/** The keycaps drawn on a row. */
function keys(html: string, id: string): string[] {
  const row = html.slice(html.indexOf(`data-shortcut="${id}"`)).split("</li>")[0]!;
  return [...row.matchAll(/<kbd[^>]*>([^<]*)<\/kbd>/g)].map((match) => match[1]!);
}

/** The grey hint beside a row's label. */
function hint(html: string, id: string): string | undefined {
  const row = html.slice(html.indexOf(`data-shortcut="${id}"`)).split("</li>")[0]!;
  return /data-shortcut-hint="">([^<]*)</.exec(row)?.[1];
}

describe("KeyboardShortcutsModal", () => {
  it("is a labeled native dialog with a close button, no search field and no footer (#4097)", () => {
    const html = render();
    expect(html).toContain('<dialog aria-labelledby="shortcuts-dialog-title"');
    expect(html).toContain('aria-label="Close keyboard shortcuts"');
    expect(html).not.toContain('type="search"');
    expect(html).not.toContain(">Done<");
    expect(html).toContain("max-w-[900px]");
  });

  it("lays the groups out in two columns, Essentials first (#4097)", () => {
    const html = render();
    expect(html.match(/data-shortcut-column=""/g)).toHaveLength(2);
    const order = [...html.matchAll(/data-shortcut-group="(\w+)"/g)].map((match) => match[1]);
    expect(order).toEqual(["essentials", "chat", "navigation", "panels", "window", "calls", "management"]);
    // the left column holds at least half of the rows, as the reference splits
    const [left, right] = splitShortcutColumns(shortcutSheetGroups(SHORTCUT_GROUPS, true));
    expect(left.map((group) => group.id)).toEqual(["essentials", "chat"]);
    expect(right.map((group) => group.id)).toEqual(["navigation", "panels", "window", "calls", "management"]);
  });

  it("keeps every shortcut of the registry: new line becomes Send's grey hint", () => {
    const html = render();
    for (const item of SHORTCUT_GROUPS.flatMap((group) => group.items)) {
      // new line is Send's hint; Settings is macOS's ⌘, only
      if (item.id === "new-line" || item.id === "settings") continue;
      expect(html, item.id).toContain(`data-shortcut="${item.id}"`);
    }
    expect(hint(html, "send-message")).toBe("Shift Enter for new line");
    expect(hint(html, "dictate")).toBe("Again to stop");
    // "[ / ]" draws two caps with a grey slash between them
    expect(keys(html, "switch-bot")).toEqual(["Ctrl", "Shift", "[", "]"]);
  });

  // #9858: "Conversations et pages" was cut at 768 wide
  it("lets the back and forward hint wrap instead of cutting it", () => {
    const hintClass = (html: string, id: string) =>
      /class="([^"]*)" data-shortcut-hint=""/.exec(html.slice(html.indexOf(`data-shortcut="${id}"`)).split("</li>")[0]!)![1]!;
    const html = render();
    expect(hintClass(html, "visit-history")).not.toContain("truncate");
    // the other rows stay on one line
    expect(hintClass(html, "dictate")).toContain("md:truncate");
  });

  // #8717: a long label ran under its keys in a narrow window
  it("keeps a label from wrapping only where the sheet has two columns", () => {
    const html = render();
    const row = html.slice(html.indexOf('data-shortcut="find-conversation"')).split("</li>")[0]!;
    expect(row).toContain('<span class="md:shrink-0">');
    expect(row).not.toContain('<span class="shrink-0">');
  });

  // D-20261214-002 (#7927): Tab in the empty message box sends the first
  // follow-up suggestion; the sheet says so with the other chat keys.
  it("lists Tab for the first suggestion in the Chat group", () => {
    const html = render();
    expect(keys(html, "send-suggestion")).toEqual(["Tab"]);
    const chat = shortcutSheetGroups(SHORTCUT_GROUPS, true).find((group) => group.id === "chat")!;
    expect(chat.rows.at(-1)).toMatchObject({ id: "send-suggestion", label: "Send first suggestion", keys: ["Tab"] });
  });

  it("lists Settings in Essentials on macOS only, before Keyboard shortcuts (#4097)", () => {
    const essentials = (isMac: boolean) => shortcutSheetGroups(SHORTCUT_GROUPS, isMac)[0]!;
    const mac = essentials(true);
    expect(mac.rows.map((row) => row.id)).toEqual(["command-palette", "search-everything", "new-bot", "send-message", "jump-bot", "toggle-sidebar", "settings", "shortcuts-cheat-sheet"]);
    expect(mac.rows.find((row) => row.id === "settings")).toMatchObject({ label: "Settings", keys: ["⌘", ","] });
    expect(essentials(false).rows.some((row) => row.id === "settings")).toBe(false);
    expect(render()).not.toContain('data-shortcut="settings"');
  });

  it("has the reference's Window group: zoom and full screen (#4097)", () => {
    const html = render();
    expect(keys(html, "zoom")).toEqual(["Ctrl", "+", "−"]);
    expect(keys(html, "full-screen")).toEqual(["F11"]);
    const window = shortcutSheetGroups(SHORTCUT_GROUPS, true).find((group) => group.id === "window")!;
    expect(window.rows.map((row) => [row.label, row.keys])).toEqual([["Zoom", ["⌘", "+ / −"]], ["Full screen", ["⌃", "⌘", "F"]]]);
  });

  it("lets a hint wrap under its label on a narrow window instead of cutting it", () => {
    const hintTag = /<span class="([^"]*)" data-shortcut-hint="">/.exec(render())![1]!;
    expect(hintTag.split(" ")).not.toContain("truncate");
    expect(hintTag.split(" ")).toContain("md:truncate");
  });

  it.each([
    ["enter", ["Enter"], "Shift Enter for new line"],
    ["shift-enter", ["Shift", "Enter"], "Enter for new line"],
    ["mod-enter", ["Ctrl", "Enter"], "Enter for new line"],
  ] as const)("shows the send key chosen in Settings (%s)", (sendKey, send, newLine) => {
    fixture.sendKey = sendKey;
    const html = render();
    expect(keys(html, "send-message")).toEqual(send);
    expect(hint(html, "send-message")).toBe(newLine);
    fixture.sendKey = "enter";
  });

  it("does not render when closed", () => {
    expect(renderToStaticMarkup(createElement(KeyboardShortcutsModal, { open: false, onClose: vi.fn() }))).toBe("");
  });
  // #8697: the sheet lists the chords of the layout the person wears. In the
  // grok layout: the list that app publishes.
  describe("in the grok layout (#8697)", () => {
    const grok = (isMac: boolean) => {
      fixture.layout = "grok";
      vi.stubGlobal("window", { ogb: { platform: isMac ? "darwin" : "win32" } });
      try {
        return render();
      } finally {
        fixture.layout = "sagax";
        vi.unstubAllGlobals();
      }
    };

    it("shows the published chords on Windows and Linux", () => {
      const html = grok(false);
      expect(keys(html, "switch-bot")).toEqual(["Alt", "↑", "↓", "Alt", "←", "→"]);
      expect(keys(html, "cycle-bots")).toEqual(["Ctrl", "Tab", "Ctrl", "Shift", "Tab"]);
      expect(keys(html, "visit-history")).toEqual(["Ctrl", "[", "]"]);
      expect(hint(html, "visit-history")).toBe("Visited chats");
      expect(keys(html, "conversation-details")).toEqual(["Ctrl", "Alt", "B"]);
      expect(keys(html, "send-message")).toEqual(["Enter", "Ctrl", "Enter"]);
      expect(hint(html, "send-message")).toBe("Shift Enter for new line");
      expect(keys(html, "connect-apps")).toEqual(["Ctrl", "Shift", "M", "W"]);
      expect(keys(html, "settings")).toEqual(["Ctrl", ","]);
      expect(html).not.toContain('data-shortcut="live-call-mute"');
      expect(html).not.toContain('data-shortcut="reorder-section"');
      expect(html).toContain('data-shortcut="live-call-hang-up"');
    });

    it("shows the published chords on macOS, the bot panel's two", () => {
      const html = grok(true);
      expect(keys(html, "switch-bot")).toEqual(["⌥", "↑", "↓", "⌥", "←", "→"]);
      expect(keys(html, "cycle-bots")).toEqual(["⌃", "Tab", "⌃", "⇧", "Tab"]);
      expect(keys(html, "visit-history")).toEqual(["⌘", "[", "]"]);
      expect(keys(html, "conversation-details")).toEqual(["⌘", "⇧", "I", "⌘", "⌥", "B"]);
      expect(keys(html, "send-message")).toEqual(["Return", "⌘", "Return"]);
      expect(keys(html, "connect-apps")).toEqual(["⌘", "⇧", "M", "W"]);
      expect(keys(html, "settings")).toEqual(["⌘", ","]);
    });

    it("draws a second chord after a grey slash, and none on a row that has one chord", () => {
      const html = grok(true);
      const rowOf = (id: string) => html.slice(html.indexOf(`data-shortcut="${id}"`)).split("</li>")[0]!;
      expect(rowOf("conversation-details")).toContain('data-shortcut-or=""');
      expect(rowOf("send-message")).toContain('data-shortcut-or=""');
      expect(rowOf("settings")).not.toContain("data-shortcut-or");
      // Windows and Linux have one chord for the bot panel
      expect(grok(false).slice(grok(false).indexOf('data-shortcut="conversation-details"')).split("</li>")[0]).not.toContain("data-shortcut-or");
    });

    it("names the Claude conversation keys and keeps unrelated keys", () => {
      const own = render();
      // #8717: dots shows its own list now (the block below), so it left this loop
      for (const layout of ["claude"] as const) {
        fixture.layout = layout;
        try {
          const html = render();
          expect(html).toContain("New conversation");
          expect(html).toContain("Go to chat");
          expect(html).toContain("Previous / next chat");
          expect(keys(html, "cycle-conversations")).toEqual(["Ctrl", "Tab", "Ctrl", "Shift", "Tab"]);
          expect(keys(html, "visit-history")).toEqual(keys(own, "visit-history"));
        } finally {
          fixture.layout = "sagax";
        }
      }
      expect(keys(own, "switch-bot")).toEqual(["Ctrl", "Shift", "[", "]"]);
      expect(keys(own, "reorder-section")).toEqual(["Alt", "↑", "↓"]);
      expect(keys(own, "live-call-mute")).toEqual(["Ctrl", "Shift", "M"]);
      expect(keys(own, "send-message")).toEqual(["Enter"]);
      expect(own).not.toContain('data-shortcut="settings"');
      expect(own).not.toContain("data-shortcut-or");
      for (const id of ["cycle-bots", "conversation-details", "connect-apps"]) expect(own, id).not.toContain(`data-shortcut="${id}"`);
      // back and forward through chats and pages (#9858)
      expect(keys(own, "visit-history")).toEqual(["Ctrl", "[", "]"]);
      expect(hint(own, "visit-history")).toBe("Chats and pages");
    });
  });

  // #8717: in the dots layout, the list published for the app that hosts
  // that conversation.
  describe("in the dots layout (#8717)", () => {
    const dots = (isMac: boolean) => {
      fixture.layout = "dots";
      vi.stubGlobal("window", { ogb: { platform: isMac ? "darwin" : "win32" } });
      try {
        return render();
      } finally {
        fixture.layout = "sagax";
        vi.unstubAllGlobals();
      }
    };
    const ADDED = ["find-next", "go-to-line", "restore-prompt", "private-chat", "pin-chat", "rename-chat", "work-review", "archive-chat", "mark-unread"];

    it("shows the published chords on macOS, the voice conversation among them", () => {
      const html = dots(true);
      expect(keys(html, "find-next")).toEqual(["⌘", "G", "⌘", "⇧", "G"]);
      expect(keys(html, "go-to-line")).toEqual(["⌘", "L"]);
      expect(keys(html, "work-review")).toEqual(["⌘", "⌥", "U"]);
      expect(keys(html, "restore-prompt")).toEqual(["↑"]);
      expect(hint(html, "restore-prompt")).toBe("Empty message field");
      expect(keys(html, "private-chat")).toEqual(["⌘", "⇧", "N"]);
      expect(keys(html, "pin-chat")).toEqual(["⌘", "⌥", "P"]);
      expect(keys(html, "rename-chat")).toEqual(["⌘", "⌥", "R"]);
      expect(keys(html, "archive-chat")).toEqual(["⌘", "⇧", "A"]);
      expect(keys(html, "mark-unread")).toEqual(["⌘", "⇧", "U"]);
      expect(keys(html, "start-voice")).toEqual(["⌃", "⇧", "V"]);
      for (const gone of ["search-everything", "quote-selection", "edit-last-message", "new-group"]) expect(html, gone).not.toContain(`data-shortcut="${gone}"`);
    });

    it("shows the Ctrl forms on Windows and Linux, Settings among them, and no voice chord", () => {
      const html = dots(false);
      expect(keys(html, "find-next")).toEqual(["Ctrl", "G", "Ctrl", "Shift", "G"]);
      expect(keys(html, "pin-chat")).toEqual(["Ctrl", "Alt", "P"]);
      expect(keys(html, "rename-chat")).toEqual(["Ctrl", "Alt", "R"]);
      expect(keys(html, "settings")).toEqual(["Ctrl", ","]);
      expect(html).not.toContain('data-shortcut="start-voice"');
      // the call's own chords stay
      expect(keys(html, "live-call-mute")).toEqual(["Ctrl", "Shift", "M"]);
    });

    it("is in no other layout's sheet", () => {
      for (const layout of ["sagax", "claude", "grok"] as const) {
        fixture.layout = layout;
        try {
          const html = render();
          for (const id of [...ADDED, "start-voice"]) expect(html, `${layout} ${id}`).not.toContain(`data-shortcut="${id}"`);
          expect(keys(html, "quote-selection"), layout).toEqual(["Ctrl", "L"]);
          expect(keys(html, "new-group"), layout).toEqual(["Ctrl", "Shift", "N"]);
          expect(keys(html, "search-everything"), layout).toEqual(["Ctrl", "Shift", "F"]);
          expect(keys(html, "edit-last-message"), layout).toEqual(["↑"]);
        } finally {
          fixture.layout = "sagax";
        }
      }
    });
  });
});

describe("searching past chats in the Dots layout (#8717)", () => {
  it("has a row that says it is not assigned, with an Assign button, and no other layout has it", () => {
    fixture.layout = "dots";
    const row = render().split('data-shortcut="search-past-chats"')[1]!.split("</li>")[0]!;
    expect(row).toContain("Search past chats");
    expect(row).toContain("Not assigned");
    expect(row).toContain(">Assign</button>");
    for (const layout of ["sagax", "claude", "grok"] as const) {
      fixture.layout = layout;
      expect(render(), layout).not.toContain('data-shortcut="search-past-chats"');
    }
    fixture.layout = "sagax";
  });
});
