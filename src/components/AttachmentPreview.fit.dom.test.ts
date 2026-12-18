// @vitest-environment happy-dom
import { act, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AttachmentThumbnail } from "./AttachmentPreview";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

function ratio(frame: HTMLElement | null): number {
  return Number.parseFloat(frame?.style.aspectRatio ?? "");
}

function renderLoaded(name: string, naturalWidth: number, naturalHeight: number) {
  flushSync(() => root.render(createElement(AttachmentThumbnail, {
    image: { src: `/api/threads/t/messages/m/files/f?name=${encodeURIComponent(name)}`, name },
    onPreview: () => undefined,
  })));
  const img = host.querySelector("img")!;
  Object.defineProperty(img, "naturalWidth", { value: naturalWidth });
  Object.defineProperty(img, "naturalHeight", { value: naturalHeight });
  act(() => img.dispatchEvent(new Event("load")));
  return img;
}

describe("a message picture shows whole (#8108)", () => {
  it("fits a wide screenshot instead of cropping it, at the picture's own ratio", () => {
    const img = renderLoaded("composer.png", 2000, 600);
    expect(img.className).toContain("object-contain");
    expect(img.className).not.toContain("object-cover");
    const frame = host.querySelector("span[style]") as HTMLElement | null;
    expect(ratio(frame)).toBeCloseTo(2000 / 600, 6);
  });

  it("fits a very tall screenshot at its own ratio too", () => {
    const img = renderLoaded("tall.png", 500, 3000);
    expect(img.className).toContain("object-contain");
    const frame = host.querySelector("span[style]") as HTMLElement | null;
    expect(ratio(frame)).toBeCloseTo(500 / 3000, 6);
  });

  it("shows a small image whole without stretching it", () => {
    const img = renderLoaded("icon.png", 64, 64);
    expect(img.className).toContain("object-contain");
    const frame = host.querySelector("span[style]") as HTMLElement | null;
    expect(ratio(frame)).toBeCloseTo(1, 6);
  });

  it("keeps showing a GIF whole as before", () => {
    const img = renderLoaded("clip.gif", 320, 180);
    expect(img.className).toContain("object-contain");
    const frame = host.querySelector("span[style]") as HTMLElement | null;
    expect(ratio(frame)).toBeCloseTo(320 / 180, 6);
  });
});