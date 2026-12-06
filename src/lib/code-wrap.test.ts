import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { breakableCodeText, wrapCodeChildren } from "./code-wrap";

const INVISIBLE = ["\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF"];

function hasInvisible(html: string): boolean {
  return INVISIBLE.some((char) => html.includes(char));
}

/** What a selection copy keeps: tags and wbr elements are not characters. */
function copiedText(html: string): string {
  return html.replace(/<wbr\s*\/?>/gi, "").replace(/<[^>]+>/g, "");
}

function codeHtml(node: ReactNode): string {
  return renderToStaticMarkup(createElement("code", null, node));
}

describe("code-wrap", () => {
  it("breaks after path separators without a character that copies", () => {
    const path = "/srv/demo/bots/cache-helper/scripts/cleanup.sh";
    const html = codeHtml(breakableCodeText(path));
    expect(html).toMatch(/\/<wbr\s*\/?>/);
    expect(hasInvisible(html)).toBe(false);
    expect(copiedText(html)).toBe(path);
  });

  it("leaves LaTeX-style escapes unbroken", () => {
    expect(breakableCodeText("\\(a\\)")).toBe("\\(a\\)");
    expect(breakableCodeText("\\[b\\]")).toBe("\\[b\\]");
  });

  it("breaks Windows path backslashes without copying a zero-width space", () => {
    const path = "C:\\demo\\bot\\file";
    const html = codeHtml(breakableCodeText(path));
    expect(html).toMatch(/\\<wbr\s*\/?>/);
    expect(hasInvisible(html)).toBe(false);
    expect(copiedText(html)).toBe(path);
  });

  it("wraps string children of inline code", () => {
    const html = codeHtml(wrapCodeChildren("a/b/c"));
    expect(html).toMatch(/a\/<wbr\s*\/?>b\/<wbr\s*\/?>c/);
    expect(copiedText(html)).toBe("a/b/c");
    expect(hasInvisible(html)).toBe(false);
  });

  it("copies a partial path while the reply is still arriving", () => {
    const partial = "http://demo.example:8080/app/";
    const html = codeHtml(wrapCodeChildren(partial));
    expect(copiedText(html)).toBe(partial);
    expect(hasInvisible(html)).toBe(false);
    expect(html).toMatch(/<wbr/);
  });

  it("leaves a string with no separator unchanged", () => {
    expect(breakableCodeText("cleanup.sh")).toBe("cleanup.sh");
  });
});

describe("copied chat text", () => {
  it("keeps plain text, bold, inline code and a code block free of zero-width spaces", () => {
    const url = "http://demo.example:8080/app/status";
    const html = renderToStaticMarkup(createElement(ChatMarkdown, {
      text: [`Open ${url}`, "", `**${url}**`, "", `\`${url}\``, "", "```", url, "```"].join("\n"),
    }));
    expect(hasInvisible(html)).toBe(false);
    const code = /<code[^>]*>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? "";
    expect(copiedText(code)).toBe(url);
    expect(code).toMatch(/<wbr/);
    const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? "";
    expect(pre).not.toMatch(/<wbr/);
    expect(copiedText(pre)).toContain(url);
    expect(html).toContain(url);
  });
});
