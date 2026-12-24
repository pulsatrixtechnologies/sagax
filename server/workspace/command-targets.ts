/** The files a command of a shell writes, moves, replaces or deletes, by the program it names (engine-settings-reach.ts).
 * A program that is not here, or one that only reads what it is given, has none: nothing is guessed. */
import { basename } from "node:path";

export interface Target {
  path: string;
  /** The folder and all it holds, not only a file of that name. */
  whole?: boolean;
}

const file = (path: string): Target => ({ path });
const whole = (path: string): Target => ({ path, whole: true });

/** The options of a command that take a value, by program; an option not said takes none. */
const VALUED: Record<string, string[]> = {
  cp: ["-t", "--target-directory", "-S"], mv: ["-t", "--target-directory", "-S"], ln: ["-t", "--target-directory", "-S"], install: ["-t", "--target-directory", "-m", "--mode", "-o", "-g"],
  rsync: ["-e", "--rsh", "--exclude", "--include", "-f", "--filter", "--files-from"], scp: ["-i", "-P", "-o", "-F", "-J"],
  curl: ["-o", "--output", "--output-dir", "-X", "-H", "-d", "--data", "-u", "-A", "-e", "-b", "-c", "-T", "-F", "-m"], wget: ["-O", "--output-document", "-P", "--directory-prefix", "-o", "-T", "-t", "-U"],
  tar: ["-f", "--file", "-C", "--directory", "-T", "--exclude"], unzip: ["-d", "-x", "-P"], sed: ["-e", "-f", "--expression", "--file"], perl: ["-e", "-E", "-I", "-M"], ruby: ["-e", "-I", "-r"],
  touch: ["-r", "-t", "-d"], truncate: ["-s", "-r"], git: ["-C", "-c", "--git-dir", "--work-tree"], patch: ["-i", "-d", "-p", "-o"], sort: ["-o", "--output", "-k", "-t"], pandoc: ["-o", "--output", "-f", "-t"],
};
const ALIASES: Record<string, string> = { gsed: "sed", gtar: "tar", bsdtar: "tar", gcp: "cp", gmv: "mv", gln: "ln", ginstall: "install", ditto: "cp" };

interface Parsed { operands: string[]; options: Map<string, string[]> }

function parse(program: string, args: readonly string[]): Parsed {
  const valued = VALUED[program] ?? [];
  const operands: string[] = [];
  const options = new Map<string, string[]>();
  const keep = (name: string, value = "") => { options.set(name, [...(options.get(name) ?? []), value]); };
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at]!;
    if (arg === "--") { operands.push(...args.slice(at + 1)); options.set("--", [String(operands.length - (args.length - at - 1))]); break; }
    if (!arg.startsWith("-") || arg === "-") { operands.push(arg); continue; }
    const long = /^(--[\w-]+)=([\s\S]*)$/.exec(arg);
    if (long) keep(long[1]!, long[2]);
    else if (valued.includes(arg)) { keep(arg, args[at + 1]); at += 1; }
    else if (/^-\w/.test(arg)) {
      // short ones together: `-pi`, `-xzf file`, `-ofile`
      for (let i = 1; i < arg.length; i += 1) {
        const name = `-${arg[i]}`;
        if (!valued.includes(name)) { keep(name); continue; }
        if (i < arg.length - 1) keep(name, arg.slice(i + 1)); else { keep(name, args[at + 1]); at += 1; }
        break;
      }
    } else keep(arg);
  }
  return { operands, options };
}

const all = (options: Parsed["options"], ...names: string[]): string[] => names.flatMap((name) => options.get(name) ?? []).filter(Boolean);
const under = (folder: string, name: string): string => `${folder.replace(/[\\/]+$/, "")}/${name}`;

/** What is put at `to`: there, or under its own name when `to` is plainly a folder. */
function put(from: readonly string[], to: string, contents: boolean, folder: boolean): Target[] {
  const holds = folder || from.length > 1 || /[\\/]$|^\.{0,2}$|[\\/]\.{1,2}$|(?:^|[\\/])\.[\w-]+$/.test(to);
  // the content of a folder goes in it: `cp -R parcels/. here`
  return [contents ? whole(to) : file(to), ...(holds ? from : []).filter((one) => !/[\\/]\.?$/.test(one)).map((one) => file(under(to, basename(one))))];
}

const EDITORS = new Set(["tee", "touch", "sponge", "ed", "ex", "vi", "vim", "nvim", "nano", "emacs"]);
const DELETES = new Set(["rm", "unlink", "shred", "trash", "srm", "del", "erase"]);

/** `words`: the program and what it is given. */
export function targetsOf(words: readonly string[]): Target[] {
  const said = basename(words[0] ?? "").toLowerCase().replace(/\.exe$/, "");
  const program = ALIASES[said] ?? said;
  const args = words.slice(1);
  const { operands, options } = parse(program, args);
  const first = operands[0];
  if (DELETES.has(program)) return operands.map(whole);
  if (EDITORS.has(program) || program === "truncate") return operands.map(file);
  switch (program) {
    case "rd": case "rmdir": return args.some((arg) => /^\/s$/i.test(arg)) ? operands.map(whole) : [];
    case "mv": case "move": case "ren": case "cp": case "copy": case "xcopy": case "robocopy": case "install": case "ln": case "rsync": case "scp": {
      if (program === "install" && options.has("-d")) return [];
      const moves = ["mv", "move", "ren"].includes(program);
      const into = all(options, "-t", "--target-directory")[0];
      const from = into === undefined ? operands.slice(0, -1) : operands;
      const to = into ?? (operands.length > 1 ? operands.at(-1)! : program === "ln" && first ? "." : undefined);
      if (to === undefined) return [];
      const contents = program === "robocopy" || from.some((one) => /[\\/]\.?$/.test(one));
      return [...(moves ? from.map(whole) : []), ...put(program === "ln" && !from.length ? operands : from, to, contents, into !== undefined)];
    }
    case "dd": return args.filter((arg) => arg.startsWith("of=")).map((arg) => file(arg.slice(3)));
    case "sed": {
      const scripts = all(options, "-e", "--expression");
      const files = scripts.length || options.has("-f") ? operands : operands.slice(1);
      const written = (scripts.length ? scripts : operands.slice(0, 1)).flatMap((script) => [...script.matchAll(/(?:^|[^A-Za-z])w\s+([^\s;}]+)/g)].map(([, name]) => file(name!)));
      return [...written, ...(options.has("-i") || options.has("--in-place") || options.has("-I") ? files.map(file) : [])];
    }
    case "perl": case "ruby": return options.has("-i") ? operands.map(file) : [];
    case "patch": return [...operands.slice(0, 1), ...all(options, "-o")].map(file);
    case "curl": {
      const folder = all(options, "--output-dir")[0] ?? ".";
      return [...all(options, "-o", "--output").map((name) => file(folder === "." ? name : under(folder, name))), ...(options.has("-O") || options.has("--remote-name") ? operands.map((url) => file(under(folder, basename(url.replace(/[?#].*$/, ""))))) : [])];
    }
    case "wget": {
      const named = all(options, "-O", "--output-document");
      const folder = all(options, "-P", "--directory-prefix")[0] ?? ".";
      return named.length ? named.map(file) : operands.map((url) => file(under(folder, basename(url.replace(/[?#].*$/, "")))));
    }
    case "tar": {
      // the letters may come without their dash: `tar xzf parcels.tgz`
      const bare = first !== undefined && /^[a-zA-Z]+$/.test(first) && args[0] === first ? parse(program, [`-${first}`, ...args.slice(1)]) : { operands, options };
      const folders = all(bare.options, "-C", "--directory");
      if (bare.options.has("-x") || bare.options.has("--extract")) return [...folders.map(whole), ...bare.operands.map((name) => file(folders[0] ? under(folders[0], name) : name))];
      return ["-c", "-r", "-u", "--create", "--append", "--update"].some((name) => bare.options.has(name)) ? all(bare.options, "-f", "--file").map(file) : [];
    }
    case "unzip": {
      if (options.has("-l") || options.has("-t") || options.has("-p")) return [];
      const folder = all(options, "-d")[0];
      return [...(folder ? [whole(folder)] : []), ...operands.slice(1).map((name) => file(folder ? under(folder, name) : name))];
    }
    case "gzip": case "gunzip": case "bzip2": case "bunzip2": case "xz": case "unxz": return options.has("-c") ? [] : operands.map(file);
    case "zip": return first === undefined ? [] : [file(first), ...(options.has("-m") ? operands.slice(1).map(whole) : [])];
    case "sort": case "pandoc": return all(options, "-o", "--output").map(file);
    case "git": return gitTargets(operands, options);
    default: return [];
  }
}

function gitTargets([verb, ...operands]: string[], options: Parsed["options"]): Target[] {
  // a word alone may be a branch: only what follows `--`, or is written as a path, is a file
  const from = options.has("--") ? Number(options.get("--")![0]) - 1 : -1;
  const files = operands.filter((one, at) => (from >= 0 ? at >= from : /[./\\]/.test(one)));
  switch (verb) {
    case "rm": case "mv": return options.has("--cached") ? [] : operands.map(whole);
    case "checkout": case "restore": case "clean": return files.map(whole);
    case "clone": return operands[1] === undefined ? [file(basename((operands[0] ?? "").replace(/\.git$/, "")))].filter(({ path }) => path !== "skills") : [whole(operands[1])];
    case "worktree": case "submodule": return operands[0] === "add" ? operands.slice(1).map(file) : [];
    default: return [];
  }
}

/** The files a command of PowerShell changes. Its words are read apart: it has its own quotes and its own paths. */
export function powershellTargets(text: string): Target[] {
  const VALUE = String.raw`("[^"]*"|'[^']*'|\([^()]*\)|[^\s;|&()]+)`;
  return text.split(/[;|\n]+/).flatMap((statement) => {
    const said = /(?:^|[\s"'{(&])((?:set|add|clear)-content|out-file|tee-object|new-item|(?:remove|move|copy|rename)-item|ri|mi|cpi|sc|ac|ni)\s+([\s\S]*)$/i.exec(statement);
    if (!said) return [];
    const [verb, rest] = [said[1]!.toLowerCase(), said[2]!];
    if (/^(?:new-item|ni)$/.test(verb) && /-itemtype\s+["']?dir/i.test(rest)) return [];
    const option = (names: string) => new RegExp(`(?:^|\\s)-(?:${names})[\\s:]+${VALUE}`, "i").exec(rest)?.[1];
    const plain = [...rest.replace(new RegExp(`-(?:value|itemtype|encoding|filter|destination|newname)[\\s:]+${VALUE}`, "gi"), " ").matchAll(new RegExp(VALUE, "g"))].map(([, one]) => one!).filter((one) => !one.startsWith("-"));
    const from = option("(?:literal)?path|filepath") ?? plain[0];
    const to = option("destination|newname") ?? (/^(?:move|copy|rename|mi|cpi)/.test(verb) ? plain[1] : undefined);
    // the path a sum of texts makes is its last one: `($HOME + '/.mcp.json')`
    const path = (one: string): string => { const texts = [...one.matchAll(/"([^"]*)"|'([^']*)'/g)].map(([, a, b]) => a ?? b!); return (texts.length ? texts.at(-1)! : one.replace(/[()]/g, "")).replaceAll("\\", "/"); };
    const changed = /^(?:copy-item|cpi)$/.test(verb) ? [to] : [from, to];
    return changed.filter((one) => one !== undefined).flatMap((one) => (/^(?:remove|move|rename|ri|mi)/.test(verb) ? [whole(path(one))] : [file(path(one))]).concat(one === to && from ? [file(under(path(one), basename(path(from))))] : []));
  });
}
