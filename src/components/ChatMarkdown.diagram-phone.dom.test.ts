// @vitest-environment happy-dom
// #10754: on a phone's column a diagram's words are 11 px or more. The kinds
// that cannot close up move sideways in their own frame; any other drawing with
// smaller words offers Expand under it.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { ChatMarkdown } from "./ChatMarkdown";

const draw = vi.hoisted(() => vi.fn());
vi.mock("@/lib/diagram-frame", () => ({
  renderDiagram: async (_id: string, code: string, config: object) => draw(code, config),
  warmDiagramRenderer: () => {},
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A wide drawing whose smallest words are 10 units, as the drawing page measured them. */
const WIDE = '<svg data-text-px="10" width="100%" viewBox="0 0 900 300"><g/></svg>';
let host: HTMLDivElement;
let root: Root;
let width = 330;
let resized: (() => void)[] = [];
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); }); };
const show = async (source: string) => { await act(async () => root.render(createElement(ChatMarkdown, { text: `\`\`\`mermaid\n${source}\n\`\`\`` }))); await flush(); };
const drawing = () => host.querySelector<HTMLElement>("[data-mermaid-fit]")!;
const pan = () => host.querySelector<HTMLElement>("[data-diagram-pan]");
const under = () => host.querySelector<HTMLElement>("[data-diagram-expand-under]");
const textPx = () => (Number.parseFloat(drawing().style.width) / 900) * 10;

beforeEach(() => {
  setLocale("en");
  width = 330;
  resized = [];
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { resized.push(run); } observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  draw.mockReset().mockResolvedValue(WIDE);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a diagram on a phone (#10754)", () => {
  it.each([
    ["gantt", "gantt\n  title Gantt"],
    ["timeline", "---\ntitle: Plan\n---\n%% notes\ntimeline\n  2024 : Timeline"],
    ["journey", "%%{init: {'theme': 'forest'}}%%\njourney\n  title Journey"],
    ["gitGraph", "gitGraph\n  commit"],
    ["flowchart", "flowchart TD\n  Phone-->A\n  Phone-->B"],
    ["graph", "graph TD\n  Graph-->A"],
  ])("draws a wide %s at 11 px or more, moving sideways in its own frame", async (_kind, source) => {
    await show(source);
    expect(textPx()).toBeGreaterThanOrEqual(11);
    expect(pan()).not.toBeNull();
    expect(pan()!.classList.contains("overflow-x-auto")).toBe(true);
    // reached by the keyboard, and named
    expect(pan()!.tabIndex).toBe(0);
    expect(pan()!.getAttribute("aria-label")).toBeTruthy();
    expect(under()).toBeNull();
  });

  it("uses SVG labels so a many-branch flowchart keeps its leaves inside the drawing", async () => {
    const branches = Array.from({ length: 10 }, (_, i) => "Start-->Step" + i).join("\n");
    await show("flowchart TD\n" + branches);
    expect(draw.mock.calls.at(-1)![1].htmlLabels).toBe(false);
    width = 760;
    await act(async () => resized.forEach((measure) => measure()));
    await flush();
    expect(draw.mock.calls.at(-1)![1].htmlLabels).toBeUndefined();
  });

  it("keeps a wide timeline clickable while it pans", async () => {
    await show("timeline\n  2024 : Open");
    const target = drawing().querySelector("button");
    expect(target).toBeTruthy();
    await act(async () => { target!.click(); await import("./DiagramViewer"); });
    expect(document.querySelector("dialog")).toBeTruthy();
  });

  it("offers Expand under a drawing that cannot move and reads under 11 px", async () => {
    // 330 - 24 of padding over 400 is 0.77 of its size: 7.7 px words
    draw.mockResolvedValue('<svg data-text-px="10" width="100%" viewBox="0 0 400 300"><g/></svg>');
    await show('pie\n  "Pie" : 1');
    expect(pan()).toBeNull();
    expect(under()!.textContent).toContain("Expand");
    expect(under()!.closest("[data-mermaid-fit]")).toBeNull();
    expect(drawing().textContent).not.toContain("Expand");
  });

  it("leaves a readable drawing without a second way to open it", async () => {
    draw.mockResolvedValue('<svg data-text-px="14" width="100%" viewBox="0 0 200 120"><g/></svg>');
    await show("flowchart LR\n  Small-->Done");
    expect(pan()).toBeNull();
    expect(under()).toBeNull();
  });

  it("spaces a Gantt chart's dates by laying it out wider, on a phone only", async () => {
    await show("gantt\n  title Dates");
    expect(draw.mock.calls.at(-1)![1].gantt.useWidth).toBeGreaterThan(800);
    width = 760;
    await act(async () => resized.forEach((measure) => measure()));
    await flush();
    expect(draw.mock.calls.at(-1)![1].gantt.useWidth).toBeUndefined();
  });

  it("opens a drawing again where it was moved to, focus included, when its reply settles", async () => {
    const source = "timeline\n  2024 : Settling";
    await show(source);
    pan()!.focus();
    pan()!.scrollLeft = 300;
    await act(async () => { pan()!.dispatchEvent(new Event("scroll")); });
    // the live bubble gives way to the settled message: another component
    await act(async () => root.unmount());
    root = createRoot(host);
    await show(source);
    expect(pan()!.scrollLeft).toBe(300);
    expect(document.activeElement).toBe(pan());
    // another drawing starts at its beginning
    await act(async () => root.unmount());
    root = createRoot(host);
    await show("timeline\n  2024 : Another");
    expect(pan()!.scrollLeft).toBe(0);
  });

  it("changes nothing on a wide column", async () => {
    width = 760;
    await show("timeline\n  2024 : Wide column");
    expect(pan()).toBeNull();
    expect(under()).toBeNull();
    expect(drawing().style.width).toBe("736px");
  });
});
