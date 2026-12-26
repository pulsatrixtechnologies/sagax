// @vitest-environment happy-dom
// A widget blends into the bubble: no frame ground, tools on hover, and a
// skin change reaches the frame as a posted theme instead of a reload.
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WIDGET_DOCUMENT_MESSAGE, WIDGET_LOADED_MESSAGE } from "@/lib/rich-blocks";
import { isHideable } from "@/lib/ui-layout/registry";
import { WIDGET_HEALTH_MESSAGE, widgetEdgeMask } from "@/lib/widget-health";
import { WIDGET_THEME_MESSAGE } from "@/lib/widget-kit";
import { WidgetFrame } from "./WidgetFrame";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-skin");
});

function mount(code: string, imperfect = false) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(WidgetFrame, { code, imperfect })));
  return host;
}

describe("WidgetFrame", () => {
  it("marks a widget that failed its last self-check discreetly, and only that one", () => {
    expect(mount("<p>x</p>", true).querySelector("[data-widget-imperfect]")?.textContent).toBeTruthy();
    act(() => root?.unmount());
    expect(mount("<p>x</p>").querySelector("[data-widget-imperfect]")).toBeNull();
  });

  it("builds the document with the variables of the active skin", () => {
    document.documentElement.style.setProperty("--code-color-scheme", "dark");
    document.documentElement.style.setProperty("--color-panel", "#161616");
    document.documentElement.style.setProperty("--color-ink", "#f5f5f5");
    const host = mount("<div class=\"card\">x</div>");
    const iframe = host.querySelector("iframe")!;
    const srcdoc = iframe.getAttribute("data-widget-document") ?? "";
    expect(srcdoc).toContain("--card:#161616");
    expect(srcdoc).toContain("--foreground:#f5f5f5");
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.className).toContain("bg-transparent");
    expect(iframe.style.colorScheme).toBe("dark");
  });

  it("has no ground or header band: the tools are icons shown on hover or focus", () => {
    const host = mount("<p>x</p>");
    const frame = host.querySelector("[data-widget-frame]")!;
    expect(frame.className).not.toMatch(/\bbg-|\bborder\b/);
    const tools = host.querySelector("[data-widget-tools]")!;
    expect(tools.className).toContain("opacity-0");
    expect(tools.className).toContain("group-hover/widget:opacity-100");
    expect(tools.className).toContain("group-focus-within/widget:opacity-100");
    // a touch screen has no hover: the tools stay visible there
    expect(tools.className).toContain("touch:opacity-100");
    const labels = [...tools.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));
    expect(labels).toEqual(["View source", "Restart widget", "Full screen"]);
    // icons only: no visible words in the bar
    expect(tools.textContent).toBe("");
  });

  it("posts the new theme to the frame when the skin changes, without reloading it", async () => {
    document.documentElement.style.setProperty("--code-color-scheme", "dark");
    document.documentElement.style.setProperty("--color-panel", "#161616");
    const host = mount("<p>x</p>");
    const iframe = host.querySelector("iframe")!;
    const srcdoc = iframe.getAttribute("data-widget-document");
    const post = vi.fn();
    Object.defineProperty(iframe, "contentWindow", { configurable: true, value: { postMessage: post } });

    // the tokens are read where the widget sits (happy-dom does not inherit
    // custom properties, so they are set on the widget's own element)
    const frame = host.querySelector<HTMLElement>("[data-widget-frame]")!;
    await act(async () => {
      frame.style.setProperty("--code-color-scheme", "light");
      frame.style.setProperty("--color-panel", "#fafafa");
      document.documentElement.dataset.skin = "pulsatrix-light";
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const themed = post.mock.calls.map(([message]) => message as { type: string; css: string }).filter((message) => message.type === WIDGET_THEME_MESSAGE);
    expect(themed.at(-1)?.css).toContain("--card:#fafafa");
    expect(themed.at(-1)?.css).toContain("color-scheme:light");
    expect(post.mock.calls.at(-1)?.[1]).toBe("*");
    // same frame, same document: the widget keeps its state
    expect(host.querySelector("iframe")).toBe(iframe);
    expect(iframe.getAttribute("data-widget-document")).toBe(srcdoc);
    expect(iframe.style.colorScheme).toBe("light");
  });

  it("gives its document to the page around it, never to the app's own, and resets when it leaves", async () => {
    const host = mount("<p>x</p>");
    const iframe = host.querySelector("iframe")!;
    expect(iframe.getAttribute("src")).toMatch(/^\/widget-frame\.html#(light|dark)$/);
    expect(iframe.hasAttribute("srcdoc")).toBe(false);
    const contentWindow = { postMessage: vi.fn() };
    Object.defineProperty(iframe, "contentWindow", { configurable: true, value: contentWindow });
    await act(async () => { iframe.dispatchEvent(new Event("load")); });
    expect(contentWindow.postMessage.mock.calls.map(([message]) => message)).toEqual([expect.objectContaining({ type: WIDGET_DOCUMENT_MESSAGE, html: iframe.getAttribute("data-widget-document") })]);
    const loaded = (again: boolean) => act(async () => { window.dispatchEvent(new MessageEvent("message", { source: contentWindow as never, data: { type: WIDGET_LOADED_MESSAGE, again } })); });
    await loaded(false);
    expect(contentWindow.postMessage.mock.calls.at(-1)![0]).toMatchObject({ type: WIDGET_THEME_MESSAGE });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await loaded(true);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.querySelector("iframe")).not.toBe(iframe);
  });
});

describe("what a widget says about itself (#10172)", () => {
  const speaking = (host: HTMLElement) => {
    const iframe = host.querySelector("iframe")!;
    const contentWindow = { postMessage: vi.fn() };
    Object.defineProperty(iframe, "contentWindow", { configurable: true, value: contentWindow });
    return (data: unknown, source: unknown = contentWindow) => act(async () => { window.dispatchEvent(new MessageEvent("message", { source: source as never, data })); });
  };

  it("says it crashed, and a restart clears the line with a fresh frame", async () => {
    const host = mount("<p>x</p>");
    const iframe = host.querySelector("iframe")!;
    const say = speaking(host);
    await say({ type: WIDGET_HEALTH_MESSAGE, crashed: true }, window);
    expect(host.querySelector("[data-widget-crashed]")).toBeNull();
    await say({ type: WIDGET_HEALTH_MESSAGE, crashed: true });
    const line = host.querySelector("[data-widget-crashed]")!;
    expect(line.getAttribute("role")).toBe("alert");
    act(() => line.querySelector("button")!.click());
    expect(host.querySelector("[data-widget-crashed]")).toBeNull();
    expect(host.querySelector("iframe")).not.toBe(iframe);
  });

  it("fades the side that holds more, and only while it does", async () => {
    const host = mount("<p>x</p>");
    const say = speaking(host);
    await say({ type: WIDGET_HEALTH_MESSAGE, left: false, right: true });
    expect(host.querySelector("iframe")!.style.maskImage).toBe(widgetEdgeMask({ left: false, right: true }));
    await say({ type: WIDGET_HEALTH_MESSAGE, left: false, right: false });
    expect(host.querySelector("iframe")!.style.maskImage).toBe("");
  });

  it("keeps its tools out of the widget on a touch screen, each one the person's to hide", () => {
    const host = mount("<p>x</p>");
    const tools = host.querySelector("[data-widget-tools]")!;
    expect(tools.className).toContain("touch:static");
    expect([...tools.querySelectorAll("[data-ui-movable]")].map((tool) => tool.getAttribute("data-ui-id")))
      .toEqual(["chat.widgetTools.source", "chat.widgetTools.restart", "chat.widgetTools.fullscreen"]);
    expect(["source", "restart", "fullscreen"].every((id) => isHideable("widgetTools", id))).toBe(true);
  });
});
