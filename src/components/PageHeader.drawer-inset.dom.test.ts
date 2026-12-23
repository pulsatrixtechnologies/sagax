// @vitest-environment happy-dom
// The phone drawer button owns the window's top-left corner (#10001). A page's
// tab starts there (the Claude layout's head), so it takes the same inset as
// the other headers whether or not the page takes focus on its close.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { PageHeader } from "./PageHeader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); document.body.replaceChildren(); });

function header(props: Partial<Parameters<typeof PageHeader>[0]>): Element {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root!.render(createElement(PageHeader, { title: "Page", actions: null, fade: false, onClose: () => {}, ...props })));
  return host.querySelector("[data-page-header]")!;
}

describe("a page's head beside the phone drawer button (#10001)", () => {
  it("insets the tab head even when it does not take focus on close", () => {
    expect(header({ variant: "tab" }).classList).toContain("max-drawer:pl-13");
  });

  it("insets no tab head in a window of its own, which has no drawer button", () => {
    expect(header({ variant: "tab", onClose: undefined }).classList).not.toContain("max-drawer:pl-13");
  });

  it("leaves the pill head alone, whose start is empty", () => {
    expect(header({}).classList).not.toContain("max-drawer:pl-13");
  });
});
