// @vitest-environment happy-dom
// #10557: the Mac's own voices in the bot's voice dialog. A long name is cut,
// never its language, and Test the voice keeps its line.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { VOICE_MODE_STORAGE_KEY } from "../../../shared/voice-mode";
import { setLocale } from "@/lib/i18n";
import { VoiceProviderSettings } from "./VoiceProviderSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const name = "Grandma (Chinese (China mainland))";

it("says a Mac voice's language apart from its name", async () => {
  setLocale("en");
  localStorage.setItem(VOICE_MODE_STORAGE_KEY, JSON.stringify({ voice: name, speed: 1, language: "auto", tts: "system", voices: { system: name } }));
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => Response.json(String(input).includes("/status")
    ? { provider: "system", available: true, tts: "system", providers: { tts: ["system"], stt: [] } }
    : { voices: [{ id: name, label: name, locale: "zh_CN", description: "zh_CN \u2014 Hello! My name is Grandma." }] })));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => { root.render(createElement(VoiceProviderSettings)); });
  for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const button = host.querySelector<HTMLButtonElement>("[data-voice-provider-voice] button")!;
  expect(button.querySelector(".truncate")?.textContent).toBe(name);
  expect([...button.querySelectorAll("span")].find((span) => span.textContent === "zh-CN")?.className).toContain("shrink-0");
  const test = host.querySelector("[data-voice-provider-test]")!.className.split(" ");
  expect(test).toEqual(expect.arrayContaining(["shrink-0", "whitespace-nowrap"]));
  await act(async () => { button.click(); });
  const option = [...document.querySelectorAll('[role="option"]')].find((row) => row.textContent?.includes("Grandma"))!;
  expect(option.querySelector("[data-pill-option-hint]")?.textContent).toBe("zh-CN");
  expect(option.firstElementChild!.firstElementChild!.textContent).toBe(name);
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
