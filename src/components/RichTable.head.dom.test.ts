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
