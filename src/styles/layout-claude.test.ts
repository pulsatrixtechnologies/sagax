// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/styles/layout-claude.css", "utf8");

// Exercise the selector from the actual rule against each header variant.
const listHeader = css.match(/& (.+?) \{\s*border: 0;\s*background: transparent;\s*padding: 59px var\(--page-column\) 0;/)?.[1];
it.each(["data-project-header", 'data-page-header-look="tab"'])("excludes %s from list spacing and hidden details", attribute => {
  const host = document.createElement("div");
  host.innerHTML = `<header data-page-header ${attribute}></header><header data-page-header data-projects-header></header><header data-page-header data-automations-header></header>`;
  expect(listHeader).toBeTruthy();
  expect([...host.querySelectorAll(listHeader!)]).toEqual([...host.children].slice(1));
  for (const part of ["[data-page-title] :is(svg, [data-page-count])", "[data-page-subtitle]"]) {
    expect(css).toContain(`& ${listHeader} ${part} {`);
  }
});

it("keeps the display face, compact controls and danger button exception", () => {
  expect(css).toMatch(/\[data-page-serif\][^{]+\{\s*font-family: var\(--font-display\)/);
  expect(css).toMatch(/\[data-dialog-footer\]\) \.ui-button \{\s*height: 28px/);
  expect(css).toContain('[role="alertdialog"] .ui-button:not(.ui-button-primary, [class*="danger"])');
});
