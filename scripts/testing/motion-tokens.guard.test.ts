// One motion language (M-20261210-020): every transition of the interface
// takes its duration and its curve from the tokens at the top of
// src/styles.css (`--transition-duration-*`, `--ease-*`; Tailwind's
// `duration-*` and `ease-*` utilities built on them), never a raw value. The
// guard reads the app's CSS and the classes its components use for motion.
//
// Out of its scope, on purpose: character art and choreography, which keep
// their own timing (the mascots and their effects, the retro skins, the
// onboarding reel, a celebration), ambient loops (`infinite`: spinners,
// pulses, shimmers), the gallery, and the published pages and widgets, which
// are documents of their own. A one-off piece of art inside an app stylesheet
// says so on its line: `/* motion: art */`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MOTION_MS } from "../../src/lib/motion";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SRC = join(ROOT, "src");

const OUT_OF_SCOPE = /(-mascot\.css$|\/floating-bots\/|\/skin-fx\/|\/retro-assistant\/|\/retro98\/|\/styles\/retro|\/hd-mascots\/|\/gallery\/|\/onboarding\/reel\/|\/page-samples\/|\/widget-kit\.ts$|\/design-systems-vendored\.ts$|\/page-reader\/|\/mascot-bodies\/)/;
const CHARACTER_SELECTORS = /maus|owl|mascot|sidebar-place|bot-profile-banner/;
const MOTION_PROPERTY = /^(transition|transition-duration|transition-timing-function|animation|animation-duration|animation-timing-function|--animate-[\w-]+)$/;
const ANIMATION_PROPERTY = /^(animation|animation-[\w-]+|--animate-[\w-]+)$/;
/** Shared token definitions. A custom property with any other name is motion
 * when its value is raw, so a local duration cannot hide beside them. */
const SHARED_TOKEN = /^(--(?:transition-duration|ease|default-transition)-[\w-]+)$/;

function files(dir: string, keep: (path: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, keep));
    else if (keep(path)) out.push(path);
  }
  return out;
}

/** What is raw in a motion value: a time other than zero (or the reduced-motion
 * 0.01ms), a cubic-bezier, or a CSS keyword curve. */
function rawMotion(value: string): string[] {
  const found: string[] = [];
  for (const match of value.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)) {
    if (Number(match[1]) !== 0 && match[0] !== "0.01ms") found.push(match[0]);
  }
  if (/cubic-bezier\(/.test(value)) found.push("cubic-bezier");
  for (const match of value.matchAll(/(?<![\w-])(ease|ease-in|ease-out|ease-in-out)(?![\w-])/g)) found.push(match[1]!);
  return found;
}

/** Every motion declaration of a stylesheet that is in scope, with what is raw in it. */
function cssOffenders(css: string, file = "styles.css"): string[] {
  const art = new Set<number>();
  css.split("\n").forEach((line, index) => { if (line.includes("/* motion: art */")) art.add(index + 1); });
  // comments out, line numbers kept
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  type Declaration = { text: string; from: number; to: number };
  type Block = { selector: string; declarations: Declaration[] };
  const stack: Block[] = [];
  const out: string[] = [];
  let buffer = "";
  let from = 1;
  let line = 1;
  const flush = () => {
    if (buffer.trim() && stack.length) stack.at(-1)!.declarations.push({ text: buffer.trim(), from, to: line });
    buffer = "";
  };
  const check = (block: Block) => {
    const chain = [...stack.map((parent) => parent.selector), block.selector].join(" ");
    if (/@keyframes/.test(chain) || CHARACTER_SELECTORS.test(chain)) return;
    // The loop's own animation properties (duration, delay, the shorthand)
    // are the ambient motion. A transition or a local duration beside that
    // loop is still a transition and still counts.
    const loop = block.declarations.some((declaration) => /\binfinite\b/.test(declaration.text));
    for (const declaration of block.declarations) {
      const colon = declaration.text.indexOf(":");
      if (colon === -1) continue;
      const property = declaration.text.slice(0, colon).trim();
      const value = declaration.text.slice(colon + 1).replace(/\s+/g, " ").trim();
      const custom = property.startsWith("--") && !SHARED_TOKEN.test(property);
      if (!MOTION_PROPERTY.test(property) && !custom) continue;
      if (loop && ANIMATION_PROPERTY.test(property)) continue;
      let marked = false;
      for (let at = declaration.from; at <= declaration.to; at++) marked ||= art.has(at);
      const raw = rawMotion(value);
      if (raw.length && !marked) out.push(`${file}:${declaration.from} ${property}: ${value} (${raw.join(", ")})`);
    }
  };
  for (const char of text) {
    if (char === "{") {
      stack.push({ selector: buffer.trim(), declarations: [] });
      buffer = "";
    } else if (char === "}") {
      flush();
      const block = stack.pop();
      if (block) check(block);
    } else if (char === ";") {
      flush();
    } else {
      if (!buffer.trim() && char.trim()) from = line;
      buffer += char;
    }
    if (char === "\n") line += 1;
  }
  return out;
}

/** Tailwind motion classes that are not tokens, and curves written by hand in script. */
function classOffenders(source: string, file: string): string[] {
  const out: string[] = [];
  source.split("\n").forEach((line, index) => {
    const at = `${file}:${index + 1}`;
    for (const match of line.matchAll(/(?<![\w-])duration-(\d+|\[[^\]]+\])(?![\w-])/g)) out.push(`${at} ${match[0]}`);
    for (const match of line.matchAll(/(?<![\w-])ease-(in|out|in-out|\[[^\]]+\])(?![\w-])/g)) {
      // a comment naming a curve is not a class
      if (!/^\s*(\/\/|\*|\/\*)/.test(line)) out.push(`${at} ${match[0]}`);
    }
    if (/cubic-bezier\(/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)) out.push(`${at} cubic-bezier`);
  });
  return out;
}

describe("one motion language: tokens only", () => {
  it("the app's stylesheets time every transition with the tokens", () => {
    const sheets = files(SRC, (path) => path.endsWith(".css") && !OUT_OF_SCOPE.test(path));
    expect(sheets.length).toBeGreaterThan(5);
    const offenders = sheets.flatMap((path) => cssOffenders(readFileSync(path, "utf8"), relative(ROOT, path)));
    expect(offenders).toEqual([]);
  });

  it("the components use the duration and curve utilities of the tokens", () => {
    const sources = files(SRC, (path) => /\.(ts|tsx)$/.test(path) && !/\.test\.(ts|tsx)$/.test(path) && !OUT_OF_SCOPE.test(path) && !path.endsWith("/lib/motion.ts"));
    const offenders = sources.flatMap((path) => classOffenders(readFileSync(path, "utf8"), relative(ROOT, path)));
    expect(offenders).toEqual([]);
  });

  it("catches what it is meant to catch", () => {
    expect(rawMotion("opacity 120ms ease")).toEqual(["120ms", "ease"]);
    expect(rawMotion("pop-in var(--transition-duration-fast) var(--ease-out-quint)")).toEqual([]);
    expect(rawMotion("transform 0.32s cubic-bezier(0.2, 0, 0, 1)")).toEqual(["0.32s", "cubic-bezier"]);
    expect(cssOffenders(".a {\n  transition: opacity 200ms ease-out;\n}\n")).toHaveLength(1);
    expect(cssOffenders(".a { animation: spin 1s linear infinite; }\n")).toEqual([]);
    expect(cssOffenders(".a {\n  animation: spin 1s linear infinite;\n  transition: opacity 200ms ease-out;\n}\n")).toEqual([
      "styles.css:3 transition: opacity 200ms ease-out (200ms, ease-out)",
    ]);
    expect(cssOffenders(".a { --rail-duration: 180ms; }\n")).toEqual(["styles.css:1 --rail-duration: 180ms (180ms)"]);
    expect(cssOffenders(".a { --transition-duration-ui: 200ms; }\n")).toEqual([]);
    expect(cssOffenders(".a { --ease-out-quint: cubic-bezier(0.22, 1, 0.36, 1); }\n")).toEqual([]);
    expect(cssOffenders(".maus-eyes { transition: transform 150ms ease; }\n")).toEqual([]);
    expect(cssOffenders(".a { animation: sweep 1100ms ease-out both; /* motion: art */ }\n")).toEqual([]);
    expect(classOffenders('className="transition-opacity duration-300 ease-out"', "x.tsx")).toEqual(["x.tsx:1 duration-300", "x.tsx:1 ease-out"]);
    expect(classOffenders('className="transition-opacity duration-ui ease-out-quint"', "x.tsx")).toEqual([]);
  });
});

describe("the scale", () => {
  const css = readFileSync(join(SRC, "styles.css"), "utf8");

  it("is three steps and the way out of a menu; the older names are the same steps", () => {
    expect(MOTION_MS).toMatchObject({ instant: 50, micro: 120, ui: 200, enter: 320 });
    expect(MOTION_MS.fast).toBe(MOTION_MS.micro);
    expect(MOTION_MS.base).toBe(MOTION_MS.micro);
    expect(MOTION_MS.moderate).toBe(MOTION_MS.ui);
    expect(MOTION_MS.slow).toBe(MOTION_MS.enter);
    // Tailwind's bare transition utilities take the scale too
    expect(css).toContain("--default-transition-duration: var(--transition-duration-micro);");
    expect(css).toContain("--default-transition-timing-function: var(--ease-standard);");
  });

  it("reduced motion keeps a short fade where a surface moved, and never collapses it", () => {
    expect(css).toContain("--transition-duration-fade: 120ms;");
    const collapse = css.match(/@media \(prefers-reduced-motion: reduce\) \{\s*:root \{([^}]*)\}/)?.[1] ?? "";
    expect(collapse).not.toContain("--transition-duration-fade");
    for (const scope of ["@media (prefers-reduced-motion: reduce) {\n  :is(.animate-pop-in", ':root[data-reduced-motion="true"] :is(.animate-pop-in']) {
      const at = css.indexOf(scope);
      expect(at, scope).toBeGreaterThan(-1);
      expect(css.slice(at, at + 400)).toContain("animation: motion-fade-in var(--transition-duration-fade) linear both !important;");
    }
    expect(css).toMatch(/@keyframes motion-fade-in \{ from \{ opacity: 0; \} to \{ opacity: 1; \} \}/);
    // the in-app switch's fades come after the rule of the same weight that stops every surface animation
    const stops = css.indexOf(':root[data-reduced-motion="true"] .welcome-card * {');
    expect(stops).toBeGreaterThan(-1);
    expect(css.indexOf(':root[data-reduced-motion="true"] :is(.animate-pop-in')).toBeGreaterThan(stops);
  });
});
