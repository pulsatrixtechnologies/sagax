// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VOICE_MODE_STORAGE_KEY } from "../../../shared/voice-mode";
import { loadLocale, setLocale } from "@/lib/i18n";
import { readVoiceModeSettings, voiceSettingsForBot } from "@/lib/voice-mode/settings";

vi.mock("@/state/store", () => ({
  useStoreOptional: () => ({ state: { config: { tts: { provider: "xai" } } } }),
}));

// Keep the component's hooks, requests and preference writes real; native
// selects stand in for the shared popover control.
vi.mock("../SettingsPrimitives", () => {
  const row = ({ children, rowId, description }: { children?: ReactNode; rowId?: string; description?: ReactNode }) => createElement("div", { "data-row-id": rowId }, description, children);
  return {
    CompactRow: row, DescribedRow: row, SettingsGroup: row, GROUP_CARD: "", PILL: "", useSettingsSurface: () => "bordered",
    Switch: ({ checked, onClick }: { checked: boolean; onClick(): void }) =>
      createElement("button", { type: "button", role: "switch", "aria-checked": String(checked), onClick }),
    PillSelect: ({ value, options, onChange, disabled }: { value: string; options: Array<{ value: string; label: string }>; onChange(value: string): void; disabled?: boolean }) =>
      createElement("select", { value, disabled, onChange: (event: { target: { value: string } }) => onChange(event.target.value) },
        options.map((option) => createElement("option", { key: option.value, value: option.value }, option.label))),
  };
});

import { VoiceProviderSettings } from "./VoiceProviderSettings";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  setLocale("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const select = (row: string) => container.querySelector(`[data-row-id="${row}"] select`) as HTMLSelectElement;
const choose = (row: string, value: string) => act(() => {
  const field = select(row);
  field.value = value;
  field.dispatchEvent(new Event("change", { bubbles: true }));
});

it.each([false, true])("switches OpenAI to Auto's resolved xAI voice without waiting for preference sync (bot=%s)", async (forBot) => {
  const preference = { voice: "ara", speed: 1, language: "auto", ...(!forBot ? { tts: "openai" } : {}), voices: { openai: "cedar" },
    ...(forBot ? { bots: { "b-1": { tts: "openai", voices: { openai: "cedar" } } } } : {}) };
  localStorage.setItem(VOICE_MODE_STORAGE_KEY, JSON.stringify(preference));
  let finishAuto: (() => void) | undefined;
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://fixture.test");
    if (url.pathname.endsWith("/status")) {
      const choice = url.searchParams.get("tts") ?? "openai"; // the server's saved preference is still OpenAI
      const response = () => Response.json({ provider: "xai", available: true, tts: choice === "auto" ? "xai" : choice, stt: "xai",
        providers: { tts: ["xai", "openai"], stt: ["xai"] } });
      if (choice === "auto") return new Promise<Response>((resolve) => { finishAuto = () => resolve(response()); });
      return response();
    }
    if (url.pathname.endsWith("/voices")) return Response.json({ voices: url.searchParams.get("provider") === "xai"
      ? [{ id: "ara", label: "Ara" }, { id: "eve", label: "Eve" }] : [{ id: "cedar", label: "Cedar" }] });
    throw new Error(`Unexpected fixture route ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetch);
  act(() => root.render(createElement(VoiceProviderSettings, forBot ? { bot: { id: "b-1", name: "Example", voice: "sal" } } : {})));
  await flush();
  expect(container.querySelector("[data-voice-provider-voice]")?.getAttribute("data-voice-provider-voice")).toBe("openai");
  expect(select("voiceProviders.voice").value).toBe("cedar");
  choose("voiceProviders.tts", forBot ? "inherit" : "auto");
  await flush();
  expect(select("voiceProviders.voice").disabled).toBe(true);
  expect(finishAuto).toBeDefined();
  await act(async () => finishAuto!());
  await flush();
  expect(container.querySelector("[data-voice-provider-voice]")?.getAttribute("data-voice-provider-voice")).toBe("xai");
  expect(select("voiceProviders.voice").value).toBe(forBot ? "sal" : "ara");
  // #2080 (L1): Auto names the provider it picked
  expect(container.querySelector('[data-row-id="voiceProviders.tts"] [data-voice-effective]')?.textContent).toBe("Auto · xAI");
  expect(container.querySelector('[data-row-id="voiceProviders.stt"] [data-voice-effective]')?.textContent).toBe("Auto · xAI");
  choose("voiceProviders.voice", "eve");
  const saved = JSON.parse(localStorage.getItem(VOICE_MODE_STORAGE_KEY)!);
  expect(voiceSettingsForBot(readVoiceModeSettings(), forBot ? "b-1" : undefined).tts).toBe("auto");
  if (forBot) expect(saved.bots["b-1"]).toEqual({ voices: { xai: "eve", openai: "cedar" } });
  else expect(saved).toMatchObject({ voice: "eve", voices: { openai: "cedar" } });
});

it.each([false, true])("can select each catalog use and keep a disconnected choice (bot=%s)", async (forBot) => {
  let online = true;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "https://example.test");
    if (url.pathname.endsWith("/status")) return Response.json({
      provider: "xai", available: false, providers: { tts: online ? ["computer"] : [], stt: ["server:studio"], labels: { "server:studio": "Studio" } },
    });
    return Response.json({ voices: [{ id: "reader:fr", label: "Reader" }] });
  }));
  const props = forBot ? { bot: { id: "b-1", name: "Demo" } } : {};
  act(() => root.render(createElement(VoiceProviderSettings, props)));
  await flush();
  expect(select("voiceProviders.voice").disabled).toBe(true);
  expect(select("voiceProviders.tts").textContent).toContain("This computer");
  expect(select("voiceProviders.stt").textContent).toContain("Studio");
  choose("voiceProviders.tts", "computer");
  await flush();
  choose("voiceProviders.voice", "reader:fr");
  online = false;
  choose("voiceProviders.stt", "server:studio");
  await flush();
  expect(select("voiceProviders.tts").selectedOptions[0]?.textContent).toContain("Unavailable");
  const saved = readVoiceModeSettings();
  expect(voiceSettingsForBot(saved, props.bot?.id)).toMatchObject({ tts: "computer", stt: "server:studio", voices: { computer: "reader:fr" } });
  if (forBot) expect(saved.tts).toBeUndefined();
});

it.each([
  { locale: "en", defaultLabel: "Default", namedDefault: "Ada (default)" },
  { locale: "fr-CA", defaultLabel: "Par défaut", namedDefault: "Ada (par défaut)" },
])("labels the server default in $locale and keeps a no-voice choice", async ({ locale, defaultLabel, namedDefault }) => {
  await loadLocale(locale);
  const provider = "server:nimbus";
  localStorage.setItem(VOICE_MODE_STORAGE_KEY, JSON.stringify({ tts: provider, voices: { [provider]: "nimbus-text" } }));
  let voices = [{ id: "ada", label: "Ada", isDefault: true }];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "https://example.test");
    if (url.pathname.endsWith("/status")) return Response.json({
      provider: "xai", available: true,
      providers: { tts: ["computer", provider], stt: [], labels: { [provider]: "Nimbus" } },
    });
    return Response.json({ voices });
  }));

  const bot = { id: "b-1", name: "Ada" };
  act(() => root.render(createElement(VoiceProviderSettings, { bot })));
  await flush();
  expect(select("voiceProviders.tts").textContent).toContain("Nimbus");
  expect(select("voiceProviders.voice").textContent).toContain(namedDefault);
  expect(select("voiceProviders.voice").textContent).not.toContain("nimbus-text");

  voices = [{ id: "", label: "Default", isDefault: false }];
  act(() => root.render(createElement(VoiceProviderSettings, { bot: { ...bot, id: "b-2" } })));
  await flush();
  expect([...select("voiceProviders.voice").options].map(({ value, text }) => [value, text])).toEqual([["", defaultLabel]]);
  choose("voiceProviders.voice", "");
  expect(voiceSettingsForBot(readVoiceModeSettings(), "b-2").voices[provider]).toBe("");
});

it("toggles dictation without filler words in the synced voice preference, on the person's card only (#10569)", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://fixture.test");
    if (url.pathname.endsWith("/status")) return Response.json({ provider: "xai", available: true, tts: "xai", stt: "xai", providers: { tts: ["xai"], stt: ["xai"] } });
    if (url.pathname.endsWith("/voices")) return Response.json({ voices: [{ id: "ara", label: "Ara" }] });
    throw new Error(`Unexpected fixture route ${url.pathname}`);
  }));
  act(() => root.render(createElement(VoiceProviderSettings, {})));
  await flush();
  const row = () => container.querySelector('[data-row-id="dictationFillers"] [role="switch"]') as HTMLButtonElement | null;
  expect(row()?.getAttribute("aria-checked")).toBe("true"); // removing them is the default
  act(() => row()!.click());
  await flush();
  expect(JSON.parse(localStorage.getItem(VOICE_MODE_STORAGE_KEY)!).removeFillers).toBe(false);
  expect(row()?.getAttribute("aria-checked")).toBe("false");
  act(() => row()!.click());
  await flush();
  // back to the default: removing the fillers is the default, so the key leaves
  expect(JSON.parse(localStorage.getItem(VOICE_MODE_STORAGE_KEY)!).removeFillers).toBeUndefined();
  expect(row()?.getAttribute("aria-checked")).toBe("true");

  act(() => root.render(createElement(VoiceProviderSettings, { bot: { id: "b-1", name: "Example" } })));
  await flush();
  expect(container.querySelector('[data-row-id="dictationFillers"]')).toBeNull();
});

it("draws the filler row with the provider rows, never before them, and hides it when nothing hears (#10569)", async () => {
  let answer!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://fixture.test");
    if (url.pathname.endsWith("/status")) return new Promise<Response>((resolve) => { answer = resolve; });
    return Response.json({ voices: [{ id: "ara", label: "Ara" }] });
  }));
  const row = () => container.querySelector('[data-row-id="dictationFillers"]');
  act(() => root.render(createElement(VoiceProviderSettings, {})));
  await flush();
  expect(container.querySelector('[data-row-id="voiceProviders.backup"]')).not.toBeNull();
  expect(row()).toBeNull();
  answer(Response.json({ provider: "xai", available: true, tts: "xai", stt: "xai", providers: { tts: ["xai"], stt: ["xai"] } }));
  await flush();
  expect(select("voiceProviders.stt")).not.toBeNull();
  expect(row()).not.toBeNull();

  act(() => root.unmount());
  root = createRoot(container);
  act(() => root.render(createElement(VoiceProviderSettings, {})));
  await flush();
  answer(Response.json({ provider: "xai", available: false, providers: { tts: [], stt: [] } }));
  await flush();
  expect(row()).toBeNull();
});

it("changes only the bot without its own voice after the Settings default changes", async () => {
  localStorage.setItem(VOICE_MODE_STORAGE_KEY, JSON.stringify({ voice: "eve", speed: 1, language: "auto" }));
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://fixture.test");
    if (url.pathname.endsWith("/status")) return Response.json({
      provider: "xai", available: true, tts: "xai", stt: "xai", providers: { tts: ["xai"], stt: ["xai"] },
    });
    if (url.pathname.endsWith("/voices")) return Response.json({ voices: [
      { id: "eve", label: "Eve" }, { id: "ara", label: "Ara" }, { id: "sal", label: "Sal" },
    ] });
    throw new Error(`Unexpected fixture route ${url.pathname}`);
  }));
  const own = { id: "b-own", name: "Keeper", voice: "sal" };
  const plain = { id: "b-plain", name: "Follower" };
  const open = async (bot?: typeof plain | typeof own) => {
    act(() => root.render(createElement(VoiceProviderSettings, { key: bot?.id ?? "settings", bot })));
    await flush();
    return select("voiceProviders.voice").value;
  };

  expect(await open(plain)).toBe("eve");
  expect(await open(own)).toBe("sal");
  expect(await open()).toBe("eve");
  choose("voiceProviders.voice", "ara");
  expect(readVoiceModeSettings().voice).toBe("ara");

  expect(await open(own)).toBe("sal");
  expect(await open(plain)).toBe("ara");
  expect(readVoiceModeSettings().bots).toBeUndefined();

  await open(own);
  choose("voiceProviders.voice", "eve");
  expect(await open(plain)).toBe("ara");
  expect(await open(own)).toBe("eve");
});
