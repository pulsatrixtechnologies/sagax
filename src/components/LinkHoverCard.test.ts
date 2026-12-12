// @vitest-environment happy-dom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { parseGithubUrl } from "@/lib/github-refs";
import { renderToStaticMarkup } from "react-dom/server";
import { HOVER_CLOSE_GRACE_MS, HOVER_OPEN_DELAY_MS, HoverCard, LinkHoverCard, LinkPreviewCard, placeCard } from "./LinkHoverCard";
import { MOTION_MS } from "@/lib/motion";
import { LONG_PRESS_MS } from "@/lib/long-press";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = (left: number, top: number, width = 60, height = 20) => ({ left, top, width, height, right: left + width, bottom: top + height });

describe("placeCard", () => {
  const view = { width: 800, height: 600 };
  const card = { width: 320, height: 120 };
  it("sits above the link, centered on it", () => {
    expect(placeCard(box(300, 400), card, view)).toEqual({ left: 170, top: 272, side: "above" });
  });
  it("flips below when there is no room above", () => {
    expect(placeCard(box(300, 40), card, view)).toEqual({ left: 170, top: 68, side: "below" });
  });
  it("stays inside the window at either edge", () => {
    expect(placeCard(box(0, 400), card, view).left).toBe(8);
    expect(placeCard(box(780, 400, 20), card, view).left).toBe(800 - 320 - 8);
    expect(placeCard(box(10, 400), { width: 400, height: 120 }, { width: 380, height: 600 }).left).toBe(8);
  });
});

describe("LinkHoverCard", () => {
  let host: HTMLDivElement;
  let root: Root;
  // The card parses any GitHub link. This sample is a demo repository.
  const href = "https://github.com/example/widget/pull/900001";
  const link = () => host.querySelector("a")!;
  const card = () => document.querySelector<HTMLElement>("[data-link-preview]");
  const fire = (target: EventTarget, type: string, init: PointerEventInit = {}) =>
    act(() => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse", ...init })); });

  beforeEach(() => {
    vi.useFakeTimers();
    setLocale("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(createElement(LinkHoverCard, { href, github: parseGithubUrl(href), children: (anchor) => createElement("a", { ...anchor, href }, "#900001") })));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("opens after a short rest and describes the link", () => {
    fire(link(), "pointerover");
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS - 50); });
    expect(card()).toBeNull();
    act(() => { vi.advanceTimersByTime(50); });
    expect(card()?.getAttribute("role")).toBe("tooltip");
    expect(card()?.textContent).toContain("Pull request #900001");
    expect(card()?.textContent).toContain("example/widget");
    expect(card()?.textContent).toContain("github.com");
    expect(link().getAttribute("aria-describedby")).toBe(card()?.id);
  });

  it("stays open while the pointer moves into the card, and closes after leaving it", () => {
    fire(link(), "pointerover");
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS); });
    fire(link(), "pointerout", { relatedTarget: card() });
    fire(card()!, "pointerover", { relatedTarget: link() });
    act(() => { vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS * 2); });
    expect(card()).not.toBeNull();
    fire(card()!, "pointerout", { relatedTarget: document.body });
    act(() => { vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS); });
    expect(card()).toBeNull();
  });

  it("never opens for a pointer that only passes over", () => {
    fire(link(), "pointerover");
    fire(link(), "pointerout", { relatedTarget: document.body });
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS * 2); });
    expect(card()).toBeNull();
  });

  it("opens on a long press and keeps the link from opening", () => {
    fire(link(), "pointerdown", { pointerType: "touch", clientX: 5, clientY: 5 });
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS); });
    expect(card()).not.toBeNull();
    fire(link(), "pointerup", { pointerType: "touch" });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => { link().dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
  });

  it("lets a quick tap open the link", () => {
    fire(link(), "pointerdown", { pointerType: "touch", clientX: 5, clientY: 5 });
    fire(link(), "pointerup", { pointerType: "touch" });
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS); });
    expect(card()).toBeNull();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => { link().dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(false);
  });

  it("closes on Escape", () => {
    fire(link(), "pointerover");
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS); });
    act(() => { link().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(card()).toBeNull();
  });
});

describe("LinkPreviewCard", () => {
  it("names a plain link by its site and shows the readable path", () => {
    setLocale("en");
    const html = renderToStaticMarkup(createElement(LinkPreviewCard, { href: "https://www.example.com/docs/caf%C3%A9?x=1" }));
    expect(html).toContain(">example.com</div>");
    expect(html).toContain("/docs/café?x=1");
    expect(html).toContain("rounded-3xl bg-composer");
  });

  it("titles a commit by its short sha", () => {
    const href = "https://github.com/a/app/commit/68189cf0a1b2";
    const html = renderToStaticMarkup(createElement(LinkPreviewCard, { href, github: parseGithubUrl(href) }));
    expect(html).toContain("Commit 68189cf");
    expect(html).toContain("a/app");
  });

  it("puts a copy control on the card", () => {
    // A click opens the link, and a drag or a double-click stops at a slash, a dot or a dash, so the card itself copies the whole address.
    setLocale("en");
    const html = renderToStaticMarkup(createElement(LinkPreviewCard, { href: "https://files.example/share/q3-report.pdf" }));
    expect(html).toContain("data-copy-link");
    expect(html).toContain("Copy link");
  });
});

describe("copying a chat link from its card", () => {
  let host: HTMLDivElement;
  let mount: HTMLDivElement;
  let root: Root;
  let writeText: ReturnType<typeof vi.fn>;
  const href = "https://files.example/share/q3-report.pdf";
  const link = () => mount.querySelector("a")!;
  const card = () => document.querySelector<HTMLElement>("[data-link-preview]");
  const copyButton = () => document.querySelector<HTMLButtonElement>("[data-copy-link]");
  const fire = (target: EventTarget, type: string, init: PointerEventInit = {}) =>
    act(() => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse", ...init })); });

  beforeEach(() => {
    vi.useFakeTimers();
    setLocale("en");
    writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    host = document.createElement("div");
    mount = document.createElement("div");
    const after = document.createElement("button");
    after.type = "button";
    after.dataset.after = "";
    after.textContent = "Next";
    host.append(mount, after);
    document.body.append(host);
    root = createRoot(mount);
    act(() => root.render(createElement(LinkHoverCard, {
      href,
      children: (anchor) => createElement("a", { ...anchor, href }, "report"),
    })));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  // happy-dom never matches :focus-visible. A keyboard focus is what the card already treats as an open.
  function openFromKeyboard() {
    const node = link();
    const original = Element.prototype.matches;
    Element.prototype.matches = function (this: Element, selector: string) {
      if (selector === ":focus-visible" && this === node) return true;
      return original.call(this, selector);
    } as typeof Element.prototype.matches;
    act(() => {
      node.focus();
      node.dispatchEvent(new FocusEvent("focus", { bubbles: false }));
      node.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    Element.prototype.matches = original;
  }

  it("copies the whole address from the open card and still lets a click open the link", async () => {
    // A click follows the link, so the copy control is the way to take the address without opening it.
    fire(link(), "pointerover");
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS); });
    expect(copyButton()?.textContent).toContain("Copy link");
    await act(async () => { copyButton()!.click(); });
    expect(writeText).toHaveBeenCalledWith(href);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => { link().dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(false);
  });

  it("reaches copy from the keyboard, then leaves the card", async () => {
    // Tab from the focused link has to reach copy. Escape and a further Tab have to leave, without opening the address.
    openFromKeyboard();
    expect(card()?.getAttribute("role")).toBe("tooltip");
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => { link().dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(copyButton());
    expect(card()?.getAttribute("role")).toBe("dialog");
    await act(async () => { copyButton()!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(writeText).toHaveBeenCalledWith(href);
    act(() => { copyButton()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(link());

    openFromKeyboard();
    act(() => { link().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    act(() => { copyButton()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    act(() => { vi.advanceTimersByTime(0); });
    expect(document.activeElement).toBe(host.querySelector("[data-after]"));
    expect(card()).toBeNull();
  });

  it("skips a hidden file input and an inert control when Tab leaves copy", () => {
    // The composer file input follows the transcript but is display: none (class `hidden`). An inert control refuses focus. Choosing either, then cancelling Tab, leaves the key stuck on Copy link.
    const style = document.createElement("style");
    style.textContent = ".hidden{display:none}";
    document.head.append(style);
    const file = document.createElement("input");
    file.type = "file";
    file.className = "hidden";
    const inert = document.createElement("button");
    inert.type = "button";
    inert.textContent = "Inert";
    inert.setAttribute("inert", "");
    mount.after(file, inert);
    try {
      openFromKeyboard();
      act(() => { link().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(copyButton());
      const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      act(() => { copyButton()!.dispatchEvent(tab); });
      expect(tab.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(host.querySelector("[data-after]"));
      expect(document.activeElement).not.toBe(file);
      expect(document.activeElement).not.toBe(inert);
      act(() => { vi.advanceTimersByTime(0); });
      expect(card()).toBeNull();
    } finally {
      style.remove();
    }
  });

  it("lets repeated Tab move on when nothing follows the link", () => {
    // The link is the last control. Sending focus back to it catches the next Tab and opens Copy link again.
    host.querySelector("[data-after]")?.remove();
    openFromKeyboard();
    act(() => { link().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(copyButton());
    for (const node of document.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]")) {
      if (node === link() || card()?.contains(node)) continue;
      if (link().compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) node.tabIndex = -1;
    }
    for (let i = 0; i < 4; i++) {
      const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      const on = document.activeElement ?? document.body;
      act(() => { on.dispatchEvent(tab); });
      expect(tab.defaultPrevented).toBe(false);
      act(() => { vi.advanceTimersByTime(0); });
      expect(document.activeElement).not.toBe(link());
      expect(card()?.contains(document.activeElement)).not.toBe(true);
    }
    expect(card()).toBeNull();
  });
});

describe("record morph hover", () => {
  let host: HTMLDivElement;
  let root: Root;
  const animate = HTMLElement.prototype.animate;

  beforeEach(() => {
    document.documentElement.dataset.reducedMotion = "true";
    HTMLElement.prototype.animate = function animateStandIn() {
      let resolveFinished: () => void = () => {};
      const finished = new Promise<void>((resolve) => { resolveFinished = resolve; });
      return { finished, cancel: () => { this.style.opacity = ""; resolveFinished(); } } as unknown as Animation;
    };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    HTMLElement.prototype.animate = animate;
    delete document.documentElement.dataset.reducedMotion;
  });

  function preview(label: string, morphId: string, options?: { openPinned?: boolean; onClosed?: () => void; body?: boolean }) {
    const { openPinned, onClosed, body } = options ?? {};
    return createElement(HoverCard, {
      morphId,
      ...(openPinned !== undefined ? { openPinned } : {}),
      ...(onClosed ? { onClosed } : {}),
      kind: "record-preview",
      pinnable: true,
      motion: true,
      trigger: "hover",
      label,
      // #7434: with `body`, the card carries a record body, the element the
      // shared exit and the morph mark inert.
      card: () => body ? createElement("div", { "data-record-card-body": "" }, createElement("p", null, label)) : createElement("p", null, label),
      children: (anchor) => createElement("button", { ...anchor, type: "button" }, label),
    });
  }

  it("keeps hover motion on an unpinned preview and drops it once the morph is pinned", () => {
    // Hover motion is for the preview. The pinned window uses the morph, so it does not also play the hover entrance.
    vi.useFakeTimers();
    act(() => root.render(preview("Ticket", "record:desk:ticket:1001")));
    const button = host.querySelector("button")!;
    act(() => { button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })); });
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS); });
    const card = document.querySelector<HTMLElement>("[data-record-preview]")!;
    expect(card.getAttribute("role")).toBe("tooltip");
    expect(card.className).toContain("hover-card-in");
    act(() => { button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    expect(card.getAttribute("role")).toBe("dialog");
    expect(card.className).not.toContain("hover-card-in");
    vi.useRealTimers();
  });

  it("keeps a dismissed record tooltip inert for its opacity exit", () => {
    vi.useFakeTimers();
    try {
      act(() => root.render(preview("Ticket", "record:desk:ticket:1001")));
      const button = host.querySelector("button")!;
      act(() => { button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })); });
      act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS); });
      act(() => { button.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: document.body })); });
      act(() => { vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS); });
      const tooltip = document.querySelector("[data-record-preview]");
      expect(tooltip?.classList.contains("hover-card-out")).toBe(true);
      expect(tooltip?.hasAttribute("inert")).toBe(true);
      expect(button.hasAttribute("aria-describedby")).toBe(false);
      act(() => { vi.advanceTimersByTime(MOTION_MS.micro); });
      expect(document.querySelector("[data-record-preview]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores a pinned record after mount and reports its close once", async () => {
    vi.useFakeTimers();
    try {
      const onClosed = vi.fn();
      await act(async () => {
        root.render(preview("Ticket", "record:desk:ticket:1001", { openPinned: true, onClosed }));
        vi.runAllTicks();
      });
      expect(document.querySelector("[data-record-preview][data-pinned]")).not.toBeNull();
      act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      // Focus has returned to the chip. Another Escape cannot restart this exit.
      const leaving = document.querySelector<HTMLElement>("[data-record-preview]")!;
      expect(leaving.hasAttribute("inert")).toBe(true);
      expect(leaving.getAttribute("aria-hidden")).toBe("true");
      act(() => { vi.advanceTimersByTime(MOTION_MS.micro / 2); });
      act(() => { host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      act(() => { vi.advanceTimersByTime(MOTION_MS.micro / 2); });
      expect(document.querySelector("[data-record-preview]")).toBeNull();
      expect(onClosed).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves one interactive dialog through a reduced-motion handoff", async () => {
    // The old pin stays painted through the fade. It is inert before the next pin is interactive.
    // #7434: the cards carry a record body, so the shared exit marks the
    // component's own element inert (the morph's fallback used to mark the
    // portal root instead, which this assertion never saw).
    act(() => root.render(createElement("div", null,
      preview("First", "record:desk:ticket:1", { body: true }),
      preview("Second", "record:desk:ticket:2", { body: true }))));
    const [first, second] = [...host.querySelectorAll("button")];
    act(() => { first!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    act(() => { second!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    const dialogs = [...document.querySelectorAll<HTMLElement>("[role=dialog]")];
    expect(dialogs.length).toBeGreaterThan(0);
    const inert = dialogs.filter((node) => node.inert || node.hasAttribute("inert"));
    const interactive = dialogs.filter((node) => !node.inert && !node.hasAttribute("inert"));
    // The old pin is the one left inert, and it is the card element itself.
    expect(inert).toHaveLength(1);
    expect(inert[0]!.querySelector("[data-record-card-body]")).not.toBeNull();
    expect(interactive).toHaveLength(1);
  });
});
