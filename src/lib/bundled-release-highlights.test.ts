import { describe, expect, it } from "vitest";
import { bundledHighlightPages, highlightImageUrl } from "./bundled-release-highlights";

const BLOCK = (title: string, image: string) => `<!-- une
title: ${title}
line: Each tool call has its own row, its timer and its state.
line: Open it to read the arguments and the result.
image: ${image}
-->`;

const NOTES = `${BLOCK("Les outils", "images/0.9.0/tools.svg")}

Du texte.

## English

${BLOCK("Tools, in the reply", "images/0.9.0/tools.svg")}
${BLOCK("Code you can scan", "images/0.9.0/code.svg")}

Some text.
`;

const modules = {
  "/docs/releases/images/0.9.0/tools.svg": "data:image/svg+xml,tools",
  "/docs/releases/images/0.9.0/code.svg": "data:image/svg+xml,code",
};

describe("bundledHighlightPages", () => {
  it("resolves a shipped image and refuses a path that leaves the notes folder", () => {
    expect(highlightImageUrl("images/0.9.0/tools.svg", modules)).toBe("data:image/svg+xml,tools");
    expect(highlightImageUrl("images/0.9.0/missing.svg", modules)).toBeNull();
    expect(highlightImageUrl("../images/0.9.0/tools.svg", modules)).toBeNull();
  });

  it("returns one page per block, and none when a picture is not bundled", () => {
    const pages = bundledHighlightPages("0.9.0", "en", { "0.9.0": NOTES }, modules);
    expect(pages.map((page) => page.title)).toEqual(["Tools, in the reply", "Code you can scan"]);
    expect(pages[0]?.imageUrl).toBe("data:image/svg+xml,tools");
    expect(bundledHighlightPages("0.9.0", "fr", { "0.9.0": NOTES }, modules)[0]?.title).toBe("Les outils");
    expect(bundledHighlightPages("0.9.0", "en", { "0.9.0": "Bonjour\n\n## English\n\nHello\n" }, modules)).toEqual([]);
    expect(bundledHighlightPages("0.9.0", "en", { "0.9.0": NOTES }, { "/docs/releases/images/0.9.0/tools.svg": "data:image/svg+xml,tools" })).toEqual([]);
    expect(bundledHighlightPages("0.9.0", "en", {}, modules)).toEqual([]);
  });
});
