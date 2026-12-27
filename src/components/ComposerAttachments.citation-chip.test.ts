// The composer's dock overlays the transcript (ComposerShell: "No fill or
// hairline on this wrapper"), so the quote chip a person pins above the field
// floats over the chat lines scrolling by (#5755). Its accent tint is painted
// on the composer's own fill, which is opaque in every skin, instead of on
// nothing at all. The shape, the border and the ink stay the chip's own.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CitationBadge } from "./CitationUI";

const citation = {
  kind: "citation", version: 1, id: "c1", quote: "the deck ships on Friday", comment: "the date", size: 22,
  source: { ownerType: "bot", ownerId: "bot", threadId: "thread", messageId: "m1", start: 0, end: 9, prefix: "", suffix: "" },
} as const;

const chipClasses = (): string[] => {
  const markup = renderToStaticMarkup(createElement(CitationBadge, { citation, onRemove: () => {} }));
  return [...markup.matchAll(/<button[^>]*class="([^"]*)"[^>]*>/g)].map((match) => match[1]!);
};

describe("the quote chip over the scrolling transcript", () => {
  it("paints its tint on an opaque base, both the chip and its remove button", () => {
    const [chip, close] = chipClasses();
    expect(chip).toBeDefined();
    expect(close).toBeDefined();
    // a bare translucent fill is what let a chat line show through; the chip's
    // base is the inset (#10176: it follows the surface it sits on, still opaque)
    expect(chip).toContain("bg-inset");
    expect(chip).toContain("accent/10");
    expect(chip).not.toMatch(/(^| )bg-accent\/10( |$)/);
    expect(close).toContain("bg-composer");
  });

  it("keeps the chip's own shape, border and ink", () => {
    const [chip] = chipClasses();
    for (const token of ["rounded-full", "border-accent/30", "text-accent-text", "hover:border-accent/60"]) {
      expect(chip).toContain(token);
    }
  });
});
