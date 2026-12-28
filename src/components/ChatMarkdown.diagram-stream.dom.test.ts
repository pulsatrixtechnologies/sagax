// @vitest-environment happy-dom
// #10178: a diagram in a reply being written keeps one place. It is not drawn
// piece by piece, its source and an unsized drawing are never on screen, and
// it eases from the reserved band to its own height.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { resetLivePace } from "@/lib/stream-pacer";
import { StreamingPreview } from "@/state/store";
import { ChatMarkdown } from "./ChatMarkdown";
import { LiveReply } from "./LiveReply";

const mermaid = vi.hoisted(() => ({ render: vi.fn(), warm: vi.fn() }));
vi.mock("@/lib/diagram-frame", () => ({
  renderDiagram: async (id: string, code: string) => (await mermaid.render(id, code)).svg,
  warmDiagramRenderer: mermaid.warm,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SVG = '<svg width="100%" viewBox="0 0 200 120"><g/></svg>';
const fence = (node: string) => `\`\`\`mermaid\nflowchart LR\n  ${node}-->Done\n\`\`\``;
const open = (node: string) => `\`\`\`mermaid\nflowchart LR\n  ${node}-->Done`;

let host: HTMLDivElement;
let root: Root;
const frames = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); }); };
const draw = (text: string, streaming = false) => act(async () => root.render(createElement(ChatMarkdown, { text, streaming })));
const band = () => host.querySelector("[data-diagram-pending]");
const drawing = () => host.querySelector("[data-mermaid-fit]");

beforeEach(() => {
  setLocale("en");
  resetLivePace();
  host = document.createElement("div");
  // a bubble's text is not the page's size
  host.style.fontSize = "13px";
  document.body.append(host);
  root = createRoot(host);
  mermaid.render.mockReset().mockResolvedValue({ svg: SVG });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("a diagram in a reply being written (#10178)", () => {
  it("is not drawn while the live reply still writes its fence", async () => {
    await act(async () => root.render(createElement(StreamingPreview, { streaming: { t1: open("Held") } },
      createElement(LiveReply, { threadId: "t1", botId: "b1" }))));
    await frames();
    expect(mermaid.render).not.toHaveBeenCalled();
    // the renderer loads meanwhile, so the whole source draws at once
    expect(mermaid.warm).toHaveBeenCalled();
    expect(band()).not.toBeNull();
    expect(host.querySelector("pre")).toBeNull();
  });

  it("keeps the live canvas and toolbar space through drawing and settlement", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
    const height = Math.round(window.innerHeight * 0.6);
    mermaid.render.mockResolvedValue({ svg: '<svg viewBox="0 0 100 1500"><g/></svg>' });
    await draw(open("Tall"), true);
    await frames();
    const reserved = band()!.parentElement!.style.minHeight;
    expect(reserved).toBe(`calc(${height}px + 1.5rem)`);
    expect(host.querySelector('button.invisible')?.hasAttribute("disabled")).toBe(true);
    await draw(fence("Tall"), true);
    await frames();
    expect(drawing()!.parentElement!.style.minHeight).toBe(reserved);
    expect(drawing()!.parentElement!.style.maxHeight).toBe(reserved);
    expect(drawing()!.parentElement!.classList.contains("overflow-y-auto")).toBe(true);
    expect(host.querySelector("button.invisible")).toBeNull();
    await act(async () => root.render(createElement(ChatMarkdown, { key: "settled", text: fence("Tall") })));
    expect(drawing()!.parentElement!.style.minHeight).toBe(reserved);
    expect(drawing()!.parentElement!.style.maxHeight).toBe(reserved);
    expect(drawing()!.parentElement!.classList.contains("overflow-y-auto")).toBe(true);
    await draw(fence("Other"));
    await frames();
    expect(drawing()!.parentElement!.style.minHeight).toBe("");
  });

  it("is drawn from what was written once nobody writes it any more (a stopped reply)", async () => {
    await draw(open("Stopped"));
    await frames();
    expect(mermaid.render).toHaveBeenCalledTimes(1);
    expect(drawing()).not.toBeNull();
  });

  it("shows the source of a stopped reply's diagram that cannot be drawn", async () => {
    mermaid.render.mockRejectedValue(new Error("half a line"));
    await draw(open("Broken"));
    await frames();
    expect(band()).toBeNull();
    expect(host.querySelector("pre")?.textContent).toContain("Broken");
  });

  it("keeps the band, not the source, between the closed fence and the drawing", async () => {
    mermaid.render.mockReturnValue(new Promise(() => {}));
    await draw(fence("Waiting"));
    await frames();
    expect(band()).not.toBeNull();
    expect(host.querySelector("pre")).toBeNull();
  });

  it("is on screen at once in the settled reply, with no band and no source", async () => {
    await draw(fence("Settled"));
    await frames();
    await act(async () => root.render(null));
    const seen: Element[] = [];
    const watch = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof Element) seen.push(...[node, ...node.querySelectorAll("*")].filter((el) => el.matches("pre, [data-diagram-pending]")));
      }
    });
    watch.observe(host, { childList: true, subtree: true });
    await draw(fence("Settled"));
    await frames();
    watch.disconnect();
    expect(drawing()).not.toBeNull();
    expect(mermaid.render).toHaveBeenCalledTimes(1);
    expect(seen.filter((el) => el.tagName === "PRE")).toEqual([]);
  });

  it("eases from the band's height to its own, and a diagram already drawn does not move", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
    const animate = vi.fn();
    HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
    let land: (drawn: { svg: string }) => void = () => {};
    mermaid.render.mockReturnValue(new Promise((resolve) => { land = resolve; }));
    await draw(fence("Glide"));
    await frames();
    await act(async () => land({ svg: SVG }));
    await frames();
    // (600 - 24) x 280/640 + 24, then the drawing's 120 + 24
    expect(animate).toHaveBeenCalledWith([{ height: "276px" }, { height: "144px" }], expect.objectContaining({ duration: 320 }));
    // a reply that settles in the middle of the glide carries it on
    animate.mockClear();
    await act(async () => root.render(null));
    await draw(fence("Glide"));
    expect(animate).toHaveBeenCalledWith([{ height: "276px" }, { height: "144px" }], expect.objectContaining({ delay: expect.any(Number) }));
    expect((animate.mock.calls.at(-1)![1] as KeyframeAnimationOptions).delay).toBeLessThan(0);
    animate.mockClear();
    await new Promise((resolve) => setTimeout(resolve, 340));
    await act(async () => root.render(null));
    await draw(fence("Glide"));
    await frames();
    expect(animate).not.toHaveBeenCalled();
  });
});
