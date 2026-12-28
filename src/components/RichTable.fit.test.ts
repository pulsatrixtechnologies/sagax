// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { RichTable } from "./RichTable";
import { ChatMarkdown } from "./ChatMarkdown";
import { CHAR_PX, COLUMN_MAX_CHARS, COLUMN_MIN_CHARS, columnMinimums, fitsColumns } from "@/lib/table-fit";

const header = ["App", "Stars", "License", "Target user", "Strength", "Weakness", "Verdict"];
const row = ["OpenHands (ex-OpenDevin)", "~85k", "MIT", "Developers who want an autonomous coder",
  "Runs real software tasks end to end", "Needs a strong model and a sandbox", "Best open coding agent today"];
const markdown = [`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`, ...Array.from({ length: 10 }, () => `| ${row.join(" | ")} |`)].join("\n");

function parse(html: string): Document {
  return new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, "text/html");
}

describe("a table in a reply", () => {
  it("fits every column to the message: auto layout, wrapped cells, no fixed widths and no inner scroll box", () => {
    const doc = parse(renderToStaticMarkup(createElement(ChatMarkdown, { text: markdown })));
    const table = doc.querySelector("table")!;
    expect(table.className).toContain("table-auto");
    expect(table.className).toContain("w-full");
    expect(table.getAttribute("style")).toBeNull();
    expect(doc.querySelector("colgroup")).toBeNull();
    const viewport = doc.querySelector<HTMLElement>("[role=region]")!;
    expect(viewport.dataset.fit).toBe("true");
    expect(viewport.getAttribute("style") ?? "").not.toContain("max-height");
    expect(doc.querySelectorAll("th")).toHaveLength(7);
    const floors = [...doc.querySelectorAll<HTMLElement>("th > div")].map((cell) => Number.parseFloat(cell.style.minWidth));
    expect(floors).toEqual(columnMinimums(header, [row]));
    expect(floors.reduce((sum, width) => sum + width, 0) + 7 * 24).toBeLessThan(704);
    for (const cell of doc.querySelectorAll("td > div")) expect(cell.className).toContain("[overflow-wrap:anywhere]");
    const surface = doc.querySelector(".rich-table")!;
    expect(surface.className).toContain("w-fit");
    expect(surface.className).toContain("min-w-[min(100%,var(--chat-prose-max))]");
    expect(surface.parentElement!.className).toBe("chat-table");
    expect(doc.querySelector(".chat-wide")).not.toBeNull();
  });

  it("keeps fixed columns and a scroll box for a very long table, whose rows are drawn as they scroll", () => {
    const doc = parse(renderToStaticMarkup(createElement(RichTable, {
      columns: header.map((text) => ({ text })), rows: Array.from({ length: 500 }, () => row.map((text) => ({ text }))),
    })));
    expect(doc.querySelector("table")!.className).toContain("table-fixed");
    expect(doc.querySelectorAll("col")).toHaveLength(7);
    expect(doc.querySelector<HTMLElement>("[role=region]")!.style.maxHeight).toBe("400px");
    expect(fitsColumns({ wrap: true, virtual: false })).toBe(true);
    expect(fitsColumns({ wrap: false, virtual: false })).toBe(false);
    expect(fitsColumns({ wrap: true, virtual: true })).toBe(false);
  });

  it("keeps roomy columns and scrolls sideways, with no inner scroll box, when even the narrowest columns cannot fit", () => {
    const minimums = columnMinimums(header, [row]);
    const needed = minimums.reduce((sum, width) => sum + width + 24, 0);
    expect(fitsColumns({ wrap: true, virtual: false, minimums, available: needed })).toBe(true);
    expect(fitsColumns({ wrap: true, virtual: false, minimums, available: needed - 1 })).toBe(false);
    let report: () => void = () => undefined;
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { report = callback; } observe() {} disconnect() {} });
    // the fit reads the bounding width, so a classic scrollbar cannot flip it
    const width = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const w = this.getAttribute("role") === "region" ? 300 : 0;
      return { width: w, height: 0, top: 0, right: w, bottom: 0, left: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      flushSync(() => root.render(createElement(RichTable, { columns: header.map((text) => ({ text })), rows: Array.from({ length: 10 }, () => row.map((text) => ({ text }))) })));
      expect(host.querySelector("table")!.className).toContain("table-auto");
      flushSync(() => report());
      const viewport = host.querySelector<HTMLElement>("[role=region]")!;
      expect(host.querySelector("table")!.className).toContain("table-fixed");
      expect(host.querySelectorAll("col")).toHaveLength(7);
      expect(viewport.dataset.fit).toBeUndefined();
      expect(viewport.style.maxHeight).toBe("");
    } finally {
      root.unmount();
      width.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("holds the fit while a classic scrollbar comes and goes at the edge width", () => {
    const minimums = columnMinimums(header, [row]);
    const needed = minimums.reduce((sum, width) => sum + width + 24, 0);
    const reports: Array<() => void> = [];
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { reports.push(callback); } observe() {} disconnect() {} });
    // A classic scrollbar (Windows, Linux) takes client width in and out
    // while the element's own box keeps its width: the fit must not chase it.
    let inner = needed + 10;
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "region" ? inner : 0;
    });
    const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const w = this.getAttribute("role") === "region" ? needed + 10 : 0;
      return { width: w, height: 0, top: 0, right: w, bottom: 0, left: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      flushSync(() => root.render(createElement(ChatMarkdown, { text: markdown })));
      const viewport = () => host.querySelector<HTMLElement>("[role=region]")!;
      expect(viewport().dataset.fit).toBe("true");
      // the scrollbar appears: clientWidth drops, the bounding width does not
      inner = needed - 5;
      flushSync(() => { for (const report of reports) report(); });
      expect(viewport().dataset.fit).toBe("true");
      // and goes away again: the fit never moved, so the table never jitters
      inner = needed + 10;
      flushSync(() => { for (const report of reports) report(); });
      expect(viewport().dataset.fit).toBe("true");
    } finally {
      root.unmount();
      width.mockRestore();
      box.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("floors a column at its longest word, within bounds", () => {
    expect(columnMinimums(["ID", "Notes"], [["7", "a"], ["12", "Extraordinarily-long-identifier here"]])).toEqual([
      COLUMN_MIN_CHARS * CHAR_PX, COLUMN_MAX_CHARS * CHAR_PX,
    ]);
    expect(columnMinimums(["Verdict"], [["Best open coding agent"]])).toEqual([Math.round(7 * CHAR_PX)]);
  });

  it("keeps the shared table sizing when tools appear on demand", () => {
    const css = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");
    const table = css.split('[data-reveal-tools="table"] {')[1].split("}")[0];
    expect(table).not.toMatch(/width:/);
  });

  const reveal = () => {
    const css = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");
    return css.split("[data-reveal-tools] {")[1]!.split("/* ── Skin families with a sheet")[0]!;
  };
  const mouse = () => reveal().split("@media (hover: hover) and (pointer: fine) {").slice(1).join("");

  it("floats the tools over the content for a mouse, with no band kept above it (#10175)", () => {
    const blocks = reveal().split('[data-reveal-tools="table"]')[0]!;
    expect(blocks).not.toContain("margin-top: var(--block-tools-height)");
    // the toolbar adds no height, yet still gives a short block its width
    expect(mouse()).toContain("height: var(--block-tools-reach)");
    expect(mouse()).toContain("margin-bottom: calc(-1 * var(--block-tools-reach))");
    expect(blocks).toContain("flex-wrap: nowrap");
    expect(blocks).toContain("z-index: 3");
  });

  it("keeps a filtered table's rows clear of the tools that stay shown (#10175)", () => {
    expect(mouse()).toMatch(/\[data-filtered\]\) \{\s*& \[data-block-head\]::after \{[^}]*display: table-row/);
  });

  it("keeps the first row clickable when an empty filter or keyboard tool holds focus (#10175)", () => {
    expect(mouse()).toMatch(/:is\(\[data-tools-pinned\][^{]*\{\s*& \[data-block-head\]::after \{[^}]*display: table-row/);
  });

  // The spacer row scrolls away under the sticky titles. The same room hangs
  // from each title, and the subject is named: a bare tag after :has() would
  // restyle the whole app (#11005, #11017).
  it("hangs the held-open tools' room from each named column title (#11005)", () => {
    const css = mouse();
    expect(css).toMatch(/&:not\(:has\(\.ui-movable\)\):is\(\[data-tools-pinned\], \[data-filtered\]\) \{/);
    expect(css).toMatch(/\[data-block-title\]::after \{[^}]*top: 100%;[^}]*height: 38px;[^}]*border-top: 1px solid var\(--color-hairline\);/);
    expect(css).toContain("scroll-padding-top: calc(var(--block-tools-top) + 38px)");
    expect(css).not.toContain("thead th");
  });

  it("shrinks the filter, not the row count, in a narrow table (#10175)", () => {
    expect(mouse()).toMatch(/& > \[data-ui-movable\] > \[data-block-filter\] \{\s*flex-shrink: 1;/);
    expect(mouse()).toMatch(/& > \[data-block-label\]\[data-testid\] \{ flex-shrink: 0; \}/);
  });

  it("draws the focus ring inside a card that clips it (#10175)", () => {
    expect(reveal()).toMatch(/& button:focus-visible \{[^}]*outline-offset: -2px;[^}]*--tw-ring-inset: inset;/);
    // the last button of the card takes the card's corners, or its ring loses them
    expect(reveal()).toMatch(/& > button:last-child \{[^}]*border-end-start-radius: inherit;[^}]*border-end-end-radius: inherit;/);
  });

  it("makes a one line code block tall enough for the touch Copy button (#10175)", () => {
    expect(reveal()).toMatch(/@media \(hover: none\), \(pointer: coarse\) \{\s*& > \[data-code-body\] \{ min-height: 44px; \}/);
  });

  // The strip covers content while it shows, so only its own corner opens it.
  it("opens the tools from their corner, never from the content (#10175)", () => {
    const css = mouse();
    expect(css).toContain(":not(:has([data-block-reveal]:hover, [data-block-tools] [data-block-part]:hover, [data-code-actions]:hover, [data-block-tools] :focus-visible, [data-block-tools] [aria-expanded=\"true\"])) > [data-block-tools]");
    // not the pointer on the block, nor a focused link or an expanded fold inside it
    expect(css).not.toContain(":not(:hover, :has(:focus-visible)");
  });

  it("keeps the tools button where there is no text (#10175)", () => {
    const css = mouse();
    expect(css).toMatch(/:has\(\[data-code-copy\]\) \.code-fence \{ margin-right: 68px; \}/);
    // one column beside the table, which the fit measures: the cells are not padded as well
    expect(css).toMatch(/& \[data-table-scroll\] \{ margin-inline-end: 28px; \}/);
    expect(css).not.toContain("th:last-child");
  });

  it("keeps prose beside a chat table at reading width", () => {
    const css = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");
    expect(css).toMatch(/\.chat-wide \.chat-md > :not\(\.chat-table\) \{\s*max-width: var\(--chat-prose-max\);/);
  });
});
