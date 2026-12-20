// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import { BrowserRegionNote } from "./RegionNote";

const dispatch = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn());
vi.mock("@/state/store-selector", () => ({ useStoreDispatch: () => dispatch }));
vi.mock("@/lib/interface-layout", () => ({ useInterfaceLayout: () => ({ regionNotes: true }) }));
vi.mock("@/lib/composer-attachments", async original => ({
  ...await original<typeof import("@/lib/composer-attachments")>(), imageAttachmentFromFile: upload,
}));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("keeps the original frame and destination across updates, sends only the crop and preserves a refused note", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (id: string, data?: string) => act(() => root.render(createElement(BrowserRegionNote, {
    bot: { id, threadId: "thread-" + id }, title: "Weekly inventory", frame: data ? { seq: 1, data } : null,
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
    const note = dialog.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "Check this row");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(done => done(new Blob(["crop"])));
    upload.mockResolvedValue({ kind: "image", path: "region.png", name: "region.png" });
    await act(async () => { Array.from(dialog.querySelectorAll("button")).find(button => button.textContent === t("screenMarks.send"))!.click(); });
    expect(drawImage).toHaveBeenCalledWith(image, 200, 100, 400, 200, 0, 0, 400, 200);
    expect(dispatch).toHaveBeenCalledOnce();
    const action = dispatch.mock.calls[0]![0];
    expect(action).toMatchObject({ type: "send", botId: "first", threadId: "thread-first" });
    expect(action.text).toContain("Check this row");
    expect(action.text).toContain('<attached-image path="region.png"');
    act(() => { action.onError(); });
    expect(dialog.querySelector("textarea")?.value).toBe("Check this row");
    expect(dialog.querySelector("[role=alert]")).toBeTruthy();
    act(() => action.onSent());
    expect(document.querySelector("dialog")).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
