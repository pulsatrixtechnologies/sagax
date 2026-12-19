import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { failingImportCycles, readServerSources, serverFailingImportCycles } from "./import-cycles.ts";

const repo = fileURLToPath(new URL("..", import.meta.url));

function allowedCycles(): string[] {
  return readFileSync(new URL("./import-cycles.allow.txt", import.meta.url), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

it("reports a value import cycle and ignores a type-only loop", () => {
  const value = new Map([
    ["server/a.ts", "import { b } from \"./b.ts\";\nexport const a = 1;\n"],
    ["server/b.ts", "import { a } from \"./a.ts\";\nexport const b = 1;\n"],
  ]);
  expect(failingImportCycles(value)).toEqual(["server/a.ts -> server/b.ts"]);

  const typed = new Map([
    ["server/a.ts", "import type { B } from \"./b.ts\";\nexport const a = 1;\n"],
    ["server/b.ts", "import type { A } from \"./a.ts\";\nexport const b = 1;\n"],
  ]);
  expect(failingImportCycles(typed)).toEqual([]);

  const afterFunction = new Map([
    ["server/a.ts", "export function f(): number { return 1; }\nimport { b } from \"./b.ts\";\n"],
    ["server/b.ts", "import { a } from \"./a.ts\";\nexport function a(): number { return 1; }\n"],
  ]);
  expect(failingImportCycles(afterFunction)).toEqual(["server/a.ts -> server/b.ts"]);
});

it("reports a cycle that still loads one module", () => {
  const files = new Map([
    ["server/a.ts", "export const a = 1;\nimport type { B } from \"./b.ts\";\n"],
    ["server/b.ts", "import { a } from \"./a.ts\";\nexport type B = number;\n"],
  ]);
  expect(failingImportCycles(files)).toEqual(["server/a.ts -> server/b.ts"]);
});

it("matches the known failing server import cycles", () => {
  expect(serverFailingImportCycles(repo)).toEqual(allowedCycles());
});

it("fails when a value cycle is added on top of the server", () => {
  const files = readServerSources(repo);
  files.set("server/cycle-guard-a.ts", "import { b } from \"./cycle-guard-b.ts\";\nexport const a = 1;\n");
  files.set("server/cycle-guard-b.ts", "import { a } from \"./cycle-guard-a.ts\";\nexport const b = 1;\n");
  const found = failingImportCycles(files);
  expect(found).toContain("server/cycle-guard-a.ts -> server/cycle-guard-b.ts");
  expect(found).not.toEqual(allowedCycles());
});
