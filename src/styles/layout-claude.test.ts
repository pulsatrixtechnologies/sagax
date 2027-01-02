// @vitest-environment happy-dom
// The Claude layout's sheets (#10941), read as text: what a DOM without a
// layout engine cannot measure. Screens: docs/screenshots/claude-layout-10941/.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const sheet = read("./layout-claude.css");
const small = read("./layout-claude-small.css");
const [light, dark] = [sheet.slice(0, sheet.indexOf('[data-skin="claude-dark"]')), sheet.slice(sheet.indexOf('[data-skin="claude-dark"]'))];

const luminance = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
  .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  .reduce((sum, value, at) => sum + value * [0.2126, 0.7152, 0.0722][at]!, 0);
const contrast = (one: string, two: string) => {
  const [high, low] = [luminance(one), luminance(two)].sort((a, b) => b - a) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

it("keeps the dark tiles for the dark theme, and every tile's drawing readable on its ground", () => {
  for (const [theme, css] of [["light", light], ["dark", dark]] as const) {
    const grounds = [...css.matchAll(/--make-ground(?:, |: )(#[0-9a-f]{6})/g)].map((match) => match[1]!);
    const inks = [...css.matchAll(/--make-ink(?:, |: )(#[0-9a-f]{6})/g)].map((match) => match[1]!);
    expect(grounds).toHaveLength(4);
    grounds.forEach((ground, at) => {
      expect(luminance(ground) > 0.5, `${ground} in ${theme}`).toBe(theme === "light");
      expect(contrast(ground, inks[at]!), `${inks[at]} on ${ground}`).toBeGreaterThan(4.5);
    });
  }
});

it("ends the Plugins page's title and its search row on the content's right edge", () => {
  expect(sheet).toMatch(/\[data-plugins-as-page\] :is\(\[data-plugins-head\], \[data-plugins-search-row\]\) \{\s*padding-right: 32px;/);
});

it("draws a list's arrow inside its field, not against the edge", () => {
  expect(sheet).toMatch(/\[data-dialog-body\] select \{\s*appearance: none;\s*padding-inline-end: 36px;[^}]*background-position: right 12px center;/);
});

it("reads both sheets in this layout alone", () => {
  for (const css of [sheet, small]) {
    const roots = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/^(?!@|\})(\S.*)\{$/gm)].map((match) => match[1]!);
    expect(roots.length).toBeGreaterThan(0);
    for (const root of roots) expect(root).toMatch(/^:root\[data-interface-layout="claude"\]/);
  }
});

it("draws nothing of its own for Customize: the pages stand still in the mode (#11443)", () => {
  expect(sheet).not.toContain("data-ui-customize");
});

it("allows a list title to shrink while the date stays visible", () => {
  const list = sheet.slice(sheet.indexOf('[data-library-look="list"]'));
  expect(list).toMatch(/li > :last-child \{[^}]*min-width: 0;/);
  expect(list).toMatch(/\[data-page-tile-line\] \{[^}]*flex-shrink: 0;/);
});

it("reserves the touch width of Send in its seat", () => {
  expect(small).toMatch(/\[data-composer-cta="send"\] > :last-child \{[^}]*width: 44px;/);
});

it("includes Stop and the empty Projects action in the touch sizing", () => {
  const touch = small.slice(small.indexOf("@media (hover: none)"));
  expect(touch).toMatch(/\[data-turn-stop\][^{]*\{[^}]*width: 44px;[^}]*height: 44px;/);
  expect(touch).toMatch(/\[data-projects-new\][^{]*\{[^}]*min-height: 44px;/);
});

it("gives a conversation title priority over its owner", () => {
  expect(small).toMatch(/\[data-palette-row\^="thread:"\][^{]*\{[^}]*flex-shrink: 0;/);
});

it("balances four creation choices and wraps tight tabs and project filters", () => {
  expect(sheet).toMatch(/\[data-library-make\] > div[^{}]*\{[^}]*grid-template-columns: repeat\(2,/);
  expect(small).toMatch(/\[data-library-head\] \[role="tablist"\] \{[^}]*flex-wrap: wrap;/);
  expect(small).toMatch(/\[data-projects-primary\] > \[data-page-search\] \{[^}]*flex-basis:/);
});

it("limits narrow list spacing to list headers", () => {
  expect(small).not.toContain("[data-page-header]:not([data-page-look])");
  expect(small).toContain(listHeader);
});

// Exercise the selector from the actual rule against each header variant.
const listHeader = sheet.match(/& (.+?) \{\s*border: 0;\s*background: transparent;\s*padding: 59px var\(--page-column\) 0;/)?.[1];
it.each(["data-project-header", 'data-page-header-look="tab"'])("excludes %s from list spacing and hidden details", attribute => {
  const host = document.createElement("div");
  host.innerHTML = `<header data-page-header ${attribute}></header><header data-page-header data-projects-header></header><header data-page-header data-automations-header></header>`;
  expect(listHeader).toBeTruthy();
  expect([...host.querySelectorAll(listHeader!)]).toEqual([...host.children].slice(1));
  for (const part of ["[data-page-title] :is(svg, [data-page-count])", "[data-page-subtitle]"]) {
    expect(sheet).toContain(`& ${listHeader} ${part} {`);
  }
});

it("keeps the display face, compact controls and danger button exception", () => {
  expect(sheet).toMatch(/\[data-page-serif\][^{]+\{\s*font-family: var\(--font-display\)/);
  expect(sheet).toMatch(/\[data-dialog-footer\]\) \.ui-button \{\s*height: 28px/);
  expect(sheet).toContain('[role="alertdialog"] .ui-button:not(.ui-button-primary, [class*="danger"])');
});

it("centres the empty Projects prompt without a frame and leaves one primary action", () => {
  expect(sheet).toMatch(/\[data-projects-page\] \[data-page-empty\]:has\(\[data-projects-new\]\) \{[^}]*border: 0;[^}]*margin-inline: auto;/);
  expect(sheet).toMatch(/\[data-projects-page\] \[data-page-empty\] \[data-projects-new\] \{[^}]*background: color-mix/);
});

it.each([
  ["keep the Projects title above its controls", "[data-projects-header]:not([data-page-look]) [data-page-title]", "flex-basis: 100%"],
  ["keep New project in flow on phones", "[data-projects-header]:not([data-page-look]) [data-projects-actions]", "position: static"],
  ["wrap the empty prompt in a short column", "[data-projects-page] [data-page-empty]:has([data-projects-new])", "max-width: 264px"],
  ["give the empty folder the same contrast as the heading", "[data-projects-page] [data-page-empty] > svg", "color: var(--color-ink)"],
  ["match the empty action to the header control", "[data-projects-page] [data-page-empty] [data-projects-new]", "height: 28px"],
  ["constrain the creation window", '[data-project-dialog="new"]', "max-width: 512px"],
  ["leave space for a multiline project description", '[data-project-dialog="new"] [data-project-description-field]', "min-height: 76px"],
  ["outline More only when pinned open", 'button[aria-expanded="true"]:not([data-hover-open]) > [data-places-more]', "outline: 1px solid var(--places-unread)"],
  ["size the More menu to its labels", '[role="menu"]:has([data-menu-key="edit-sidebar"])', "min-width: min(168px, calc(100vw - 16px))"],
  ["show the Library plus on the selected destination", '[data-sidebar-place="library"][aria-current="page"] + [data-places-organize]', "opacity: 1"],
  ["stack plugin results in one list", "[data-plugins-as-page] .grid:has([data-discover-card])", "grid-template-columns: minmax(0, 1fr)"],
  ["separate single-column plugin rows", "[data-plugins-as-page] [data-discover-card]", "border-bottom: 1px solid var(--color-hairline)"],
])("uses the Claude sheet to %s", (_, selector, declaration) => {
  const rule = sheet.split(`& ${selector} {`)[1]?.split("}")[0];
  expect(rule).toContain(declaration);
});

it("keeps the keyboard's focus ring on the phone's drawer button", () => {
  const rule = small.match(/& \[data-drawer-button\] \{[^}]*\}/)![0];
  expect(rule).not.toContain("box-shadow");
  expect(small).toMatch(/\[data-drawer-button\]:not\(:focus-visible\) \{\s*box-shadow: none;/);
});

it("delays hover alone, fades the actions out quickly and leaves keyboard focus immediate", () => {
  expect(sheet).toContain("[data-message-bar][data-time-at-rest] > [data-hover-actions]");
  expect(sheet).toContain("transition: opacity var(--transition-duration-instant)");
  expect(sheet).toContain(".group:hover:not(:focus-within)");
  expect(sheet).toContain("transition-delay: calc(var(--transition-duration-ui) / 2)");
  expect(sheet).toContain("transition-duration: var(--transition-duration-micro)");
  expect(sheet).toContain("&:focus-within { transition: none; }");
});

it("unfolds the attachment strip and moves each newly mounted chip only with motion enabled", () => {
  expect(read("../components/ComposerAttachments.tsx")).toContain("data-composer-attachments");
  expect(sheet).toMatch(/\[data-composer-attachments\] \{[^}]*animation: attachment-reveal var\(--transition-duration-ui\)/);
  expect(sheet).toContain("& > * { animation: msg-in var(--transition-duration-ui)");
});

it("fades Jump to latest in place, in and out on one duration, only with motion on (#11804)", () => {
  const rule = sheet.match(/:not\(\[data-reduced-motion="true"\]\) \{\s*@media \(prefers-reduced-motion: no-preference\) \{\s*& \[data-jump-pill\]:is\(\*, \[inert\]\) \{([^}]*)\}/)?.[1];
  expect(rule).toContain("transform: none;");
  expect(rule).toContain("transition: opacity var(--transition-duration-ui)");
});

it("lifts the message box softly, and deepens its line and shade on focus, a dragged file's edge still over both (#11804)", () => {
  const box = (state: string) => sheet.split(`& [data-composer-box]${state} {`)[1]?.split("}")[0];
  expect(box("")).toContain("box-shadow: 0 4px 20px rgb(0 0 0 / 0.035);");
  expect(box("")).toMatch(/transition: border-color var\(--transition-duration-ui\)[^;]*, box-shadow var\(--transition-duration-ui\)/);
  expect(box(":focus-within")).toContain("box-shadow: 0 4px 20px rgb(0 0 0 / 0.075);");
  expect(box(":focus-within")).toContain("border-color: var(--composer-edge-focus,");
  expect(sheet.indexOf("[data-drop-taking]")).toBeGreaterThan(sheet.indexOf("& [data-composer-box]:focus-within {"));
  const edge = (name: string) => dark.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1]!;
  expect(contrast(edge("composer-edge-focus"), "#181818")).toBeGreaterThan(contrast(edge("composer-edge"), "#181818"));
});

it("fades the greeting in over 350 ms, only with motion on (#11804)", () => {
  expect(sheet).toMatch(/:not\(\[data-reduced-motion="true"\]\) \{\s*@media \(prefers-reduced-motion: no-preference\) \{\s*& \[data-greeting-enter\] \{\s*animation: motion-fade-in calc\(var\(--transition-duration-ui\) \* 1\.75\)/);
});
