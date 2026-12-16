// 2026-12-16 (review): a repeated key inside a pack is silent: the parser
// keeps the last one, so a lookup block added twice once rode through the
// i18n check on nine packs at once. Every pack keeps one line per key, and a
// label its readers show without variables stays a literal (the unnamed
// server label was once given a {version} placeholder the readers do not
// pass, which would render the placeholder raw).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const dir = fileURLToPath(new URL(".", import.meta.url));
// every pack except the hash ledger, whose keys repeat per locale section
const packs = readdirSync(dir).filter((name) => name.endsWith(".json") && name !== "source-hashes.json");

it("every locale pack keeps one line per key", () => {
  for (const pack of packs) {
    const seen = new Set<string>();
    const repeats: string[] = [];
    for (const line of readFileSync(join(dir, pack), "utf8").split("\n")) {
      const key = /^\s*"((?:[^"\\]|\\.)*)"\s*:/.exec(line)?.[1];
      if (key === undefined) continue;
      if (seen.has(key)) repeats.push(key);
      seen.add(key);
    }
    expect(repeats, `${pack} repeats keys`).toEqual([]);
  }
});

it("the unnamed server label stays a literal for its readers that pass no variables", () => {
  const en = JSON.parse(readFileSync(join(dir, "en.json"), "utf8")) as Record<string, string>;
  expect(en["settings.servers.unnamed"]).toBeTruthy();
  expect(en["settings.servers.unnamed"]).not.toContain("{");
});