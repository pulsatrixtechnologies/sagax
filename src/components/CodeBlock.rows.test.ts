// A highlighted fence was double-spaced: Shiki's newline between rows painted
// an empty line under .line { display:block }, so an 18rem fold showed 8
// lines. These checks fail if that gap comes back.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CodeBlock } from "./CodeBlock";
import { hash } from "../lib/code-block";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const fence = css.slice(css.indexOf(".code-fence {"), css.indexOf(".chat-md [role=\"heading\"]"));

describe("code fence row spacing", () => {
  it("collapses the newline between rows and keeps each row pre", () => {
    expect(fence).toMatch(/\.code-fence code \{[^}]*white-space:\s*normal/);
    expect(fence).toMatch(/\.code-fence \.line \{[^}]*display:\s*block/);
    expect(fence).toMatch(/\.code-fence \.line \{[^}]*white-space:\s*pre;/);
    // 16 rows at the 18px leading fill the 18rem fold. A second line box per row would show 8.
    expect(fence).toContain("white-space: normal");
  });

  it("keeps a wrapped row in the code column, past the gutter", () => {
    expect(fence).toMatch(/\.code-fence\.is-wrap \.line \{[^}]*padding-inline-start:\s*calc\(var\(--code-gutter/);
    expect(fence).toMatch(/text-indent:\s*calc\(-1 \* \(var\(--code-gutter/);
  });

  it("does not put a newline inside a plain row", () => {
    const html = renderToStaticMarkup(createElement(CodeBlock, { code: "alpha\nbeta", lang: "ts" }));
    const first = html.slice(html.indexOf('data-line="1"'), html.indexOf('data-line="2"'));
    expect(first).not.toContain("\n");
    expect(html.match(/data-line="/g)?.length).toBe(2);
  });

  it("opens the fold with the motion tokens and uses the shared hash", () => {
    const lines = Array.from({ length: 17 }, (_, index) => `L${index}`).join("\n");
    const html = renderToStaticMarkup(createElement(CodeBlock, { code: lines, lang: "ts", collapseAfter: 16 }));
    expect(html).toContain("duration-ui");
    expect(html).toContain("ease-out-quint");
    // 16 rows of leading-[18px] fill max-h-[18rem]. A doubled gap would show 8.
    expect(html).toContain("leading-[18px]");
    expect(html).toContain("max-h-[18rem]");
    expect(html.match(/data-line="/g)?.length).toBe(17);
    expect(readFileSync(new URL("./CodeBlock.tsx", import.meta.url), "utf8")).not.toMatch(/const hash = /);
    expect(readFileSync(new URL("./ChatMarkdown.tsx", import.meta.url), "utf8")).not.toMatch(/const hash = /);
    expect(hash("alpha")).toBe(hash("alpha"));
    expect(hash("alpha")).not.toBe(hash("beta"));
  });
});

it("starts wrapped only for a single line longer than 80 characters", () => {
  const render = (code: string) => renderToStaticMarkup(createElement(CodeBlock, { code, lang: "text" }));
  expect(render("x".repeat(81))).toContain("is-wrap");
  expect(render("x".repeat(80))).not.toContain("is-wrap");
  expect(render("x".repeat(81) + "\ny")).not.toContain("is-wrap");
});

it("gives its toolbar an intrinsic width, so a short block keeps its label and tools (#10175)", () => {
  // the toolbar is a query container: without this it weighs nothing and a
  // shrink-wrapped reply takes the width of the code alone
  const html = renderToStaticMarkup(createElement(CodeBlock, { code: "ls", lang: "bash" }));
  const toolbar = html.match(/data-block-tools="" class="([^"]*)"/)?.[1] ?? "";
  expect(toolbar).toContain("@container/codeblock");
  expect(toolbar).toContain("[contain-intrinsic-inline-size:22rem]");
});
