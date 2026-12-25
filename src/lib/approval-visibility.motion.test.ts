// The probe shows a withdrawn row of answers and reads it in one go
// (approval-visibility.ts). Reduced motion gives every element a 0.01ms
// transition, visibility included, so that read saw the row still hidden and
// the card never counted as answered in the thread (#9984). The row stays out
// of that transition, under the system setting and under the in-app switch.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const off = "{ transition-property: none !important; }";

it("keeps the row of answers out of the reduced-motion transition, for both switches", () => {
  const system = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) { .maus-motion *"), css.indexOf(':root[data-reduced-motion="true"] *,'));
  expect(system).toContain("transition-duration: 0.01ms !important");
  expect(system).toContain(`[data-approval-buttons], [data-approval-buttons] * ${off}`);
  expect(css).toContain(`:root[data-reduced-motion="true"] [data-approval-buttons], :root[data-reduced-motion="true"] [data-approval-buttons] * ${off}`);
});
