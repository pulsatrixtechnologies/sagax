// @vitest-environment happy-dom
// A redraw while the field already holds text used to skip the placeholder
// span. The plain-key path only toggles a span that is already there, so
// deleting the draft by keys left no hint. The span stays mounted and hidden
// while there is text, and the key path shows it again when the field is empty.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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

// The draft's text node and its line break sit ahead of the hint in the
// mirror, so a key can write that node without a render. A block in flow
// after them starts one line too low and the field's edge cuts it: 0.8.202
// showed an empty line beside the + button and a cut hint under it
// (M-20261211-026). The hint is laid over the mirror's box instead. The
// layout itself is measured in a real browser by
// scripts/testing/composer-text-layer-ui.e2e.test.ts; this keeps the rule
// where no browser runs.
it("lays the hint over the mirror, not in flow under the draft's own line", () => {
  paint("");
  const mirror = host.querySelector<HTMLElement>(".mention-editor-mirror")!;
  const hint = mirror.querySelector<HTMLElement>(".mention-editor-placeholder")!;
  expect(mirror.firstChild?.nodeType).toBe(Node.TEXT_NODE);
  expect(hint.previousSibling?.nodeValue).toBe("\n");
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
  const rule = /\n\.mention-editor-placeholder \{([^}]*)\}/.exec(css)?.[1] ?? "";
  expect(rule).toMatch(/position:\s*absolute;/);
  expect(rule).toMatch(/inset:\s*0;/);
  expect(rule).toMatch(/padding:\s*inherit;/);
});

it("uses native textarea line endings in a restored Windows draft", () => {
  paint("Harbor\r\nReport\rEnd");
  expect(host.querySelector(".mention-editor-mirror")?.firstChild?.textContent).toBe("Harbor\nReport\nEnd");
});
