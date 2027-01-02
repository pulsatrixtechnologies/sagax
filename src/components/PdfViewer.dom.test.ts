// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { defaultUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import { ConfirmProvider } from "./ConfirmProvider";
import { UiCustomizeChrome, UiCustomizeContextMenu, UiCustomizeProvider } from "./ui-customize";
import { PdfViewer } from "./PdfViewer";

const bytes = new TextEncoder().encode("%PDF-1.7\nfixture");
vi.mock("@/lib/message-file", () => ({
  requestMessageFile: async () => new Response(bytes),
  useLocalFileSave: () => ({ state: "idle" }),
}));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerPort: {} },
  version: "5.0.0",
  getDocument: () => ({ destroy() {}, promise: Promise.resolve({
    numPages: 2, loadingTask: { destroy() {} },
    getPage: async () => ({ getViewport: () => ({ width: 600, height: 800 }) }),
    getData: async () => bytes,
  }) }),
}));

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
async function openPdf() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setLocale("en");
  root = createRoot(host);
  await act(async () => root.render(createElement(ConfirmProvider, null, createElement(UiCustomizeProvider, null,
    createElement(UiCustomizeChrome, {}), createElement(UiCustomizeContextMenu),
    createElement(PdfViewer, { path: "sample.pdf", name: "sample.pdf", message: { threadId: "chat", messageId: "file" }, returnFocus: null, onClose: () => {} }),
  ))));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(document.querySelector("[data-pdf-page]")).toBeTruthy();
}
afterEach(async () => {
  await act(async () => root.unmount());
  setUiLayout(defaultUiLayout());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const printButton = () => document.querySelector<HTMLButtonElement>('header button[aria-label="Print PDF"]');

it("prints the whole file on demand and releases it on close", async () => {
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:sample");
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  await openPdf();
  expect(printButton()).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  await act(async () => printButton()!.click());
  const frame = document.querySelector<HTMLIFrameElement>('iframe[src="blob:sample"]')!;
  // The DOM runner does not load native PDF frames.
  const print = vi.fn();
  Object.defineProperty(frame, "contentWindow", { value: { print } });
  await act(async () => { frame.dispatchEvent(new Event("load")); });
  expect(print).toHaveBeenCalledOnce();
  await act(async () => printButton()!.click());
  expect(print).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledOnce();
  const blob = create.mock.calls[0]![0] as Blob;
  expect(blob.type).toBe("application/pdf");
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  await act(async () => root.render(null));
  expect(revoke).toHaveBeenCalledWith("blob:sample");
});

it("moves Print after Save and hides it through Customize", async () => {
  await openPdf();
  const dialog = document.querySelector("dialog[open]")!;
  await act(async () => {
    printButton()!.dispatchEvent(new MouseEvent("contextmenu", { button: 2, bubbles: true, cancelable: true }));
  });
  const click = async (selector: string) => {
    const button = dialog.querySelector<HTMLElement>(selector);
    expect(button, selector).toBeTruthy();
    await act(async () => button!.click());
  };
  await click("[data-ui-customize-menu-id=print] [role=menuitem]");
  await act(async () => {
    dialog.querySelector("[data-ui-movable=print]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
  expect([...dialog.querySelectorAll("[data-ui-zone=pdfTools]")].map(node => node.getAttribute("data-ui-movable"))).toEqual(["save", "print"]);
  await click("[data-ui-movable-hide=print]");
  expect(printButton()).toBeNull();
  await click("[data-ui-customize-restore=print]");
  await click("[data-ui-customize-save]");
  expect(printButton()).toBeTruthy();
});

it("keeps keyboard focus and ignores repeat presses while the PDF loads", async () => {
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:sample");
  await openPdf();
  const button = printButton()!;
  button.focus();
  await act(async () => button.click());
  expect(button.disabled).toBe(false);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(button);
  await act(async () => button.click());
  expect(create).toHaveBeenCalledOnce();
});

it("keeps Open focused and ignores repeated activation until the desktop answers", async () => {
  const pending = Promise.withResolvers<void>();
  const openPdfFile = vi.fn(() => pending.promise);
  vi.stubGlobal("ogb", { openPdf: openPdfFile });
  await openPdf();
  const button = document.querySelector<HTMLButtonElement>("[data-ui-movable=open] button")!;
  button.focus();
  await act(async () => button.click());
  expect(button.disabled).toBe(false);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(button);
  await act(async () => button.click());
  expect(openPdfFile).toHaveBeenCalledOnce();
  await act(async () => pending.resolve());
  expect(button.getAttribute("aria-disabled")).not.toBe("true");
  expect(document.activeElement).toBe(button);
});
