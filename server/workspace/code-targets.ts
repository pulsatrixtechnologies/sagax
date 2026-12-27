/** The files a program's own text writes, moves, replaces or deletes when it names them in the call that does it
 * (engine-settings-reach.ts), and the commands it starts: Python, JavaScript, Ruby, Perl, PHP. A name made any other way
 * is not followed. */
import type { Target } from "./command-targets.ts";

const TEXT = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
const textsOf = (code: string): string[] => [...code.matchAll(TEXT)].map(([, a, b, c]) => (a ?? b ?? c ?? "").replace(/\\(.)/g, "$1"));

/** What is written first in the call: the file it changes. */
const FIRST = /^(?:open|fopen|writefile|writefilesync|writetextfile|appendfile|appendfilesync|createwritestream|outputfile\w*|outputjson\w*|unlink|unlinksync|rm|rmsync|rmtree|remove|removesync|removedirs|truncate|truncatesync|file_put_contents|write|binwrite|delete|rm_rf|rm_r|rm_f)$/;
/** The second one: what it is copied or linked to. */
const SECOND = /^(?:copy|copy2|copyfile|copyfilesync|copytree|cp|cpsync|cp_r|copysync|symlink|symlinksync|link|linksync)$/;
const BOTH = /^(?:rename|renamesync|renames|move|movesync|mv)$/;
/** Said of the file itself: `Path("...").write_text(...)`. */
const OWN = /^(?:write_text|write_bytes|touch|unlink|rename|replace|symlink_to|hardlink_to)$/;
const WHOLE = /^(?:rm|rmsync|rmtree|rm_rf|rm_r|delete|remove|removesync|rename|renamesync|move|movesync|mv|copytree|cpsync|cp_r|copysync|renames)$/;
const STARTS = /^(?:system|exec|execsync|execfile|execfilesync|spawn|spawnsync|run|call|check_call|check_output|popen|shell_exec|passthru)$/;
/** Names many things have a method of: a file of the disk only when the module says so, or said alone. */
const SHARED = /^(?:rm|remove|truncate|write|delete|copy|cp|link|move|mv|run|call|exec)$/;
const MODULES = /(?:^|[^\w.])(?:os|shutil|fs|fsp|fse|promises|File|FileUtils|Deno|Bun|shell|shelljs|subprocess|child_process)$|child_process["']\)$|fs(?:\/promises)?["']\)$|\.promises$/;

/** The bracket that closes the one at `from`. */
function end(code: string, from: number): number {
  let depth = 0;
  for (let at = from; at < code.length; at += 1) {
    const c = code[at]!;
    if (c === "\"" || c === "'" || c === "`") { for (at += 1; at < code.length && code[at] !== c; at += 1) if (code[at] === "\\") at += 1; }
    else if ("([{".includes(c)) depth += 1;
    else if (")]}".includes(c) && (depth -= 1) === 0) return at;
  }
  return -1;
}

function argumentsOf(inside: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let at = 0; at < inside.length; at += 1) {
    const c = inside[at]!;
    if (c === "\"" || c === "'" || c === "`") { for (at += 1; at < inside.length && inside[at] !== c; at += 1) if (inside[at] === "\\") at += 1; }
    else if ("([{".includes(c)) { const close = end(inside, at); if (close < 0) break; at = close; }
    else if (c === ",") { out.push(inside.slice(start, at).trim()); start = at + 1; }
  }
  return [...out, inside.slice(start).trim()].filter(Boolean);
}

export function codeTargets(code: string): { targets: Target[]; lines: string[] } {
  const targets: Target[] = [];
  const lines: string[] = [];
  /** What a name was given, when that is written out. */
  const names = new Map<string, string>();
  const paths = (value: string): string[] => {
    const known = value.replace(/(^|[^\w.$"'`])\$?([A-Za-z_]\w*)(?![\w("'`])/g, (all, before: string, name: string) => (names.has(name) ? `${before}${names.get(name)}` : all));
    const texts = textsOf(known);
    // its parts, joined as a path or as a text: join(".claude", "settings.json"), ".mcp" + ".json"
    return texts.length > 1 ? [texts.join("/"), texts.join("")] : texts;
  };
  const hits = (value: string | undefined, all: boolean) => { if (value !== undefined) for (const path of paths(value)) targets.push({ path, ...(all ? { whole: true } : {}) }); };
  for (const [, shown] of code.matchAll(/do shell script\s+"((?:[^"\\]|\\.)*)"/g)) lines.push(shown!.replace(/\\(.)/g, "$1"));
  // in the order it is written: a name is worth what it was given last
  for (const found of code.matchAll(/(?:^|[;\n({]|\b(?:const|let|var)\s)\s*\$?([A-Za-z_]\w*)\s*=(?![=>])\s*([^;\n]+)|\b([A-Za-z_]\w*)\s*\(/g)) {
    const [, name, value, called] = found;
    if (name !== undefined) {
      const texts = paths(value!);
      if (texts.length && !/\(\s*[^)]*['"][wax]/.test(value!)) names.set(name, JSON.stringify(texts[0]));
      else names.delete(name);
      if (!value!.includes("(")) continue;
      const nested = codeTargets(`\n${[...names].filter(([key]) => key !== name).map(([key, text]) => `${key} = ${text}`).join("\n")}\n(${value})`);
      targets.push(...nested.targets); lines.push(...nested.lines);
      continue;
    }
    const open = found.index + found[0].length - 1;
    const close = end(code, open);
    if (close < 0) continue;
    const args = argumentsOf(code.slice(open + 1, close));
    const call = called!.toLowerCase();
    // the text that says the file, up to the call: `Path(".mcp.json")`, `file`
    const before = code.slice(Math.max(0, found.index - 400), found.index).split(/[;\n]/).at(-1)!;
    const method = before.endsWith(".");
    const own = method ? before.slice(0, -1) : "";
    if (SHARED.test(call) && /[\w)\]"']$/.test(own) && !MODULES.test(own)) continue;
    if (STARTS.test(call)) { const texts = args.slice(0, 2).flatMap(textsOf); if (texts.length) lines.push(args.length > 1 || args[0]!.startsWith("[") ? texts.map((one) => (/^[\w./~-]+$/.test(one) || texts.length === 1 ? one : `'${one.replaceAll("'", "'\\''")}'`)).join(" ") : texts[0]!); }
    if (call === "open" || call === "fopen") {
      // only when it is opened to write
      const mode = args.slice(1).flatMap(textsOf).find((text) => /^[rwax+bt<>]{1,3}(?::[\w-]+)?$/.test(text));
      if (mode !== undefined && /[wax+>]/.test(mode)) hits(mode.startsWith(">") ? args.at(-1) : args[0], false);
      // `Path(".mcp.json").open("w")`
      else if (method && !MODULES.test(own) && /^[wax][+bt]*$/.test(textsOf(args[0] ?? "")[0] ?? "")) hits(own, false);
      continue;
    }
    const all = WHOLE.test(call);
    if (method && OWN.test(call) && !MODULES.test(own)) {
      // a text has a `replace` of its own, with two
      if (call !== "replace" || args.length === 1) { hits(own, all); if (call === "rename" || call === "replace") hits(args[0], all); }
    } else if (BOTH.test(call) || (call === "replace" && /(?:^|\W)os$/.test(own))) { hits(args[0], true); hits(args[1], true); }
    else if (SECOND.test(call)) hits(args[1], all);
    else if (FIRST.test(call)) hits(args[0], all);
  }
  return { targets, lines };
}
