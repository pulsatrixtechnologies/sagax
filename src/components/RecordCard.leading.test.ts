import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { expect, it } from "vitest";
import { cn } from "@/lib/cn";
import { REF_PILL_CLASS } from "./ref-pill";
import { DIALOG, SETTINGS_CARD_SURFACE, TABLE_CELL_CONTROL } from "./SettingsPrimitives";

const SHARED_CLASSES: Record<string, string> = { REF_PILL_CLASS, SETTINGS_CARD_SURFACE, TABLE_CELL_CONTROL };

type Path = {
  node: {
    type: string;
    name?: string;
    value?: string | { cooked: string };
    operator?: string;
    computed?: boolean;
    start: number;
    end: number;
    loc: { start: { line: number } };
  } | null;
  parentPath: Path;
  scope: { getBinding(name: string): { path: Path } | undefined };
  get(key: string): Path | Path[];
};

const require = createRequire(import.meta.url);
// Resolve Babel's parser and scope traversal through the existing compiler dependency.
const babel = { paths: [dirname(require.resolve("@babel/core/package.json"))] };
const { parse } = require(require.resolve("@babel/parser", babel));
const { default: traverse } = require(require.resolve("@babel/traverse", babel));

function child(path: Path, key: string): Path {
  return path.get(key) as Path;
}

function children(path: Path, key: string): Path[] {
  return path.get(key) as Path[];
}

it("preserves every explicit line height in RecordCard class merges", () => {
  const card = readFileSync(new URL("RecordCard.tsx", import.meta.url), "utf8");
  const link = readFileSync(new URL("RecordLink.tsx", import.meta.url), "utf8");
  const calls: Path[] = [];
  const uses: Path[] = [];

  function isMerge(path: Path) {
    if (path.node?.type !== "CallExpression") return false;
    const name = child(path, "callee").node?.name;
    const binding = name && path.scope.getBinding(name)?.path;
    return Boolean(binding && binding.node?.type === "ImportSpecifier"
      && child(binding, "imported").node?.name === "cn"
      && child(binding.parentPath, "source").node?.value === "@/lib/cn");
  }

  for (const source of [card, link]) {
    traverse(parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] }), {
      CallExpression(path: Path) {
        if (source === card && isMerge(path)) calls.push(path);
      },
      JSXOpeningElement(path: Path) {
        uses.push(path);
      },
    });
  }

  // Take the Cartesian product of class alternatives. Independent conditions
  // also cover combinations that the UI may never render together.
  function combinations(paths: Path[]): string[][] {
    return paths.reduce<string[][]>(
      (prefixes, path) => prefixes.flatMap((prefix) => values(path).map((value) => [...prefix, value])),
      [[]],
    );
  }

  function values(path: Path): string[] {
    const node = path.node;
    switch (node?.type) {
      case "StringLiteral":
        return [node.value as string];
      case "ConditionalExpression":
        return [...values(child(path, "consequent")), ...values(child(path, "alternate"))];
      case "LogicalExpression":
        if (node.operator === "&&") return ["", ...values(child(path, "right"))];
        break;
      case "TemplateLiteral": {
        const quasis = children(path, "quasis").map((quasi) => {
          const value = quasi.node?.value;
          if (typeof value !== "object") throw new Error("Expected a class template segment");
          return value.cooked;
        });
        return combinations(children(path, "expressions")).map((parts) =>
          parts.reduce((text, part, index) => text + part + quasis[index + 1], quasis[0]!),
        );
      }
      case "CallExpression":
        if (isMerge(path)) return combinations(children(path, "arguments")).map((args) => cn(...args));
        break;
      case "MemberExpression": {
        const object = child(path, "object");
        const property = child(path, "property").node?.name;
        if (!node.computed && object.node?.name === "DIALOG" && property) {
          const classes = DIALOG[property as keyof typeof DIALOG];
          if (typeof classes === "string") return [classes];
        }
        const binding = path.scope.getBinding(object.node?.name ?? "")?.path;
        if (node.computed && binding?.node?.type === "VariableDeclarator") {
          const initializer = child(binding, "init");
          if (initializer.node?.type === "ObjectExpression") {
            return children(initializer, "properties").flatMap((property) => values(child(property, "value")));
          }
        }
        break;
      }
      case "Identifier": {
        if (node.name && Object.hasOwn(SHARED_CLASSES, node.name)) return [SHARED_CLASSES[node.name]!];
        const binding = path.scope.getBinding(node.name!)?.path;
        if (binding?.node?.type === "VariableDeclarator") return values(child(binding, "init"));
        if (binding?.node?.type === "ObjectPattern" && binding.parentPath.node?.type === "FunctionDeclaration") {
          const component = child(binding.parentPath, "id").node?.name;
          const callers = uses.filter((use) => child(use, "name").node?.name === component);
          if (callers.length === 0) throw new Error(`No JSX callers found for ${component}`);
          return callers.flatMap((use) => {
            const prop = children(use, "attributes").find((attribute) =>
              attribute.node?.type === "JSXAttribute" && child(attribute, "name").node?.name === node.name,
            );
            if (prop) {
              const value = child(prop, "value");
              return values(value.node?.type === "JSXExpressionContainer" ? child(value, "expression") : value);
            }
            const property = children(binding, "properties").find((entry) =>
              entry.node?.type === "ObjectProperty" && child(entry, "key").node?.name === node.name,
            );
            const target = property && child(property, "value");
            return target?.node?.type === "AssignmentPattern" ? values(child(target, "right")) : [""];
          });
        }
        break;
      }
    }
    throw new Error(`Unsupported class expression: ${node?.type ?? "missing"}`);
  }

  expect(calls.length).toBeGreaterThan(0);
  const losses = new Set<string>();
  for (const call of calls) {
    for (const args of combinations(children(call, "arguments"))) {
      const output = cn(...args).split(/\s+/);
      for (const token of args.join(" ").split(/\s+/)) {
        if (/(^|:)!?leading-/.test(token) && !output.includes(token)) {
          const { loc, start, end } = call.node!;
          losses.add(`RecordCard.tsx:${loc.start.line} drops ${token} from ${card.slice(start, end)}`);
        }
      }
    }
  }
  expect([...losses]).toEqual([]);
});
