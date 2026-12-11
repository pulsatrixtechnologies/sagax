// @vitest-environment happy-dom
// A redraw while the field already holds text used to skip the placeholder
// span. The plain-key path only toggles a span that is already there, so
// deleting the draft by keys left no hint. The span stays mounted and hidden
// while there is text, and the key path shows it again when the field is empty.
import { createElement, createRef, type RefObject } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { MentionTextarea } from "./MentionTextarea";

let host: HTMLDivElement;
let root: Root;
const inputRef: RefObject<HTMLTextAreaElement | null> = createRef();

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function paint(value: string) {
  act(() => {
    root.render(createElement(MentionTextarea, {
      inputRef,
      peers: [],
      value,
      placeholder: "Message Hollis",
    }));
  });
}

function frames() {
  return act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });
}

it("shows the placeholder after keys delete a draft that was drawn with text", async () => {
  paint("saved draft");
  const hidden = host.querySelector<HTMLElement>(".mention-editor-placeholder");
  expect(hidden).not.toBeNull();
  expect(hidden?.style.display).toBe("none");
  // A shell render while the text is still there must not drop the span.
  paint("saved draft");
  expect(host.querySelectorAll(".mention-editor-placeholder")).toHaveLength(1);
  const input = inputRef.current!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setValue.call(input, "");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await frames();
  const shown = host.querySelector<HTMLElement>(".mention-editor-placeholder");
  expect(shown).not.toBeNull();
  expect(shown?.style.display).not.toBe("none");
  expect(shown?.textContent).toBe("Message Hollis");
});
