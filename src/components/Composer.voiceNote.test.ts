// @vitest-environment happy-dom
// A voice note from the composer (+ > Record a voice note, 2026-10-16): the
// pill replaces the mic and the CTA while recording; Send hands the clip as an
// audio attachment and its words as the text, through the ordinary send.
import * as layouts from "@/lib/interface-layout";
import { extractTurnImages } from "../../server/turns/turn-images";
import * as recorder from "./useVoiceNoteRecorder";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import type { ModelPicker } from "./ModelPicker";

// Exercise the provider-facing text conversion without a server data directory.
vi.mock("../../server/attachments/attachments", () => ({
  ATTACHMENTS_DIR: "/files", VIDEO_MAX_BYTES: 1024, MESSAGE_IMAGE_MAX_COUNT: 32, IMAGE_AGGREGATE_MAX_BYTES: 1024,
}));
vi.mock("../../server/encryption/content-at-rest", () => ({}));

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  instances: [] as unknown[],
  dictation: false,
  hear: false,
  speech: vi.fn(async () => ({ text: "Read the report" })),
}));
vi.mock("@/lib/voice-mode/api", async (original) => ({
  ...await original<typeof import("@/lib/voice-mode/api")>(),
  useVoiceModeCheck: () => ({ state: "ready", status: { available: fixture.hear } }),
  transcribeVoiceClip: fixture.speech,
}));
vi.mock("@/lib/composer-attachments", async (original) => ({
  ...await original<typeof import("@/lib/composer-attachments")>(),
  fileAttachmentFromFile: async (file: File) => ({
    kind: "file", id: "note", path: "/files/note.wav", name: "note.wav", size: file.size,
  }),
}));
vi.mock("@/lib/audio-input", async (original) => ({
  ...await original<typeof import("@/lib/audio-input")>(),
  openPreferredMicrophone: async () => ({ getTracks: () => [] }),
}));
vi.mock("@/lib/voice-mode/capture-worklet", () => ({
  attachVoiceCapture: async (_context: unknown, _source: unknown, receive: (frame: Float32Array) => void) => {
    receive(new Float32Array(16000).fill(0.2));
    return { disconnect: vi.fn() };
  },
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api: vi.fn(async () => ({})), useStore: () => ({
    state: { ...original.initialState, instances: fixture.instances },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: fixture.dictation }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span") }));
vi.mock("./settings/ProviderKeys", async (importOriginal) => ({
  ...await importOriginal<typeof import("./settings/ProviderKeys")>(),
  openProviderKeyDialog: vi.fn(),
}));

const { Composer } = await import("./Composer");
const { setLocale } = await import("@/lib/i18n");
const { forgetVoiceModeStatus } = await import("@/lib/voice-mode/api");

const bot = (color: string): Bot => ({
  id: "bot", threadId: "selected", name: "Hollis", title: "", description: "", color: color as Bot["color"],
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "selected", title: "Selected", createdAt: 1, busy: false, activity: "idle",
    modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" }],
});

let host: HTMLDivElement;
let root: Root;
const render = (element: ReactElement) => flushSync(() => root.render(element));
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const click = (element: Element | null) => flushSync(() => (element as HTMLElement).click());

beforeEach(() => {
  setLocale("en");
  fixture.dispatch.mockClear();
  fixture.instances = [];
  fixture.dictation = false;
  fixture.hear = false;
  fixture.speech.mockClear();
  forgetVoiceModeStatus();
  // voice mode answers "not available" for this bot
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ provider: "xai", available: false, refusal: { cause: "no_credentials" } }), { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  delete window.ogb;
  vi.unstubAllGlobals();
});

describe("composer voice note", () => {
  it("is no longer offered in the + menu", () => {
    render(createElement(Composer, { bot: bot("teal") }));
    click($("[data-composer-plus]"));
    expect($('[data-composer-plus-item="voiceNote"]')).toBeNull();
    expect($("[data-voice-note-chip]")).toBeNull();
  });

  it("asks for a transcript only when this bot has speech to text", () => {
    const hook = vi.spyOn(recorder, "useVoiceNoteRecorder");
    render(createElement(Composer, { bot: bot("teal") }));
    expect(hook).toHaveBeenCalledWith(expect.objectContaining({ botId: "bot", transcribe: false }));
  });

  it("sends the reviewed words and WAV to the selected bot only after confirmation", async () => {
    // no layout wears the review here: it came with the phone layout that left the web
    vi.spyOn(layouts, "useInterfaceLayout").mockReturnValue({ ...layouts.INTERFACE_LAYOUTS.sagax, composer: { ...layouts.INTERFACE_LAYOUTS.sagax.composer, voice: "message" } });
    fixture.hear = true;
    vi.stubGlobal("AudioContext", class {
      sampleRate = 16000;
      createMediaStreamSource() { return { disconnect: vi.fn() }; }
      async close() {}
    });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn() } });
    render(createElement(Composer, { bot: bot("teal") }));
    const review = async () => {
      click($("[data-record-message]"));
      await vi.waitFor(() => expect($("[data-voice-note-send]")).toBeTruthy());
      click($("[data-voice-note-send]"));
      expect(document.activeElement).toBe($("[data-audio-preview] button:nth-of-type(2)"));
      expect(fixture.speech).not.toHaveBeenCalled();
    };
    await review();
    flushSync(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect($("[data-audio-preview]")).toBeNull();
    expect(document.activeElement).toBe($("[data-record-message]"));
    await review();
    click($("[data-audio-preview] button"));
    expect(document.activeElement).toBe($("[data-record-message]"));
    await review();
    click($("[data-audio-preview] button:last-child"));
    const sent = () => fixture.dispatch.mock.calls.map(([action]) => action).filter(action => action.type === "send");
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(fixture.speech).toHaveBeenCalledOnce();
    expect(fixture.speech).toHaveBeenCalledWith("bot", expect.any(Blob), "auto", "selected");
    expect(sent()[0]).toMatchObject({ botId: "bot", threadId: "selected" });
    const turn = extractTurnImages(sent()[0].text);
    expect(turn.text).toBe('Read the report\n\n<attached-file path="/files/note.wav" name="note.wav" />');
  });
});
