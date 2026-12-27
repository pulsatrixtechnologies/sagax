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
