import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const BUILT = new Set(["dist-server", "dist"]);

it("copies license and runtime files that the repository still ships", () => {
  const source = readFileSync(new URL("./build-native-server.mjs", import.meta.url), "utf8");
  const list = source.match(/for \(const item of \[([\s\S]*?)\]\)/)?.[1] ?? "";
  const names = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  expect(names.length).toBeGreaterThan(0);
  expect(names).not.toContain("ADDITIONAL-PERMISSION.md");
  for (const name of names) {
    if (BUILT.has(name)) continue;
    expect(existsSync(new URL(`../${name}`, import.meta.url)), name).toBe(true);
  }
});
