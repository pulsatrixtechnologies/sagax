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
import { WIDGET_TOKENS_TS, widgetTokensSource } from "../gen-widget-tokens.mjs";
import { MOTION_MS } from "../../src/lib/motion";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SRC = join(ROOT, "src");
const sourceName = (path: string) => relative(ROOT, path).replaceAll("\\", "/");

const OUT_OF_SCOPE = /(-mascot\.css$|\/floating-bots\/|\/skin-fx\/|\/retro-assistant\/|\/retro98\/|\/styles\/retro|\/hd-mascots\/|\/gallery\/|\/onboarding\/reel\/|\/page-samples\/|\/widget-kit\.ts$|\/design-systems-vendored\.ts$|\/page-reader\/|\/mascot-bodies\/)/;
const CHARACTER_SELECTORS = /maus|owl|mascot|sidebar-place|bot-profile-banner/;
const MOTION_PROPERTY = /^(transition|transition-duration|transition-timing-function|animation|animation-duration|animation-timing-function|--animate-[\w-]+)$/;
const SHARED_TOKEN = /^--(?:transition-duration|ease|default-transition)-[\w-]+$/;

function motionList(value: string, delimiter = ","): string[] {
  const list: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (const { 0: token, index } of value.matchAll(/\\.|[(), "'\t]/g)) {
    if (quote) {
      if (token === quote) quote = "";
    } else if (token === '"' || token === "'") quote = token;
    else if (token === "(") depth++;
    else if (token === ")") depth--;
    else if (token === delimiter && depth === 0) {
      list.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  list.push(value.slice(start).trim());
  return list;
}

function infiniteAnimation(value: string): boolean {
  // An animation named "infinite" or a var(--infinite) is not an iteration count.
  return motionList(value, " ").includes("infinite");
}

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

type MotionEntry = { property: string; value: string; from: number; to: number };

// A shorthand resets all three longhands. Short lists repeat to match the names.
function returnCurveOffenders(entries: MotionEntry[], file: string): string[] {
  const out: string[] = [];
  const standard = /var\(\s*--ease-standard\s*[,)]|cubic-bezier\(\s*0?\.2\s*,\s*0\s*,\s*0\s*,\s*1\s*\)/;
  const check = (group: MotionEntry[]) => {
    const last = (key: string) => group.findLast(({ property }) => property === "animation" || property === key);
    const timing = last("animation-timing-function");
    if (!timing || !standard.test(timing.value)) return;
    const curves = motionList(timing.value);
    const counts = motionList(last("animation-iteration-count")?.value ?? "1");
    const directions = motionList(last("animation-direction")?.value ?? "normal");
    const names = last("animation-name");
    const size = names ? motionList(names.value).length : Math.max(curves.length, counts.length, directions.length);
    for (let i = 0; i < size; i++) {
      const count = counts[i % counts.length]!;
      const direction = directions[i % directions.length]!;
      const alternating = motionList(direction, " ").some((word) => word === "alternate" || word === "alternate-reverse");
      if ((infiniteAnimation(count) || alternating) && standard.test(curves[i % curves.length]!)) {
        out.push(`${file}:${timing.from} ${timing.property}: ${timing.value}`);
      }
    }
  };
  check(entries);
  for (const entry of entries) {
    if (entry.property.startsWith("--animate-")) check([{ ...entry, property: "animation" }]);
  }
  return out;
}

// Both guards use the same CSS blocks, but only the token check exempts character art.
function cssOffenders(css: string, file = "styles.css", rule: "tokens" | "returns" = "tokens"): string[] {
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
    if (/@keyframes/.test(chain) || (rule === "tokens" && CHARACTER_SELECTORS.test(chain))) return;
    const shared = file === "src/styles.css" && stack.length === 0 && block.selector === "@theme static";
    const entries = block.declarations.flatMap(({ text, from, to }) => {
      const colon = text.indexOf(":");
      return colon === -1 ? [] : [{
        property: text.slice(0, colon).trim(),
        value: text.slice(colon + 1).replace(/\s+/g, " ").trim(),
        from, to,
      }];
    });
    if (rule === "returns") {
      out.push(...returnCurveOffenders(entries.map((entry) => ({
        ...entry, value: entry.value.replace(/\s*!important$/i, ""),
      })), file));
      return;
    }
    const shorthandIndex = entries.findLastIndex(({ property }) => property === "animation");
    const iterationIndex = entries.findLastIndex(({ property }) => property === "animation-iteration-count");
    const shorthand = entries[shorthandIndex];
    const names = entries.findLast(({ property }) => property === "animation" || property === "animation-name");
    const iterations = iterationIndex > shorthandIndex
      ? motionList(entries[iterationIndex]!.value).map((entry) => entry === "infinite")
      : shorthand ? motionList(shorthand.value).map(infiniteAnimation) : [false];
    const loops = names ? motionList(names.value).map((_, index) => iterations[index % iterations.length]!) : iterations;
    for (const declaration of entries) {
      const { property, value } = declaration;
      const custom = property.startsWith("--") && !(shared && SHARED_TOKEN.test(property));
      if (!MOTION_PROPERTY.test(property) && !custom) continue;
      const values = motionList(value);
      const finite = values.filter((entry, index) => {
        if (property === "animation") return !(declaration === shorthand
          ? iterations[index % iterations.length] : infiniteAnimation(entry));
        if (property.startsWith("--animate-")) return !infiniteAnimation(entry);
        if (!property.startsWith("animation-")) return true;
        return !loops.some((_, i) => i % values.length === index)
          || loops.some((loop, i) => i % values.length === index && !loop);
      });
      let marked = false;
      for (let at = declaration.from; at <= declaration.to; at++) marked ||= art.has(at);
      const raw = finite.flatMap(rawMotion);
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
    const sheets = files(SRC, (path) => path.endsWith(".css") && !OUT_OF_SCOPE.test(sourceName(path)));
    expect(sheets.length).toBeGreaterThan(5);
    const offenders = sheets.flatMap((path) => cssOffenders(readFileSync(path, "utf8"), sourceName(path)));
    expect(offenders).toEqual([]);
  });

  it("the components use the duration and curve utilities of the tokens", () => {
    const sources = files(SRC, (path) => /\.(ts|tsx)$/.test(path) && !/\.test\.(ts|tsx)$/.test(path) && !OUT_OF_SCOPE.test(sourceName(path)) && !sourceName(path).endsWith("/lib/motion.ts"));
    // Widget fallbacks copy the stylesheet's curves. Only accept the exact
    // generated table here, so a hand-written curve still fails the guard.
    const offenders = sources.flatMap((path) => {
      const source = readFileSync(path, "utf8");
      if (path === WIDGET_TOKENS_TS) {
        expect(source).toBe(widgetTokensSource());
        return [];
      }
      return classOffenders(source, sourceName(path));
    });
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
    // Local declarations with shared names still bypass the scale, and a loop
    // only exempts its own timings in a comma-separated animation list.
    expect(cssOffenders(".a { --transition-duration-ui: 200ms; }")).toHaveLength(1);
    expect(cssOffenders(".a { --ease-out-quint: cubic-bezier(0.22, 1, 0.36, 1); }")).toHaveLength(1);
    const token = "@theme static { --transition-duration-ui: 200ms; }";
    expect(cssOffenders(token, "src/styles.css")).toEqual([]);
    expect(cssOffenders(token, "src/components/modal.css")).toHaveLength(1);
    expect(cssOffenders(".a { animation: spin 1s linear infinite, pop 200ms cubic-bezier(0, 0, 1, 1); }"))
      .toEqual(["styles.css:1 animation: spin 1s linear infinite, pop 200ms cubic-bezier(0, 0, 1, 1) (200ms, cubic-bezier)"]);
    expect(cssOffenders(".a { animation-name: spin, pop; animation-iteration-count: infinite, 1; animation-duration: 1s, 200ms; }")[0])
      .toContain("(200ms)");
    expect(cssOffenders(".a { animation-name: spin, pop; animation-iteration-count: infinite, 1; animation-duration: 1s; }"))
      .toHaveLength(1);
    expect(cssOffenders(".a { --animate-pair: spin 1s infinite, pop 200ms ease; }")).toHaveLength(1);
    expect(cssOffenders(".a { animation: spin 1s infinite; animation-iteration-count: 1; }")).toHaveLength(1);
    expect(cssOffenders(".a { animation: spin 1s var(--iterations, infinite ); }")).toHaveLength(1);
    expect(cssOffenders(".maus-eyes { transition: transform 150ms ease; }\n")).toEqual([]);
    expect(cssOffenders(".a { animation: sweep 1100ms ease-out both; /* motion: art */ }\n")).toEqual([]);
    expect(classOffenders('className="transition-opacity duration-300 ease-out"', "x.tsx")).toEqual(["x.tsx:1 duration-300", "x.tsx:1 ease-out"]);
    expect(classOffenders('className="transition-opacity duration-ui ease-out-quint"', "x.tsx")).toEqual([]);
  });
});

describe("return motion", () => {
  it("keeps the one-way standard curve off infinite and alternating animations, including character art", () => {
    const check = (css: string) => cssOffenders(css, "src/styles.css", "returns");
    expect(check(".owl { animation: spin 1s linear infinite, pop 1s var(--ease-standard); }")).toEqual([]);
    expect(check(".owl { animation: spin 1s linear infinite, pop 1s var(--ease-standard) alternate; }")).toHaveLength(1);
    expect(check(".a { animation-direction: alternate-reverse; animation-timing-function: var(--ease-standard); }")).toHaveLength(1);
    expect(check(".a { animation-name: pop, spin; animation-iteration-count: 1, infinite; animation-timing-function: var(--ease-standard); }")).toHaveLength(1);
    expect(check("@theme { --animate-spin: spin 1s cubic-bezier(0.2, 0, 0, 1) infinite; }")).toHaveLength(1);
    expect(check(readFileSync(join(SRC, "styles.css"), "utf8"))).toEqual([]);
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
