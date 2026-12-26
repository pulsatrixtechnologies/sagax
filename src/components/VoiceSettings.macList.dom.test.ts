// @vitest-environment happy-dom
// #10557: a long Mac voice name is cut in the list, so its language sits on a
// line of its own.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const name = "Grandma (Chinese (China mainland))";
const picked = vi.hoisted(() => ({ voice: "" }));

vi.mock("@/state/store-selector", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-selector")>(),
  useStoreFields: () => ({ config: { tts: true, personalSettings: true } }),
}));
vi.mock("@/lib/tts", () => ({ speaker: { speak: vi.fn() } }));
vi.mock("@/lib/local-voice", () => ({
  listLocalSystemVoices: () => [{ id: "grandma", label: name, locale: "zh-CN" }],
  // the second test reads it back as the picked voice
  localSystemVoicesAvailable: () => true, remoteSystemVoice: () => picked.voice, remoteVoiceProvider: () => "system",
  setRemoteSystemVoice: vi.fn(), setRemoteVoiceProvider: vi.fn(),
}));
vi.mock("./settings/VoiceProviderSettings", () => ({ VoiceProviderSettings: () => null }));

const { VoiceSettings } = await import("./VoiceSettings");

it("lists the language under the voice's name", async () => {
  vi.stubGlobal("speechSynthesis", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => { root.render(createElement(VoiceSettings, { bot: { id: "bot-1", name: "Ada" } as Bot, onPatch: vi.fn(), workspaceConfigurationLocked: true })); });
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-voice-picker] button")!.click(); });
  const option = [...document.querySelectorAll('[role="option"]')].find((row) => row.textContent?.includes("Grandma"))!;
  expect(option.querySelector("[data-pill-option-hint]")?.textContent).toBe("zh-CN");
  expect(option.firstElementChild!.firstElementChild!.textContent).toBe(name);
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("keeps the picked voice's language whole on the closed control", async () => {
  picked.voice = "grandma";
  vi.stubGlobal("speechSynthesis", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => { root.render(createElement(VoiceSettings, { bot: { id: "bot-1", name: "Ada" } as Bot, onPatch: vi.fn(), workspaceConfigurationLocked: true })); });
  const button = host.querySelector<HTMLButtonElement>("[data-voice-picker] button")!;
  // the name may be cut; the language is a part of its own that never shrinks
  const language = [...button.querySelectorAll("span")].find((span) => span.textContent === "zh-CN")!;
  expect(language.className).toContain("shrink-0");
  expect(button.querySelector(".truncate")!.textContent).toBe(name);
  expect(button.title).toBe(`${name} (zh-CN)`);
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
