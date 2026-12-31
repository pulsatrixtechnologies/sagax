// The contrast check reads only some selector shapes. A rule that re-declared a
// colour under another one was skipped without a word (#11484): every rule that
// declares a `--color-*` token is now measured, or listed with the reason.
import { describe, expect, it } from "vitest";
// @ts-expect-error -- untyped build script, imported for its pure functions
import { checkContrast, colourRules, SCOPED_CONTEXTS, UNMEASURED_RULES } from "../../scripts/check-skin-contrast.mjs";
import { skinStylesheets } from "../../scripts/skin-stylesheets.mjs";

const css = skinStylesheets();

/** `css` with one declaration of the rule written as `selector` replaced. */
function breakRule(selector: string, declaration: string): string {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  const end = css.indexOf("}", start);
  return `${css.slice(0, end)}  ${declaration};\n${css.slice(end)}`;
}

const failing = (sheet: string) => checkContrast(sheet).lines.filter((line: string) => line.startsWith("✗"));

describe("contrast check coverage", () => {
  it("reads every colour rule of the shipped sheets, or lists it with a reason", () => {
    expect(failing(css)).toEqual([]);
  });

  it("lists no rule that is no longer shipped", () => {
    const shipped = new Set(colourRules(css).map((rule: { selector: string }) => rule.selector));
    for (const selector of UNMEASURED_RULES.keys() as Iterable<string>) expect(shipped, selector).toContain(selector);
    for (const { selector } of SCOPED_CONTEXTS as Array<{ selector: string }>) expect(shipped, selector).toContain(selector);
  });

  it.each([
    ["a descendant of a skin", '\n[data-skin="daylight"] .new-band [data-part] { --color-ink: #ffffff; }\n'],
    ["a selector list", '\n[data-skin="daylight"], [data-skin="linen"] { --color-ink: #ffffff; }\n'],
    ["a rule inside a media query", "\n@media (hover: none) {\n  .new-surface { --color-panel: #ffffff; }\n}\n"],
    ["a nested rule", "\n.new-surface {\n  color: red;\n  & > span { --color-ink: #ffffff; }\n}\n"],
    ["a tint of a skin that does not exist", '\n[data-skin="nowhere"][data-skin-tint="red"] { --color-ink: #ffffff; }\n'],
  ])("fails on a new unread colour rule: %s", (_label, rule) => {
    const lines = failing(css + rule);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("unread colour rule");
  });

  it("ignores a commented-out rule", () => {
    expect(failing(`${css}\n/* .old { --color-ink: #ffffff; } */\n`)).toEqual([]);
  });

  const [code, dots, toggle] = SCOPED_CONTEXTS.map((context: { selector: string }) => context.selector);

  it.each([
    ["the Sagax Light code block", "sagax-light", code, "--color-inset: #000000"],
    ["the rail status dots of Pulsatrix Light", "pulsatrix-light", dots, "--color-success: #007543"],
    ["the Mac toggle of Pulsatrix Light", "pulsatrix-light", toggle, "--color-ink: var(--color-sidebar)"],
    ["high contrast of dots-light", "dots-light", '[data-skin="dots-light"][data-contrast="high"]:not(#a11y)', "--color-ink: #ffffff"],
    ["high contrast of dots-dark", "dots-dark", '[data-skin="dots-dark"][data-contrast="high"]:not(#a11y)', "--color-ink: #000000"],
  ])("measures %s", (_label, skin, selector, declaration) => {
    const lines = failing(breakRule(selector, declaration));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(new RegExp(`^✗ ${skin}[ +@]`));
  });
});
