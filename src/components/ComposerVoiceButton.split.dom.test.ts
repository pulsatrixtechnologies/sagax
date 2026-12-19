// @vitest-environment happy-dom
// Interface presets, lot V (M-20261217-036): a layout whose composer reads
// `voice: "split"` (src/lib/interface-layout.ts: the claude, grok and duet layouts)
// draws dictation and the voice conversation as two buttons, side by side,
// the way those apps do. Every other layout keeps the one button whose face
// is the mode used last (D-20261126-006), unchanged.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { setComposerVoiceMode, setDictationLanguage } from "@/lib/composer-voice";
import { interfaceLayoutChoice, INTERFACE_LAYOUTS, type InterfaceLayoutId } from "@/lib/interface-layout";
import { ComposerVoiceButton } from "./ComposerVoiceButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const dictate = vi.fn();
const call = vi.fn();
const mount = (props: Record<string, unknown> = {}) => act(() => root.render(createElement(ComposerVoiceButton, {
  dictation: createElement("button", { type: "button", "data-composer-mic": "xai", onClick: dictate }),
  conversation: createElement("button", { type: "button", "data-composer-voice": "", onClick: call }),
  engine: "xai",
  ...props,
} as never)));
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const click = (node: Element | null) => act(() => { (node as HTMLElement).click(); });

beforeEach(() => {
  setLocale("en");
  localStorage.clear();
  setComposerVoiceMode("dictation");
  setDictationLanguage("auto");
  dictate.mockReset();
  call.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
});

const splitLayouts = (Object.keys(INTERFACE_LAYOUTS) as InterfaceLayoutId[]).filter((id) => INTERFACE_LAYOUTS[id].composer.voice === "split");

describe("the voice as two buttons (composer.voice: split)", () => {
  it("is the layout's own choice: claude, grok and duet", () => {
    // Dots left this list with lot D5b (#8353): it calls from its top bar, its box keeps the mic (DotsThread.dom.test.ts)
    // Claude joined it with #8701: its reference starts the spoken conversation from the waves at the
    // box's end, where the one button started the mode used last (dictation by default)
    expect(splitLayouts).toEqual(["claude", "grok", "duet"]);
  });

  it("draws dictation, then the voice conversation, each starting its own", () => {
    for (const id of splitLayouts) {
      interfaceLayoutChoice.set(id);
      mount();
      const button = $("[data-composer-voice-button]")!;
      expect(button.dataset.voiceSplit, id).toBe("");
      const mic = button.querySelector("[data-composer-mic]");
      const voice = button.querySelector("[data-composer-voice]");
      expect(mic).not.toBeNull();
      expect(voice).not.toBeNull();
      expect(mic!.compareDocumentPosition(voice!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      act(() => root.unmount());
      root = createRoot(host);
    }
    interfaceLayoutChoice.set("grok");
    mount();
    click($("[data-composer-mic]"));
    click($("[data-composer-voice]"));
    expect(dictate).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledOnce();
  });

  it("keeps the dictation's arrow for the microphone and its language, with no mode to choose", () => {
    interfaceLayoutChoice.set("grok");
    mount();
    click($("[data-composer-voice-menu-toggle]"));
    const menu = $("[data-composer-voice-menu]")!;
    expect(menu.querySelector("[data-voice-mode-row]")).toBeNull();
    expect(menu.querySelector("[data-voice-microphone]")).not.toBeNull();
    expect(menu.querySelector("[data-voice-language]")).not.toBeNull();
  });

  it("is one dictation button where no conversation can start (a group)", () => {
    interfaceLayoutChoice.set("grok");
    mount({ conversation: null });
    const button = $("[data-composer-voice-button]")!;
    expect(button.dataset.voiceSplit).toBeUndefined();
    expect(button.dataset.mode).toBe("dictation");
  });
});

describe("without split, the face kept stays the rule (D-20261126-006)", () => {
  // #8701: Claude left this list (its reference starts the spoken conversation from the waves at
  // the box's end); the default Sagax layout keeps the one button, proved here unchanged
  it("Sagax draws the one button, its face the mode used last", () => {
    for (const id of ["sagax"] as const) {
      interfaceLayoutChoice.set(id);
      setComposerVoiceMode("conversation");
      mount();
      const button = $("[data-composer-voice-button]")!;
      expect(button.dataset.voiceSplit, id).toBeUndefined();
      expect(button.dataset.mode).toBe("conversation");
      expect(button.querySelector("[data-composer-mic]")).toBeNull();
      expect(button.querySelector("[data-composer-voice]")).not.toBeNull();
      act(() => root.unmount());
      root = createRoot(host);
    }
  });
});
