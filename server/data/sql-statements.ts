import { DataFailure } from "./types.ts";

const fail = (code: "invalid_input", message: string, hint?: string) => new DataFailure({ code, message, ...(hint ? { hint } : {}) });

export type Token = { kind: "word" | "ident" | "punct" | "block"; text: string; raw: string };

/** Top-level tokens of one statement: words, quoted identifiers, `,`, and
 * every parenthesised group collapsed to one block. Strings, comments and
 * quoted identifiers never leak a keyword. Throws for an unterminated quote
 * or comment. A trailing terminator (and anything after it that is only
 * comments or whitespace) is kept out of `end` so a subquery wrapper can
 * drop it; a second statement still fails. */
export function singleStatement(sql: string): { tokens: Token[]; end: number } {
  const tokens: Token[] = [];
  let statements = 1;
  let ended = false;
  let depth = 0;
  let i = 0;
  const n = sql.length;
  let end = n;
  const push = (kind: Token["kind"], raw: string, text = raw) => { if (depth === 0) tokens.push({ kind, text, raw }); };
  while (i < n) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (ch === "-" && next === "-") { const lineEnd = sql.slice(i).search(/[\n\r]/); i = lineEnd === -1 ? n : i + lineEnd + 1; continue; }
    if (ch === "/" && next === "*") { i = blockCommentEnd(sql, i); continue; }
    // A semicolon inside parentheses still starts another statement: the
    // engine re-reads it that way, so the gate must not hide a second verb.
    if (ch === ";") { end = Math.min(end, i); ended = true; i++; continue; }
    if (ended && /\S/.test(ch)) { statements++; ended = false; }
    if (ch === "'") {
      push("word", "'…'");
      i = stringEnd(sql, i); continue;
    }
    if (ch === "$") {
      const delimiter = /\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/y;
      delimiter.lastIndex = i;
      const open = delimiter.exec(sql)?.[0];
      if (open) {
        const close = sql.indexOf(open, i + open.length);
        if (close === -1) throw fail("invalid_input", "Unterminated dollar-quoted string.");
        push("word", "'…'");
        i = close + open.length; continue;
      }
    }
    if (ch === '"') {
      let j = i + 1;
      for (;;) {
        const q = sql.indexOf('"', j);
        if (q === -1) throw fail("invalid_input", "Unterminated quoted identifier.");
        if (sql[q + 1] === '"') { j = q + 2; continue; }
        j = q + 1; break;
      }
      push("ident", sql.slice(i, j));
      i = j; continue;
    }
    if (ch === "." && depth === 0 && tokens.at(-1)?.kind === "ident") {
      // "S".t and "S"."T": the dot after a quoted part belongs to the name.
      const last = tokens.at(-1)!;
      last.raw += ".";
      last.text += ".";
      i++; continue;
    }
    if (ch === "(") { push("block", "(…)"); depth++; i++; continue; }
    if (ch === ")") { depth = Math.max(0, depth - 1); i++; continue; }
    if (/[A-Za-z_\u0080-\uffff]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$.\u0080-\uffff]/.test(sql[j]!)) j++;
      push("word", sql.slice(i, j), sql.slice(i, j).toUpperCase());
      i = j; continue;
    }
    if (ch === ",") { push("punct", ","); i++; continue; }
    // whitespace, numbers, operators, dots, casts (::), named-argument arrows: never a verb
    i++;
  }
  if (statements > 1) throw fail("invalid_input", "One statement per call.", "Send each statement in its own data_sql call.");
  return { tokens, end };
}

/** Nested block comments count as one comment. */
function blockCommentEnd(sql: string, start: number): number {
  let depth = 0;
  for (let i = start; i < sql.length - 1;) {
    if (sql[i] === "/" && sql[i + 1] === "*") { depth++; i += 2; continue; }
    if (sql[i] === "*" && sql[i + 1] === "/") { depth--; i += 2; if (!depth) return i; continue; }
    i++;
  }
  throw fail("invalid_input", "Unterminated comment.");
}

/**
 * Backslash escapes apply in E'…' unless the E ends an identifier. After a
 * digit the E may end a number (`1E'…'`), so a literal the two readings end
 * in different places is refused.
 */
function stringEnd(sql: string, quote: number): number {
  if (!/[eE]/.test(sql[quote - 1] ?? "")) return literalEnd(sql, quote, false);
  const before = sql[quote - 2] ?? "";
  if (!/[0-9]/.test(before)) return literalEnd(sql, quote, !/[A-Za-z_$\u0080-\uffff]/.test(before));
  const end = literalEnd(sql, quote, false);
  if (end !== literalEnd(sql, quote, true)) throw fail("invalid_input", "Put a space before E'…' so the string reads one way.");
  return end;
}

/** 'a' and 'b' separated by a line break are one literal that keeps the first one's escapes. */
const STRING_CONTINUES = /[ \t\f]*(?:--[^\n\r]*)?[\n\r](?:[ \t\n\r\f]|--[^\n\r]*[\n\r])*'/y;

function literalEnd(sql: string, quote: number, escapes: boolean): number {
  for (let j = quote + 1; j < sql.length; j++) {
    if (escapes && sql[j] === "\\") { j++; continue; }
    if (sql[j] !== "'") continue;
    if (sql[j + 1] === "'") { j++; continue; }
    STRING_CONTINUES.lastIndex = j + 1;
    if (!STRING_CONTINUES.test(sql)) return j + 1;
    j = STRING_CONTINUES.lastIndex - 1;
  }
  throw fail("invalid_input", "Unterminated string literal.");
}

/** Parenthesised subquery form that drops a trailing terminator so DuckDB
 * accepts `SELECT …; -- note` inside `(…)`. */
export function queryRelation(sql: string): string {
  const { end } = singleStatement(sql);
  return `(${sql.slice(0, end)}\n)`;
}
