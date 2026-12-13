import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps browser views off the whole store so unrelated updates cannot invalidate them", () => {
  expect(readFileSync("src/components/BrowserPanel.tsx", "utf8").match(/\buseStore\(\)/g)).toBeNull();
});
