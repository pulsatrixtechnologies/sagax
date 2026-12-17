// @vitest-environment happy-dom
// A click on a bot message must never start read-aloud: the voice belongs to
// the explicit speaker button, and selecting text to copy stays silent. While
// a message is already being read, a click still seeks to the clicked word.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { speaker } from "@/lib/tts";
import { ReadAloudPlayback } from "@/lib/tts/read-aloud-playback";
import { readWords } from "@/lib/tts/read-aloud-timing";
import { ReadAloudText } from "./ReadAloudText";
import { SpeakText, type SpeakProps } from "./SpeakButton";

const controls: SpeakProps = {
  text: "Alpha beta gamma delta epsilon",
  messageId: "m-read",
  botId: "bot-nova",
  localVoice: true,
  tts: undefined,
};

class FakeReader extends ReadAloudPlayback {
  readonly words = readWords("Alpha beta gamma");
  readonly seekWord = vi.fn();
  start() {}
  seekTime() {}
  toggle() {}
  changeSpeed() {}
  protected dispose() {}
}

function words(...texts: string[]): ReactNode {
  return texts.map((text) => createElement("span", { key: text, "data-read-aloud-word": "" }, text));
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLocale("en");
  vi.spyOn(speaker, "speak").mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("read-aloud text clicks", () => {
  it("a plain click on a word never starts the voice", async () => {
    await act(async () => root.render(createElement(SpeakText, { controls, children: words("Alpha", "beta") })));
    const word = host.querySelector<HTMLElement>("[data-read-aloud-word]")!;
    await act(async () => { word.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(speaker.speak).not.toHaveBeenCalled();
  });

  it("selecting text stays silent, the click of a selection never starts the voice", async () => {
    vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "Alpha" } as unknown as Selection);
    await act(async () => root.render(createElement(SpeakText, { controls, children: words("Alpha", "beta") })));
    const word = host.querySelector<HTMLElement>("[data-read-aloud-word]")!;
    await act(async () => { word.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(speaker.speak).not.toHaveBeenCalled();
  });

  it("while a message reads, clicking a word seeks to it", async () => {
    const reader = new FakeReader();
    await act(async () => root.render(createElement(ReadAloudText, { enabled: true, reader, children: words("Alpha", "beta") })));
    const word = host.querySelectorAll<HTMLElement>("[data-read-aloud-word]")[1]!;
    await act(async () => { word.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(reader.seekWord).toHaveBeenCalledWith(expect.any(Number));
  });
});