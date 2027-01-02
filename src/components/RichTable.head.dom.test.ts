// @vitest-environment happy-dom
// The floating table tools sit under the column titles (#10175), so the table
// publishes the height of its title row.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { CodeBlock } from "./CodeBlock";
import { RichTable, tableModelFromDelimited } from "./RichTable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("publishes the title row height only where the tools float", async () => {
  const previous = interfaceLayoutChoice.get();
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(52);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const table = () => host.querySelector<HTMLElement>('[data-testid="rich-table"]')!;
  try {
    interfaceLayoutChoice.set("grok");
    await act(async () => root.render(createElement(RichTable, { model: tableModelFromDelimited("Item,Count\nBolt,2")! })));
    expect(table().style.getPropertyValue("--table-head-height")).toBe("52px");
    await act(async () => interfaceLayoutChoice.set("claude"));
    expect(table().style.getPropertyValue("--table-head-height")).toBe("");
  } finally {
    act(() => root.unmount());
    host.remove();
    height.mockRestore();
    act(() => interfaceLayoutChoice.set(previous));
  }
});

it("gives each floating block one tools button that is no extra tab stop", async () => {
  const previous = interfaceLayoutChoice.get();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const buttons = () => [...host.querySelectorAll("[data-block-reveal]")];
  try {
    interfaceLayoutChoice.set("grok");
    await act(async () => root.render(createElement("div", null,
      createElement(RichTable, { model: tableModelFromDelimited("Item,Count\nBolt,2")! }),
      createElement(CodeBlock, { code: "42", lang: "text" }),
    )));
    expect(buttons()).toHaveLength(2);
    for (const button of buttons()) {
      expect(button.getAttribute("aria-hidden")).toBe("true");
      expect(button.matches("button, [tabindex]")).toBe(false);
    }
    await act(async () => interfaceLayoutChoice.set("claude"));
    expect(buttons()).toHaveLength(0);
  } finally {
    act(() => root.unmount());
    host.remove();
    act(() => interfaceLayoutChoice.set(previous));
  }
});

it("shows the first overflow fade on resize delivery without measuring on mount", async () => {
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
    observe() {}
    disconnect() {}
  });
  const width = vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(600);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(RichTable, { model: tableModelFromDelimited("Item,Count\nBolt,2")! })));
    const pane = host.querySelector<HTMLElement>("[data-table-scroll]")!;
    Object.defineProperty(pane, "clientWidth", { value: 200 });
    expect(width).not.toHaveBeenCalled();
    act(() => callbacks.forEach(callback => callback([], {} as ResizeObserver)));
    expect(pane.hasAttribute("data-overflow-right")).toBe(true);
    expect(pane.hasAttribute("data-overflow-left")).toBe(false);
    pane.scrollLeft = 400;
    act(() => { pane.dispatchEvent(new Event("scroll")); });
    expect(pane.hasAttribute("data-overflow-right")).toBe(false);
    expect(pane.hasAttribute("data-overflow-left")).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    width.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("indicates which side has more columns (#10746)", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(RichTable, { model: tableModelFromDelimited("Item,Count\nBolt,2")! })));
    const box = host.querySelector<HTMLElement>("[data-table-scroll]")!;
    Object.defineProperties(box, { clientWidth: { value: 200 }, scrollWidth: { value: 400 } });
    Object.defineProperty(host.querySelector("thead tr")!, "offsetHeight", { value: 40 });
    for (const [offset, edge] of [[0, "right"], [200, "left"]] as const) {
      box.scrollLeft = offset;
      await act(async () => { box.dispatchEvent(new Event("scroll")); });
      expect(host.querySelectorAll("[data-table-fade]")).toHaveLength(1);
      const marks = host.querySelectorAll("[data-table-more]");
      expect(marks).toHaveLength(1);
      expect(marks[0]!.getAttribute("data-table-more")).toBe(edge);
      expect(marks[0]!.querySelector("svg")).not.toBeNull();
      // Over the titles only: on the rows it hid the first digit of a value.
      expect(marks[0]!.className).toContain("h-(--table-head-height)");
      expect(host.querySelector("[data-table-fade] svg")).toBeNull();
      expect(host.querySelector<HTMLElement>(".rich-table")!.style.getPropertyValue("--table-head-height")).toBe("40px");
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("uses the observed title border box without forcing layout as message tables mount", async () => {
  const previous = interfaceLayoutChoice.get();
  const height = vi.spyOn(HTMLTableRowElement.prototype, "offsetHeight", "get").mockReturnValue(52);
  let deliver: ResizeObserverCallback | undefined;
  vi.stubGlobal("ResizeObserverEntry", class {
    get borderBoxSize() { return []; }
  });
  vi.stubGlobal("ResizeObserver", class {
    callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) { this.callback = callback; }
    observe(node: Element) { if (node.tagName === "TR") deliver = this.callback; }
    disconnect() {}
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    interfaceLayoutChoice.set("grok");
    await act(async () => root.render(createElement(RichTable, { model: tableModelFromDelimited("Item,Count\nBolt,2")! })));
    expect(height).not.toHaveBeenCalled();
    const table = host.querySelector<HTMLElement>('[data-testid="rich-table"]')!;
    for (const blockSize of [52, 64.8]) {
      act(() => deliver!([{ target: host.querySelector("thead tr"), borderBoxSize: [{ blockSize }] } as unknown as ResizeObserverEntry], {} as ResizeObserver));
      expect(table.style.getPropertyValue("--table-head-height")).toBe(Math.round(blockSize) + "px");
    }
    expect(height).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    height.mockRestore();
    vi.unstubAllGlobals();
    act(() => interfaceLayoutChoice.set(previous));
  }
});

it("uses one resize subscription for both the table fit and the edge fades", async () => {
  const targets: Element[] = [];
  vi.stubGlobal("ResizeObserver", class {
    observe(target: Element) { targets.push(target); }
    disconnect() {}
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(RichTable, { model: tableModelFromDelimited("Item,Count\nBolt,2")! })));
    const pane = host.querySelector("[data-table-scroll]")!;
    expect(targets.filter(target => target === pane)).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
