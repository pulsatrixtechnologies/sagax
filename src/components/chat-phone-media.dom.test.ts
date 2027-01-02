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
import { plotSize } from "./ChartBlock";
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

  it("sizes the drawn chart and staggers its axis labels until they fit on one row", async ({ onTestFinished }) => {
    width = 296;
    Object.defineProperty(SVGSVGElement.prototype, "clientWidth", { configurable: true, get: () => width });
    onTestFinished(() => { Reflect.deleteProperty(SVGSVGElement.prototype, "clientWidth"); });
    const labels = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
    const chart = { type: "bar", labels, series: [{ name: "Orders", values: [1, 2, 3, 4, 5] }] };
    await show(["```chart", JSON.stringify(chart), "```"].join("\n"));
    const checkPlot = (viewBox: string, rows: number) => {
      const svg = host.querySelector('svg[role="img"]')!;
      expect(svg.getAttribute("viewBox")).toBe(viewBox);
      const ticks = [...svg.querySelectorAll("text")].filter((tick) => labels.includes(tick.textContent ?? ""));
      expect(ticks.map((tick) => tick.textContent)).toEqual(labels);
      expect(new Set(ticks.map((tick) => tick.getAttribute("y"))).size).toBe(rows);
    };
    checkPlot("0 0 296 200", 2);
    await resize(600);
    checkPlot("0 0 600 263", 1);
  });

  it("keeps its tooltip over the chart, and each number on one line (#11817)", async () => {
    await show(bars);
    const plot = host.querySelector<SVGSVGElement>('svg[role="img"]')!;
    for (const key of ["Home", "End"]) {
      await act(async () => { plot.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
      const tip = host.querySelector<HTMLElement>('.chat-chart [role="status"]')!;
      // its own share to the left of the point it stands at: 0 to 100 % never leaves the chart
      const at = Number.parseFloat(tip.style.left);
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(100);
      expect(tip.style.transform).toBe(`translateX(-${tip.style.left})`);
      const numbers = [...tip.querySelectorAll(".tabular-nums")];
      expect(numbers).toHaveLength(2);
      for (const number of numbers) expect([...number.classList]).toEqual(expect.arrayContaining(["shrink-0", "whitespace-nowrap"]));
    }
  });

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

describe("a chart being written (#10178)", () => {
  it("keeps the height a phone's chart will have", async () => {
    await act(async () => root.render(createElement(ChatMarkdown, { text: "```chart\n{\"type\":\"bar\",", streaming: true })));
    await flush();
    const place = host.querySelector('[role="status"] > [aria-hidden="true"]')!;
    expect(place.classList.contains("aspect-[640/280]")).toBe(true);
    expect(place.classList.contains(`min-h-[${plotSize(300).height}px]`)).toBe(true);
    expect(plotSize(300).height).toBe(200);
  });

  it("keeps the room of the title and the legend it already holds (#10845)", async () => {
    const code = '{"type":"bar","title":"Orders","labels":["A","B"],"series":[{"name":"One","values":[1,2]},{"name":"Two","values":[2,1]}]}';
    const draw = (text: string) => act(async () => root.render(createElement(ChatMarkdown, { text, streaming: true })));
    const legend = () => [...host.querySelectorAll(".chat-chart ul li")].map((item) => item.textContent);
    await draw("```chart\n" + code.slice(0, -4));
    await flush();
    expect(host.querySelector('[role="status"] > [aria-hidden="true"] + ul.invisible[aria-hidden="true"]')).not.toBeNull();
    expect(host.querySelector(".chat-chart")!.textContent).toContain("Orders");
    const written = legend();
    expect(written).toEqual(["One", "Two"]);
    await draw("```chart\n" + code + "\n```");
    await flush();
    expect(host.querySelector(".chat-chart .invisible")).toBeNull();
    expect(legend()).toEqual(written);
  });
});

describe("a diagram's frame (#10173)", () => {
  const frame = () => host.querySelector("[data-diagram-frame]")!;

  it("takes the width of what it holds: a size container is 0 px wide in a bubble as wide as its content", async () => {
    await show(flowchart("Frame"));
    expect(frame()).not.toBeNull();
    for (let at: Element | null = frame(); at && at !== host; at = at.parentElement) expect(at.className).not.toMatch(/@container|container-type/);
  });

  it("fills the bubble in the skin whose bubble is as wide as its content", () => {
    const css = readFileSync(join(__dirname, "..", "styles", "retro98.css"), "utf8");
    const rule = /> div\[title\]:has\(([^)]*)\) \{\s*flex: 1 1 auto;/.exec(css)![1]!;
    expect(rule.split(",").map((part) => part.trim())).toContain("[data-diagram-frame]");
  });

  it("shows the tools' words where there is room, and a finger's 44 px on touch", async () => {
    await show(flowchart("Tools"));
    const tools = () => [...frame().firstElementChild!.querySelectorAll("button")];
    expect(tools()).toHaveLength(4);
    for (const tool of tools()) {
      expect([...tool.classList]).toEqual(expect.arrayContaining(["touch:min-h-11", "touch:min-w-11", "min-h-6", "min-w-6"]));
      expect(tool.querySelector("span")!.classList.contains("hidden")).toBe(true);
    }
    await resize(700);
    for (const tool of tools()) expect(tool.querySelector("span")!.classList.contains("hidden")).toBe(false);
  });

  it("does not let the bubble break a word its labels were measured for", async () => {
    await show(flowchart("Words"));
    expect(host.querySelector("[data-mermaid-fit]")!.classList.contains("[overflow-wrap:normal]")).toBe(true);
  });

  it("never draws a tall diagram's words under 11 px on a phone", async () => {
    draw.mockResolvedValue('<svg width="100%" viewBox="0 0 280 4000"><g/></svg>');
    await show(flowchart("Tall"));
    const words = Number.parseFloat(draw.mock.calls.at(-1)![1].themeVariables.fontSize);
    expect(Number.parseFloat(host.querySelector<HTMLElement>("[data-mermaid-fit]")!.style.height)).toBeGreaterThanOrEqual(Math.floor((4000 * 11) / words));
  });

  it.each([
    ["mindmap", "mindmap\n  root((Service))"], ["gitGraph", "gitGraph\n  commit"], ["timeline", "---\ntitle: Plan\n---\n%% notes\ntimeline\n  2024 : One"],
    ["journey", "%%{init: {'theme': 'forest'}}%%\njourney\n  title Day"], ["gantt", "gantt\n  title Plan"],
  ])("draws a wide %s at 11 px or more on a phone, and it moves sideways in its own frame", async (_kind, source) => {
    // its smallest words are 10 px, as the drawing page measured them
    draw.mockResolvedValue('<svg data-text-px="10" width="100%" viewBox="0 0 900 300"><g/></svg>');
    await show(`\`\`\`mermaid\n${source}\n\`\`\``);
    const drawing = host.querySelector<HTMLElement>("[data-mermaid-fit]")!;
    expect((Number.parseFloat(drawing.style.width) / 900) * 10).toBeGreaterThanOrEqual(11);
    expect(drawing.dataset.mermaidFit).toBe("fit");
    const pan = drawing.closest<HTMLElement>("[data-diagram-pan]")!;
    expect([...pan.classList]).toEqual(expect.arrayContaining(["overflow-x-auto", "overscroll-x-contain"]));
    expect([pan.tabIndex, pan.getAttribute("role"), pan.getAttribute("aria-label")]).toEqual([0, "region", "Diagram"]);
    // a wide column shows it whole, still
    await resize(700);
    expect(host.querySelector("[data-diagram-pan]")).toBeNull();
    expect(Number.parseFloat(host.querySelector<HTMLElement>("[data-mermaid-fit]")!.style.width)).toBeLessThanOrEqual(676);
  });

  it("keeps a flowchart whole in a phone's column", async () => {
    draw.mockResolvedValue('<svg data-text-px="14" width="100%" viewBox="0 0 900 300"><g/></svg>');
    await show(flowchart("Whole"));
    expect(host.querySelector("[data-diagram-pan]")).toBeNull();
    expect(Number.parseFloat(host.querySelector<HTMLElement>("[data-mermaid-fit]")!.style.width)).toBeLessThanOrEqual(306);
  });

  it("opens the source over the drawing, where it was asked for, and brings it into view", async () => {
    const seen: Element[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { seen.push(this); });
    await show(flowchart("Source"));
    expect(seen).toEqual([]);
    const button = frame().querySelector<HTMLButtonElement>('button[aria-label="Show diagram source"]')!;
    // the pane stops following its end first, or it would carry the source out of view
    const opened = vi.fn();
    host.addEventListener("sagax:reader-opens", opened);
    await act(async () => button.click());
    expect(opened).toHaveBeenCalledTimes(1);
    const source = frame().querySelector("pre")!;
    expect(source.textContent).toContain("Source-->Done");
    expect(source.compareDocumentPosition(host.querySelector("[data-mermaid-fit]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(seen).toEqual([source]);
  });

  it("spaces a phone's pie legend for its larger words, and leaves a wide one", async () => {
    const legend = [-11, 11].map((y) => `<g class="legend" transform="translate(216,${y})"><text>a</text></g>`).join("");
    draw.mockResolvedValue(`<svg width="100%" viewBox="0 0 200 120">${legend}</svg>`);
    const steps = () => [...host.querySelectorAll(".legend")].map((line) => line.getAttribute("transform"));
    await show('```mermaid\npie\n  "a" : 1\n  "b" : 2\n```');
    // words of 32 px, a line of 40
    expect(draw.mock.calls.at(-1)![1].themeVariables.pieLegendTextSize).toBe("32px");
    expect(steps()).toEqual(["translate(216,-40)", "translate(216,0)"]);
    await resize(700);
    expect(steps()).toEqual(["translate(216,-11)", "translate(216,11)"]);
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
    const blocks = bubble.lastElementChild!;
    expect(blocks.contains(bubble.querySelector(".chat-md"))).toBe(true);
    expect(blocks.className).toMatch(/not\(:first-child\)\]:mt-2/);
    for (let at: Element = bubble.querySelector(".chat-md")!; at !== bubble; at = at.parentElement!) expect(at.className).not.toMatch(/\bflex\b|\bflex-col\b|\bgap-/);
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

  it.each([[6000, 600], [300, 3000]] as const)("shows a picture alone in its whole shape: %i by %i", async (wide, tall) => {
    const [classes] = await load([[wide, tall]]);
    expect(classes).toContain("object-contain");
    expect(classes).not.toContain("object-cover");
    const tile = host.querySelector("img")!.closest<HTMLElement>(".group\\/image")!;
    expect([Number.parseFloat(tile.style.width), tile.className]).toEqual([(96 * wide) / tall < 44 ? 10 : 960, expect.stringMatching(/\bh-auto\b.*\bmax-h-24\b/)]);
  });

  it("still crops a panorama that has a neighbour", async () => {
    expect((await load([[6000, 600], [1600, 900]]))[0]).toContain("object-cover");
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
