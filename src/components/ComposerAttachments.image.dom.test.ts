// @vitest-environment happy-dom
// An attached image fades in with its first pixels and answers the pointer
// with a light wash (#11692).
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { ComposerAttachments } from "./ComposerAttachments";

const nothing = () => {};
function draw(previewUrl: string) {
  return createElement(ComposerAttachments, {
    items: [{ kind: "image", id: "i1", name: "plan.png", path: "", size: 12, mime: "image/png", previewUrl }],
    notice: null, uploadImage: async () => null,
    onAdd: nothing, onRemove: nothing, onNotice: nothing, onChangeCitation: nothing, onDisplayInChatBox: nothing,
  });
}

it.each(["load", "error"])("holds an attached image back until its %s event, then never again", (event) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    flushSync(() => root.render(draw("blob:first")));
    const image = host.querySelector("img")!;
    expect(image.classList).toContain("opacity-0");
    flushSync(() => image.dispatchEvent(new Event(event)));
    expect(image.classList).not.toContain("opacity-0");
    // the uploaded copy replaces the local one: no second fade
    flushSync(() => root.render(draw("blob:second")));
    expect(host.querySelector("img")!.classList).not.toContain("opacity-0");
  } finally {
    root.unmount();
    host.remove();
  }
});

it("lays a wash over the image under the pointer, out of the way of a press", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    flushSync(() => root.render(draw("blob:first")));
    const wash = host.querySelector("[data-chip-image-wash]")!;
    expect(wash.closest("button")!.classList).toContain("group/image");
    expect(wash.classList).toContain("pointer-events-none");
    expect(wash.classList).toContain("group-hover/image:opacity-[0.04]");
  } finally {
    root.unmount();
    host.remove();
  }
});
