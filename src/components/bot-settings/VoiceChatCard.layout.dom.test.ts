// @vitest-environment happy-dom
// #4194: in the bot panel's Voice chat card a row's label is never cut before
// its control. The label keeps its whole word (it never shrinks) and the pill
// select gives way instead: every box from the row down to the pill's text may
// shrink (min-width 0, no shrink-0) and the text ends with an ellipsis. One row
// component draws Voice and Language. Speed belongs inside Voice (M-20261212-004).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot } from "@/state/store";
import { VoiceChatCard } from "./VoiceChatCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  vi.unstubAllGlobals();
});

function render() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const bot = { id: "osprey", name: "Osprey", voiceSpeed: 1, voiceLanguage: "auto" } as unknown as Bot;
  const draw = (current: Bot) => root!.render(createElement(VoiceChatCard, {
    bot: current, onPatch: (patch) => draw({ ...current, ...patch }),
  }));
  act(() => draw(bot));
  return host;
}

const classes = (element: Element) => new Set((element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));

describe("Voice chat card rows (#4194)", () => {
  it("keeps the shared row layout for Voice and Language without duplicating Speed", () => {
    const rows = [...render().querySelectorAll("[data-voice-chat-row]")];
    expect(rows.map((row) => row.querySelector("[data-voice-chat]")?.getAttribute("data-voice-chat"))).toEqual(["voice", "language"]);
  });

  it("never lets a row's label shrink or truncate", () => {
    for (const row of render().querySelectorAll("[data-voice-chat-row]")) {
      const label = row.querySelector("[data-voice-chat-label]")!;
      expect(label, "label").toBeTruthy();
      const set = classes(label);
      expect(set.has("shrink-0"), `label of ${row.getAttribute("aria-label")} keeps its width`).toBe(true);
      expect(set.has("whitespace-nowrap")).toBe(true);
      expect(set.has("truncate")).toBe(false);
      expect(set.has("min-w-0")).toBe(false);
    }
  });

  it("lets the select give way: every box from the row to the pill's text may shrink, the text ends with an ellipsis", () => {
    for (const row of render().querySelectorAll("[data-voice-chat-row]")) {
      const trigger = row.querySelector("[data-pill-select]")!;
      const text = trigger.querySelector("span")!;
      expect(classes(text).has("truncate")).toBe(true);
      // the chain of flex items between the row and the pill's text
      for (let node: Element | null = text; node && node !== row; node = node.parentElement) {
        const set = classes(node);
        expect(set.has("min-w-0"), `${node.tagName.toLowerCase()} [${[...set].join(" ")}] in ${row.getAttribute("aria-label")} can shrink`).toBe(true);
        expect(set.has("shrink-0"), `${node.tagName.toLowerCase()} [${[...set].join(" ")}] does not refuse to shrink`).toBe(false);
      }
    }
  });
});

// The picker used to handle clicks on isolated dots only. Exercise the track
// through the real popover, including re-renders while the pointer is down.
it.each([
  { provider: "xai", stops: [0.75, 1, 1.25, 1.5, 1.75, 2] },
  { provider: "elevenlabs", stops: [0.7, 1, 1.2] },
])("snaps clicks, drags and keys to $provider speeds inside Voice", async ({ provider, stops }) => {
  vi.stubGlobal("fetch", async (url: string) => Response.json(url.includes("/status")
    ? { available: true, tts: provider, providers: { tts: [provider], stt: [] } }
    : { voices: [{ id: "luma", label: "Luma" }] }));
  const card = render();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  act(() => card.querySelector<HTMLButtonElement>('[data-voice-chat="voice"] button')!.click());
  const slider = document.querySelector<HTMLElement>('[data-voice-choice-panel] [role="slider"]')!;
  expect(slider.querySelectorAll("[data-voice-speed-stop]")).toHaveLength(stops.length);
  slider.getBoundingClientRect = () => new DOMRect(0, 0, 224, 28);
  const pointer = (type: string, clientX: number) => act(() => {
    slider.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, isPrimary: true, pointerId: 1, button: 0 }));
  });
  const check = (speed: number) => {
    expect(slider.isConnected).toBe(true);
    expect(slider.getAttribute("aria-valuenow")).toBe(String(speed));
  };
  const min = stops[0]!;
  const max = stops[stops.length - 1]!;
  for (const stop of stops) {
    const x = 12 + 200 * (stop - min) / (max - min);
    pointer("pointerdown", x);
    pointer("pointerup", x);
    check(stop);
  }
  pointer("pointerdown", 14);
  check(min);
  pointer("pointermove", 12 + 200 * (1 - min) / (max - min));
  check(1);
  pointer("pointermove", 300);
  check(max);
  pointer("pointerup", 300);
  const key = (key: string) => act(() => {
    slider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
  key("Home");
  check(min);
  key("ArrowRight");
  check(1);
  key("End");
  check(max);
});

it("previews a listed voice without selecting it or moving the default", async () => {
  const preview = vi.fn();
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url.includes("/status")) return Response.json({ available: true, tts: "elevenlabs", providers: { tts: ["elevenlabs"], stt: [] } });
    if (url.includes("/voices")) return Response.json({ voices: [{ id: "luma", label: "Luma" }] });
    preview(options.body);
    return new Promise<Response>(() => {});
  });
  const card = render();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  act(() => card.querySelector<HTMLButtonElement>('[data-voice-chat="voice"] button')!.click());
  const choices = document.querySelectorAll("[data-voice-card]");
  expect(choices[0]?.getAttribute("data-voice-card")).toBe("");
  const other = document.querySelector('[data-voice-card="luma"]')!;
  await act(async () => other.querySelector<HTMLButtonElement>("button")!.click());
  expect(preview).toHaveBeenCalledWith(expect.stringContaining("luma"));
  expect(other.querySelector("[aria-pressed]")?.getAttribute("aria-pressed")).toBe("false");
});
