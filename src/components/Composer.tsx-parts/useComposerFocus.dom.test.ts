// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_WINDOW_FOCUS_EVENT } from "@/lib/composer-focus";
import { useComposerFocus } from "./useComposerFocus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Draft({ id, focusOnOpen = true }: { id: string; focusOnOpen?: boolean }) {
  const { inputRef } = useComposerFocus({ draftId: id, focusOnOpen });
  return createElement("label", { "data-tour": "composer" }, "Message",
    createElement("textarea", { ref: inputRef, defaultValue: "A demo draft" }),
  );
}

let host: HTMLDivElement;
let root: Root;
let opener: HTMLButtonElement;
let frames: Map<number, FrameRequestCallback>;
let media: ReturnType<typeof vi.fn>;

beforeEach(() => {
  frames = new Map();
  let nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (frame: number) => frames.delete(frame));
  media = vi.fn(() => ({ matches: false }));
  vi.stubGlobal("matchMedia", media);
  opener = document.createElement("button");
  host = document.createElement("div");
  document.body.append(opener, host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  document.getSelection()?.removeAllRanges();
  vi.unstubAllGlobals();
});

function paint() {
  const queued = [...frames.values()];
  frames.clear();
  act(() => queued.forEach((callback) => callback(0)));
}

function mount(id = "bot:ada:one", focusOnOpen = true) {
  act(() => root.render(createElement(Draft, { id, focusOnOpen })));
  paint();
  return host.querySelector("textarea")!;
}

function refocus(event = "focus") {
  window.dispatchEvent(new Event(event));
  paint();
}

describe("automatic composer focus", () => {
  it("focuses a conversation on first open and after bot and thread switches", () => {
    const input = mount();
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(input.value.length);
    for (const draft of ["bot:nimbus:two", "bot:nimbus:three"]) {
      opener.focus();
      mount(draft);
      expect(document.activeElement).toBe(input);
    }
  });

  it("keeps the first Tab destination when focus returns through browser chrome", () => {
    const input = mount();
    input.blur();
    window.dispatchEvent(new Event("focus"));
    opener.focus();
    paint();
    expect(document.activeElement).toBe(opener);
  });

  it.each(["focus", DESKTOP_WINDOW_FOCUS_EVENT])("handles window event %s", (event) => {
    const input = mount("group:demo:one", false);
    expect(document.activeElement).not.toBe(input);
    opener.focus();
    refocus(event);
    expect(document.activeElement).toBe(input);
    input.setSelectionRange(2, 6);
    refocus(event);
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 6]);
  });

  it.each([
    '<div role="dialog">Dialog</div>',
    '<div role="menu">Actions</div>',
    '<div data-anchored-popover>Popover</div>',
    '<div role="dialog" aria-label="Command palette">Commands</div>',
    '<dialog open>Dialog</dialog>',
  ])("preserves focus while an overlay is visible (%s)", (markup) => {
    const overlay = document.createElement("div");
    overlay.innerHTML = markup;
    document.body.appendChild(overlay);
    opener.focus();
    mount();
    expect(document.activeElement).toBe(opener);
    refocus();
    expect(document.activeElement).toBe(opener);
    overlay.hidden = true;
    refocus();
    expect(document.activeElement).toBe(host.querySelector("textarea"));
  });

  it.each(['<input type="search">', "<textarea></textarea>", '<div tabindex="0" contenteditable="true"></div>'])(
    "leaves another editable field alone (%s)", (markup) => {
      const holder = document.createElement("div");
      holder.innerHTML = markup;
      document.body.appendChild(holder);
      const field = holder.firstElementChild as HTMLElement;
      field.focus();
      mount();
      refocus(DESKTOP_WINDOW_FOCUS_EVENT);
      expect(document.activeElement).toBe(field);
    },
  );

  it("leaves selected text and focus in place", () => {
    const text = document.createElement("p");
    text.textContent = "Demo message";
    document.body.appendChild(text);
    document.getSelection()?.selectAllChildren(text);
    opener.focus();
    mount();
    refocus();
    expect(document.getSelection()?.toString()).toBe("Demo message");
    expect(document.activeElement).toBe(opener);
  });

  it("leaves other panes alone and uses the pane that had focus", () => {
    act(() => root.render(createElement("div", null,
      createElement("section", { "data-split-leaf": "main" }, createElement(Draft, { id: "bot:ada:one", focusOnOpen: false })),
      createElement("section", { "data-split-leaf": "side", "data-side-chat": "" },
        createElement("button", null, "Details"), createElement(Draft, { id: "group:demo:two", focusOnOpen: false })),
    )));
    const [main, side] = host.querySelectorAll("textarea");
    host.querySelector("button")!.focus();
    refocus();
    expect(document.activeElement).toBe(side);
    opener.focus();
    refocus();
    expect(document.activeElement).toBe(main);
  });

  it("leaves focus alone when there is no usable composer", () => {
    const input = mount("bot:ada:one", false);
    host.setAttribute("inert", "");
    opener.focus();
    refocus();
    expect(document.activeElement).toBe(opener);
    host.removeAttribute("inert");
    input.disabled = true;
    refocus();
    expect(document.activeElement).toBe(opener);
    act(() => root.render(null));
    refocus();
    expect(document.activeElement).toBe(opener);
    expect(frames.size).toBe(0);
  });

  it("avoids opening the keyboard at narrow widths or with a coarse pointer", () => {
    media.mockReturnValue({ matches: true });
    opener.focus();
    mount();
    refocus();
    expect(media).toHaveBeenCalledWith(expect.stringContaining("(max-width: 639px)"));
    expect(media).toHaveBeenCalledWith(expect.stringContaining("(any-pointer: coarse)"));
    expect(document.activeElement).toBe(opener);
  });
});
