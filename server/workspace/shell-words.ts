/** A command line as a shell reads it, for who must know every word of it (engine-settings-reach.ts): quotes taken off,
 * the variables it sets itself put in place, and a mark where only the shell knows the value. */

/** Any text: a variable set elsewhere, what another command prints, a choice in braces. */
export const ANY = "\u0001";
/** Any part of one name: `*`, `?`, `[...]`. */
export const ANY_NAME = "\u0002";

export interface ShellCommand {
  words: string[];
  /** The files it is sent to. */
  into: string[];
  /** What it is given to read, written in the line itself. */
  doc?: string;
  /** It reads what another command prints. */
  fed: boolean;
  /** What it prints goes to another command. */
  piped: boolean;
}

/** The commands of a line, those inside substitutions included. Null when it cannot be read (a quote left open). */
export function readCommands(line: string): ShellCommand[] | null {
  const out: ShellCommand[] = [];
  return read(line.replaceAll(ANY_NAME, ANY), new Map([["PWD", "."], ["HOME", "~"]]), out, 0) ? out : null;
}

/** Up to the bracket that closes the one before `from`; -1 when none does. */
function closing(text: string, from: string, to: string, start: number): number {
  let depth = 1;
  let quote = "";
  for (let at = start; at < text.length; at += 1) {
    const c = text[at]!;
    if (quote) { if (c === "\\" && quote === "\"") at += 1; else if (c === quote) quote = ""; continue; }
    if (c === "\\") at += 1;
    else if (c === "'" || c === "\"") quote = c;
    else if (c === from) depth += 1;
    else if (c === to && (depth -= 1) === 0) return at;
  }
  return -1;
}

function read(text: string, vars: Map<string, string>, out: ShellCommand[], depth: number): boolean {
  if (depth > 6) return false;
  const fresh = (fed = false): ShellCommand => ({ words: [], into: [], fed, piped: false });
  let command = fresh();
  let word = "";
  let begun = false;
  /** Where the word goes: a word of the command, a file it is sent to, a file it reads, the line it reads. */
  let goes: "word" | "into" | "doc" = "word";
  const docs: Array<{ command: ShellCommand; end: string; plain: boolean }> = [];

  const endWord = () => {
    if (!begun) return;
    if (goes === "into") command.into.push(word);
    else if (goes === "doc") command.doc = word;
    else {
      const set = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(word);
      if (set && command.words.every((one) => /^[A-Za-z_]\w*=/.test(one))) vars.set(set[1]!, vars.has(set[1]!) && vars.get(set[1]!) !== set[2] ? ANY : set[2]!);
      command.words.push(word);
    }
    word = ""; begun = false; goes = "word";
  };
  const endCommand = (feeds = false) => {
    endWord();
    command.piped = feeds;
    if (command.words.length || command.into.length || command.doc !== undefined) out.push(command);
    command = fresh(feeds);
  };
  /** The commands inside a text that is no command itself. */
  const substitutions = (inside: string): boolean => !/\$\(|`/.test(inside) || read(`: "${inside.replaceAll("\"", "\\\"")}"`, new Map(vars), out, depth + 1);
  /** `$...` or a backquote at `at`: what it is worth, and where it ends. Null: it cannot be read. */
  const expand = (at: number): { value: string; end: number } | null => {
    if (text[at] === "`") {
      let end = at + 1;
      while (end < text.length && text[end] !== "`") end += text[end] === "\\" ? 2 : 1;
      return end < text.length && read(text.slice(at + 1, end).replace(/\\([`\\$])/g, "$1"), new Map(vars), out, depth + 1) ? { value: ANY, end } : null;
    }
    const next = text[at + 1];
    if (next === "(") {
      const end = closing(text, "(", ")", at + 2);
      if (end < 0) return null;
      if (text[at + 2] === "(") return { value: "0", end };
      return read(text.slice(at + 2, end), new Map(vars), out, depth + 1) ? { value: ANY, end } : null;
    }
    if (next === "{") {
      const end = closing(text, "{", "}", at + 2);
      if (end < 0) return null;
      const inside = text.slice(at + 2, end);
      // a value it computes may run a command too
      if (!substitutions(inside)) return null;
      return { value: /^\w+$/.test(inside) ? vars.get(inside) ?? ANY : ANY, end };
    }
    const name = /^[A-Za-z_]\w*/.exec(text.slice(at + 1))?.[0];
    if (name) return { value: vars.get(name) ?? ANY, end: at + name.length };
    if (next !== undefined && /[?#$!]/.test(next)) return { value: "0", end: at + 1 };
    if (next !== undefined && /[\d@*-]/.test(next)) return { value: ANY, end: at + 1 };
    return { value: "$", end: at };
  };

  for (let at = 0; at < text.length; at += 1) {
    const c = text[at]!;
    if (c === "\\") {
      if (text[at + 1] !== "\n") { word += text[at + 1] ?? ""; begun = true; }
      at += 1;
    } else if (c === "'") {
      const end = text.indexOf("'", at + 1);
      if (end < 0) return false;
      word += text.slice(at + 1, end); begun = true; at = end;
    } else if (c === "$" && text[at + 1] === "'") {
      // its escapes write any character
      let end = at + 2;
      while (end < text.length && text[end] !== "'") end += text[end] === "\\" ? 2 : 1;
      if (end >= text.length) return false;
      const inside = text.slice(at + 2, end);
      word += inside.includes("\\") ? ANY : inside; begun = true; at = end;
    } else if (c === "\"") {
      begun = true;
      for (at += 1; at < text.length && text[at] !== "\""; at += 1) {
        const inner = text[at]!;
        if (inner === "\\") { const next = text[at + 1] ?? ""; word += /["\\$`\n]/.test(next) ? next.replace("\n", "") : `\\${next}`; at += 1; }
        else if (inner === "$" || inner === "`") { const got = expand(at); if (!got) return false; word += got.value; at = got.end; }
        else word += inner;
      }
      if (at >= text.length) return false;
    } else if (c === "$" || c === "`") {
      const got = expand(at);
      if (!got) return false;
      word += got.value; begun = true; at = got.end;
    } else if (c === "#" && !begun) {
      while (at + 1 < text.length && text[at + 1] !== "\n") at += 1;
    } else if (c === "*" || c === "?") { word += ANY_NAME; begun = true; }
    else if (c === "[" && /^\[[^\s\]]+\]/.test(text.slice(at))) { word += ANY_NAME; begun = true; at = text.indexOf("]", at); }
    else if (c === "{" && (text[at + 1] === "}" || /^\{[^\s{}]*(?:,|\.\.)/.test(text.slice(at)))) {
      const end = closing(text, "{", "}", at + 1);
      if (end < 0) return false;
      word += ANY; begun = true; at = end;
    } else if (c === "<" || c === ">") {
      // the number of a stream is no word
      if (/^\d+$/.test(word)) { word = ""; begun = false; }
      endWord();
      if (text[at + 1] === "(") {
        const end = closing(text, "(", ")", at + 2);
        if (end < 0 || !read(text.slice(at + 2, end), new Map(vars), out, depth + 1)) return false;
        word = ANY; begun = true; at = end;
      } else if (c === "<" && text.startsWith("<<<", at)) { goes = "doc"; at += 2; }
      else if (c === "<" && text[at + 1] === "<") {
        const mark = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s;&|<>()]+))/.exec(text.slice(at));
        if (!mark) return false;
        docs.push({ command, end: (mark[2] ?? mark[3] ?? mark[4])!, plain: mark[4] === undefined || mark[0].includes("\\") });
        at += mark[0].length - 1;
      } else if (text[at + 1] === "&") { at += /^[<>]&[\d-]/.test(text.slice(at)) ? 2 : 1; if (!/\d|-/.test(text[at]!)) goes = "into"; }
      else {
        // a file it reads is what it is given, as another command's words are
        if (c === "<") command.fed = true;
        while (text[at + 1] === ">" || text[at + 1] === "|") at += 1;
        goes = c === ">" ? "into" : "word";
      }
    } else if (c === "\n") {
      endCommand();
      for (const doc of docs.splice(0)) {
        const lines: string[] = [];
        for (;;) {
          const end = text.indexOf("\n", at + 1);
          const row = text.slice(at + 1, end < 0 ? undefined : end);
          const over = row.trim() === doc.end;
          at = end < 0 ? text.length : end;
          if (over || end < 0) { if (!over) lines.push(row); break; }
          lines.push(row);
        }
        doc.command.doc = lines.join("\n");
        if (!doc.plain && !substitutions(doc.command.doc)) return false;
      }
    } else if (c === "&" && text[at + 1] === ">") { endWord(); at += 1; while (text[at + 1] === ">") at += 1; goes = "into"; }
    else if (c === "|") { const or = text[at + 1] === "|"; if (or || text[at + 1] === "&") at += 1; endCommand(!or); }
    else if (c === ";" || c === "&" || c === "(" || c === ")") endCommand();
    else if (/\s/.test(c)) endWord();
    else { word += c; begun = true; }
  }
  endCommand();
  return true;
}
