// @vitest-environment happy-dom
import { act, createElement } from "react";
import { LiveCallChip } from "./LiveCallPill";
import { useCallConversation } from "./voice-mode/useCallConversation";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { VoiceNoteBubble } from "./VoiceNoteBubble";
import { VoiceModeBar, type VoiceModeBarProps } from "./voice-mode/VoiceModeBar";
import { OPEN_PALETTE_EVENT } from "@/lib/command-palette-open";
import { buildPaletteSections } from "@/lib/palette-commands";
import { landOnSearchHit } from "@/lib/focus-message";
import { startCall, endCall, setVoiceCallId, clearVoiceCallId, voiceCallId } from "@/lib/call";
import { publishLiveCall, liveCallNow, type LiveCallData } from "@/lib/voice-mode/live-call-store";
import { composeMessage, splitTranscriptAttachments } from "@/lib/composer-attachments";
import type { Bot } from "@/state/store";

vi.mock("@/state/store-selector", async (original) => ({
  ...await original<typeof import("@/state/store-selector")>(), useStoreDispatch: () => vi.fn(),
  useStoreSelector: (select: (fixture: { bots: Bot[] }) => unknown) => select({ bots }),
}));
vi.mock("@/lib/voice-mode/api", async (original) => ({
  ...await original<typeof import("@/lib/voice-mode/api")>(), useVoiceModeStatus: () => null,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const words = [{ text: "echo", start: 0, end: 0.5 }, { text: "echo", start: 1, end: 1.5 }];
const note = { kind: "file" as const, path: "clip.wav", name: "voice-note-123.wav", id: "clip", size: 42 };
const bots = ["a", "b", "c"].map(id => ({ id, name: id, threadId: "t" + id, color: "green", messages: [] } as unknown as Bot));
const hits = ["b", "c", "gone"].map(id => ({ botId: id, threadId: "t" + id, messageId: id, name: id, role: "user", kind: "text", at: 1, snippet: "echo", matchStart: 0, matchLength: 4, onActivePath: true }));

it("preserves real word times and plain message text across a recorded note round trip", () => {
  const timed = { ...note, words };
  const parsed = splitTranscriptAttachments(composeMessage("echo echo", [timed]));
  expect(parsed.display).toBe("echo echo");
  expect(parsed.files[0]).toMatchObject({ words });
});
it("keeps an untimed transcript readable", () => {
  expect(splitTranscriptAttachments(composeMessage("hello", [note]))).toMatchObject({ display: "hello", files: [{ name: note.name }] });
});

it("follows repeated words on pause, backward seek, speed change and finish", () => {
  const div = document.createElement("div");
  const root = createRoot(div);
  act(() => root.render(createElement(VoiceNoteBubble, { attachment: { kind: "audio", path: note.path, mime: "audio/wav", durationMs: 2000 }, src: "blob:note", words })));
  const audio = div.querySelector("audio")!;
  const fire = (type: string, time: number) => act(() => {
    Object.defineProperty(audio, "currentTime", { configurable: true, value: time });
    audio.dispatchEvent(new Event(type));
  });
  const current = () => Array.from(div.querySelectorAll("[data-voice-note-words] button")).findIndex(el => el.hasAttribute("aria-current"));
  try {
    expect(current()).toBe(-1);
    fire("play", 0.1);
    fire("timeupdate", 1.2);
    expect(current()).toBe(1);
    fire("pause", 1.2);
    expect(current()).toBe(1);
    fire("seeked", 0.2);
    expect(current()).toBe(0);
    fire("play", 0.2);
    act(() => div.querySelector<HTMLButtonElement>("[data-voice-note-speed]")!.click());
    expect(audio.playbackRate).toBe(1.5);
    fire("ratechange", 1.1);
    expect(current()).toBe(1);
    fire("ended", 1.2);
    expect(current()).toBe(-1);
  } finally { act(() => root.unmount()); }
});

it("opens normal search from the muted transcript and lands on two hits without replacing the call", async () => {
  const div = document.createElement("div");
  const root = createRoot(div);
  const open = vi.fn();
  window.addEventListener(OPEN_PALETTE_EVENT, open);
  const state = { muted: true, phase: "listening" };
  const call = { current: state, analysers: { mic: null, bot: null }, setMuted: vi.fn(), interrupt: vi.fn() };
  const props = { bot: bots[0], state, call, transcript: [], heard: "", defaultPanel: "transcript", galleryVoices: [], onEnd: vi.fn() } as unknown as VoiceModeBarProps;
  startCall("a");
  setVoiceCallId("a", "same");
  publishLiveCall({ botId: "a", threadId: "ta", state, call, startedAt: Date.now() } as unknown as LiveCallData);
  try {
    act(() => root.render(createElement(VoiceModeBar, props)));
    act(() => div.querySelector<HTMLButtonElement>('[aria-label="Search messages"]')?.click());
    expect(open).toHaveBeenCalledOnce();
    const sections = buildPaletteSections({ bots, groups: [], messageHits: hits, query: "echo", recents: [], isMac: false, desktop: false, advanced: false, canCreateBots: false });
    const messages = sections.find(s => s.group === "messages")!.items;
    expect(messages.map(m => m.label)).toEqual(["b", "c"]);
    const dispatch = vi.fn();
    for (const item of messages) {
      if (item.action.kind !== "message") throw new Error("Expected a message hit");
      await landOnSearchHit(item.action.hit, { bots, groups: [] }, dispatch, true);
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "focusMessage", threadId: item.action.hit.threadId }));
      const onOpen = vi.fn();
      act(() => root.render(createElement(LiveCallChip, { currentBotId: item.label, onOpen })));
      act(() => div.querySelector<HTMLButtonElement>("[data-live-chip]")!.click());
      expect(onOpen).toHaveBeenCalledWith("a", "ta");
      expect(voiceCallId("a")).toBe("same");
      expect(liveCallNow()?.call).toBe(call);
      expect(liveCallNow()?.state.muted).toBe(true);
    }
    expect(voiceCallId("a", "other")).toBeNull();
    expect(voiceCallId("a", "ta")).toBe("same");
    expect(call.interrupt).not.toHaveBeenCalled();
    expect(call.setMuted).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    publishLiveCall(null);
    clearVoiceCallId("a", "same");
    endCall("a");
    window.removeEventListener(OPEN_PALETTE_EVENT, open);
  }
});

it("keeps clip offsets across transcription requests", async () => {
  const { transcribeRecording } = await import("@/lib/voice-note-transcription");
  const { transcriptionChunkSamples } = await import("@/lib/voice-note");
  const { TARGET_RATE } = await import("@/lib/voice-mode/audio");
  const size = transcriptionChunkSamples();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ text: "echo", words: [{ word: "echo", start: 0, end: 0.25 }] })));
  try {
    expect(await transcribeRecording(new Int16Array(size + TARGET_RATE), "a")).toMatchObject({
      text: "echo echo", words: [{ text: "echo", start: 0, end: 0.25 }, { text: "echo", start: size / TARGET_RATE, end: size / TARGET_RATE + 0.25 }],
    });
  } finally { vi.unstubAllGlobals(); }
});

it("keeps the original engine thread when reading another task of the same bot", () => {
  const div = document.createElement("div");
  const root = createRoot(div);
  function Engine({ selected }: { selected: Bot }) {
    const origin = useCallConversation(selected);
    return createElement("span", null, origin.threadId);
  }
  const home = bots[0]!;
  try {
    for (const selected of [home, { ...home, threadId: "other" }, home]) {
      act(() => root.render(createElement(Engine, { selected })));
      expect(div.textContent).toBe(home.threadId);
    }
  } finally {
    act(() => root.unmount());
  }
});

it("marks the exact range in the existing message and clears it on finish", () => {
  const div = document.createElement("div");
  div.setAttribute("data-mid", "demo");
  div.innerHTML = '<span data-citation-source="demo">echo echo</span><div></div>';
  const root = createRoot(div.lastElementChild!);
  const marks = new Map<string, { range: Range }>();
  vi.stubGlobal("Highlight", class { constructor(public range: Range) {} });
  vi.stubGlobal("CSS", { highlights: marks });
  const parsed = splitTranscriptAttachments(composeMessage("echo echo", [{ ...note, words }]));
  try {
    act(() => root.render(createElement(VoiceNoteBubble, {
      attachment: { kind: "audio", path: note.path, mime: "audio/wav" },
      src: "blob:note", words: parsed.files[0]!.words,
    })));
    const audio = div.querySelector("audio")!;
    Object.defineProperty(audio, "currentTime", { value: 1.2 });
    act(() => { audio.dispatchEvent(new Event("seeked")); });
    expect(marks.get("voice-note-word")?.range.startOffset).toBe(5);
    expect(div.querySelector("[data-voice-note-words]")).toBeNull();
    act(() => { audio.dispatchEvent(new Event("ended")); });
    expect(marks.size).toBe(0);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("does not move a timestamp onto a later untimed clip saying the same thing", async () => {
  const { transcribeRecording } = await import("@/lib/voice-note-transcription");
  const { transcriptionChunkSamples } = await import("@/lib/voice-note");
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ text: "echo", words: [words[0]] }))
    .mockResolvedValueOnce(Response.json({ text: "echo" })));
  try {
    const heard = await transcribeRecording(new Int16Array(transcriptionChunkSamples() + 16000), "a");
    const parsed = splitTranscriptAttachments(composeMessage(heard.text, [{ ...note, words: heard.words }]));
    expect(parsed.files[0]?.words).toEqual([{ ...words[0], back: 9 }]);
  } finally {
    vi.unstubAllGlobals();
  }
});
