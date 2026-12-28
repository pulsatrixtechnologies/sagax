// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RichTable, tableRowLabel } from "./RichTable";
import { ChatMarkdown } from "./ChatMarkdown";
import { AttachedFileChip } from "./AttachmentPreview";
import { readTableResponse } from "@/lib/table-data";
import { TABLE_FILE_MAX_BYTES } from "@/lib/table-data";
import { setLocale } from "@/lib/i18n";

describe("rich table rendering", () => {
  it("keeps Markdown links, emphasis, code, alignment and escaped HTML inside cells", () => {
    const html = renderToStaticMarkup(createElement(ChatMarkdown, { text: '| Name | Amount |\n| :--- | ---: |\n| **Alpha** [docs](https://example.com) `code` | 12 |\n| <script>alert(1)</script> | 2 |' }));
    expect(html).toContain("<strong>Alpha</strong>");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain("code");
    // Sagax keeps its own message table (RichTable's `model` view): a
    // right-aligned column says so with a logical end class, and the toolbar
    // counts the rows.
    expect(html).toMatch(/<th scope="col" class="[^"]*\btext-end\b/);
    expect(html).not.toContain("<script>");
    expect(html).toContain("2 rows");
    expect(html).toContain('scope="col"');
    expect(html).toContain('data-table-scroll');
    expect(html).toContain('data-block-title');
    expect(html).toContain("bg-panel");
    expect(html).toContain("text-ink");
    expect(html).toContain("ui-code-chip");
  });

  it("reserves space for the widget table search without exceeding its row", () => {
    const html = renderToStaticMarkup(createElement(RichTable, { columns: [{ text: "ID" }], rows: [[{ text: "1" }]] }));
    expect(html).toContain("min-w-[min(100%,15.5rem)]");
  });

  it("uses the language plural rule for the toolbar row count", () => {
    setLocale("en");
    expect(tableRowLabel(1)).toBe("1 row");
    expect(tableRowLabel(0)).toBe("0 rows");
    expect(tableRowLabel(2)).toBe("2 rows");
    const one = renderToStaticMarkup(createElement(ChatMarkdown, {
      text: "| Name | Schedule |\n| --- | --- |\n| Nightly | `20 8 * * *` |",
    }));
    expect(one).toContain("1 row");
    expect(one).not.toContain("1 rows");
  });
  it("gives the full screen button a target of at least 24 px (#10175)", () => {
    setLocale("en");
    const html = renderToStaticMarkup(createElement(ChatMarkdown, { text: "| ID |\n| --- |\n| 1 |" }));
    const button = html.match(/<button[^>]*aria-label="Open the table in full screen"[^>]*>/)?.[0] ?? "";
    expect(button).toContain("min-h-6");
    expect(button).toContain("min-w-6");
  });
  it("names the table region after its first column, 80 code points at most", () => {
    setLocale("en");
    const region = (text: string) =>
      new DOMParser().parseFromString(`<!doctype html><body>${renderToStaticMarkup(createElement(ChatMarkdown, { text }))}</body>`, "text/html")
        .querySelector<HTMLElement>("[role=region]")!;
    expect(region("| Repo | Stars |\n| --- | --- |\n| a | 1 |").getAttribute("aria-label")).toBe("Repo");
    // counted in code points, not UTF-16 units: 90 sprouts keep 80 of them
    const long = region(`| ${"🌱".repeat(90)} | Stars |\n| --- | --- |\n| a | 1 |`).getAttribute("aria-label")!;
    expect([...long]).toHaveLength(80);
    // an empty first column falls back to the generic name
    expect(region("|  | Stars |\n| --- | --- |\n| a | 1 |").getAttribute("aria-label")).toBe("Table");
  });
  it("bounds the DOM for a large table", () => {
    const html = renderToStaticMarkup(createElement(RichTable, { columns: [{ text: "ID" }], rows: Array.from({ length: 5000 }, (_, i) => [{ text: String(i) }]) }));
    expect(html).toContain('aria-rowcount="5001"');
    expect((html.match(/aria-rowindex=/g) ?? []).length).toBeLessThan(50);
  });
  it("offers file previews only for message-scoped attachments or authored links", () => {
    const file = { name: "report.csv", path: "/workspace/report.csv", private: true };
    const message = { threadId: "t", messageId: "m" };
    expect(renderToStaticMarkup(createElement(AttachedFileChip, { file, message }))).toContain("Preview table: report.csv");
    expect(renderToStaticMarkup(createElement(AttachedFileChip, { file }))).not.toContain("Preview table:");
    expect(renderToStaticMarkup(createElement(AttachedFileChip, { file: { ...file, private: false }, message }))).not.toContain("Preview table:");
  });
  it("reads chunked UTF-8 data and rejects too-large responses", async () => {
    const signal = new AbortController().signal;
    expect(await readTableResponse(new Response("A,B\n中文,2"), signal)).toBe("A,B\n中文,2");
    await expect(readTableResponse(new Response("", { headers: { "content-length": String(TABLE_FILE_MAX_BYTES + 1) } }), signal)).rejects.toThrow("size");
    await expect(readTableResponse(new Response(new Uint8Array(TABLE_FILE_MAX_BYTES + 1)), signal)).rejects.toThrow("size");
    await expect(readTableResponse(new Response("A,B"), AbortSignal.abort())).rejects.toThrow();
    await expect(readTableResponse(new Response(new Uint8Array([0xff])), signal)).rejects.toThrow();
  });
});
