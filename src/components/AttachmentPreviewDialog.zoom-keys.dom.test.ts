// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { AttachmentPreviewDialog } from "./AttachmentPreviewDialog";

const image = { src: "/attachments/photo.png", name: "photo.png" };

describe("image preview zoom keys", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLocale("en");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("leaves Cmd and equals to the window, with the image zoom unchanged", async () => {
    await act(async () => {
      root.render(createElement(AttachmentPreviewDialog, { image, onClose: () => {} }));
    });
    const fit = () => document.querySelector<HTMLButtonElement>('[aria-label="Fit to window (0)"]');
    expect(fit()?.textContent).toBe("100%");
    const event = new KeyboardEvent("keydown", { key: "=", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(event); });
    expect({ prevented: event.defaultPrevented, zoom: fit()?.textContent }).toEqual({ prevented: false, zoom: "100%" });
  });
});
