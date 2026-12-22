// @vitest-environment happy-dom
// Interface presets, lot V (M-20261217-036): a layout whose composer reads
// `voice: "split"` (src/lib/interface-layout.ts: the claude and grok layouts)
// draws dictation and the voice conversation as two buttons, side by side,
// the way those apps do. Every other layout keeps the one button whose face
// is the mode used last (D-20261126-006), unchanged.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { setComposerVoiceMode, setDictationLanguage } from "@/lib/composer-voice";
import { replaceComposerDraft } from "@/lib/drafts";
import { messageBar, interfaceLayoutChoice, INTERFACE_LAYOUTS, type InterfaceLayoutId } from "@/lib/interface-layout";
import { selectLayoutForViewport } from "@/testing/layout-viewport";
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
/** The phone-only layout wears its look only under the drawer width
 * (SIDEBAR_DRAWER_BELOW): the duet case runs on a phone-sized window, a
 * desktop window wears the default layout (#8729). */
const stubPhone = () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: 390 >= Number(/(\d+)px/.exec(query)?.[1] ?? 0),
    media: query, addEventListener() {}, removeEventListener() {},
  }));
};

beforeEach(() => {
  setLocale("en");
  localStorage.clear();
  messageBar.set("expanded");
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
  vi.unstubAllGlobals();
});

const splitLayouts = (Object.keys(INTERFACE_LAYOUTS) as InterfaceLayoutId[]).filter((id) => INTERFACE_LAYOUTS[id].composer.voice === "split");

describe("the voice as two buttons (composer.voice: split)", () => {
  it("is the layout's own choice: claude and grok", () => {
    // Dots left this list with lot D5b (#8353): it calls from its top bar, its box keeps the mic (DotsThread.dom.test.ts)
    // Claude joined it with #8701: its reference starts the spoken conversation from the waves at the
    // box's end, where the one button started the mode used last (dictation by default)
    expect(splitLayouts).toEqual(["claude", "grok"]);
  });

  it("draws dictation, then the voice conversation, each starting its own", () => {
    stubPhone();
    for (const id of splitLayouts) {
      selectLayoutForViewport(id);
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
    selectLayoutForViewport("grok");
    mount();
    click($("[data-composer-mic]"));
    click($("[data-composer-voice]"));
    expect(dictate).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledOnce();
  });

  it("records on tap when the browser can capture audio", () => {
    selectLayoutForViewport("duet");
    vi.stubGlobal("AudioContext", class {});
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn() } });
    const record = vi.fn();
    mount({ record });
    click($("[data-record-message]"));
    expect(record).toHaveBeenCalledOnce();
    expect(dictate).not.toHaveBeenCalled();
  });

  it("keeps the call without a dictation menu on a message layout", () => {
    selectLayoutForViewport("duet");
    mount();
    expect($("[data-composer-mic]")).toBeNull();
    expect($("[data-composer-voice-menu-toggle]")).toBeNull();
    click($("[data-composer-voice]"));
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

// #8694: the reference app of the grok layout shows its live voice control
// only while the box is empty; dictation is its own control and still works
// with text in the box. The other layouts keep both with a draft.
describe("the voice conversation's button and a draft (composer.voiceWithDraft)", () => {
  const DRAFT = "voice-draft-test";
  const type = (text: string) => act(() => { replaceComposerDraft(DRAFT, text); });
  afterEach(() => type(""));

  it("grok: both in an empty box; with text, dictation stays and the voice conversation is gone", () => {
    interfaceLayoutChoice.set("grok");
    mount({ draftId: DRAFT });
    expect($("[data-composer-mic]")).not.toBeNull();
    expect($("[data-composer-voice]")).not.toBeNull();
    type("hello");
    expect($("[data-composer-voice]"), "no live voice control beside a draft").toBeNull();
    expect($("[data-composer-mic]")).not.toBeNull();
    expect($("[data-composer-voice-menu-toggle]")).not.toBeNull();
    expect($("[data-composer-voice-button]")!.dataset.voiceSplit, "still the split look: the mic and its arrow").toBe("");
    click($("[data-composer-mic]"));
    expect(dictate, "dictation still adds to the draft").toHaveBeenCalledOnce();
    expect(call).not.toHaveBeenCalled();
    type("");
    expect($("[data-composer-voice]"), "back once the box is empty").not.toBeNull();
  });

  it("grok: spaces alone are an empty box", () => {
    interfaceLayoutChoice.set("grok");
    mount({ draftId: DRAFT });
    type("   ");
    expect($("[data-composer-voice]")).not.toBeNull();
  });

  it("duet restores the call when the draft clears", () => {
    selectLayoutForViewport("duet");
    mount({ draftId: DRAFT });
    type("hello");
    expect($("[data-composer-voice]")).toBeNull();
    type("");
    expect($("[data-composer-voice]")).not.toBeNull();
  });

  it("the other layouts and the default one keep what they drew with a draft", () => {
    for (const id of (Object.keys(INTERFACE_LAYOUTS) as InterfaceLayoutId[]).filter((entry) => entry !== "grok" && entry !== "duet")) {
      selectLayoutForViewport(id);
      setComposerVoiceMode("conversation");
      mount({ draftId: DRAFT });
      const before = $("[data-composer-voice-button]")!.outerHTML;
      type("hello");
      expect($("[data-composer-voice-button]")!.outerHTML, id).toBe(before);
      // claude keeps the two buttons; sagax its one button on the conversation; dots its mic (the call is in its top bar)
      expect(Boolean($("[data-composer-voice]")), id).toBe(id !== "dots");
      type("");
      act(() => root.unmount());
      root = createRoot(host);
    }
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
