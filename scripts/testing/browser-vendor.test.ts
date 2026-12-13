import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps the retired browser injection sources and their attributes out of the tree", () => {
  const retired = "third_party/playwright-injected";
  expect(existsSync(retired)).toBe(false);
  expect(readFileSync(".gitattributes", "utf8")).not.toContain(retired);
});
