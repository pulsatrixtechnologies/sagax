// @vitest-environment happy-dom
// A zone with one element has nowhere to move it: its frame keeps the eye
// that hides it and draws no move button (#9799).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { defaultUiLayout } from "@/lib/ui-layout/preference";

vi.mock("./UiCustomizeMode", () => ({ useUiCustomize: () => ({ active: true, draft: defaultUiLayout(), selected: null, dragging: null }) }));
const { UiMovableBlock } = await import("./UiMovableBlock");

it.each([["emailApproval", "sender", 0], ["accountEmail", "email", 2]] as const)("draws the moves of %s only when there is a place to go", (zoneId, id, moves) => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(UiMovableBlock, { zoneId, id, label: id, list: [id], children: null }));
  expect(host.querySelectorAll("[data-ui-movable-step]")).toHaveLength(moves);
  expect(host.querySelectorAll("[data-ui-movable-hide]")).toHaveLength(1);
});
