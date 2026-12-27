// A sibling rule the browser cannot key restyles a whole long list when one row is put in front of it.
//
// Measured in headless Chromium on a page of 320 rows (about 9,600 elements), per row put in front of the others:
// 6 ms of style with `.x > * + *` in the stylesheet, 0.1 ms with `.x > :where(:not(:first-child))`, which matches the
// same elements at the same weight. `ul + *` costs the same 6 ms; `.a + *` and `[data-a] + *` cost nothing until an
// element with that class or attribute is the one put in. In a chat, each step of older rows is such an insertion.
//
// Why: the part before the `+` or `~` has no class, id or attribute, so any inserted element may be the one the rule
// names, and the part after it has none either, so every element after the inserted one is restyled with all it
// holds. The first alone is enough to make a parent count its children by their siblings; this stylesheet also has a
// rule (a page window's drag strip) that marks most parents that way, which is what turns one such rule into a restyle
// of the whole transcript.
//
// So a rule with a sibling combinator names a class, an id or an attribute before it, or ends on elements it names
// (`* + p` measured 1 ms on the same page: only the paragraphs are looked at again). A rule that means "every child
// but the first" is written :where(:not(:first-child)), and "after a shown row" :nth-child(n + 2 of …), which the
// browser invalidates per child.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url);
const files = execFileSync("git", ["ls-files", "src/*.css", "src/**/*.css", "src/**/*.tsx"], { cwd: ROOT, encoding: "utf8" })
  .split("\n").filter((file) => file && !/\.test\.|preview/.test(file));

/** A class, an id or an attribute: what an inserted element is told apart by. A tag is not: `ul + *` measured like `* + *`. */
const keyed = (compound: string) => /[.#[]/.test(compound);
/** The elements a rule ends on are found by any of those, by their tag, or are the nesting rule's own (`&`). */
const keyedEnd = (compound: string) => keyed(compound) || /^[a-zA-Z]|&/.test(compound);

/** A selector with a sibling combinator whose part before it names no class, id or attribute, and whose last part
 * names nothing at all. */
export function unkeyedSiblingRule(selector: string): boolean {
  // an escaped character is part of a name; :not(...) holds nothing that keys (:not([hidden]) is every unhidden row),
  // but a positive pseudo-class does: :is([data-x]) keys like [data-x], so its content is kept as a marker.
  let flat = selector.trim().replace(/\\./g, "_");
  while (/\([^()]*\)/.test(flat)) {
    flat = flat.replace(/\(([^()]*)\)/g, (_m, inner: string, off: number, source: string) =>
      /(:is|:where|:has)$/.test(source.slice(0, off).trimEnd()) && /[.#[]/.test(inner) ? "[key]" : "");
  }
  const parts = flat.split(/\s*([>~+])\s*|\s+/).filter(Boolean);
  const last = parts.at(-1) ?? "";
  if (keyedEnd(last)) return false;
  return parts.some((part, index) => (part === "+" || part === "~") && !keyed(parts[index - 1] ?? ""));
}

describe("sibling selectors", () => {
  it("name a class, an id or an attribute before the combinator, or what they end on", () => {
    const found: string[] = [];
    for (const file of files) {
      const text = readFileSync(new URL(file, ROOT), "utf8");
      if (file.endsWith(".css")) {
        for (const block of text.replace(/\/\*[\s\S]*?\*\//g, "").split("}")) {
          const selector = block.split("{").slice(-2, -1)[0]?.trim() ?? "";
          if (selector.startsWith("@")) continue;
          for (const part of selector.split(/,(?![^(]*\))/)) if (unkeyedSiblingRule(part)) found.push(`${file}: ${part.trim()}`);
        }
      } else {
        // Tailwind arbitrary variants in class names: [&>*+*]:…, [&~*]:…
        for (const match of text.matchAll(/\[(&[^\]\s"']*)\]:/g)) if (unkeyedSiblingRule(match[1]!.replaceAll("_", " ").replace(/^&/, ".self"))) found.push(`${file}: ${match[0]}`);
      }
    }
    expect(found.join("\n")).toBe("");
  });

  it("catches the forms that restyle a long list, and lets the keyed ones through", () => {
    for (const rule of [".chat-md > * + *", ".rows > :not([hidden]) ~ :not([hidden], .contents)", ".rows > :not([hidden]) ~ .contents > :first-child",
      ".self>*+*", ".self>ul+*", ".list > ul + :where(:not(:first-child))", "ul ~ *"]) {
      expect(unkeyedSiblingRule(rule), rule).toBe(true);
    }
    for (const rule of [".tab + .tab::before", "li + li", ".dialog > nav + div > div.body > h2", ".rows > :nth-child(n + 2 of :where(:not([hidden]))):not(.contents)", ".chat-md > * + .md-heading",
      ".self>:where(:not(:first-child))", ".self>[data-products]+*", "[data-strip] ~ * :is(button, a[href])",
      "& :is([data-projects-header], [data-automations-header]):not([data-page-look]) + .content-card-body > * > *", ".peer-checked\\:bg-accent:is(:where(.peer):checked ~ *)",
      ".w-\\[calc\\(100\\%\\+1rem\\)\\]"]) {
      expect(unkeyedSiblingRule(rule), rule).toBe(false);
    }
  });
});
