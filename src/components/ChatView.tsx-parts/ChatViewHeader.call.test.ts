// During a call the name pill leaves and the call bar takes its place.
// Reduced, or once the call ends, the name comes back [M-20261211-006].
import { createElement, type Dispatch } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("window", {
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    ogb: { speechStop: async () => {} },
  });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

import { endCall, startCall } from "@/lib/call";
import { resetCallBarFolded, setCallBarFolded } from "@/lib/voice-mode/call-bar-fold";
import { publishLiveCall, type CallControls } from "@/lib/voice-mode/live-call-store";
import type { CallState } from "@/lib/voice-mode/call-machine";
import { BotEditorStore, initialState, useStore, type Action, type Bot, type ConfigStatus } from "@/state/store";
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

function markup(config: ConfigStatus | null = null): string {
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
  return renderToStaticMarkup(createElement(BotEditorStore, {
    value: store,
    children: createElement(ChatViewHeader, {
      bot,
      state: { config, inspectorOpen: false },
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
    }),
  }));
}

afterEach(() => {
  publishLiveCall(null);
  endCall(bot.id);
  resetCallBarFolded();
});

describe("the conversation header during a call", () => {
  it("shows the name pill when nobody is on a call", () => {
    const html = markup();
    expect(html).toContain("data-bot-header-pill");
    expect(html).toContain("Nova");
    expect(html).not.toContain("data-voice-bar");
    expect(html).not.toContain("data-call-reduced");
  });

  it("shows the call bar instead of the name pill while the call is up", () => {
    publish();
    const html = markup();
    expect(html).toContain("data-voice-bar");
    expect(html).toContain('aria-label="Call with Nova, reduce"');
    expect(html).toContain('data-call-bar-place="header"');
    expect(html).not.toContain("data-bot-header-pill");
    expect(html).not.toContain("data-call-reduced");
  });

  it("brings the name pill back when the call is reduced, and again when it ends", () => {
    publish();
    setCallBarFolded(true);
    const reduced = markup();
    expect(reduced).toContain("data-bot-header-pill");
    expect(reduced).toContain("data-call-reduced");
    expect(reduced).not.toContain("data-voice-bar");

    setCallBarFolded(false);
    endCall(bot.id);
    publishLiveCall(null);
    const ended = markup();
    expect(ended).toContain("data-bot-header-pill");
    expect(ended).not.toContain("data-voice-bar");
    expect(ended).not.toContain("data-call-reduced");
  });

  // M-20261211-006: during a call the call bar is all the header shows.
  // The share pill waits until the call ends (#7296).
  it("hides the share pill during the call, and shows it once the call ends", () => {
    const config: ConfigStatus = {
      box: { configured: true },
      vps: { configured: false, sshAlias: "" },
      rooms: { turnTimeoutMinutes: 30 },
      localVm: { mode: "shared", maxInstances: 2 },
      viewer: { operator: true, principalId: "local-owner", email: "owner@example.test", name: "Owner Example", role: "admin", canCreateBots: true },
    };
    publish();
    const during = markup(config);
    expect(during).toContain("data-voice-bar");
    expect(during).not.toContain("data-chat-share-pill");

    endCall(bot.id);
    publishLiveCall(null);
    const after = markup(config);
    expect(after).toContain("data-chat-share-pill");
    expect(after).not.toContain("data-voice-bar");
  });
});
