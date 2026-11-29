// Actionable tool errors for the model: what failed, which fields or values
// are wrong, closest names when the tool is unknown, and the next call to
// retry. One shape for agents tools and MCP directory misses (#5652).

export type ActionableToolError = {
  /** One short sentence of what went wrong. */
  problem: string;
  /** Required fields that were missing or blank. */
  missing?: readonly string[];
  /** Schema / validation lines (path + message), same idea as MCP call_tool. */
  problems?: readonly string[];
  /** Field -> allowed values (enum) or a type / range hint. */
  allowed?: Readonly<Record<string, readonly string[] | string>>;
  /** Closest known tool names when the called name is unknown. */
  closeNames?: readonly string[];
  /** Compact input signature, when known (e.g. `{ query: string; count?: integer }`). */
  input?: string;
  /** What to do next: usually the exact call shape to retry. */
  next: string;
};

/** Levenshtein distance, capped so a long miss against a long catalog stays cheap. */
export function editDistance(a: string, b: string, cap = 8): number {
  if (a === b) return 0;
  if (!a.length) return Math.min(b.length, cap + 1);
  if (!b.length) return Math.min(a.length, cap + 1);
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const prev = Array.from({ length: b.length + 1 }, () => 0);
  const cur = Array.from({ length: b.length + 1 }, () => 0);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0]!;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (cur[j]! < rowMin) rowMin = cur[j]!;
    }
    if (rowMin > cap) return cap + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]!;
  }
  return prev[b.length]!;
}

/** Last snake / camel segment, so `sagax_web_search` also matches `web_search`. */
function nameTail(value: string): string {
  const snake = value.split("_").filter(Boolean);
  if (snake.length > 1) return snake.slice(-2).join("_");
  const camel = value.match(/[a-z0-9]+|[A-Z][a-z0-9]*/g);
  if (camel && camel.length > 1) return camel.slice(-2).join("").toLowerCase();
  return value;
}

/** Up to `max` known names closest to `wanted` (case-insensitive). Empty when
 * nothing is within a small edit distance or a shared prefix / containment. */
export function closestToolNames(wanted: string, known: Iterable<string>, max = 3): string[] {
  const needle = wanted.trim().toLowerCase();
  if (!needle || max < 1) return [];
  const needleTail = nameTail(needle);
  const scored: Array<{ name: string; score: number }> = [];
  for (const name of known) {
    if (typeof name !== "string" || !name) continue;
    const hay = name.toLowerCase();
    if (hay === needle) continue;
    const hayTail = nameTail(hay);
    let score = Math.min(
      editDistance(needle, hay, 8),
      editDistance(needle, hayTail, 6),
      editDistance(needleTail, hay, 6),
      editDistance(needleTail, hayTail, 6),
    );
    if (hay.includes(needle) || needle.includes(hay) || hay.includes(needleTail) || hayTail.includes(needle)) {
      score = Math.min(score, 2);
    }
    if (hay.startsWith(needle.slice(0, Math.min(4, needle.length))) || needle.startsWith(hay.slice(0, Math.min(4, hay.length)))) {
      score = Math.min(score, 3);
    }
    if (score > 5) continue;
    scored.push({ name, score });
  }
  // Prefer a shorter / closer-length name when scores tie (web_search before sagax_web_search).
  scored.sort((a, b) => a.score - b.score
    || Math.abs(a.name.length - needle.length) - Math.abs(b.name.length - needle.length)
    || a.name.length - b.name.length
    || a.name.localeCompare(b.name));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of scored) {
    if (seen.has(entry.name)) continue;
    seen.add(entry.name);
    out.push(entry.name);
    if (out.length >= max) break;
  }
  return out;
}

/** JSON text the model reads (stable key order). */
export function formatActionableToolError(error: ActionableToolError): string {
  const body: Record<string, unknown> = { problem: error.problem };
  if (error.missing?.length) body.missing = [...error.missing];
  if (error.problems?.length) body.problems = [...error.problems];
  if (error.allowed && Object.keys(error.allowed).length) body.allowed = error.allowed;
  if (error.closeNames?.length) body.closeNames = [...error.closeNames];
  if (error.input) body.input = error.input;
  body.next = error.next;
  return JSON.stringify(body);
}

/** Missing or blank required field(s): tells the model which fields and the retry call. */
export function missingFieldsError(tool: string, fields: readonly string[], options: {
  hints?: Readonly<Record<string, string>>;
  exampleArgs?: Readonly<Record<string, unknown>>;
  input?: string;
} = {}): string {
  const missing = fields.filter((field) => field.trim());
  const example = options.exampleArgs
    ?? Object.fromEntries(missing.map((field) => [field, options.hints?.[field] ?? `<${field}>`]));
  return formatActionableToolError({
    problem: missing.length === 1
      ? `${tool} needs ${missing[0]}.`
      : `${tool} needs ${missing.join(", ")}.`,
    missing,
    ...(options.hints ? { allowed: options.hints } : {}),
    ...(options.input ? { input: options.input } : {}),
    next: `Nothing was run. Call ${tool} again with ${JSON.stringify(example)}.`,
  });
}

/** Unknown tool name, with optional close matches and how to find the right one. */
export function unknownToolError(name: string, options: {
  known?: Iterable<string>;
  howToFind?: string;
  maxClose?: number;
} = {}): string {
  const closeNames = options.known ? closestToolNames(name, options.known, options.maxClose ?? 3) : [];
  const shown = name.trim().slice(0, 100) || "(empty)";
  const next = closeNames.length
    ? `Nothing was run. Call one of: ${closeNames.map((n) => JSON.stringify(n)).join(", ")}${options.howToFind ? `. ${options.howToFind}` : "."}`
    : options.howToFind
      ? `Nothing was run. ${options.howToFind}`
      : "Nothing was run. Use a tool name from your own list, or search the catalog first.";
  return formatActionableToolError({
    problem: `Unknown tool: ${shown}.`,
    ...(closeNames.length ? { closeNames } : {}),
    next,
  });
}

/** Schema / argument problems with optional input signature and retry next. */
export function schemaProblemsError(tool: string, problems: readonly string[], options: {
  input?: string;
  allowed?: Readonly<Record<string, readonly string[] | string>>;
  next?: string;
} = {}): string {
  return formatActionableToolError({
    problem: `${tool}: arguments do not fit.`,
    ...(problems.length ? { problems } : {}),
    ...(options.allowed ? { allowed: options.allowed } : {}),
    ...(options.input ? { input: options.input } : {}),
    next: options.next ?? `Nothing was run. Call ${tool} again with arguments that fit${options.input ? ` (${options.input})` : ""}.`,
  });
}
