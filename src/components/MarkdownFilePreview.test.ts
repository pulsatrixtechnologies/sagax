import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MARKDOWN_PREVIEW_MAX_BYTES, MarkdownFileView } from "./MarkdownFilePreview";
import { filePreviewKind, isMarkdownFile } from "./TableFilePreview";
import { readTableResponse } from "@/lib/table-data";

const view = (source: string, showSource: boolean) => renderToStaticMarkup(createElement(MarkdownFileView, { source, showSource }));

describe("isMarkdownFile", () => {
  it.each(["notes.md", "README.MD", "guide.markdown"])("accepts %s", (name) => expect(isMarkdownFile(name)).toBe(true));
  it.each(["notes.txt", "page.html", "md", "notes.md.zip", "data.mdx"])("rejects %s", (name) => expect(isMarkdownFile(name)).toBe(false));
});

describe("filePreviewKind for Markdown", () => {
  it("picks markdown from the file name", () => {
    expect(filePreviewKind("report.md")).toBe("markdown");
    expect(filePreviewKind("guide.markdown")).toBe("markdown");
    expect(filePreviewKind("download", "/w/notes.md")).toBe("markdown");
  });
});

describe("MarkdownFileView", () => {
  const source = "# Weekly report\n\n| Team | Done |\n| --- | --- |\n| Ops | 4 |\n\n- **one**\n- two\n\nSee /workspace/secret.txt";

  it("draws headings, tables and lists", () => {
    const html = view(source, false);
    expect(html).toContain("Weekly report");
    expect(html).toMatch(/role="heading"/);
    expect(html).toContain("<table");
    expect(html).toContain("<strong>one</strong>");
  });

  it("keeps paths in the file as text, never links to other files", () => {
    const html = view(source, false);
    expect(html).toContain("/workspace/secret.txt");
    expect(html).not.toMatch(/<(a|button)[^>]*>[^<]*\/workspace\/secret\.txt/);
  });

  it("shows the raw text when asked", () => {
    const html = view(source, true);
    expect(html).toContain("<pre");
    expect(html).toContain("# Weekly report");
    expect(html).not.toContain("<table");
  });

  it("stops a file at its cap", async () => {
    const signal = new AbortController().signal;
    await expect(readTableResponse(new Response(new Uint8Array(MARKDOWN_PREVIEW_MAX_BYTES + 1)), signal, MARKDOWN_PREVIEW_MAX_BYTES)).rejects.toThrow("size");
  });
});
