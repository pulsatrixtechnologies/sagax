// @vitest-environment happy-dom
// The hidden state of the block tools names its parts (data-block-part), so a
// tool added without the mark would stay on screen at rest.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { CodeBlock } from "./CodeBlock";
import { RichTable, tableModelFromDelimited } from "./RichTable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("marks every contextual tool but Copy as a part to hide", async () => {
  const previous = interfaceLayoutChoice.get();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    interfaceLayoutChoice.set("grok");
    await act(async () => root.render(createElement("div", null,
      createElement(RichTable, { model: tableModelFromDelimited("Item,Count\n" + "Bolt,2\n".repeat(9))! }),
      createElement(CodeBlock, { code: "42", lang: "text" }),
    )));
    const tools = [
      ...host.querySelectorAll("[data-block-tools] > :not([data-ui-movable])"),
      ...host.querySelectorAll("[data-block-tools] [data-ui-movable] > *"),
    ].filter((node) => !node.querySelector("[data-ui-movable]"));
    expect(tools.length).toBeGreaterThan(6);
    for (const node of tools) expect(node.hasAttribute("data-block-part"), node.outerHTML).toBe(!node.hasAttribute("data-code-copy"));
  } finally {
    act(() => root.unmount());
    host.remove();
    act(() => interfaceLayoutChoice.set(previous));
  }
});
