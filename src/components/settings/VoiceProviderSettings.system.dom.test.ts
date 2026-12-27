// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VOICE_MODE_STORAGE_KEY } from "../../../shared/voice-mode";
import { VoiceProviderSettings } from "./VoiceProviderSettings";

const name = "Reader (Chinese (China mainland))";
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  localStorage.setItem(VOICE_MODE_STORAGE_KEY, JSON.stringify({ tts: "system", voices: { system: name } }));
  vi.stubGlobal("fetch", vi.fn(async (url) => String(url).includes("/status")
    ? Response.json({ available: true, tts: "system", providers: { tts: ["system"], stt: [] } })
    : Response.json({ voices: [{ id: name, label: name, locale: "zh_CN", description: "zh_CN sample" }] })));
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(VoiceProviderSettings, { bot: { id: "demo", name: "Ada" } })));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("keeps the system language outside the truncated name and above the sample", async () => {
  const button = host.querySelector<HTMLButtonElement>("[data-voice-provider-voice] button")!;
  expect(button.textContent).toContain(name);
  expect(button.querySelector(".truncate")?.textContent).toBe(name);
  expect(button.querySelector("span.shrink-0")?.textContent).toBe("zh_CN");
  await act(async () => button.click());
  expect(document.querySelector("[data-pill-option-hint]")?.textContent).toContain("zh_CN");
});

it("keeps the voice test action on one line beside a shrinking picker", () => {
  const button = host.querySelector("[data-voice-provider-test]")!;
  expect(button.classList.contains("whitespace-nowrap")).toBe(true);
  expect(button.classList.contains("shrink-0")).toBe(true);
});
