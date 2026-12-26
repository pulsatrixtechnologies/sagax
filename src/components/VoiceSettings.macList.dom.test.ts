// @vitest-environment happy-dom
// #10557: a long Mac voice name is cut in the list, so its language sits on a
// line of its own.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const name = "Grandma (Chinese (China mainland))";

vi.mock("@/state/store-selector", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-selector")>(),
  useStoreFields: () => ({ config: { tts: true, personalSettings: true } }),
}));
vi.mock("@/lib/tts", () => ({ speaker: { speak: vi.fn() } }));
vi.mock("@/lib/local-voice", () => ({
  listLocalSystemVoices: () => [{ id: "grandma", label: name, locale: "zh-CN" }],
  localSystemVoicesAvailable: () => true, remoteSystemVoice: () => "", remoteVoiceProvider: () => "system",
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
