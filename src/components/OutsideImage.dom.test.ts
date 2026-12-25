// @vitest-environment happy-dom
// A picture the page may not load itself stands where the <img> stood, in a
// frame of its own. The frame's page is played by a document here; the real
// one is in scripts/testing/outside-addresses-ui.e2e.test.ts.
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OutsideImage } from "./OutsideImage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SRC = "https://pictures.example.test/note.png";
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const show = (props: ComponentProps<typeof OutsideImage>) => act(async () => root.render(createElement(OutsideImage, props)));
/** The frame opens on `pathname`; gives the page it holds. */
async function open(pathname: string) {
  const frame = host.querySelector("iframe")!;
  const page = document.implementation.createHTMLDocument("");
  Object.defineProperty(page, "location", { value: { pathname } });
  Object.defineProperty(frame, "contentDocument", { value: page });
  await act(async () => frame.dispatchEvent(new Event("load")));
  return page;
}

it("is a plain image for what the page draws itself", async () => {
  await show({ src: "/api/attachments/a.png", alt: "A" });
  expect(host.children).toHaveLength(1);
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/a.png");
});

it("puts an outside picture in its frame, never in the page, and reports its size", async () => {
  const onLoad = vi.fn();
  await show({ src: SRC, alt: "A note", sizing: "natural", onLoad });
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("A note");
  const image = (await open("/outside-picture.html")).querySelector("img")!;
  expect(image.getAttribute("src")).toBe(SRC);
  expect(image.referrerPolicy).toBe("no-referrer");
  Object.defineProperties(image, { naturalWidth: { value: 300 }, naturalHeight: { value: 150 } });
  await act(async () => image.onload!(new Event("load")));
  expect(onLoad.mock.calls[0]![0].currentTarget).toBe(image);
  expect(host.querySelector<HTMLElement>('[role="img"]')!.getAttribute("style")).toContain("aspect-ratio: 2");
});

it("says the picture failed when it does, or when the frame opened another page", async () => {
  const onError = vi.fn();
  await show({ src: SRC, onError });
  const page = await open("/outside-picture.html");
  await act(async () => { (page.querySelector("img")!.onerror as () => void)(); });
  expect(onError).toHaveBeenCalledTimes(1);
  await show({ src: `${SRC}?2`, onError });
  const other = await open("/index.html");
  expect(other.querySelector("img")).toBeNull();
  expect(onError).toHaveBeenCalledTimes(2);
});
