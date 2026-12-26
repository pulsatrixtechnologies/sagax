// @vitest-environment happy-dom
import { act, createElement as h, createRef, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dockPinned, requestOpen, shellCall, shellCover, shellPanel, shellPanelCard, shellTopbar, useMarkedRef, useShellSidebar } from "./shell-facts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const show = (node: ReactNode) => act(() => root.render(node));
const row = (...children: ReactNode[]) => h("div", { className: "app-shell-row", "data-layout-left": "bots" }, ...children);
const facts = (selector = ".app-shell-row") => [...host.querySelector(selector)!.attributes].map((attribute) => attribute.name).filter((name) => /^data-(?:shell|dock)-/.test(name)).sort();
const bar = (key: string) => h("div", { key, className: "content-topbar", ref: shellTopbar });

describe("what the row holds", () => {
  it("is written on it while one element at least carries it", () => {
    show(row(h("main", { key: "main" }, bar("a"), bar("b"))));
    expect(facts()).toEqual(["data-shell-topbar"]);
    show(row(h("main", { key: "main" }, bar("b"))));
    expect(facts()).toEqual(["data-shell-topbar"]);
    show(row(h("main", { key: "main" })));
    expect(facts()).toEqual([]);
  });

  it("outlives a render of the row's own attributes", () => {
    show(row(bar("a")));
    show(h("div", { className: "app-shell-row", "data-layout-left": "rail" }, bar("a")));
    expect(facts()).toEqual(["data-shell-topbar"]);
  });

  it("is not remade when the element only renders again", () => {
    show(row(bar("a")));
    const write = vi.spyOn(host.querySelector(".app-shell-row")!, "setAttribute");
    const drop = vi.spyOn(host.querySelector(".app-shell-row")!, "removeAttribute");
    show(row(bar("a")));
    expect([...write.mock.calls, ...drop.mock.calls]).toEqual([]);
  });

  it("follows a portal to where the element really sits", () => {
    const outside = document.body.appendChild(document.createElement("div"));
    show(row(createPortal(h("div", { ref: shellCover }), outside)));
    expect(facts()).toEqual([]);
    outside.remove();
  });

  it("tells a panel that is a column of the row from one set deeper", () => {
    show(row(h("aside", { key: "a", ref: shellPanel })));
    expect(facts()).toEqual(["data-shell-panel"]);
    show(row(h("div", { key: "b", ref: shellPanelCard })));
    expect(facts()).toEqual(["data-shell-panel", "data-shell-panel-card"]);
    show(row(h("div", { key: "c" }, h("aside", { ref: shellPanel }), h("aside", { ref: shellPanelCard }))));
    expect(facts()).toEqual([]);
  });

  it("follows a call from the header to its own row, then to its end", () => {
    const call = (place?: "header" | "flow") => row(h("div", { key: "bar" }, h("div", { ref: place && shellCall[place] })));
    show(call("header"));
    expect(facts()).toEqual(["data-shell-call", "data-shell-call-header"]);
    show(call("flow"));
    expect(facts()).toEqual(["data-shell-call"]);
    show(call());
    expect(facts()).toEqual([]);
  });

  it("follows the sidebar's fold and logo", () => {
    function Column({ icons, logo }: { icons: boolean; logo: boolean }) {
      const ref = useRef<HTMLElement>(null);
      useShellSidebar(ref, icons, logo);
      return h("aside", { ref });
    }
    show(row(h(Column, { key: "s", icons: false, logo: true })));
    expect(facts()).toEqual(["data-shell-logo", "data-shell-sidebar"]);
    show(row(h(Column, { key: "s", icons: true, logo: false })));
    expect(facts()).toEqual(["data-shell-sidebar", "data-shell-sidebar-icons"]);
    show(row());
    expect(facts()).toEqual([]);
  });
});

describe("a card pinned over the dock", () => {
  const card = h("section", { ref: dockPinned });
  const overlay = (child: ReactNode) => h("div", { "data-composer-waiting-overlay": "" }, child);

  it("is told to the dock and to the edge that holds it", () => {
    show(h("div", { "data-chat-bottom-edge": "" }, h("div", { "data-composer-dock": "" }, overlay(card))));
    expect(facts("[data-composer-dock]")).toEqual(["data-dock-pinned"]);
    expect(facts("[data-chat-bottom-edge]")).toEqual(["data-dock-pinned"]);
    show(h("div", { "data-chat-bottom-edge": "" }, h("div", { "data-composer-dock": "" }, overlay(null))));
    expect(facts("[data-composer-dock]")).toEqual([]);
    expect(facts("[data-chat-bottom-edge]")).toEqual([]);
  });

  it("says nothing outside the strip", () => {
    show(h("div", { "data-composer-dock": "" }, card));
    expect(facts("[data-composer-dock]")).toEqual([]);
  });
});

it("an open request is told to every conversation around it", () => {
  const column = (child: ReactNode) => h("div", { "data-approval-column": "outer" }, h("main", { "data-approval-column": "" }, child));
  const told = () => [...host.querySelectorAll("[data-approval-column]")].map((element) => element.hasAttribute("data-request-open"));
  show(column(h("div", { ref: requestOpen })));
  expect(told()).toEqual([true, true]);
  show(column(null));
  expect(told()).toEqual([false, false]);
});

it("a marked element keeps its own ref, object or function", () => {
  const object = createRef<HTMLElement>();
  const calls: (string | null)[] = [];
  const own = (node: HTMLElement | null) => { calls.push(node?.tagName ?? null); };
  function Both() {
    return h("div", null, h("main", { ref: useMarkedRef(object, shellTopbar) }), h("aside", { ref: useMarkedRef(own, shellTopbar) }));
  }
  show(row(h(Both, { key: "both" })));
  expect([object.current?.tagName, ...calls]).toEqual(["MAIN", "ASIDE"]);
  expect(facts()).toEqual(["data-shell-topbar"]);
  show(row());
  expect([object.current, ...calls]).toEqual([null, "ASIDE", null]);
  expect(facts()).toEqual([]);
});
