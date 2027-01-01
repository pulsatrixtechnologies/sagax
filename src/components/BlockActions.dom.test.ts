// @vitest-environment happy-dom
// The hidden state of the block tools names its parts (data-block-part), so a
// tool added without the mark would stay on screen at rest.
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { BlockActions } from "./BlockActions";
import { CodeBlock } from "./CodeBlock";
import { RichTable, tableModelFromDelimited } from "./RichTable";
import { MediaPlayerChrome } from "./video/MediaPlayerChrome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("puts no element around a message's or a player's tool outside Customize, and keeps its ids (#10747)", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(BlockActions, { zone: "messageActions", children: [
      createElement("button", { key: "reply", type: "button" }),
      createElement(Fragment, { key: "speak" }, createElement("button", { type: "button" })),
      createElement("button", { key: "more", type: "button" }),
    ] })));
    expect([...host.children].map((node) => [node.tagName, node.getAttribute("data-ui-movable"), node.getAttribute("data-ui-zone")]))
      .toEqual([["BUTTON", "reply", "messageActions"], ["BUTTON", "speak", "messageActions"], ["BUTTON", "more", "messageActions"]]);
    await act(async () => root.render(createElement(MediaPlayerChrome, {
      header: { title: "Demo" }, stageRef: { current: null }, onPlayToggle: () => {}, children: null,
    })));
    const tools = [...host.querySelectorAll(".vpc-controls > *")];
    expect(tools.map((node) => [node.tagName, node.getAttribute("data-ui-movable")])).toEqual([["BUTTON", "play"], ["BUTTON", "fullscreen"]]);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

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
