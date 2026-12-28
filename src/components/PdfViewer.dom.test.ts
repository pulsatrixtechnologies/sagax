// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { defaultUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import { hideInZone, moveInZone } from "@/lib/ui-layout/draft";
import { ConfirmProvider } from "./ConfirmProvider";
import { UiCustomizeProvider } from "./ui-customize";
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
  setUiLayout(moveInZone(defaultUiLayout(), "pdfTools", "print", 2));
  await openPdf();
  expect([...document.querySelectorAll("[data-ui-zone=pdfTools]")].map(node => node.getAttribute("data-ui-movable"))).toEqual(["save", "print"]);
  await act(async () => setUiLayout(hideInZone(defaultUiLayout(), "pdfTools", "print")));
  expect(printButton()).toBeNull();
});
