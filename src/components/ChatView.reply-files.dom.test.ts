// @vitest-environment happy-dom
// One reply's files stay one gallery card when a progress sentence sits
// between them. Drawn through the real chat list. The speaker is this chat's
// bot: another bot's lines leave the list as an exchange chip.
import { createElement, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectLayoutForViewport } from "@/testing/layout-viewport";
import { dayLabel } from "@/lib/transcript-derivations";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import type { MyEngine } from "@/lib/perspicax-org";
import type { Bot, InstanceInfo, Message } from "@/state/store";
import type { ApprovalModeSelector } from "./ApprovalModeSelector";
import type { ModelPicker } from "./ModelPicker";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  engines: null as MyEngine[] | null,
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, config: { viewer: { principalId: "pr_ada", role: "member" }, features: { showToolCalls: false } },
      instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test" } as InstanceInfo] },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  useMyEngines: () => fixture.engines,
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/thread-preferences")>(),
  useShowThreads: () => true, useThreadsMode: () => "header" as "one" | "header" | "sidebar",
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./SidebarPopoverMenu", async (importOriginal) => ({
  ...await importOriginal<typeof import("./SidebarPopoverMenu")>(),
  SidebarPopoverMenu: (props: { renderTrigger: (state: { open: boolean }) => unknown }) => props.renderTrigger({ open: false }),
}));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => null }));
vi.mock("./CitationUI", async (importOriginal) => ({
  ...await importOriginal<typeof import("./CitationUI")>(),
  CitationSelectionToolbar: () => createElement("span"),
}));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span") }));
vi.mock("./ApprovalModeSelector", () => ({ ApprovalModeSelector: (_props: ComponentProps<typeof ApprovalModeSelector>) => createElement("span") }));

const { ChatView } = await import("./ChatView");

const bot: Bot = {
  id: "bot", threadId: "selected", name: "Server", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "profile-default" },
  tasks: [{ threadId: "selected", title: "Selected", createdAt: 1, busy: false, activity: "idle",
    modelSelection: { instanceId: "test", model: "thread-model" }, approvalMode: "ask" }],
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  followUpSuggestions.set("on");
  fixture.dispatch.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  selectLayoutForViewport("sagax");
  vi.unstubAllGlobals();
});

describe("files of one reply", () => {
  it("keeps the date beside an older Duet reply even with no thread title", () => {
    selectLayoutForViewport("duet");
    const at = Date.now() - 5 * 86400000;
    flushSync(() => root.render(createElement(ChatView, { bot: {
      ...bot, title: "", tasks: bot.tasks!.map(task => ({ ...task, title: "" })),
      messages: [{ id: "old", role: "bot", kind: "text", at, text: "**Report**" }],
    } })));
    expect(host.querySelector("[data-message-time]")?.getAttribute("data-time")).toContain(dayLabel(at));
  });

  it("draws the progress sentence, then both files in the same card", () => {
    const speaker = { botId: bot.id, name: bot.name, color: bot.color };
    const file = (id: string, name: string, at: number): Message => ({
      id, role: "bot", kind: "text", at, text: "", turnId: "turn-files", from: speaker,
      attachments: [{ kind: "file", path: `/files/${name}`, name, mime: "application/pdf" }],
    });
    const progress: Message = {
      id: "progress", role: "bot", kind: "text", at: 2_000, turnId: "turn-files", from: speaker,
      text: "Saving the map and the notes.",
    };
    flushSync(() => root.render(createElement(ChatView, { bot: {
      ...bot,
      messages: [
        { id: "ask-files", role: "user", kind: "text", at: 1, text: "Send the map and the notes." },
        file("file-a", "map.pdf", 1_000),
        progress,
        file("file-b", "notes.pdf", 3_000),
      ],
    } })));
    const sections = [...host.querySelectorAll("section[aria-label]")].filter((section) =>
      section.textContent?.includes("map.pdf") || section.textContent?.includes("notes.pdf"));
    expect(sections).toHaveLength(1);
    expect(sections[0]?.getAttribute("aria-label")).toBe("2 attachments");
    expect(sections[0]?.textContent).toContain("map.pdf");
    expect(sections[0]?.textContent).toContain("notes.pdf");
    expect(host.textContent).toContain("Saving the map and the notes.");
    expect(sections[0]?.textContent).not.toContain("Saving the map and the notes.");
  });
});
