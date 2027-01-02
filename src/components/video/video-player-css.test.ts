// #10166: the player's stage is black in every theme, so nothing drawn on or
// around it may take a colour that turns with the theme.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { HOVER_ACTION_BUTTON } from "../MessageHoverActions";

const css = readFileSync(new URL("./video-player.css", import.meta.url), "utf8");
const rule = (selector: string) => css.split(`\n${selector} {`)[1]!.split("}")[0]!;

it("casts a dark shadow in dark mode, never a halo of the text's colour", () => {
  const shadow = rule(".vpc-card").split("box-shadow:")[1]!.split(";")[0]!;
  expect(shadow).toContain("rgba(0, 0, 0,");
  expect(shadow).not.toContain("--color-ink");
});

it("keeps the main button of an expired link apart from the black stage", () => {
  const primary = rule('.vpc-chip[data-primary="true"]');
  expect(primary).toContain("background: #fff");
  expect(primary).not.toContain("--color-accent");
});

it("gives a finger 44px on the player and beside a message (#10177)", () => {
  const touch = css.split("@media (hover: none), (pointer: coarse) {")[1]!.split("\n}\n")[0]!;
  expect(touch).toMatch(/\.vpc-icon \{[^}]*width: 44px;\s*height: 44px;/);
  expect(touch).toMatch(/\.vpc-chip,[^{]*\{\s*min-height: 44px;/);
  expect(HOVER_ACTION_BUTTON).toContain("touch:size-11");
});

it("keeps a column's title over its values on a touch screen (#10177)", () => {
  const page = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
  const rules = [...page.matchAll(/([^{}]*\.rich-table th button[^{}]*)\{([^{}]*)\}/g)];
  expect(rules.length).toBeGreaterThan(0);
  for (const [, , body] of rules) expect(body).not.toContain("justify-content");
});

it("leaves every tool of the bar in reach while customizing (#10177)", () => {
  expect(rule('[data-ui-customize="1"] .vpc-stage .vpc-play')).toContain("display: none");
});

it("never asks a player with :has() whether Customize is open (#10747)", () => {
  expect(css).not.toMatch(/:has\([^)]*ui-movable/);
});

it("keeps the menu scrollable inside the stage and above Play (#10744)", () => {
  expect(rule(".vpc-stage")).toContain("container-type: size");
  expect(rule(".vpc-menu")).toMatch(/max-height: calc\(100cqh - \d+px\)/);
  expect(rule(".vpc-menu")).toContain("overflow-y: auto");
  const layer = (selector: string) => Number(rule(selector).match(/z-index: (\d+)/)?.[1]);
  expect(layer(".vpc-bottom:has(.vpc-menu)")).toBeGreaterThan(layer(".vpc-play"));
});

it("anchors a narrow menu to the row even when More moves to the left (#10744)", () => {
  const narrow = css.split("@container (max-width: 440px) {")[1]!.split("\n}")[0]!;
  expect(narrow).toMatch(/\.vpc-controls \{\s*position: relative;/);
  expect(narrow).toMatch(/\.vpc-menu-wrap \{\s*position: static;/);
});

it("allows two lines for a narrow player's title (#10748)", () => {
  const narrow = css.split("@container (max-width: 440px) {")[1]!.split("\n}")[0]!;
  const title = narrow.split(".vpc-card .vpc-title {")[1]!.split("}")[0]!;
  expect(title).toContain("white-space: normal");
  expect(title).toContain("-webkit-line-clamp: 2");
});
