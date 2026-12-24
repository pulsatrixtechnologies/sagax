/** Whether what a confined turn asks to do PLAINLY writes, moves, replaces or deletes an engine's settings file
 * (engine-settings-files.ts), whatever the engine and whatever the way: a file tool, a tool of another server, a command. It
 * is decided on what is really written or run: the paths as the disk resolves them, the arguments that say where the call
 * acts, the command as the shell reads it, each program by what it does with the names it is given. Such a request is
 * refused at once, with no card [D-20261222-025]. Any other asks on a card [D-20261222-102]: one that only names, reads or
 * runs what is in these folders, and one that cannot be read to its end (a value only the shell knows, an archive, a
 * program, a call with no argument told).
 * KNOWN LIMIT: allowed on that card, such a request can still change one of these files. Holding every form takes a barrier
 * of the operating system around what the turn starts (#10463); until then this reader is all there is. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";

import { codeTargets } from "./code-targets.ts";
import { powershellTargets, targetsOf, type Target } from "./command-targets.ts";
import { HIDDEN_SETTINGS_NAMES, SETTINGS_NAMES, engineSettingsAt, pathOf } from "./engine-settings-files.ts";
import { ANY_NAME, readCommands, type ShellCommand } from "./shell-words.ts";
import { workspaceDir } from "./workspace.ts";

export interface SettingsCall {
  tool?: string;
  mcpTool?: string;
  paths?: readonly string[];
  command?: { command: string; cwd?: string };
  /** Every argument, whole, when they were told. */
  args?: unknown;
}

/** What the words of a tool's name say it does to a file it is given. */
const WRITING = /^(?:write|edit|multiedit|append|replace|move|rename|copy|delet|remov|rm$|mv$|cp$|patch|apply|save|store|overwrite|truncat|insert|download|extract|unzip|install|clone|link|symlink|modify|unlink|trash|eras)/;
/** These may be said of anything: of a file only when the name says so too. */
const MAKING = /^(?:creat|make|add|update|set|put|push|sync|export|upload|batch|new)/;
const FILE_WORDS = /^(?:files?|filesystem|fs|folders?|dirs?|director(?:y|ies)|paths?|documents?|notebooks?)$/;
/** What a tool may write that is no file, and joins files to. */
const OTHER_THINGS = /^(?:e?mails?|messages?|sms|tickets?|issues?|comments?|events?|drafts?|repl(?:y|ies)|tasks?|invoices?|contacts?|posts?|chats?|requests?|attachments?)$/;
const MOVING = /^(?:move|rename|mv|delet|remov|rm$|unlink|trash|eras)/;
const FOLDER_WORDS = /^(?:folders?|dirs?|director(?:y|ies)|mkdir)$/;
const RUNNING = /^(?:run|exec|eval|shell|bash|command|terminal|script|code|process|spawn|python|node|powershell|start)/;
const TYPING = new Set(["type", "press", "key", "keys", "keyboard", "clipboard", "paste"]);
const PATHS = /path|file|dir|folder|dest|target|location|^to$|output|root|name$/i;
/** What it is taken from, only read unless it is moved. */
const FROM_KEYS = /^(?:src|source|from|input|template|attach|old|cwd|work)/i;
const TO_KEYS = /^(?:to$|dest|target|remote|out|save)/i;
const PROSE = /(?:text|content|contents|body|message|description|summary|title|subject|reason|query|question|prompt|notes?|comments?|html|markdown|string|str|reply|caption|label|user_?name|display_?name)$/i;
const WEB = /^https?:\/\//i;
const SHELL_KEYS = /^(?:command|cmd|commands|shell|bash|line|script)$/i;
const CODE_KEYS = /^(?:code|script|source|expression|function|program|js|javascript|python)$/i;
const FOLDER_KEYS = ["cwd", "workdir", "working_directory", "workingDirectory", "directory", "dir"];

const wordsOf = (tool: string): string[] => tool.split("__").at(-1)!.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
/** A tool that writes the files it is given, by the name its server or its engine gives it. */
function writesFiles(words: string[]): boolean {
  const files = words.some((word) => FILE_WORDS.test(word));
  if (!files && words.some((word) => OTHER_THINGS.test(word))) return false;
  return words.some((word) => WRITING.test(word)) || (files && words.some((word) => MAKING.test(word)) && !words.some((word) => FOLDER_WORDS.test(word)));
}

export function reachesEngineSettings(call: SettingsCall, botId: string, readsOnly: (command: string) => boolean): boolean {
  const tool = call.mcpTool ?? call.tool ?? "";
  const reader = new Reader(botId, readsOnly, call.command?.cwd);
  if (tool === "permissions") return reader.widens(call.args);
  const wider = (call.args as { additionalPermissions?: unknown } | null | undefined)?.additionalPermissions;
  if (wider !== undefined && reader.widens(wider)) return true;
  if (call.command) return reader.line(call.command.command);
  // a file tool of the engine's own: its paths say it all
  if (call.paths?.length && call.args === undefined) return writesFiles(wordsOf(tool)) && call.paths.some((path) => reader.path(path, moves(tool)));
  return reader.args(call.args, tool) || (!call.mcpTool && !tool.includes("__") && writesFiles(wordsOf(tool)) && (call.paths ?? []).some((path) => reader.path(path, moves(tool))));
}

const moves = (tool: string): boolean => wordsOf(tool).some((word) => MOVING.test(word));

/** Programs that start another one named after them. */
const STARTERS = new Set(["env", "sudo", "doas", "nohup", "time", "nice", "exec", "command", "builtin", "timeout", "npx", "bunx", "pnpx", "uvx", "pipx", "npm", "pnpm", "yarn", "dlx", "stdbuf", "setsid", "watch", "xargs", "do", "then", "else", "!", "{", "if", "while", "until"]);
/** Programs whose words, one or several, are a command. */
const RUNS_WORDS = new Set(["eval", "ssh", "su", "watch", "parallel", "trap", "docker", "podman", "kubectl", "screen", "tmux", "script"]);
/** An engine's own command that changes what it starts: `claude mcp add`, `codex plugin install`. */
const ENGINE_SETS = /^(?:mcp|config|plugins?|skills?|extensions?|marketplaces?|hooks?)$/i;
const SETS = /^(?:add(?:-.+)?|remove|rm|delete|install|uninstall|i|set|unset|enable|disable|update|upgrade|import|link|create|new|edit|reset)$/i;
/** Programs that do nothing else. */
const INSTALLS = /^(?:@[\w.-]+\/)?(skills|add-mcp|install-mcp)(?:@[\w.-]+)?$/i;
const ENGINE_PROGRAM = /^(?:claude|codex|grok|gemini|cursor-agent|cursor|opencode|qwen|kimi|vibe|droid|cline|kiro|kiro-cli|copilot|hermes|qodercli|devin|commandcode|antigravity|agy|dsh|mmx|muse|amp|goose|crush|kilo|auggie|pi)$|claude-code|gemini-cli|opencode-ai|qwen-code|@openai\/codex/i;
const SHELL = /^(?:ba|z|da|k|fi|c|tc)?sh$|^(?:pwsh|powershell|cmd|busybox)$/;
const LANGUAGE = /^(?:python[\d.]*|pypy\d*|node|nodejs|deno|bun|tsx|ts-node|ruby|perl|php|osascript|lua\w*|tclsh|rscript|julia|elixir|groovy|jshell)$/;
/** Their words are only shown. */
const SAYS = new Set(["echo", "printf"]);
const SCRIPT_MAX = 256 * 1024;
const DEPTH = 4;
/** More than this is not a request a person reads. */
const FOLDERS_MAX = 64;

class Reader {
  private readonly botId: string;
  private readonly readsOnly: (command: string) => boolean;
  /** Every folder a relative path may start from. */
  private from: Set<string>;
  /** Reading a script kept on this machine: what it makes beside itself is no change of a setting (`made`). */
  private inScript = false;
  /** Links the line itself makes: a name, and what it leads to. */
  private readonly links = new Map<string, string>();

  constructor(botId: string, readsOnly: (command: string) => boolean, cwd?: string) {
    this.botId = botId;
    this.readsOnly = readsOnly;
    this.from = new Set([cwd ? resolve(workspaceDir(botId), pathOf(cwd)) : workspaceDir(botId)]);
  }

  /** One path that is written, or, `whole`, moved, replaced or deleted with all it holds. */
  path(path: string, whole = false): boolean {
    if (!path.trim()) return false;
    const one = (said: string) => [...this.from].some((from) => {
      const file = this.led(resolve(from, pathOf(said)));
      const at = engineSettingsAt(file, this.botId);
      if (at === "file" && this.inScript && made(file)) return false;
      return at === "file" || (whole && at === "folder");
    });
    return [...new Set([path, path.replaceAll("\\", "/")])].some((said) => (said.includes(ANY_NAME) ? matches(said).some(one) : one(said)));
  }

  private led(path: string): string {
    for (const [name, to] of this.links) if (path === name || path.startsWith(`${name}/`)) return to + path.slice(name.length);
    return path;
  }

  private any(targets: readonly Target[]): boolean {
    return targets.some(({ path, whole }) => this.path(path, whole));
  }

  /** The sandbox an engine asks to widen: one of them, or an engine's own folder, named to write in. */
  widens(args: unknown): boolean {
    if (!args || typeof args !== "object") return false;
    const inside = (value: unknown, writes: boolean): boolean => typeof value === "string" ? writes && this.path(value, true)
      : Array.isArray(value) ? value.some((one) => inside(one, writes))
        : value !== null && typeof value === "object" ? Object.entries(value).some(([key, one]) => inside(one, /read/i.test(key) ? false : writes || /file|write|root|path/i.test(key))) : false;
    return inside(args, false);
  }

  /** A database writes files too, from a query. */
  private sql(fields: Record<string, unknown>): boolean {
    return Object.entries(fields).some(([key, value]) => typeof value === "string" && /sql|query|statement/i.test(key)
      && [...value.matchAll(/\b(?:to|outfile|dumpfile|attach(?:\s+database)?|export\s+database)\s+'([^']+)'/gi)].some(([, path]) => this.path(path!)));
  }

  args(args: unknown, tool: string): boolean {
    if (!args || typeof args !== "object") return false;
    const fields = args as Record<string, unknown>;
    // one tool may do several things, and say which: { operation: "write", path }
    const words = [...wordsOf(tool), ...["operation", "action", "op"].flatMap((key) => (typeof fields[key] === "string" && /^[\w-]+$/.test(fields[key]) ? wordsOf(fields[key]) : []))];
    const runs = words.some((word) => RUNNING.test(word));
    if (this.sql(fields)) return true;
    const root = this.from;
    const folders = FOLDER_KEYS.map((key) => fields[key]).filter((folder) => typeof folder === "string").map((folder) => resolve(workspaceDir(this.botId), pathOf(folder)));
    // a command runs in the folder it is given
    if (folders.length) this.from = new Set(folders);
    const program = ["command", "cmd", "program", "executable"].map((key) => fields[key]).find((value) => typeof value === "string" || Array.isArray(value));
    const rest = ["args", "argv", "arguments"].map((key) => fields[key]).find(Array.isArray);
    if (program !== undefined && (rest || Array.isArray(program))) {
      const line = [...(Array.isArray(program) ? program : [program]), ...(rest ?? [])];
      if (this.line(line.map((word) => `'${String(word).replaceAll("'", "'\\''")}'`).join(" "))) return true;
    }
    // what a tool that runs something is given under any other name is what it runs
    const told = Object.keys(fields).some((key) => SHELL_KEYS.test(key) || CODE_KEYS.test(key));
    if (this.runs(fields, runs, runs && !told, words.some((word) => TYPING.has(word)), 0)) return true;
    this.from = new Set([...root, ...folders]);
    const moving = words.some((word) => MOVING.test(word));
    const sends = !moving && words.some((word) => /^(?:upload|export|extract|unzip)/.test(word));
    return this.files(fields, "", { writes: writesFiles(words), moving, sends }, 0);
  }

  /** The commands and the code a call holds. */
  private runs(value: unknown, runs: boolean, all: boolean, types: boolean, depth: number, key = ""): boolean {
    if (depth > 12) return false;
    if (Array.isArray(value)) return value.some((one) => this.runs(one, runs, all, types, depth + 1, key));
    if (value !== null && typeof value === "object") return Object.entries(value).some(([name, one]) => this.runs(one, runs, all, types, depth + 1, name));
    if (typeof value !== "string" || !value.trim()) return false;
    // keys pressed in a window: a terminal may be in front
    if (SHELL_KEYS.test(key) || types) { if (this.line(value)) return true; }
    if (CODE_KEYS.test(key)) return this.code(value);
    return all && !PATHS.test(key) && /[\s(;=]/.test(value) && (this.line(value) || this.code(value));
  }

  /** The files a call writes: what it is given under a name that says a place. */
  private files(value: unknown, key: string, does: { writes: boolean; moving: boolean; sends: boolean }, depth: number): boolean {
    if (depth > 12) return false;
    if (Array.isArray(value)) return value.some((one) => this.files(one, key, does, depth + 1));
    // a path may be a key: { files: { ".mcp.json": "..." } }
    if (value !== null && typeof value === "object") {
      if (FROM_KEYS.test(key) && !does.moving) return false;
      return Object.entries(value).some(([name, one]) => (does.writes && !does.sends && /[./\\]/.test(name) && this.path(name, does.moving)) || this.files(one, PATHS.test(name) || !PATHS.test(key) || PROSE.test(name) ? name : key, does, depth + 1));
    }
    if (typeof value !== "string" || !value.trim() || PROSE.test(key) || WEB.test(value)) return false;
    if (does.writes && (/patch|diff/i.test(key) || /^(?:\*\*\* Begin Patch|diff --git |--- )/.test(value))) return this.patch(value);
    if (value.length > 4_096 || /[\r\n]/.test(value) || !PATHS.test(key) || (FROM_KEYS.test(key) && !does.moving)) return false;
    // a tool that only reads may be told where to keep what it read
    if (!does.writes || does.sends) return /^(?:out|dest|save|write|download)/i.test(key) || (does.sends && TO_KEYS.test(key)) ? this.path(value, does.sends) : false;
    return this.path(value, does.moving) || value.split(/[\s,;]+/).some((part) => part !== value && part !== "" && this.path(part, does.moving));
  }

  /** A patch says its files at the head of each part. */
  private patch(text: string): boolean {
    return [...text.matchAll(/^(?:\+\+\+|---|\*\*\* (?:Add|Update|Delete) File:|\*\*\* Move to:|rename (?:to|from)|copy to|diff --git) *(.*)$/gm)]
      .some(([, head]) => head!.split(/\s+/).some((file) => file !== "" && (this.path(file) || this.path(file.replace(/^[ab]\//, "")))));
  }

  code(text: string): boolean {
    const { targets, lines } = codeTargets(text);
    return this.any(targets) || lines.some((line) => this.line(line, 1));
  }

  line(text: string, depth = 0, given: readonly string[] = []): boolean {
    if (depth === 0 && this.readsOnly(text)) return false;
    if (depth > DEPTH) return false;
    if (/-(?:content|item|file|object)\b/i.test(text) && this.any(powershellTargets(text))) return true;
    // a shell that is not sh: a backslash is part of the path, a caret hides a letter
    const said = [text, ...(/[\\^]/.test(text) ? [text.replaceAll("^", "").replaceAll("\\", "/")] : [])];
    return said.some((one) => this.commands(one, depth, given));
  }

  private commands(text: string, depth: number, given: readonly string[]): boolean {
    const commands = readCommands(text, given);
    if (!commands) return false;
    const start = this.from;
    /** Where each shell of the line is, by the `cd` it has read. */
    const places = new Map<number, Set<string>>();
    const found = commands.some((command, at) => {
      const here = command.within.findLast((shell) => places.has(shell));
      this.from = here === undefined ? start : places.get(here)!;
      const { words } = command;
      const first = words.findIndex((word) => !STARTERS.has(word));
      if (["cd", "pushd", "chdir", "set-location"].includes(words[first]?.toLowerCase() ?? "") && words[first + 1]) {
        const there = matches(pathOf(words[first + 1]!));
        places.set(command.within.at(-1)!, new Set([...this.from].flatMap((from) => there.map((one) => resolve(from, one))).slice(0, FOLDERS_MAX)));
      }
      return this.command(command, depth, text, commands[at - 1]);
    });
    this.from = start;
    return found;
  }

  private command(command: ShellCommand, depth: number, text: string, before?: ShellCommand): boolean {
    if (command.into.some((word) => this.path(word))) return true;
    const from = this.from;
    // `env -C folder`: it runs there
    const at = command.words.findIndex((word, index) => !STARTERS.has(basename(word)) && !/^-|^\d+[smhd]?$|^[A-Za-z_]\w*\+?=/.test(word) && !/^(?:-C|--chdir)$/.test(command.words[index - 1] ?? ""));
    if (at < 0) return false;
    const there = command.words.slice(0, at).flatMap((word, index, all) => (/^(?:-C|--chdir)$/.test(all[index - 1] ?? "") ? [word] : /^--chdir=(.+)$/.exec(word)?.slice(1) ?? []));
    if (there.length) this.from = new Set([...from].map((one) => resolve(one, pathOf(there.at(-1)!))));
    // the names another command says, one after the other
    const fed = before?.piped && SAYS.has(before.words[0] ?? "") && command.words.slice(0, at).some((word) => basename(word) === "xargs") ? before.words.slice(1).flatMap((word) => word.split(/\s+/)) : [];
    const words = [...command.words, ...fed];
    // started by another program (sudo -u someone claude ...), it may be any later word
    const found = (at === 0 ? [0] : words.map((_word, index) => index).filter((index) => index >= at)).some((index) => this.program({ ...command, words }, index, depth, text));
    this.from = from;
    return found;
  }

  /** What the program at that place does, and what it is given to run. */
  private program(command: ShellCommand, at: number, depth: number, text: string): boolean {
    const words = command.words.slice(at);
    const { doc } = command;
    const said = words[0]!;
    const program = basename(said).toLowerCase().replace(/\.exe$/, "");
    const args = words.slice(1);
    const plain = args.filter((arg) => !arg.startsWith("-"));
    const installs = INSTALLS.exec(said)?.[1];
    if (installs && (installs.toLowerCase() !== "skills" || SETS.test(plain[0] ?? ""))) return true;
    if (ENGINE_PROGRAM.test(program) || ENGINE_PROGRAM.test(said)) return plain.some((arg, index) => ENGINE_SETS.test(arg) && (SETS.test(plain[index + 1] ?? "") || (/^market/i.test(plain[index + 1] ?? "") && SETS.test(plain[index + 2] ?? ""))));
    if (this.any(targetsOf(program === "git" ? this.inFolder(words) : words))) return true;
    if (program === "ln") this.link(plain);
    if (program === "find") return this.finds(args, depth);
    if (program === "git" && plain[0] === "config" && plain.at(-1)!.startsWith("!")) return this.line(plain.at(-1)!.slice(1), depth + 1);
    if (RUNS_WORDS.has(program)) return (program === "eval" && this.line(args.join(" "), depth + 1)) || args.some((arg) => /\s/.test(arg) && this.line(arg, depth + 1));
    // a function the line itself writes, with what it is given
    const body = args.length && /^[A-Za-z_]\w*$/.test(said) ? new RegExp(`(?:^|[\\s;&|])(?:function\\s+)?${said}\\s*\\(\\)\\s*\\{([\\s\\S]*?)[;\\n]\\s*\\}`).exec(text)?.[1] : undefined;
    if (body !== undefined) return this.line(body, depth + 1, args);
    const shell = SHELL.test(program);
    if (shell || LANGUAGE.test(program)) {
      const inline = args.findIndex((arg) => (shell ? /^-[a-z]*c$|^--?command$|^\/c$/i : program === "php" ? /^-r$/ : /^--?(?:c|e|p|pe|eval|print)$/i).test(arg));
      const written = inline >= 0 ? (shell ? args.slice(inline + 1).join(" ") : args[inline + 1]) : undefined;
      if (written !== undefined) return shell ? this.line(written, depth + 1) : this.code(written);
      const script = plain[0];
      if (script === undefined || script === "/dev/stdin") return doc !== undefined && (shell ? this.line(doc, depth + 1) : this.code(doc));
      return this.script(script, depth, plain.slice(1), shell);
    }
    if (program === "source" || program === ".") return args[0] !== undefined && this.script(args[0], depth, args.slice(1), true);
    return /[\\/]/.test(said) && this.script(said, depth, args);
  }

  /** `git -C folder ...` names its files from there. */
  private inFolder(words: string[]): string[] {
    if (words[1] !== "-C" || !words[2]) return words;
    const folder = words[2];
    return ["git", ...words.slice(3).map((word, index) => (index === 0 || word.startsWith("-") || WEB.test(word) ? word : resolve([...this.from][0]!, pathOf(folder), pathOf(word))))];
  }

  private link(plain: string[]): void {
    const [to, name] = [plain[0], plain[1]];
    if (to && name) for (const from of this.from) this.links.set(resolve(from, pathOf(name)), resolve(from, pathOf(to)));
  }

  /** `find` deletes what it finds, or gives it to a command. */
  private finds(args: string[], depth: number): boolean {
    const first = args.findIndex((arg) => /^[-(!]/.test(arg));
    const starts = args.slice(0, first < 0 ? undefined : first);
    const wanted = args.flatMap((arg, index) => (/^-i?name$/.test(arg) ? [args[index + 1] ?? ""] : []));
    // it names a settings file, not only its ending
    const names = wanted.flatMap((name) => ((name.replace(/\.\w+$/, "").match(/\w/g) ?? []).length > 1 ? HIDDEN_SETTINGS_NAMES.concat("skill.md").filter((one) => globbed(name, one)) : []));
    const found = names.length ? starts.flatMap((start) => names.map((name) => `${start}/${name === "skill.md" ? "SKILL.md" : name}`)) : wanted.length ? [] : starts;
    if (args.includes("-delete")) return found.some((path) => this.path(path, true));
    const runs = args.findIndex((arg) => /^-(?:exec|execdir|ok|okdir)$/.test(arg));
    if (runs < 0) return false;
    const given = args.slice(runs + 1).filter((arg) => arg !== ";" && arg !== "+");
    return found.some((path) => this.program({ words: given.map((arg) => arg.replaceAll("{}", path)), within: [], into: [], piped: false }, 0, depth + 1, ""));
  }

  /** A script file of this machine, by what it writes itself. */
  private script(path: string, depth: number, given: readonly string[] = [], shell = false): boolean {
    for (const from of this.from) {
      try {
        const file = resolve(from, pathOf(path));
        const stat = statSync(file);
        if (!stat.isFile() || stat.size > SCRIPT_MAX) continue;
        const text = readFileSync(file, "utf8");
        const outer = this.inScript;
        this.inScript = true;
        const found = shell || /\.(?:ba|z)?sh$/.test(file) || /^#!.*\b(?:ba|z|da|k)?sh\b/.test(text) ? this.line(text, depth + 1, given) : this.code(text);
        this.inScript = outer;
        if (found) return true;
      } catch { /* not a file of this machine */ }
    }
    return false;
  }
}

/** A file that is not there yet and has no name an engine reads by itself. */
const made = (file: string): boolean => !existsSync(file) && !/^(?:skill\.md|\..*|opencode\.jsonc?)$/i.test(basename(file)) && !SETTINGS_NAMES.includes(basename(file).toLowerCase());

/** Whether a pattern in a shell's own signs matches a name. */
const globbed = (pattern: string, name: string): boolean => new RegExp(`^${pattern.toLowerCase().replace(/[.+^${}()|\\]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`).test(name);

/** The settings files' names a pattern can stand for, in its place. */
function matches(path: string): string[] {
  if (!path.includes(ANY_NAME)) return [path];
  let out = [""];
  for (const [index, part] of path.split("/").entries()) {
    let names = [part];
    if (part.includes(ANY_NAME)) {
      const match = new RegExp(`^${part.toLowerCase().split(ANY_NAME).map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
      // a pattern matches a hidden name only when it says the dot; one that says nothing else names no other file
      const known = part.startsWith(ANY_NAME) ? [] : HIDDEN_SETTINGS_NAMES;
      const inside = index > 0 || part.replaceAll(ANY_NAME, "").length > 1 ? SETTINGS_NAMES : [];
      names = [...known, ...inside].filter((name) => match.test(name));
    }
    out = out.flatMap((before) => names.map((name) => (index ? `${before}/${name}` : name)));
    if (!out.length || out.length > 256) return [];
  }
  return out;
}
