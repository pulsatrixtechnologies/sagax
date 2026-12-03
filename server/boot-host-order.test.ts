// #2436: static guard on the leaf host order in server/index.ts (which runs
// under @ts-nocheck, so the compiler sees none of this). Every binding a leaf
// in server/index-leaves reads through `host` is bound in the bindLeafHost
// table, which sits before the first top-level await and before any boot code
// can call a leaf. 0.8.58 attached most of the host at the very end of the
// file and died at start when a recovered routine run reached a leaf. The
// running proof is server/boot-host-order.e2e.test.ts.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync, type ESTree } from "vite";
import { expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const IDENT = "[A-Za-z_$][\\w$]*";
const source = readFileSync(join(ROOT, "server/index.ts"), "utf8");
const lines = source.split(/\r?\n/);

/** Comments and string bodies blanked, so `host.x` in prose is not a read. */
function codeOnly(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "\"\"");
}

function tableBounds(): { start: number; end: number } {
  const start = lines.findIndex((line) => line === "bindLeafHost({");
  const end = lines.findIndex((line, index) => index > start && line === "});");
  return { start, end };
}

function tableAccessors() {
  const { start, end } = tableBounds();
  const { program, errors } = parseSync("leaf-host.ts", lines.slice(start, end + 1).join("\n"));
  expect(errors).toEqual([]);
  const statement = program.body[0];
  if (statement?.type !== "ExpressionStatement" || statement.expression.type !== "CallExpression") {
    throw new Error("bindLeafHost must be called with the binding table");
  }
  const table = statement.expression.arguments[0];
  if (table?.type !== "ObjectExpression") throw new Error("bindLeafHost must take an object literal");
  const getters = new Map<string, string | null>();
  const setters = new Set<string>();
  for (const property of table.properties) {
    if (property.type !== "Property" || property.computed || property.key.type !== "Identifier" ||
        (property.kind !== "get" && property.kind !== "set") || property.value.type !== "FunctionExpression") {
      throw new Error("bindLeafHost entries must be named accessors");
    }
    const name = property.key.name;
    if (property.kind === "set") {
      setters.add(name);
    } else {
      const statements = property.value.body?.body ?? [];
      const [returned] = statements;
      // A computed getter need not have a matching top-level declaration.
      const binding = statements.length === 1 && returned?.type === "ReturnStatement" ? returned.argument : null;
      getters.set(name, binding?.type === "Identifier" ? binding.name : null);
    }
  }
  return { getters, setters };
}

/** Leaf-owned state seeded with literal values (Object.assign of `key: value`). */
function literalStateNames(): Map<string, number> {
  const names = new Map<string, number>();
  const pattern = /Object\.assign\(leafHostBindings, \{([\s\S]*?)\}\);/g;
  for (const match of source.matchAll(pattern)) {
    const line = source.slice(0, match.index).split("\n").length - 1;
    for (const key of match[1]!.matchAll(new RegExp(`(${IDENT})\\s*:`, "g"))) names.set(key[1]!, line);
  }
  return names;
}

function firstTopLevelAwait(): number {
  return lines.findIndex((line) => /^[^\s/*]/.test(line) && /\bawait\b/.test(line));
}

function leafReads(): Map<string, string> {
  const reads = new Map<string, string>();
  const dir = join(ROOT, "server/index-leaves");
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
    const code = codeOnly(readFileSync(join(dir, file), "utf8"));
    for (const match of code.matchAll(new RegExp(`(?<![\\w$.])host\\.(${IDENT})`, "g"))) reads.set(match[1]!, file);
    for (const match of code.matchAll(/(?:const|let) \{([^}]*)\} = host;/g)) {
      for (const part of match[1]!.split(",")) {
        const name = part.trim().split(/[:=\s]/)[0];
        if (name) reads.set(name, file);
      }
    }
  }
  return reads;
}

it("binds the leaf host before the first top-level await of the boot", () => {
  const { start, end } = tableBounds();
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const firstAwait = firstTopLevelAwait();
  expect(firstAwait).toBeGreaterThan(0);
  expect(end).toBeLessThan(firstAwait);
  for (const [name, line] of literalStateNames()) expect(line, `${name} seeded after the first top-level await`).toBeLessThan(firstAwait);
});

it("binds every name a leaf reads through host in that table", () => {
  const bound = new Set([...tableAccessors().getters.keys(), ...literalStateNames().keys()]);
  const unbound = [...leafReads()].filter(([name]) => !bound.has(name)).map(([name, file]) => `${name} (${file})`);
  expect(unbound).toEqual([]);
});

it("attaches nothing else to the leaf host further down", () => {
  const { start, end } = tableBounds();
  const late = lines.flatMap((line, index) =>
    (index < start || index > end) && /(?:Object\.(?:assign|defineProperty|defineProperties)\(leafHostBindings\b)/.test(line) &&
    !/^\s*Object\.defineProperty\(leafHostBindings, name, /.test(line) && !/^Object\.assign\(leafHostBindings, \{$/.test(line)
      ? [`${index + 1}: ${line.trim()}`] : []);
  expect(late).toEqual([]);
  // The one literal Object.assign left seeds leaf-owned state, never a binding.
  for (const match of source.matchAll(/Object\.assign\(leafHostBindings, \{([\s\S]*?)\}\);/g)) {
    for (const part of match[1]!.split(",").map((entry) => entry.trim()).filter(Boolean)) {
      expect(part, "a binding goes in bindLeafHost, not in Object.assign").toMatch(new RegExp(`^${IDENT}\\s*:`));
    }
  }
});

it("binds only names declared at the top level of server/index.ts", () => {
  const declared = new Set<string>();
  const { program, errors } = parseSync("server/index.ts", source);
  expect(errors).toEqual([]);

  function addBinding(binding: ESTree.BindingPattern | ESTree.BindingRestElement): void {
    switch (binding.type) {
      case "Identifier":
        declared.add(binding.name);
        break;
      case "AssignmentPattern":
        addBinding(binding.left);
        break;
      case "RestElement":
        addBinding(binding.argument);
        break;
      case "ArrayPattern":
        for (const element of binding.elements) if (element) addBinding(element);
        break;
      case "ObjectPattern":
        for (const property of binding.properties) addBinding(property.type === "RestElement" ? property : property.value);
        break;
    }
  }

  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration" && statement.importKind !== "type") {
      for (const specifier of statement.specifiers) {
        if (specifier.type !== "ImportSpecifier" || specifier.importKind !== "type") declared.add(specifier.local.name);
      }
    }
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "VariableDeclaration") {
      for (const variable of declaration.declarations) addBinding(variable.id);
    }
    if (declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration") {
      if (declaration.id) declared.add(declaration.id.name);
    }
  }
  const undeclared = [...tableAccessors().getters]
    .filter(([, binding]) => binding !== null && !declared.has(binding))
    .map(([name, binding]) => `${name} -> ${binding}`);
  expect(undeclared).toEqual([]);
});

it("gives a setter to every top-level let a leaf writes back through host", () => {
  // A leaf that writes `host.x = ...` on a getter-only binding shadows it on
  // the bag (bindLeafHost), so index.ts keeps reading the stale let: the
  // health route listed no engines after probeEngines wrote its map back.
  const lets = new Set([...codeOnly(source).matchAll(new RegExp(`^let\\s+(${IDENT})`, "gm"))].map((match) => match[1]!));
  const { getters, setters } = tableAccessors();
  const writes = new Map<string, string>();
  for (const dir of ["server/index-leaves", "server/runtime-events"]) {
    for (const file of readdirSync(join(ROOT, dir)).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
      const code = codeOnly(readFileSync(join(ROOT, dir, file), "utf8"));
      for (const match of code.matchAll(new RegExp(`(?<![\\w$.])host\\.(${IDENT})\\s*(?:[-+*/|&?]{0,2})=(?!=)`, "g"))) writes.set(match[1]!, file);
    }
  }
  const missing = [...writes].filter(([name]) => lets.has(name)
    && getters.has(name) && !setters.has(name))
    .map(([name, file]) => `${name} (${file})`);
  expect(missing).toEqual([]);
});
