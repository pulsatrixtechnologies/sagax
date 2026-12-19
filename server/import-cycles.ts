// Cycles of static imports among server modules.
//
// A type-only import is still an edge: the files name each other. A cycle
// whose every edge is type-only is erased when the process loads, so it is
// not reported. A cycle with at least one value import is reported, because
// those modules load as a loop. import() is not an edge: it does not run
// while the importer is still evaluating.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export interface StaticImports {
  value: string[];
  typeOnly: string[];
}

interface ParsedFrom {
  clause: string;
  spec: string;
  end: number;
}

interface ParsedImport {
  runtime: boolean;
  spec: string;
  end: number;
}

const EXPR_AFTER = new Set([
  "return", "throw", "case", "else", "do", "typeof", "void", "delete",
  "await", "in", "of", "instanceof", "yield", "new", "extends",
]);

const TYPE_SPECIFIER = /^type\s+[A-Za-z_$]/;

function isIdentStart(char: string): boolean {
  return (char >= "A" && char <= "Z") || (char >= "a" && char <= "z") || char === "_" || char === "$";
}

function isIdentPart(char: string): boolean {
  return isIdentStart(char) || (char >= "0" && char <= "9");
}

function isKeywordAt(source: string, index: number, word: string): boolean {
  if (!source.startsWith(word, index)) return false;
  const before = source[index - 1];
  const after = source[index + word.length];
  if (before && isIdentPart(before)) return false;
  if (after && isIdentPart(after)) return false;
  return true;
}

function skipLineComment(source: string, index: number): number {
  while (index < source.length && source[index] !== "\n") index++;
  return index;
}

function skipBlockComment(source: string, index: number): number {
  index += 2;
  while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) index++;
  return Math.min(source.length, index + 2);
}

function skipWsAndComments(source: string, index: number): number {
  while (index < source.length) {
    const char = source[index];
    if (char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f") { index++; continue; }
    if (char === "/" && source[index + 1] === "/") { index = skipLineComment(source, index + 2); continue; }
    if (char === "/" && source[index + 1] === "*") { index = skipBlockComment(source, index); continue; }
    break;
  }
  return index;
}

function readQuoted(source: string, index: number): { value: string; end: number } | null {
  const quote = source[index];
  if (quote !== "'" && quote !== '"') return null;
  index++;
  let value = "";
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") { value += source[index + 1] ?? ""; index += 2; continue; }
    if (char === quote) return { value, end: index + 1 };
    if (char === "\n") return null;
    value += char;
    index++;
  }
  return null;
}

function skipTemplate(source: string, index: number): number {
  index++;
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") { index += 2; continue; }
    if (char === "`") return index + 1;
    if (char === "$" && source[index + 1] === "{") {
      index += 2;
      let depth = 1;
      while (index < source.length && depth > 0) {
        const inner = source[index];
        if (inner === "'" || inner === '"') {
          const str = readQuoted(source, index);
          index = str ? str.end : index + 1;
          continue;
        }
        if (inner === "`") { index = skipTemplate(source, index); continue; }
        if (inner === "/" && source[index + 1] === "/") { index = skipLineComment(source, index + 2); continue; }
        if (inner === "/" && source[index + 1] === "*") { index = skipBlockComment(source, index); continue; }
        if (inner === "{") depth++;
        else if (inner === "}") depth--;
        index++;
      }
      continue;
    }
    index++;
  }
  return index;
}

function trySkipRegex(source: string, index: number): number {
  const start = index;
  index++;
  let inClass = false;
  while (index < source.length) {
    const char = source[index];
    if (char === "\n") return start;
    if (char === "\\") { index += 2; continue; }
    if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) {
      index++;
      while (index < source.length && /[a-z]/i.test(source[index] ?? "")) index++;
      return index;
    }
    index++;
  }
  return start;
}

function clauseIsRuntime(clause: string): boolean {
  const trimmed = clause.trim();
  if (!trimmed) return false;
  let depth = 0;
  let buf = "";
  const parts: string[] = [];
  let sawBrace = false;
  let before = "";
  for (const char of trimmed) {
    if (char === "{") {
      if (depth === 0) { before = buf; buf = ""; sawBrace = true; depth++; continue; }
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) { parts.push(buf); buf = ""; continue; }
    }
    if (char === "," && depth === 1) { parts.push(buf); buf = ""; continue; }
    buf += char;
  }
  if (!sawBrace) return trimmed.length > 0;
  if (before.replace(/,/g, "").trim()) return true;
  const specs = parts.map((part) => part.trim()).filter(Boolean);
  if (specs.length === 0) return true;
  return specs.some((part) => !TYPE_SPECIFIER.test(part));
}

function readFromClause(source: string, index: number): ParsedFrom | null {
  let clause = "";
  let depth = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === "/" && source[index + 1] === "/") { index = skipLineComment(source, index + 2); continue; }
    if (char === "/" && source[index + 1] === "*") { index = skipBlockComment(source, index); continue; }
    if ((char === "'" || char === '"') && depth === 0) return null;
    if (char === "{" || char === "(") depth++;
    else if (char === "}" || char === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && isKeywordAt(source, index, "from")) {
      const at = skipWsAndComments(source, index + 4);
      const str = readQuoted(source, at);
      if (!str) return null;
      return { clause, spec: str.value, end: str.end };
    }
    if (char === ";" && depth === 0) return null;
    clause += char;
    index++;
  }
  return null;
}

function tryStaticImport(source: string, index: number): ParsedImport | null {
  const at = skipWsAndComments(source, index);
  if (source[at] === "." || source[at] === "(") return null;
  if (source[at] === "'" || source[at] === '"') {
    const str = readQuoted(source, at);
    if (!str) return null;
    return { runtime: true, spec: str.value, end: str.end };
  }
  let typeOnly = false;
  let cursor = at;
  if (isKeywordAt(source, cursor, "type")) {
    typeOnly = true;
    cursor = skipWsAndComments(source, cursor + 4);
  }
  const from = readFromClause(source, cursor);
  if (!from) return null;
  return { runtime: !typeOnly && clauseIsRuntime(from.clause), spec: from.spec, end: from.end };
}

function tryExportFrom(source: string, index: number): ParsedImport | null {
  let cursor = skipWsAndComments(source, index);
  let typeOnly = false;
  if (isKeywordAt(source, cursor, "type")) {
    const next = skipWsAndComments(source, cursor + 4);
    if (source[next] === "{" || source[next] === "*") {
      typeOnly = true;
      cursor = next;
    }
  }
  if (source[cursor] !== "{" && source[cursor] !== "*") return null;
  const exportStar = source[cursor] === "*";
  const from = readFromClause(source, cursor);
  if (!from) return null;
  const runtime = !typeOnly && (exportStar || clauseIsRuntime(from.clause));
  return { runtime, spec: from.spec, end: from.end };
}

function tryDynamic(source: string, index: number): { end: number } | null {
  const at = skipWsAndComments(source, index);
  if (source[at] !== "(") return null;
  const quotedAt = skipWsAndComments(source, at + 1);
  const str = readQuoted(source, quotedAt);
  return { end: str ? str.end : at + 1 };
}

function atLineStart(source: string, index: number): boolean {
  let cursor = index - 1;
  while (cursor >= 0 && (source[cursor] === " " || source[cursor] === "\t")) cursor--;
  return cursor < 0 || source[cursor] === "\n" || source[cursor] === "\r";
}

/** Value and type-only module specifiers in source order. Dynamic import() is ignored. */
export function staticImportEdges(source: string): StaticImports {
  const value: string[] = [];
  const typeOnly: string[] = [];
  let index = 0;
  let exprAllowed = true;
  while (index < source.length) {
    const char = source[index];
    if (char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f") { index++; continue; }
    if (char === "/" && source[index + 1] === "/") { index = skipLineComment(source, index + 2); continue; }
    if (char === "/" && source[index + 1] === "*") { index = skipBlockComment(source, index); continue; }
    if (char === "/" && exprAllowed) {
      const next = trySkipRegex(source, index);
      if (next !== index) { index = next; exprAllowed = false; continue; }
    }
    if (char === "'" || char === '"') {
      const str = readQuoted(source, index);
      index = str ? str.end : index + 1;
      exprAllowed = false;
      continue;
    }
    if (char === "`") { index = skipTemplate(source, index); exprAllowed = false; continue; }
    if ((char >= "0" && char <= "9") || (char === "." && (source[index + 1] ?? "") >= "0" && (source[index + 1] ?? "") <= "9")) {
      index++;
      while (index < source.length && /[0-9a-zA-Z_]/.test(source[index] ?? "")) index++;
      exprAllowed = false;
      continue;
    }
    if (char && isIdentStart(char)) {
      const start = index;
      index++;
      while (index < source.length && isIdentPart(source[index] ?? "")) index++;
      const word = source.slice(start, index);
      const statement = exprAllowed || atLineStart(source, start);
      if (statement && word === "import") {
        const dynamic = tryDynamic(source, index);
        if (dynamic) { index = dynamic.end; exprAllowed = false; continue; }
        const parsed = tryStaticImport(source, index);
        if (parsed) {
          (parsed.runtime ? value : typeOnly).push(parsed.spec);
          index = parsed.end;
          exprAllowed = true;
          continue;
        }
      } else if (statement && word === "export") {
        const parsed = tryExportFrom(source, index);
        if (parsed) {
          (parsed.runtime ? value : typeOnly).push(parsed.spec);
          index = parsed.end;
          exprAllowed = true;
          continue;
        }
      }
      exprAllowed = EXPR_AFTER.has(word);
      continue;
    }
    if (char === "=" && source[index + 1] === ">") { index += 2; exprAllowed = true; continue; }
    if ((char === "&" || char === "|" || char === "?") && source[index + 1] === char) {
      index += 2;
      exprAllowed = true;
      continue;
    }
    if ((char === "+" || char === "-") && source[index + 1] === char) { index += 2; exprAllowed = false; continue; }
    if (char === "}" || char === ")" || char === "]") { index++; exprAllowed = false; continue; }
    if (char === "{" || char === "(" || char === "[" || char === "," || char === ";" || char === "?" || char === ":" || char === "=" || char === "!" || char === "~" || char === "+" || char === "-" || char === "*" || char === "%" || char === "&" || char === "|" || char === "^" || char === "<" || char === ">") {
      index++;
      exprAllowed = true;
      continue;
    }
    if (char === ".") { index++; exprAllowed = false; continue; }
    index++;
  }
  return { value, typeOnly };
}

function joinKey(fromKey: string, spec: string): string {
  const slash = fromKey.lastIndexOf("/");
  const parts = slash >= 0 ? fromKey.slice(0, slash).split("/") : [];
  for (const part of spec.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function resolveCandidates(fromKey: string, spec: string): string[] {
  if (!spec.startsWith(".")) return [];
  const base = joinKey(fromKey, spec);
  const candidates = [base];
  if (base.endsWith(".js")) {
    const stem = base.slice(0, -3);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mjs`);
  } else if (base.endsWith(".mjs")) {
    candidates.push(`${base.slice(0, -4)}.ts`);
  } else if (!/\.[a-zA-Z0-9]+$/.test(base)) {
    candidates.push(`${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.js`, `${base}/index.ts`);
  }
  return candidates;
}

function relKey(root: string, file: string): string {
  return relative(root, file).split(sep).join("/");
}

function isScript(key: string): boolean {
  return /\.(?:ts|tsx|mjs|cjs|js)$/.test(key) && !key.endsWith(".d.ts");
}

function isProductionServerFile(key: string): boolean {
  if (!key.startsWith("server/") || !isScript(key)) return false;
  if (/(?:^|\/)testing\//.test(key)) return false;
  if (/\.(?:test|e2e|spec)\./.test(key)) return false;
  if (key.includes("node-test")) return false;
  return true;
}

function resolveInMap(fromKey: string, spec: string, files: ReadonlyMap<string, string>): string | null {
  for (const candidate of resolveCandidates(fromKey, spec)) {
    if (files.has(candidate)) return candidate;
  }
  return null;
}

function edgeKey(from: string, to: string): string {
  return `${from}\0${to}`;
}

interface CycleGraph {
  adj: Map<string, string[]>;
  valueEdges: Set<string>;
}

function cycleGraph(files: ReadonlyMap<string, string>): CycleGraph {
  const adj = new Map<string, string[]>();
  const valueEdges = new Set<string>();
  const seen = new Map<string, boolean>();
  for (const file of files.keys()) adj.set(file, []);
  for (const [file, source] of files) {
    const edges = staticImportEdges(source);
    const ranked = [
      ...edges.typeOnly.map((spec) => ({ spec, value: false })),
      ...edges.value.map((spec) => ({ spec, value: true })),
    ];
    for (const edge of ranked) {
      const target = resolveInMap(file, edge.spec, files);
      if (!target) continue;
      const key = edgeKey(file, target);
      const wasValue = seen.get(key) ?? false;
      if (!seen.has(key)) adj.get(file)?.push(target);
      if (edge.value || wasValue) {
        seen.set(key, true);
        valueEdges.add(key);
      } else seen.set(key, false);
    }
  }
  for (const targets of adj.values()) targets.sort();
  return { adj, valueEdges };
}

function tarjan(adj: Map<string, string[]>): string[][] {
  let index = 0;
  const stack: string[] = [];
  const onStack = new Set<string>();
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const components: string[][] = [];
  function strong(node: string): void {
    idx.set(node, index);
    low.set(node, index);
    index++;
    stack.push(node);
    onStack.add(node);
    for (const next of adj.get(node) ?? []) {
      if (!idx.has(next)) {
        strong(next);
        low.set(node, Math.min(low.get(node) ?? 0, low.get(next) ?? 0));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node) ?? 0, idx.get(next) ?? 0));
      }
    }
    if (low.get(node) === idx.get(node)) {
      const component: string[] = [];
      let cursor = "";
      do {
        cursor = stack.pop() ?? "";
        onStack.delete(cursor);
        component.push(cursor);
      } while (cursor !== node);
      components.push(component);
    }
  }
  for (const node of adj.keys()) if (!idx.has(node)) strong(node);
  return components;
}

function canonical(cycle: readonly string[]): string {
  let start = 0;
  for (let i = 1; i < cycle.length; i++) if ((cycle[i] ?? "") < (cycle[start] ?? "")) start = i;
  return cycle.slice(start).concat(cycle.slice(0, start)).join(" -> ");
}

function hasValueEdge(cycle: readonly string[], valueEdges: Set<string>): boolean {
  for (let i = 0; i < cycle.length; i++) {
    const from = cycle[i] ?? "";
    const to = cycle[(i + 1) % cycle.length] ?? "";
    if (valueEdges.has(edgeKey(from, to))) return true;
  }
  return false;
}

function elementaryCycles(members: readonly string[], adj: Map<string, string[]>): string[][] {
  const set = new Set(members);
  const nodes = [...members].sort();
  const indexOf = new Map(nodes.map((node, index) => [node, index]));
  const local = new Map(nodes.map((node) => [node, (adj.get(node) ?? []).filter((next) => set.has(next))]));
  const cycles: string[][] = [];
  const blocked = new Set<string>();
  const unblock = new Map(nodes.map((node) => [node, new Set<string>()]));
  const stack: string[] = [];
  function clear(node: string): void {
    blocked.delete(node);
    const waiting = unblock.get(node);
    if (!waiting) return;
    const queued = Array.from(waiting);
    waiting.clear();
    for (const next of queued) if (blocked.has(next)) clear(next);
  }
  function circuit(node: string, startAt: number): boolean {
    let closed = false;
    stack.push(node);
    blocked.add(node);
    for (const next of local.get(node) ?? []) {
      const at = indexOf.get(next) ?? -1;
      if (at < startAt) continue;
      if (at === startAt) { cycles.push([...stack]); closed = true; }
      else if (!blocked.has(next) && circuit(next, startAt)) closed = true;
    }
    if (closed) clear(node);
    else for (const next of local.get(node) ?? []) {
      if ((indexOf.get(next) ?? -1) < startAt) continue;
      unblock.get(next)?.add(node);
    }
    stack.pop();
    return closed;
  }
  for (let startAt = 0; startAt < nodes.length; startAt++) {
    for (const node of nodes.slice(startAt)) {
      blocked.delete(node);
      unblock.set(node, new Set());
    }
    circuit(nodes[startAt] ?? "", startAt);
  }
  return cycles;
}

/** One loop of files. `cycles` lists each elementary path, already canonical. */
export interface FailingImportGroup {
  members: string[];
  cycles: string[];
}

/** Groups of server modules that import each other and load at least one value across the loop. */
export function failingImportGroups(files: ReadonlyMap<string, string>): FailingImportGroup[] {
  const { adj, valueEdges } = cycleGraph(files);
  const groups: FailingImportGroup[] = [];
  for (const component of tarjan(adj)) {
    const self = component.length === 1 && (adj.get(component[0] ?? "") ?? []).includes(component[0] ?? "");
    if (component.length < 2 && !self) continue;
    const raw = elementaryCycles(component, adj).filter((cycle) => hasValueEdge(cycle, valueEdges));
    if (raw.length === 0) continue;
    const cycles = [...new Set(raw.map(canonical))].sort();
    const members = [...new Set(raw.flat())].sort();
    groups.push({ members, cycles });
  }
  groups.sort((a, b) => (a.members[0] ?? "").localeCompare(b.members[0] ?? ""));
  return groups;
}

/** Every elementary failing cycle, one canonical path per entry, sorted. */
export function failingImportCycles(files: ReadonlyMap<string, string>): string[] {
  return failingImportGroups(files).flatMap((group) => group.cycles).sort();
}

function resolveOnDisk(root: string, fromAbs: string, spec: string): string | null {
  for (const candidate of resolveCandidates(relKey(root, fromAbs), spec)) {
    if (!candidate || candidate.startsWith("../")) continue;
    const abs = join(root, candidate);
    try {
      if (statSync(abs).isFile()) return abs;
    } catch {
      // The specifier names a module this tree does not contain.
    }
  }
  return null;
}

function walkProductionServer(root: string, dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) walkProductionServer(root, abs, out);
    else if (isProductionServerFile(relKey(root, abs))) out.push(abs);
  }
}

/** Production server files plus every script they import, keyed by repo-relative path. */
export function readServerSources(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const queue: string[] = [];
  walkProductionServer(root, join(root, "server"), queue);
  const seen = new Set<string>();
  while (queue.length > 0) {
    const abs = queue.pop();
    if (!abs) continue;
    const key = relKey(root, abs);
    if (seen.has(key) || key.startsWith("..") || !isScript(key)) continue;
    seen.add(key);
    let text = "";
    try { text = readFileSync(abs, "utf8"); } catch { continue; }
    files.set(key, text);
    const edges = staticImportEdges(text);
    for (const spec of [...edges.value, ...edges.typeOnly]) {
      const target = resolveOnDisk(root, abs, spec);
      if (!target) continue;
      const targetKey = relKey(root, target);
      if (!seen.has(targetKey) && isScript(targetKey)) queue.push(target);
    }
  }
  return files;
}

export function serverFailingImportCycles(root: string): string[] {
  return failingImportCycles(readServerSources(root));
}
