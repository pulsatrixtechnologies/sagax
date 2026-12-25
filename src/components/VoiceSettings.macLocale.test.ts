// #10557: the paired Mac's own voices say their language in the bot's picker.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

const options = vi.hoisted(() => ({ seen: [] as Array<{ value: string; label: string }> }));
vi.mock("./SettingsPrimitives", async (importOriginal) => {
  const real = await importOriginal<typeof import("./SettingsPrimitives")>();
  return { ...real, PillSelect: (props: { options: Array<{ value: string; label: string }> }) => { options.seen = props.options; return null; } };
});
vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  return { ...actual, useStore: () => ({ state: { ...actual.initialState, config: { tts: true } }, dispatch: vi.fn() }) };
});
vi.mock("@/lib/tts", () => ({ speaker: { speak: vi.fn() } }));
vi.mock("@/lib/local-voice", () => ({
  listLocalSystemVoices: () => [], localSystemVoicesAvailable: () => true, remoteSystemVoice: () => "",
  remoteVoiceProvider: () => "system", setRemoteSystemVoice: vi.fn(), setRemoteVoiceProvider: vi.fn(),
}));

const { macVoiceLabel } = await import("./VoiceSettings");

describe("the paired Mac's voice names", () => {
  it("adds the language when the Mac says it", () => {
    expect(macVoiceLabel({ label: "Samantha", locale: "en-US" })).toBe("Samantha (en-US)");
    expect(macVoiceLabel({ label: "Alex" })).toBe("Alex");
  });
});
