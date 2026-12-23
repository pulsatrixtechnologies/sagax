// @vitest-environment happy-dom
// At 360px with push-to-talk the bar does not fit the header. It sits on
// its own in-flow row, and Hang up stays in that row.
import { act, createElement, type Dispatch, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { endCall, startCall } from "@/lib/call";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { resetCallBarFolded, setCallBarFolded } from "@/lib/voice-mode/call-bar-fold";
import { resetCallBarColumnPx, setCallBarColumnPx } from "@/lib/voice-mode/call-bar-fit";
import { writeCallSettings } from "@/lib/voice-mode/call-settings";
import { publishLiveCall, type CallControls } from "@/lib/voice-mode/live-call-store";
import type { CallState } from "@/lib/voice-mode/call-machine";
import { BotEditorStore, initialState, useStore, type Action, type Bot } from "@/state/store";
import { VoiceCallDock } from "../CallView";
import { BotChatHeader } from "../BotHeaderPill";
import { ChatViewHeader } from "./ChatViewHeader";

const bot = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "Desk", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
} as unknown as Bot;

const callState: CallState = {
  phase: "listening", muted: false, botBusy: false, botAudible: false, ducked: false, duplex: false, backgroundWork: false,
};

function publish(): void {
  startCall(bot.id);
  publishLiveCall({
    botId: bot.id,
    call: {
      analysers: { mic: null, bot: null }, enrolled: false, current: callState,
      setMuted() {}, pushToTalk() {}, interrupt() {}, hold() {}, resume() {}, enroll: async () => false, forgetVoice() {},
    } as unknown as CallControls,
    state: callState,
    realtime: true,
    startedAt: 1_000,
    heard: "",
    caption: "",
    note: null,
    notice: null,
    refusal: null,
    transcript: [],
    metrics: {},
    retry() {},
  });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function render() {
  const state = { ...initialState, connected: true, selectedId: bot.id, bots: [bot] };
  const dispatch = (() => {}) as Dispatch<Action>;
  const pill = createElement(BotChatHeader, {
    name: bot.name,
    label: bot.title ?? "",
    panelOpen: false,
    onToggle: () => {},
    avatar: createElement("span"),
  });
  const store = {
    state,
    dispatch,
    flushBotPatches: async () => null,
    refreshInstances: async () => {},
    refreshModels: async () => {},
  } as unknown as ReturnType<typeof useStore>;
  const tree: ReactNode = createElement(BotEditorStore, {
    value: store,
    children: createElement("div", { "data-chat-column": "" },
      createElement("div", { "data-test-header": "" }, createElement(ChatViewHeader, {
        bot,
        state: { config: null, inspectorOpen: false },
        dispatch,
        botPill: pill,
        chatHeader: pill,
        headerDragProps: {},
        headerNoDragStyle: {},
        controlsShiftStyle: undefined,
        macInset: false,
        browser: false,
        panelOpen: false,
        pillPanelOpen: false,
        onTogglePanel: () => {},
        showInspector: false,
        advanced: false,
        remoteClient: true,
        showThreads: false,
        confidential: false,
        messages: [],
        dataItem: null,
        place: "off",
        liveTools: new Set<string>(),
      })),
      createElement("div", { "data-test-dock": "" }, createElement(VoiceCallDock, { bot, place: "header" })),
    ),
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(tree); });
}

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  publishLiveCall(null);
  endCall(bot.id);
  resetCallBarFolded();
  resetCallBarColumnPx();
  writeCallSettings({ input: "auto" });
  interfaceLayoutChoice.set("sagax");
  vi.restoreAllMocks();
});

describe("occupied header space during a call", () => {
  for (const width of [360, 1000]) {
    it(`reserves space for the open transcript at ${width}px and releases it on close`, async () => {
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-voice-card-motion") ? 240 : 0;
      });
      setCallBarColumnPx(width);
      publish();
      await render();
      const toggle = host!.querySelector<HTMLButtonElement>("[data-voice-transcript-toggle]")!;
      const dock = host!.querySelector<HTMLElement>("[data-voice-call-dock]")!;
      await act(async () => toggle.click());
      expect(parseFloat(dock.style.marginBottom)).toBeGreaterThanOrEqual(240);
      vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
      await act(async () => toggle.click());
      expect(dock.style.marginBottom).toBe("");
    });
  }

  for (const layout of ["sagax", "grok", "claude", "dots"] as const) {
    it(`keeps Mute and Hang up together below crowded ${layout} controls`, async () => {
      interfaceLayoutChoice.set(layout);
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
      const rect = HTMLElement.prototype.getBoundingClientRect;
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-chathead-controls") ? new DOMRect(360, 0, 120, 40) : rect.call(this);
      });
      publish();
      await render();
      expect(host!.querySelectorAll("[data-voice-bar]")).toHaveLength(1);
      for (const id of ["mute", "end"]) {
        expect(host!.querySelector(`[data-voice-call-flow] button[data-voice-${id}]`)).toBeTruthy();
      }
    });
  }
});

describe("a narrow column with push-to-talk", () => {
  it("keeps the bar on its own in-flow row at 360px, with Hang up in that row", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
    writeCallSettings({ input: "push" });
    setCallBarColumnPx(360);
    publish();
    await render();
    const header = host!.querySelector("[data-test-header]")!;
    const dock = host!.querySelector("[data-test-dock]")!;
    const bar = header.querySelector("[data-chat-header-bar]")!;
    expect(bar.getAttribute("data-call-bar-place")).toBe("flow");
    expect(header.querySelector("[data-voice-bar]")).toBeNull();
    expect(header.querySelector("[data-bot-header-pill]")).toBeNull();
    const flow = dock.querySelector("[data-voice-call-flow]")!;
    expect(flow).not.toBeNull();
    expect(flow.className).not.toMatch(/absolute|h-16|-mt-3\.5|pointer-events-none/);
    const end = flow.querySelector("[data-voice-end]")!;
    expect(end).not.toBeNull();
    expect(end.className).toContain("bg-call-hangup");
    expect(end.className).not.toContain("bg-danger");
    expect(host!.querySelectorAll("[data-voice-bar]")).toHaveLength(1);
  });

  it("keeps the bar in the header at 1000px", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    writeCallSettings({ input: "auto" });
    setCallBarColumnPx(1000);
    publish();
    await render();
    const header = host!.querySelector("[data-test-header]")!;
    const dock = host!.querySelector("[data-test-dock]")!;
    expect(header.querySelector("[data-chat-header-bar]")!.getAttribute("data-call-bar-place")).toBe("header");
    expect(header.querySelector("[data-voice-bar]")).not.toBeNull();
    expect(header.querySelector("[data-voice-end]")!.className).toContain("bg-call-hangup");
    expect(dock.querySelector("[data-voice-call-flow]")).toBeNull();
    expect(dock.querySelector("[data-voice-bar]")).toBeNull();
    expect(dock.querySelector("[data-voice-call-dock]")!.className).toContain("h-4");
    expect(host!.querySelectorAll("[data-voice-bar]")).toHaveLength(1);
  });
});

describe("the breadcrumb title during a call", () => {
  it("shows the breadcrumb when nobody is on a call", async () => {
    interfaceLayoutChoice.set("claude");
    await render();
    const header = host!.querySelector("[data-test-header]")!;
    expect(header.querySelector("[data-chat-breadcrumb]")!.textContent).toContain("Nova");
    expect(header.querySelector("[data-voice-bar]")).toBeNull();
    expect(header.querySelector("[data-call-reduced]")).toBeNull();
    expect(header.querySelector("[data-chat-header-bar]")!.hasAttribute("data-call-bar-place")).toBe(false);
  });

  it("puts the bar in the header center and draws no call in the dock", async () => {
    interfaceLayoutChoice.set("claude");
    publish();
    await render();
    const header = host!.querySelector("[data-test-header]")!;
    const dock = host!.querySelector("[data-test-dock]")!;
    expect(header.querySelector("[data-chat-breadcrumb]")).toBeNull();
    expect(header.querySelector("[data-bot-header-pill]")).toBeNull();
    expect(header.querySelector("[data-chat-header-bar]")!.getAttribute("data-call-bar-place")).toBe("header");
    expect(header.querySelector("[data-voice-bar]")).not.toBeNull();
    expect(header.querySelector("[data-voice-end]")).not.toBeNull();
    expect(header.querySelector("[data-call-reduced]")).toBeNull();
    expect(dock.querySelector("[data-voice-bar]")).toBeNull();
    expect(dock.querySelector("[data-voice-call-flow]")).toBeNull();
    expect(dock.querySelector("[data-voice-call-dock]")!.className).toContain("h-4");
    expect(host!.querySelectorAll("[data-voice-bar]")).toHaveLength(1);
  });

  it("brings the breadcrumb back when the call is reduced", async () => {
    interfaceLayoutChoice.set("claude");
    publish();
    setCallBarFolded(true);
    await render();
    const header = host!.querySelector("[data-test-header]")!;
    const dock = host!.querySelector("[data-test-dock]")!;
    expect(header.querySelector("[data-chat-breadcrumb]")!.textContent).toContain("Nova");
    expect(header.querySelector("[data-voice-bar]")).toBeNull();
    expect(header.querySelector("[data-call-reduced]")).not.toBeNull();
    expect(dock.querySelector("[data-voice-bar]")).toBeNull();
    expect(dock.querySelector("[data-voice-call-dock]")).toBeNull();
  });

  it("brings the breadcrumb back when the call ends", async () => {
    interfaceLayoutChoice.set("claude");
    publish();
    endCall(bot.id);
    publishLiveCall(null);
    await render();
    const header = host!.querySelector("[data-test-header]")!;
    expect(header.querySelector("[data-chat-breadcrumb]")!.textContent).toContain("Nova");
    expect(header.querySelector("[data-voice-bar]")).toBeNull();
    expect(header.querySelector("[data-call-reduced]")).toBeNull();
    expect(header.querySelector("[data-chat-header-bar]")!.hasAttribute("data-call-bar-place")).toBe(false);
  });
});
