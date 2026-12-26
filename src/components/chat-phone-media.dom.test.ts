// @vitest-environment happy-dom
// #10173, #10174: what a phone's column changes once the page is laid out:
// a chart and a diagram that follow the skin and the width, the way to open a
// small drawing, the row of pictures, and a reply that keeps its size.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHAT_BUBBLE_TEXT_CLASS } from "@/lib/chat-bubble-width";
import { CHART_PALETTE } from "@/lib/chart-palette";
import { setLocale } from "@/lib/i18n";
import { resetLivePace } from "@/lib/stream-pacer";
import { StreamingPreview } from "@/state/store";
import { AttachmentGallery } from "./AttachmentGallery";
import { ChatMarkdown } from "./ChatMarkdown";
import { LiveReply } from "./LiveReply";

const draw = vi.hoisted(() => vi.fn());
vi.mock("@/lib/diagram-frame", () => ({
  renderDiagram: async (_id: string, code: string, config: { theme: string; themeVariables: Record<string, string> }) => draw(code, config),
  warmDiagramRenderer: () => {},
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let width = 330;
let resized: (() => void)[] = [];
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); }); };
const show = async (text: string) => { await act(async () => root.render(createElement(ChatMarkdown, { text }))); await flush(); };
const resize = async (next: number) => { width = next; await act(async () => resized.forEach((measure) => measure())); await flush(); };
// a sheet for every element: happy-dom does not hand a custom property down
const sheet = document.createElement("style");
const wear = (tokens: Record<string, string>) => { sheet.textContent = `* { ${Object.entries(tokens).map(([name, value]) => `${name}: ${value};`).join(" ")} }`; document.head.append(sheet); };
const CLAY = { "--color-inset": "#fafafa", "--color-ink": "#0b0b0b", "--color-unread": "#ba5b3c", "--color-warning": "#825400", "--color-success": "#1a6943", "--color-danger": "#af2834", "--code-color-scheme": "light" };
const BLUE = { ...CLAY, "--color-inset": "#f8f8f8", "--color-unread": "#0369cd" };
const flowchart = (name: string) => `\`\`\`mermaid\nflowchart LR\n  ${name}-->Done\n\`\`\``;

beforeEach(() => {
  setLocale("en");
  resetLivePace();
  width = 330;
  resized = [];
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { resized.push(run); } observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  draw.mockReset().mockResolvedValue('<svg width="100%" viewBox="0 0 200 120"><g/></svg>');
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sheet.remove();
  document.documentElement.removeAttribute("data-skin");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a chart follows the skin (#10173)", () => {
  const bars = '```chart\n{"type":"bar","labels":["A","B"],"series":[{"name":"One","values":[1,2]},{"name":"Two","values":[2,1]}]}\n```';
  const fills = () => [...new Set([...host.querySelectorAll('svg[role="img"] rect[rx]')].map((bar) => bar.getAttribute("fill")))];

  it("draws its first series in the skin's own colour, and again when the skin changes", async () => {
    wear(CLAY);
    await show(bars);
    expect(fills()[0]).not.toBe(CHART_PALETTE.light[0]);
    const clay = fills();
    wear(BLUE);
    await act(async () => document.documentElement.setAttribute("data-skin", "other"));
    await flush();
    expect(fills()[0]).toBe("#0369cd");
    expect(fills()).not.toEqual(clay);
  });
});

describe("a diagram follows the skin and its column (#10173)", () => {
  it("keeps one drawing by skin: the colours are part of its key", async () => {
    wear(CLAY);
    await show(flowchart("Skins"));
    expect(draw).toHaveBeenCalledTimes(1);
    wear(BLUE);
    await act(async () => document.documentElement.setAttribute("data-skin", "other"));
    await flush();
    expect(draw).toHaveBeenCalledTimes(2);
    expect(draw.mock.calls[1]![1].themeVariables.background).toBe("#f8f8f8");
    // back to the first skin: its drawing was kept
    wear(CLAY);
    await act(async () => document.documentElement.setAttribute("data-skin", "first"));
    await flush();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it("reads down in a phone's column, side to side in a wide one, and is drawn again when the column changes", async () => {
    await show(flowchart("Turned"));
    expect(draw.mock.calls.at(-1)![0]).toContain("flowchart TB");
    await resize(700);
    expect(draw.mock.calls.at(-1)![0]).toContain("flowchart LR");
    expect(draw).toHaveBeenCalledTimes(2);
    // a few pixels change nothing
    await resize(690);
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it("offers Expand under a drawing too small to read, never over it, and only then", async () => {
    const under = () => [...host.querySelectorAll("button")].filter((button) => button.textContent === "Expand" && !button.closest("[data-mermaid-fit]") && button.getAttribute("aria-label") !== "Open the diagram in full screen");
    draw.mockResolvedValue('<svg width="100%" viewBox="0 0 3000 500"><g/></svg>');
    await show(flowchart("Tiny"));
    expect(host.querySelector<HTMLElement>("[data-mermaid-fit]")!.dataset.mermaidFit).toBe("cramped");
    expect(under()).toHaveLength(1);
    expect(host.querySelector("[data-mermaid-fit]")!.textContent).toBe("");
    draw.mockResolvedValue('<svg width="100%" viewBox="0 0 200 120"><g/></svg>');
    await show(flowchart("Readable"));
    expect(under()).toHaveLength(0);
  });
});

describe("a reply keeps its size when it is done (#10178)", () => {
  it("is written in the settled bubble's type, which a diagram's size is read from", async () => {
    await act(async () => root.render(createElement(StreamingPreview, { streaming: { t1: "Hello there" } }, createElement(LiveReply, { threadId: "t1", botId: "b1" }))));
    await flush();
    const bubble = host.querySelector("[data-live-reply] [data-chat-bubble]")!;
    for (const name of CHAT_BUBBLE_TEXT_CLASS.split(" ")) expect(bubble.classList.contains(name), name).toBe(true);
    expect(bubble.className).not.toMatch(/text-\[13px\]|leading-5/);
    // the blocks' margins fold into one another, as in the settled reply: a flex column added its gap to them
    expect(bubble.querySelector(".chat-md")!.parentElement!.className).not.toMatch(/\bflex\b|\bgap-/);
  });
});

describe("a section of a reply being written (#10178)", () => {
  it("keeps the gap it has once the reply is done, and the first one none", async () => {
    const css = readFileSync(join(__dirname, "..", "styles.css"), "utf8");
    const rule = /\n(\[data-live-reply\][^{]*) \{\s*margin-top: 1rem;/.exec(css)![1]!;
    await act(async () => root.render(createElement(StreamingPreview, { streaming: { t2: "## One\n\nWords.\n\n## Two\n\nMore." } }, createElement(LiveReply, { threadId: "t2", botId: "b1" }))));
    await flush();
    expect([...host.querySelectorAll('[role="heading"]')].map((heading) => heading.matches(rule))).toEqual([false, true]);
  });
});

describe("the row of pictures under a message (#10174)", () => {
  const load = async (sizes: readonly (readonly [number, number])[]) => {
    const images = sizes.map((_size, at) => `/store/${sizes.length}-${sizes.flat().join("-")}-${at}.png`);
    await act(async () => root.render(createElement(AttachmentGallery, { images, beneath: true })));
    await act(async () => {
      [...host.querySelectorAll("img")].forEach((image, at) => {
        Object.defineProperty(image, "naturalWidth", { value: sizes[at]![0] });
        Object.defineProperty(image, "naturalHeight", { value: sizes[at]![1] });
        image.dispatchEvent(new Event("load"));
      });
    });
    return [...host.querySelectorAll("img")].map((image) => image.className);
  };
  const columns = () => host.querySelector<HTMLElement>("section [style*='grid-template-columns']")!.style.gridTemplateColumns;

  it("gives each picture a column of its own shape and shows it whole", async () => {
    const classes = await load([[1600, 900], [900, 1600], [1200, 1200], [1600, 900], [10, 10]]);
    expect(columns()).toBe("minmax(44px, 1.778fr) minmax(44px, 0.563fr) minmax(44px, 1.000fr) minmax(56px, 0.750fr)");
    for (const name of classes) expect(name).toContain("object-contain");
  });

  it("crops a panorama and a long screenshot around their middle, in a plain shape", async () => {
    const classes = await load([[6000, 600], [300, 3000], [1200, 1200], [1600, 900], [10, 10]]);
    expect(columns()).toBe("minmax(44px, 1.333fr) minmax(44px, 0.750fr) minmax(44px, 1.000fr) minmax(56px, 0.750fr)");
    expect(classes.map((name) => name.includes("object-cover"))).toEqual([true, true, false]);
  });

  it("lays a row it already knows out right the first time", async () => {
    const sizes = [[1600, 900], [900, 1600], [1000, 1000], [1600, 900], [20, 20]] as const;
    await load(sizes);
    const settled = columns();
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(AttachmentGallery, { images: sizes.map((_size, at) => `/store/5-${sizes.flat().join("-")}-${at}.png`), beneath: true })));
    expect(columns()).toBe(settled);
  });
});
