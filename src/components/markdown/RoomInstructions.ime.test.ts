// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DescriptionInfo } from "../bot-settings/DescriptionInfo";
import { MarkdownEditor, loadMarkdownEditorCore } from "./MarkdownEditor";

const host = document.createElement("div");
document.body.append(host);
let root: ReturnType<typeof createRoot>;
afterEach(() => root.unmount());

function press(input: HTMLElement, key: string, isComposing: boolean, keyCode = 0) {
  const event = new KeyboardEvent("keydown", { key, keyCode, bubbles: true, cancelable: true, isComposing });
  flushSync(() => input.dispatchEvent(event));
}

it("keeps the bulletin open while choosing a candidate", () => {
  root = createRoot(host);
  const onSave = vi.fn();
  flushSync(() => root.render(createElement(DescriptionInfo, {
    label: "Instructions", emptyText: "", value: "Draft", initiallyOpen: true, onSave,
  })));
  flushSync(() => document.querySelector<HTMLButtonElement>('[data-description-info="popover"] button')!.click());
  const input = document.querySelector("textarea")!;
  press(input, "Enter", true);
  expect(onSave).not.toHaveBeenCalled();
  press(input, "Escape", true);
  press(input, "Escape", false, 229);
  expect(input.isConnected).toBe(true);
  press(input, "Escape", false);
  expect(input.isConnected).toBe(false);
});

it("does not leave room instructions during composition", async () => {
  await loadMarkdownEditorCore();
  root = createRoot(host);
  const onEscape = vi.fn();
  flushSync(() => root.render(createElement(MarkdownEditor, {
    ariaLabel: "Instructions", dataField: "group-instructions", value: "Draft", onChange: vi.fn(), onEscape,
  })));
  await vi.waitFor(() => expect(host.querySelector(".cm-content")).toBeTruthy());
  const input = host.querySelector<HTMLElement>(".cm-content")!;
  press(input, "Enter", true);
  press(input, "Escape", true);
  press(input, "Escape", false, 229);
  expect(onEscape).not.toHaveBeenCalled();
  press(input, "Escape", false);
  expect(onEscape).toHaveBeenCalledOnce();
});
