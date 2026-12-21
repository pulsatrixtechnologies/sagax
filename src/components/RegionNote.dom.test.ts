// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import { liveBrowserViewProps } from "@/testing/live-browser-view-props";
import type { Bot } from "@/state/store";
import { LiveBrowserView } from "./BrowserPanel.tsx-parts/LiveBrowserView";
import { BrowserRegionNote, PdfRegionNote } from "./RegionNote";

const dispatch = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn());
vi.mock("@/state/store-selector", () => ({ useStoreDispatch: () => dispatch, useStoreSelector: () => true }));
vi.mock("@/lib/interface-layout", () => ({ useInterfaceLayout: () => ({ regionNotes: true }) }));
vi.mock("@/lib/composer-attachments", async original => ({
  ...await original<typeof import("@/lib/composer-attachments")>(), imageAttachmentFromFile: upload,
}));

afterEach(() => { document.documentElement.removeAttribute("data-skin"); vi.clearAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("keeps the original frame and destination across updates, sends only the crop and preserves a refused note", async () => {
  document.documentElement.setAttribute("data-skin", "dots-dark");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (id: string, data?: string) => act(() => root.render(createElement(BrowserRegionNote, {
    bot: { id, threadId: "thread-" + id }, title: "Weekly inventory", url: "https://example.org/report", frame: data ? { seq: 1, data } : null,
  })));
  try {
    render("first");
    expect(host.querySelector("button")).toBeNull();
    render("first", "AAAA");
    act(() => host.querySelector("button")!.click());
    render("second", "BBBB");
    const dialog = document.querySelector("dialog")!;
    const image = dialog.querySelector("img")!;
    expect(image.src).toContain("base64,AAAA");
    Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 400 } });
    const surface = image.parentElement!;
    surface.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
    surface.setPointerCapture = () => {};
    const pointer = (type: string, clientX: number, clientY: number) => act(() => {
      surface.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { button: 0, isPrimary: true, pointerId: 1, clientX, clientY }));
    });
    pointer("pointerdown", 100, 50);
    pointer("pointerup", 300, 150);
    expect(dialog.querySelector("[role=status]")?.textContent).toBe(t("regionNote.selected") + " · Weekly inventory");
    expect(dialog.querySelector(`[aria-label="${t("viewer.zoomIn")}"]`)).toBeNull();
    const note = dialog.querySelector("textarea")!;
    expect(document.activeElement).toBe(note);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "Check this row");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(done => done(new Blob(["crop"])));
    for (const [status, key] of [[413, "regionNote.error.large"], [500, "regionNote.error.upload"]] as const) {
      upload.mockRejectedValueOnce({ status });
      await act(async () => { note.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); });
      expect(dialog.querySelector("[role=alert]")?.textContent).toBe(t(key));
      expect(note.value).toBe("Check this row");
      expect(dispatch).not.toHaveBeenCalled();
    }
    upload.mockResolvedValue({ kind: "image", path: "region.png", name: "region.png" });
    await act(async () => { Array.from(dialog.querySelectorAll("button")).find(button => button.textContent === t("screenMarks.send"))!.click(); });
    expect(drawImage).toHaveBeenCalledWith(image, 200, 100, 400, 200, 0, 0, 400, 200);
    expect(dispatch).toHaveBeenCalledOnce();
    const action = dispatch.mock.calls[0]![0];
    expect(action).toMatchObject({ type: "send", busyMode: "steer", botId: "first", threadId: "thread-first" });
    expect(action.text).toContain("Weekly inventory\nhttps://example.org/report\nCheck this row");
    expect(action.text).toContain('<attached-image path="region.png"');
    act(() => { action.onError(); });
    expect(dialog.querySelector("textarea")?.value).toBe("Check this row");
    expect(dialog.querySelector("[role=alert]")?.textContent).toBe(t("regionNote.error.send"));
    act(() => action.onSent());
    expect(document.querySelector("dialog")).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("sends the whole active untitled tab from the browser toolbar and drops a masked frame", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const bot = { id: "bot", threadId: "thread" } as Bot;
  const url = "https://example.org/report";
  const render = (masked: boolean) => act(() => root.render(createElement(LiveBrowserView, liveBrowserViewProps(bot, {
    masked, frame: { viewerId: "viewer", generation: 1, seq: 1, data: "AAAA" },
    tabs: [{ active: false, title: "Other", tabId: "a", url: "https://example.org" }, { active: true, title: " ", tabId: "b", url }],
  }))));
  const trigger = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t("regionNote.browser")}"]`);
  const toggle = () => act(() => document.querySelector<HTMLButtonElement>("dialog header button")!.click());
  try {
    render(false);
    act(() => trigger()!.click());
    expect(document.querySelector("dialog h2")?.textContent).toBe(url);
    toggle();
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    toggle();
    expect(document.querySelector("textarea")).toBeNull();
    toggle();
    const image = document.querySelector("dialog img")!;
    Object.defineProperties(image, { naturalWidth: { value: 640 }, naturalHeight: { value: 480 } });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(done => done(new Blob(["page"])));
    upload.mockResolvedValue({ kind: "image", path: "region.png", name: "region.png" });
    const field = document.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "**Note**");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); });
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 640, 480, 0, 0, 640, 480);
    expect(dispatch.mock.calls[0]![0].text).toContain(url + "\n**Note**");
    act(() => dispatch.mock.calls[0]![0].onSent());
    expect(document.querySelector("dialog")).toBeNull();
    act(() => trigger()!.click());
    toggle();
    const next = document.querySelector("textarea")!;
    expect(next.value).toBe("");
    let finish!: () => void;
    upload.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ kind: "image", path: "region.png", name: "region.png" });
    }));
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(next, "Pending");
      next.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { next.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); });
    render(true);
    await act(async () => finish());
    expect(trigger()).toBeNull();
    expect(document.querySelector("dialog")).toBeNull();
    expect(dispatch).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

describe("PDF region editor", () => {
  function openPage(skin = "dots-light") {
    document.documentElement.setAttribute("data-skin", skin);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const pages = document.createElement("div");
    pages.innerHTML = '<div data-pdf-page="1"><canvas data-rendered="true"></canvas></div>';
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(createElement(PdfRegionNote, {
      root: { current: pages }, page: 1, name: "Inventory.pdf", threadId: "thread",
    })));
    act(() => host.querySelector("button")!.click());
    const dialog = document.querySelector("dialog")!;
    return { dialog, image: dialog.querySelector("img")!, close: () => { act(() => root.unmount()); host.remove(); } };
  }

  it("keeps the original PDF size and source status outside the Dots skin", () => {
    const { dialog, image, close } = openPage("claude-light");
    try {
      act(() => Array.from(dialog.querySelectorAll("button")).find(b => b.textContent === t("regionNote.whole"))!.click());
      for (const key of ["viewer.zoomIn", "viewer.zoomOut", "viewer.fit"] as const) {
        expect(dialog.querySelector(`[aria-label="${t(key)}"]`)).toBeNull();
      }
      expect(image.style.width).toBe("");
      expect(image.classList.contains("ring-hairline")).toBe(false);
      expect(dialog.querySelector("[role=status]")?.textContent)
        .toBe(t("regionNote.selected") + " · " + dialog.querySelector("h2")?.textContent);
    } finally { close(); }
  });

  it("defines the edge of a white page on a light surface", () => {
    const { image, close } = openPage();
    try {
      expect(image.classList.contains("ring-hairline")).toBe(true);
    } finally { close(); }
  });

  it("keeps the source in the title alone after selection", () => {
    const { dialog, close } = openPage();
    try {
      act(() => Array.from(dialog.querySelectorAll("button")).find(b => b.textContent === t("regionNote.whole"))!.click());
      expect(dialog.querySelector("h2")?.textContent).toContain("Inventory.pdf");
      expect(dialog.querySelector("[role=status]")?.textContent).toBe(t("regionNote.selected"));
    } finally { close(); }
  });

  it("zooms and fits the page without losing the selected area", () => {
    const { dialog, image, close } = openPage();
    const click = (label: string) => act(() => dialog.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
    try {
      click(t("viewer.zoomIn"));
      expect(dialog.textContent).toContain("110%");
      const surface = image.parentElement!;
      surface.getBoundingClientRect = () => new DOMRect(-100, 20, 800, 400);
      surface.setPointerCapture = () => {};
      for (const [type, clientX, clientY] of [["pointerdown", 100, 120], ["pointerup", 500, 320]] as const) {
        act(() => { surface.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), {
          button: 0, isPrimary: true, pointerId: 1, clientX, clientY,
        })); });
      }
      click(t("viewer.zoomOut"));
      expect(dialog.textContent).toContain("100%");
      click(t("viewer.zoomIn"));
      click(t("viewer.fit"));
      expect(dialog.textContent).toContain("100%");
      expect(surface.querySelector("div")?.style).toMatchObject({ left: "25%", top: "25%", width: "50%", height: "50%" });
    } finally { close(); }
  });
});
