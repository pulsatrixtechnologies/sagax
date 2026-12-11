import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SkeletonInbox, SkeletonRecord, SkeletonRows } from "./Skeleton";

describe("SkeletonRows (#2595)", () => {
  it("keeps the label in a status region and draws one row per item", () => {
    const html = renderToStaticMarkup(createElement(SkeletonRows, { label: "Loading files…", rows: 4 }));
    expect(html).toContain('role="status"');
    expect(html).toContain("Loading files…");
    expect(html.match(/size-7/g)).toHaveLength(4);
  });

  // D-20261206-088: the per-bar pulse clock is gone. One zone carries the
  // sheen, and the first paint stays hidden until the slow delay (the effect
  // has not run in static markup).
  it("shares one sheen and stays hidden on the first paint", () => {
    const html = renderToStaticMarkup(createElement(SkeletonRows, { label: "x", variant: "card" }));
    expect(html).toContain("skeleton-zone");
    expect(html).toContain("skeleton-bar");
    expect(html).toContain('data-skeleton-shown="false"');
    expect(html).not.toContain("animate-pulse");
    expect(html).toContain("rounded-xl bg-card");
  });
});

describe("inbox and record shapes", () => {
  it("draws the inbox as a circle, two lines and a pill", () => {
    const html = renderToStaticMarkup(createElement(SkeletonInbox, { label: "Loading…" }));
    expect(html).toContain('role="status"');
    expect(html).toContain("rounded-full");
    expect(html).toContain("w-[58px]");
    expect(html.match(/skeleton-bar/g)?.length).toBeGreaterThan(5);
  });

  it("draws the record card as a title and six field pairs", () => {
    const html = renderToStaticMarkup(createElement(SkeletonRecord, { label: "Loading the record" }));
    expect(html).toContain("grid-cols-2");
    expect(html.match(/<div class="flex flex-col gap-1.5">/g)).toHaveLength(6);
  });

  it("keeps one sweep clock and a 120ms arrival fade under reduced motion", () => {
    const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
    expect(css).toContain(":root:has(.skeleton-zone)");
    expect(css).not.toMatch(/\.skeleton-zone \{\s*--sweep/);
    // The shared fade token preserves the 120 ms value even when movement tokens collapse.
    expect(css).toContain("--transition-duration-fade: 120ms;");
    expect(css).toContain("animation: skeleton-arrive var(--transition-duration-fade) linear both");
    expect(css).toContain(":root[data-reduced-motion=\"true\"] .skeleton-arrive { animation: skeleton-arrive var(--transition-duration-fade) linear both !important; }");
  });
});
