// @vitest-environment happy-dom
// File and diagram viewers (the reference design parity, 2026-10-16): Mermaid fits the
// column and opens full screen with pan, zoom and export; long table cells
// expand; tables open full screen and copy as CSV; PDF and XLSX files get an
// in-app preview.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as layout from "@/lib/interface-layout";
import * as store from "@/state/store-selector";
import type { AppState } from "@/state/store";
import { setLocale } from "@/lib/i18n";

const mermaid = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }));
vi.mock("mermaid", () => ({ default: mermaid }));
// the page Mermaid draws in needs a real browser: here it is called directly
vi.mock("@/lib/diagram-frame", () => ({
  renderDiagram: async (id: string, code: string, config: object) => {
    mermaid.initialize(config);
    return (await mermaid.render(id, code)).svg;
  },
}));

const pdf = vi.hoisted(() => {
  const renderPage = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
  const page = (text: string) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: renderPage,
    getTextContent: async () => ({ items: [{ str: text, hasEOL: false }] }),
  });
  const pages = [page("Introduction"), page("Facture électrique"), page("Annexe électrique")];
  const destroy = vi.fn();
  const doc = { numPages: pages.length, getPage: vi.fn(async (number: number) => pages[number - 1]), loadingTask: { destroy } };
  const getDocument = vi.fn(() => ({ promise: Promise.resolve(doc), destroy }));
  return { getDocument, renderPage, destroy, GlobalWorkerOptions: { workerPort: null as unknown } };
});
vi.mock("pdfjs-dist", () => ({ getDocument: pdf.getDocument, GlobalWorkerOptions: pdf.GlobalWorkerOptions, version: "9.9.9" }));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "/assets/pdf.worker.js" }));

import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { CodeBlock } from "./CodeBlock";
import { ChatMarkdown } from "./ChatMarkdown";
import { RichTable, tableModelFromDelimited } from "./RichTable";
import { FilePreviewButton, filePreviewKind } from "./TableFilePreview";
import { DiagramViewer } from "./DiagramViewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
// The PDF viewer is a lazy chunk (React.lazy and pdfjs): on a busy runner its
// first import takes longer than a few ticks, so wait for what it draws.
const settle = async (ready: () => boolean, ms = 4_000) => {
  const deadline = Date.now() + ms;
  while (!ready() && Date.now() < deadline) await flush();
};
const button = (label: string | RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((element) => {
  const name = element.getAttribute("aria-label") ?? element.textContent ?? "";
  return typeof label === "string" ? name === label : label.test(name);
});

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
});
beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("mermaid diagram fits the column", () => {
  it("scales a wide diagram to the column, flags small text and opens full screen", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
    vi.stubGlobal("innerHeight", 1000);
    mermaid.render.mockResolvedValue({ svg: '<svg id="d" width="100%" style="max-width: 3000px;" viewBox="0 0 3000 500"><g/></svg>' });
    await act(async () => root.render(createElement(ChatMarkdown, { text: "```mermaid\nflowchart LR\n  Wide-->Diagram\n```" })));
    await flush();
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({
      securityLevel: "strict",
      themeVariables: expect.objectContaining({ fontSize: expect.stringMatching(/px$/) }),
      flowchart: { useMaxWidth: true },
      sequence: { useMaxWidth: true },
      gantt: { useMaxWidth: true },
    }));
    // the 600 px frame less its 12 px of padding on each side: the whole drawing is in view (#10173)
    const fit = host.querySelector<HTMLElement>("[data-mermaid-fit]")!;
    expect(fit.dataset.mermaidFit).toBe("cramped");
    expect(fit.style.width).toBe("576px");
    expect(fit.style.height).toBe("96px");

    await act(async () => button("Open the diagram in full screen")!.click());
    await flush();
    expect(document.querySelector("dialog [data-diagram-content] svg")).not.toBeNull();
    expect(button("Export as SVG")).toBeDefined();
    expect(button("Export as PNG")).toBeDefined();
    expect(button("Copy diagram source")).toBeDefined();
  });

  it("keeps a small diagram at its natural size", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
    vi.stubGlobal("innerHeight", 1000);
    mermaid.render.mockResolvedValue({ svg: '<svg width="100%" viewBox="0 0 200 120"><g/></svg>' });
    await act(async () => root.render(createElement(ChatMarkdown, { text: "```mermaid\nflowchart LR\n  Small-->One\n```" })));
    await flush();
    const fit = host.querySelector<HTMLElement>("[data-mermaid-fit]")!;
    expect(fit.dataset.mermaidFit).toBe("fit");
    expect(fit.style.width).toBe("200px");
    expect(fit.style.height).toBe("120px");
  });
});

describe("diagram viewer", () => {
  it("zooms, fits and exports an SVG file", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn((blob: Blob) => { created.push(blob); return "blob:x"; }), revokeObjectURL: vi.fn() }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await act(async () => root.render(createElement(DiagramViewer, {
      svg: '<svg width="100%" viewBox="0 0 400 200"><g/></svg>', code: "graph TD\nA-->B", onClose: () => {}, returnFocus: null,
    })));
    const zoom = () => document.querySelector("dialog output")!.textContent;
    const before = zoom();
    await act(async () => button("Zoom in")!.click());
    expect(zoom()).not.toBe(before);
    await act(async () => button("Export as SVG")!.click());
    expect(created).toHaveLength(1);
    expect(created[0]!.type).toContain("image/svg+xml");
    expect(await created[0]!.text()).toContain('width="400" height="200"');
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Diagram exported");
  });
});

it("moves and hides contextual table and code actions in Customize mode", async () => {
  const { ConfirmProvider } = await import("./ConfirmProvider");
  const { UiCustomizeProvider, useUiCustomize } = await import("./ui-customize/UiCustomizeMode");
  let api!: ReturnType<typeof useUiCustomize>;
  function Probe() {
    api = useUiCustomize();
    return null;
  }
  const previous = interfaceLayoutChoice.get();
  try {
    interfaceLayoutChoice.set("grok");
    await act(async () => root.render(createElement(ConfirmProvider, null,
      createElement(UiCustomizeProvider, null, createElement(Probe),
        createElement(RichTable, { model: tableModelFromDelimited("Item,Count\n" + "Bolt,2\n".repeat(9))! }),
        createElement(CodeBlock, { code: "42", lang: "text" }),
      ))));
    act(() => api.begin());
    for (const [zone, id] of [["tableTools", "csv"], ["tableTools", "filter"], ["codeTools", "more"]] as const) {
      const items = () => [...host.querySelectorAll(`[data-ui-zone="${zone}"][data-ui-movable]`)]
        .map(node => node.getAttribute("data-ui-movable"));
      expect(items()).toContain(id);
      act(() => api.move(zone, id, 0));
      expect(items()[0]).toBe(id);
      act(() => api.hide(zone, id));
      expect(items()).not.toContain(id);
      act(() => api.restore(zone, id));
      expect(items()).toContain(id);
    }
    act(() => api.cancel());
  } finally {
    act(() => interfaceLayoutChoice.set(previous));
  }
});

it("reveals tools only for inline tables and untitled code when switching to a layout with contextual controls", async () => {
  const model = tableModelFromDelimited("Item,Count\nBolt,2")!;
  const previous = interfaceLayoutChoice.get();
  try {
    interfaceLayoutChoice.set("sagax");
    await act(async () => root.render(createElement("div", null,
      createElement(RichTable, { model }),
      createElement(CodeBlock, { code: "42", lang: "text" }),
      createElement(CodeBlock, { code: "42", lang: "text", title: "answer.txt" }),
    )));
    for (const layout of ["sagax", "claude", "dots"] as const) {
      act(() => interfaceLayoutChoice.set(layout));
      expect(host.querySelector("[data-reveal-tools]")).toBeNull();
      expect(host.querySelectorAll("[data-block-tools]")).toHaveLength(3);
    }
    act(() => interfaceLayoutChoice.set("grok"));
    expect(host.querySelector('[data-reveal-tools="table"] [data-block-tools]')).not.toBeNull();
    expect(host.querySelector('[data-reveal-tools="code"] [data-code-copy]')).not.toBeNull();
    expect(host.querySelector("[data-code-file]")!.closest("[data-reveal-tools]")).toBeNull();
    await act(async () => button("Open the table in full screen")!.click());
    expect(document.querySelector("dialog [data-block-tools]")).not.toBeNull();
    expect(document.querySelector("dialog [data-reveal-tools]")).toBeNull();
  } finally {
    act(() => interfaceLayoutChoice.set(previous));
  }
});

it("marks contextual table tools while a filter is active, even after blur", async () => {
  const model = tableModelFromDelimited("Region,Count\nNorth,1\n" + "South,2\n".repeat(8))!;
  const previous = interfaceLayoutChoice.get();
  try {
    interfaceLayoutChoice.set("grok");
    await act(async () => root.render(createElement(RichTable, { model })));
    const table = host.querySelector('[data-reveal-tools="table"]')!;
    const input = table.querySelector("input")!;
    const change = (value: string) => act(() => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.blur();
    });
    // An empty search field keeps focus even after the mouse leaves it.
    // Keep the rows still from pointer down through click on a link.
    const link = table.querySelector("tbody td")!.appendChild(document.createElement("a"));
    link.href = "#guide";
    act(() => input.focus());
    expect(table.hasAttribute("data-tools-pinned")).toBe(true);
    expect(table.querySelector("thead[data-block-head]")).not.toBeNull();
    act(() => link.focus());
    expect(table.hasAttribute("data-tools-pinned")).toBe(true);
    act(() => link.blur());
    expect(table.hasAttribute("data-tools-pinned")).toBe(false);
    link.remove();
    change("missing");
    expect(table.querySelector("tbody td > span")?.classList.contains("sticky")).toBe(true);
    change("North");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(table.hasAttribute("data-filtered")).toBe(true);
    change("");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(9);
    expect(table.hasAttribute("data-filtered")).toBe(false);
  } finally {
    act(() => interfaceLayoutChoice.set(previous));
  }
});

describe("markdown tables", () => {
  const long = "x".repeat(200);
  it("clamps a long cell and opens it whole", async () => {
    const model = tableModelFromDelimited(`Name,Notes\nAlpha,${long}\nBeta,short`)!;
    await act(async () => root.render(createElement(RichTable, { model })));
    const expand = button(/^Expand the cell value/)!;
    expect(expand).toBeDefined();
    expect(host.querySelectorAll("[aria-label^='Expand the cell value']")).toHaveLength(1);
    await act(async () => expand.click());
    const dialog = document.querySelector("dialog")!;
    expect(dialog.querySelector("h2")!.textContent).toBe("Notes");
    expect(dialog.textContent).toContain(long);
  });

  it("opens the table full screen and copies it as CSV", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const model = tableModelFromDelimited('Item,Price\n"Bolt, small",=1+1\nNut,2')!;
    await act(async () => root.render(createElement(RichTable, { model })));
    await act(async () => button("Open the table in full screen")!.click());
    expect(document.querySelector("dialog table")).not.toBeNull();
    await act(async () => button("Copy as CSV")!.click());
    expect(writeText).toHaveBeenCalledWith('Item,Price\r\n"Bolt, small",\'=1+1\r\nNut,2');
  });

  it("exposes an overflow scroll region with contrast surface tokens", async () => {
    const model = tableModelFromDelimited("A,B,C,D\none,two,three,four")!;
    await act(async () => root.render(createElement(RichTable, { model })));
    const scroll = host.querySelector("[data-table-scroll]");
    expect(scroll).not.toBeNull();
    expect(scroll!.className).toMatch(/overflow-auto/);
    const shell = host.querySelector('[data-testid="rich-table"]');
    expect(shell!.className).toMatch(/\bbg-panel\b/);
    expect(shell!.className).toMatch(/\btext-ink\b/);
    expect(host.querySelector('[data-testid="rich-table-rows"]')!.textContent).toBe("1 row");
    // Force a narrow host so the fade cue appears when columns overflow.
    host.style.width = "120px";
    await act(async () => {
      scroll!.dispatchEvent(new Event("scroll"));
      // ResizeObserver from the hook also fires on the next frame.
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
  });
});

describe("file previews", () => {
  const message = { threadId: "t", messageId: "m" };
  it("picks the preview from the file name", () => {
    expect(filePreviewKind("a.csv")).toBe("table");
    expect(filePreviewKind("a.TSV")).toBe("table");
    expect(filePreviewKind("Budget.xlsx")).toBe("xlsx");
    expect(filePreviewKind("Contrat.PDF")).toBe("pdf");
    expect(filePreviewKind("notes.md")).toBe("markdown");
    expect(filePreviewKind("guide.markdown")).toBe("markdown");
    expect(filePreviewKind("notes.txt")).toBeNull();
    expect(filePreviewKind("download", "/w/report.pdf")).toBe("pdf");
  });

  it("keeps page two and the draft when Escape dismisses only the Dots selection", async () => {
    vi.spyOn(layout, "useInterfaceLayout").mockReturnValue(layout.INTERFACE_LAYOUTS.dots);
    vi.spyOn(store, "useStoreSelector").mockImplementation(select => select({ bots: [{ id: "bot", threadId: "t" }] } as AppState));
    vi.spyOn(store, "useStoreDispatch").mockReturnValue(vi.fn());
    vi.stubGlobal("IntersectionObserver", undefined);
    vi.stubGlobal("Worker", class { terminate() {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new TextEncoder().encode("%PDF-1.7 test"))));
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
    await act(async () => root.render(createElement(FilePreviewButton, { path: "/w/Report.pdf", name: "Report.pdf", message })));
    await act(async () => button("View PDF: Report.pdf")!.click());
    await settle(() => !!button("Select area"));
    await act(async () => button("Next page")!.click());
    await settle(() => !!button("Select area"));
    const trigger = button("Select area")!;
    act(() => trigger.click());
    expect(document.querySelector("dialog:last-of-type h2")?.textContent).toBe("Report.pdf · Page 2");
    act(() => button("Whole page")!.click());
    const field = document.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Draft");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => { field.closest("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Page number"]')?.value).toBe("2");
    expect(document.activeElement).toBe(trigger);
    act(() => trigger.click());
    expect(document.querySelector("textarea")?.value).toBe("Draft");
    act(() => { document.querySelector("textarea")!.closest("dialog")!.dispatchEvent(new Event("cancel")); });
    await act(async () => button("Next page")!.click());
    await settle(() => !!button("Select area"));
    act(() => button("Select area")!.click());
    act(() => button("Whole page")!.click());
    expect(document.querySelector("textarea")?.value).toBe("");
  });

  it("opens a PDF in the in-app viewer: pages, zoom and search", async () => {
    vi.stubGlobal("Worker", class { terminate() {} });
    const fetchMock = vi.fn(async () => new Response(new TextEncoder().encode("%PDF-1.7 test"), { headers: { "content-type": "application/pdf" } }));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => root.render(createElement(FilePreviewButton, { path: "/w/Contrat.pdf", name: "Contrat.pdf", message })));
    await act(async () => button("View PDF: Contrat.pdf")!.click());
    await settle(() => document.querySelectorAll("[data-pdf-page]").length === 3);
    expect(fetchMock).toHaveBeenCalledWith("/api/threads/t/messages/m/file", expect.objectContaining({ method: "POST" }));
    // every pdf.js data file comes from the app, never the network
    const origin = new URL(document.baseURI).origin;
    expect(pdf.getDocument).toHaveBeenCalledWith(expect.objectContaining({
      enableXfa: false,
      cMapUrl: `${origin}/assets/pdfjs-9.9.9/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${origin}/assets/pdfjs-9.9.9/standard_fonts/`,
      wasmUrl: `${origin}/assets/pdfjs-9.9.9/wasm/`,
      iccUrl: `${origin}/assets/pdfjs-9.9.9/iccs/`,
    }));
    expect(document.querySelectorAll("[data-pdf-page]")).toHaveLength(3);
    // a browser has no desktop bridge: no Open in default app
    expect(button("Open Contrat.pdf in the default app")).toBeFalsy();
    expect(document.querySelector("dialog h2")!.textContent).toBe("Contrat.pdf");

    const zoom = () => document.querySelector("dialog output")!.textContent;
    const before = zoom();
    await act(async () => button("Zoom in")!.click());
    expect(zoom()).not.toBe(before);

    const search = document.querySelector<HTMLInputElement>("#pdf-viewer-search")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(search, "electrique");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => search.form!.requestSubmit());
    await flush();
    expect(document.querySelector("dialog form[role=search] [role=status]")!.textContent).toBe("2 found, page 2");
  });

  it("opens the PDF in the default app through the desktop bridge (bytes only)", async () => {
    vi.stubGlobal("Worker", class { terminate() {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new TextEncoder().encode("%PDF-1.7 test"), { headers: { "content-type": "application/pdf" } })));
    const openPdf = vi.fn(async () => true);
    (window as { ogb?: unknown }).ogb = { openPdf };
    try {
      await act(async () => root.render(createElement(FilePreviewButton, { path: "/w/Contrat.pdf", name: "Contrat.pdf", message })));
      await act(async () => button("View PDF: Contrat.pdf")!.click());
      await settle(() => document.querySelectorAll("[data-pdf-page]").length === 3);
      await act(async () => button("Open Contrat.pdf in the default app")!.click());
      await settle(() => openPdf.mock.calls.length === 1);
      const [bytes, name] = openPdf.mock.calls[0] as unknown as [Uint8Array, string];
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(new TextDecoder().decode(bytes)).toBe("%PDF-1.7 test");
      expect(name).toBe("Contrat.pdf");

      openPdf.mockRejectedValueOnce(new Error("No app on this computer could open the PDF"));
      await act(async () => button("Open Contrat.pdf in the default app")!.click());
      await settle(() => document.querySelector("dialog [role=alert]") !== null);
      expect(document.querySelector("dialog [role=alert]")!.textContent).toContain("Could not open this PDF in another app");
    } finally {
      delete (window as { ogb?: unknown }).ogb;
    }
  });

  it("refuses bytes that are not a PDF", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>nope</html>")));
    await act(async () => root.render(createElement(FilePreviewButton, { path: "/w/fake.pdf", name: "fake.pdf", message })));
    await act(async () => button("View PDF: fake.pdf")!.click());
    await settle(() => document.querySelector("dialog [role=alert]") !== null);
    expect(document.querySelector("dialog [role=alert]")!.textContent).toContain("not a readable PDF");
  });

  it("offers a table preview for a workbook and nothing for other files", async () => {
    await act(async () => root.render(createElement("div", null,
      createElement(FilePreviewButton, { path: "/w/Budget.xlsx", name: "Budget.xlsx", message }),
      createElement(FilePreviewButton, { path: "/w/notes.txt", name: "notes.txt", message }))));
    expect(host.querySelectorAll("button")).toHaveLength(1);
    expect(button("Preview table: Budget.xlsx")).toBeDefined();
  });
});

it("evicts older diagrams when their combined SVG exceeds eight MiB", async () => {
  mermaid.render.mockClear().mockResolvedValue({ svg: `<svg><!--${"界".repeat(1500000)}--></svg>` });
  for (const label of ["First", "Second", "First"]) {
    await act(async () => root.render(createElement(ChatMarkdown, { text: "```mermaid\nflowchart LR\n  Budget-->" + label + "\n```" })));
    await flush();
    await act(async () => root.render(null));
  }
  expect(mermaid.render).toHaveBeenCalledTimes(3);
});
