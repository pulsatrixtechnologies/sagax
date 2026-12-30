// @vitest-environment happy-dom
// The collapsed call line opens the transcript from its title.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";
import { setLocale } from "@/lib/i18n";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: original.initialState, dispatch: vi.fn() }) };
});

const { VoiceCallCard } = await import("./VoiceCallCard");

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  setLocale("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const at = 1_700_000_000_000;
const messages = [
  { id: "u1", role: "user", kind: "text", text: "hello there", at, voiceCall: { callId: "call-1" } },
  { id: "b1", role: "bot", kind: "text", text: "hi back", at: at + 34_000 },
] as Message[];

describe("collapsed voice call line", () => {
  it("keeps the thumbs next to the duration and the title opens the transcript", async () => {
    await act(async () => root.render(createElement(VoiceCallCard, {
      threadId: "t1", botName: "Nimbus", callId: "call-1", messages,
    })));
    const line = container.querySelector("[data-voice-call]")!;
    expect(line.getAttribute("data-voice-open")).toBe("false");
    expect(line.className).toContain("justify-center");
    expect(line.textContent).toContain("Voice chat · 00:34");
    const title = container.querySelector<HTMLButtonElement>("button[aria-expanded='false']")!;
    expect(title.className).not.toContain("flex-1");
    const up = container.querySelector("button[aria-label='Thumbs up']")!;
    expect(title.compareDocumentPosition(up) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => { title.click(); });
    expect(container.querySelector("[data-voice-open]")!.getAttribute("data-voice-open")).toBe("true");
    expect(container.querySelector('[data-voice-open="true"]')!.className).toContain("w-full rounded-3xl bg-composer");
    expect(container.textContent).toContain("hello there");
    expect(container.textContent).toContain("Voice chat · 00:34");
  });
});

describe("a call line with a pasted link", () => {
  it("shows the link's words and copies its address, like the chat bubble's Copy", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const link = "[docs](https://example.com/guide)";
    await act(async () => root.render(createElement(VoiceCallCard, {
      threadId: "t1", botName: "Nimbus", callId: "call-1", forceOpen: true,
      messages: [
        { id: "u1", role: "user", kind: "text", text: "see", at, voiceCall: { callId: "call-1" } },
        { id: "u2", role: "user", kind: "text", text: `see the ${link}`, at: at + 1_000, voiceCall: { callId: "call-1", continues: true } },
        { id: "b1", role: "bot", kind: "text", text: "hi back", at: at + 2_000 },
      ] as Message[],
    })));
    expect(container.querySelector("[data-mid='u2'] .chat-text")!.textContent).toBe("see the docs");
    expect(container.textContent).not.toContain("](");
    await act(async () => { container.querySelector<HTMLButtonElement>("button[role='menuitem']")!.click(); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(`You: see the ${link}\nNimbus: hi back`);
    writeText.mockRestore();
  });
});
