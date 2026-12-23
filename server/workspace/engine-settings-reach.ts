/** Whether what a confined turn asks to do reaches an engine's settings files (engine-settings-files.ts), whatever the engine
 * and whatever the way: a file tool, a tool of another server, a command. It is decided on what is really written or run:
 * the paths as the disk resolves them, every argument of the call whole, the command as the shell reads it. It fails
 * closed: what cannot be read to its end (no argument told, a value only the shell knows, a script that comes from another
 * command, code that can open files) reaches them. */
import { readFileSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";

import { HIDDEN_SETTINGS_NAMES, holdsBotFolder, isEngineSettingsFile, pathOf } from "./engine-settings-files.ts";
import { ANY, ANY_NAME, readCommands, type ShellCommand } from "./shell-words.ts";
import { workspaceDir } from "./workspace.ts";

export interface SettingsCall {
  tool?: string;
  mcpTool?: string;
  paths?: readonly string[];
  command?: { command: string; cwd?: string };
  /** Every argument, whole. Undefined: not told. */
  args?: unknown;
}

const READING = new Set(["read", "get", "list", "ls", "search", "find", "view", "show", "stat", "grep", "glob", "head", "tail", "cat", "describe", "query", "fetch", "think"]);
const CHANGING = /write|edit|creat|append|replace|move|rename|copy|delet|remove|upload|download|patch|save|put|set|add|install|run|exec|eval|update|sync|send|post|export/;
const RUNNING = /run|exec|eval|shell|command|terminal|script|code|process|spawn|bash|python|node|powershell/;
const TYPING = new Set(["type", "press", "key", "keys", "keyboard", "clipboard", "paste"]);
const BROWSER = /browser|playwright|puppeteer|chrome|page/i;
/** What a call says to a reader, never where it acts. */
const PROSE = /(?:text|content|contents|body|message|description|summary|title|subject|reason|query|question|prompt|notes?|comments?|html|markdown|string|str|reply|caption|label)$/i;
const PATHS = /path|file|dir|folder|cwd|dest|target|source|src|root|location|^to$|^from$|output/i;
const WEB = /^https?:\/\//i;
const SHELL_KEYS = /^(?:command|cmd|commands|shell|bash|line|script)$/i;
const CODE_KEYS = /^(?:code|script|source|expression|function|program|js|javascript|python)$/i;
const FOLDER_KEYS = ["cwd", "workdir", "working_directory", "workingDirectory", "directory", "dir"];

const wordsOf = (tool: string): string[] => tool.split("__").at(-1)!.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
/** A tool that only reads, by the name its server gives it. */
const onlyReads = (tool: string): boolean => { const words = wordsOf(tool); return READING.has(words[["web", "notebook", "tool"].includes(words[0] ?? "") ? 1 : 0] ?? "") && !words.some((word) => CHANGING.test(word)); };

export function reachesEngineSettings(call: SettingsCall, botId: string, readsOnly: (command: string) => boolean): boolean {
  const tool = call.mcpTool ?? call.tool ?? "";
  const reader = new Reader(botId, readsOnly, call.command?.cwd);
  if (tool === "permissions") return reader.widens(call.args);
  const wider = (call.args as { additionalPermissions?: unknown } | null | undefined)?.additionalPermissions;
  if (wider !== undefined && reader.widens(wider)) return true;
  if (call.command) return reader.line(call.command.command);
  if (onlyReads(tool)) return reader.sql(call.args) || reader.saves(call.args);
  // a file tool of the engine's own: its paths say it all
  if (call.paths?.length) return call.paths.some((path) => reader.path(path, true));
  return call.args === undefined || call.args === null || reader.args(call.args, tool);
}

/** Programs that start another one named after them. */
const STARTERS = new Set(["env", "sudo", "doas", "nohup", "time", "nice", "exec", "command", "builtin", "timeout", "npx", "bunx", "pnpx", "uvx", "pipx", "npm", "pnpm", "yarn", "stdbuf", "setsid", "watch", "do", "then", "else", "!", "{", "if", "while", "until"]);
const ENGINE_PROGRAM = /^(?:claude|codex|grok|gemini|cursor-agent|cursor|opencode|qwen|kimi|vibe|droid|cline|kiro|kiro-cli|copilot|hermes|qodercli|devin|commandcode|antigravity|agy|dsh|mmx|muse|amp|goose|crush|kilo|auggie|pi)$|claude-code|gemini-cli|opencode-ai|qwen-code|@openai\/codex|add-mcp|install-mcp|^skills$/i;
const SHELL = /^(?:ba|z|da|k|fi|c|tc)?sh$|^(?:pwsh|powershell|cmd|busybox)$/;
const LANGUAGE = /^(?:python[\d.]*|pypy\d*|node|nodejs|deno|bun|tsx|ts-node|ruby|perl|php|osascript|lua\w*|tclsh|rscript|julia|elixir|groovy|jshell)$/;
const AWK = /^[gmn]?awk$/;
/** Their words are only shown. */
const SAYS = new Set(["echo", "printf", "true", "false", "sleep", "date", "test", "[", "[[", "exit", "wait", "set", ":"]);
/** They name a script without making it. */
const LOOKS = new Set(["chmod", "ls", "cat", "cd", "test", "[", "head", "stat", "file"]);
const UNPACKS = /^(?:tar|bsdtar|unzip|7z|7za|7zz|cpio|ditto|rsync|patch|unrar|jar)$/;
const GIT_WRITES = new Set(["apply", "am", "checkout", "pull", "clone", "restore", "stash", "reset", "merge", "cherry-pick", "switch", "worktree", "rebase", "revert", "submodule", "read-tree", "checkout-index"]);
/** Code that can open a file, start a program or make words the reader cannot see. */
const CAN_WRITE = /\b(?:f?open|write\w*|append\w*|unlink\w*|rename\w*|copy\w*|move\w*|symlink\w*|link\w*|mkdir\w*|rmtree|remove\w*|require|import|exec\w*|spawn\w*|system|popen|subprocess|shutil|pathlib|path|file|io|fs|eval|function|constructor|compile|getattr|globals?|globalthis|builtins|atob|chr|fromcharcode|base64|deno|bun|process|shell|tell|put_contents|file_put_contents)\b|__\w+|`/i;
const SCRIPT_MAX = 256 * 1024;
const DEPTH = 4;
/** More than this is not a request a person reads. */
const FOLDERS_MAX = 64;
const WORDS_MAX = 20_000;

class Reader {
  private readonly botId: string;
  private readonly readsOnly: (command: string) => boolean;
  /** Every folder a relative path may start from. */
  private readonly from: Set<string>;

  constructor(botId: string, readsOnly: (command: string) => boolean, cwd?: string) {
    this.botId = botId;
    this.readsOnly = readsOnly;
    this.from = new Set([workspaceDir(botId), ...(cwd ? [resolve(workspaceDir(botId), pathOf(cwd))] : [])]);
  }

  /** One path. `named`: it is said to be one; else a bare word is only a word. */
  path(path: string, named: boolean): boolean {
    if (!named && /^skills$/i.test(path.trim())) return false;
    return [...this.from].some((from) => isEngineSettingsFile(path, this.botId, from) || isEngineSettingsFile(path.replaceAll("\\", "/"), this.botId, from));
  }

  /** The sandbox an engine asks to widen: any folder to write in that holds or is one. */
  widens(args: unknown): boolean {
    if (!args || typeof args !== "object") return true;
    const inside = (value: unknown, writes: boolean): boolean => typeof value === "string" ? writes && (this.path(value, true) || holdsBotFolder(value, this.botId) || !/^(?:~|\/|[a-z]:)/i.test(value))
      : Array.isArray(value) ? value.some((one) => inside(one, writes))
        : value !== null && typeof value === "object" ? Object.entries(value).some(([key, one]) => inside(one, /read/i.test(key) ? false : writes || /file|write|root|path/i.test(key))) : false;
    return inside(args, false);
  }

  /** Where a tool that reads keeps what it read. */
  saves(args: unknown): boolean {
    return args !== null && typeof args === "object" && Object.entries(args).some(([key, value]) => typeof value === "string" && /^(?:out|dest|save|write|download|target)/i.test(key) && this.path(value, true));
  }

  /** A database writes files too, from a query. */
  sql(args: unknown): boolean {
    return args !== null && typeof args === "object" && Object.entries(args).some(([key, value]) => typeof value === "string" && /sql|query|statement/i.test(key)
      && /\b(?:copy|export|attach|install|load)\b/i.test(value) && (this.names(value) || /\$\w*\$|\|\||\b(?:chr|char|unhex|from_base64|decode|concat|getvariable)\s*\(|\bE'/i.test(value)));
  }

  args(args: unknown, tool: string): boolean {
    if (this.sql(args)) return true;
    const runs = wordsOf(tool).some((word) => RUNNING.test(word));
    if (args && typeof args === "object" && !Array.isArray(args)) {
      const fields = args as Record<string, unknown>;
      for (const key of FOLDER_KEYS) if (typeof fields[key] === "string") this.from.add(resolve(workspaceDir(this.botId), pathOf(fields[key])));
      // a program and its arguments, apart
      const program = ["command", "cmd", "program", "executable"].map((key) => fields[key]).find((value) => typeof value === "string" || Array.isArray(value));
      const rest = ["args", "argv", "arguments"].map((key) => fields[key]).find(Array.isArray);
      if (program !== undefined && (rest || Array.isArray(program))) {
        const words = [...(Array.isArray(program) ? program : [program]), ...(rest ?? [])];
        if (!words.every((word) => typeof word === "string" || typeof word === "number")) return true;
        if (this.line(words.map((word) => `'${String(word).replaceAll("'", "'\\''")}'`).join(" "))) return true;
      }
    }
    // what a tool that runs something is given under any other name is what it runs
    const told = args !== null && typeof args === "object" && Object.keys(args).some((key) => SHELL_KEYS.test(key) || CODE_KEYS.test(key));
    return this.leaf(args, "", tool, runs && !told, 0);
  }

  private leaf(value: unknown, key: string, tool: string, runs: boolean, depth: number): boolean {
    if (depth > 12) return true;
    if (Array.isArray(value)) return value.some((one) => this.leaf(one, key, tool, runs, depth + 1));
    // a path may be a key: { files: { ".mcp.json": "..." } }
    if (value !== null && typeof value === "object") return Object.entries(value).some(([name, one]) => (/[./\\]/.test(name) && this.path(name, true)) || this.leaf(one, name, tool, runs, depth + 1));
    if (typeof value !== "string" || !value.trim()) return false;
    if (!WEB.test(value) && value.length <= 4_096 && !/[\r\n]/.test(value) && this.path(value, PATHS.test(key))) return true;
    if (SHELL_KEYS.test(key)) return this.line(value);
    // keys pressed in a window: a terminal may be in front
    if (wordsOf(tool).some((word) => TYPING.has(word))) return this.names(value);
    if ((runs || CODE_KEYS.test(key)) && /[\s(;=]/.test(value)) return BROWSER.test(tool) ? this.names(value) : this.code(value) || this.line(value);
    if (/patch|diff/i.test(key) || (/patch/i.test(tool) && !PROSE.test(key))) return this.patch(value);
    return !PROSE.test(key) && PATHS.test(key) && !WEB.test(value) && value.split(/[\s,;]+/).some((part) => part && this.path(part, true));
  }

  /** A patch says its files at the head of each part. */
  private patch(text: string): boolean {
    const heads = [...text.matchAll(/^(?:\+\+\+|---|\*\*\* (?:Add|Update|Delete) File:|\*\*\* Move to:|(?:rename|copy) (?:to|from)|diff --git) *(.*)$/gm)].map(([, file]) => file!);
    return heads.length ? heads.some((head) => head.split(/\s+/).some((file) => file !== "" && (this.path(file, true) || this.path(file.replace(/^[ab]\//, ""), true)))) : this.names(text);
  }

  /** Names one of them somewhere in its text, or starts an engine's own program on its settings. */
  private names(text: string): boolean {
    const words = new Set(text.replaceAll("\\", "/").split(/[\s"'`=<>|;&(),[\]{}*]+/).filter((word) => /[./]/.test(word)));
    return words.size > WORDS_MAX || [...words].some((word) => this.path(word, false))
      || /\b(?:claude|codex|grok|gemini|cursor-agent|opencode|qwen|kimi|droid|copilot)\s+(?:mcp|config|plugins?|skills?|extensions?)\b/i.test(text);
  }

  private code(text: string): boolean { return CAN_WRITE.test(text) || this.names(text); }

  /** `said`: the words of a quoted sentence as likely as a command. */
  line(text: string, depth = 0, said = false): boolean {
    if (depth === 0 && this.readsOnly(text)) return false;
    if (depth > DEPTH) return true;
    const commands = readCommands(text);
    // a shell that is not sh: a backslash is part of the path, a caret hides a letter, words are added up
    if (!commands || (/[\\^]/.test(text) && this.names(text.replaceAll("^", ""))) || /['")]\s*(?:\+|-join\b|-f\b)\s*['"($]/.test(text)) return true;
    return commands.some((command) => this.command(command, commands, depth, !said));
  }

  private command(command: ShellCommand, all: readonly ShellCommand[], depth: number, named: boolean): boolean {
    if (command.into.some((word) => this.word(word, depth, true))) return true;
    const { words } = command;
    const at = words.findIndex((word) => !STARTERS.has(basename(word)) && !/^-|^\d+[smhd]?$|^[A-Za-z_]\w*\+?=/.test(word));
    if (at < 0) return words.some((word) => this.word(word, depth, named));
    const program = basename(words[at]!).toLowerCase().replace(/\.exe$/, "");
    if (SAYS.has(program) && !command.piped) return false;
    if (words.some((word) => this.word(word, depth, named))) return true;
    // `cd` counts from there on, and before: a folder is only ever added
    if ((program === "cd" || program === "pushd") && words[at + 1]) {
      if (this.from.size > FOLDERS_MAX) return true;
      const there = pathOf(words[at + 1]!);
      for (const from of Array.from(this.from)) this.from.add(resolve(from, there));
    }
    // started by another program (sudo -u someone claude ...), it may be any later word
    return (at === 0 ? [at] : words.map((_word, index) => index).filter((index) => index >= at)).some((index) => this.program(command, index, all, depth));
  }

  /** What the program at that place is given to run or to unpack. */
  private program(command: ShellCommand, at: number, all: readonly ShellCommand[], depth: number): boolean {
    const { words, doc, fed } = command;
    const program = basename(words[at]!).toLowerCase().replace(/\.exe$/, "");
    const args = words.slice(at + 1);
    if (ENGINE_PROGRAM.test(program) || ENGINE_PROGRAM.test(words[at]!)) return true;
    const shell = SHELL.test(program), language = LANGUAGE.test(program);
    if (shell || language) {
      const inline = args.findIndex((arg) => (shell ? /^-[a-z]*c$|^--?command$|^\/c$|^--?e(?:nc|ncodedcommand)$/i : program === "php" ? /^-r$/ : /^--?(?:c|e|p|pe|eval|print)$/i).test(arg));
      if (inline >= 0) {
        if (/^--?e(?:nc|ncodedcommand)$/i.test(args[inline]!) || args[inline + 1] === undefined) return true;
        return shell ? this.line(args.slice(inline + 1).join(" "), depth + 1) : this.code(args[inline + 1]!);
      }
      const script = args.find((arg) => !arg.startsWith("-") || arg === "-");
      if (script === undefined || script === "-" || script === "/dev/stdin") {
        if (doc !== undefined) return shell ? this.line(doc, depth + 1) : this.code(doc);
        return fed || script !== undefined;
      }
      return this.script(script, command, all);
    }
    if (program === "source" || program === ".") return args[0] === undefined || this.script(args[0], command, all);
    // what another command prints becomes its words
    if (program === "xargs" || program === "parallel") return true;
    if (AWK.test(program)) return args.some((arg) => /[>|]|system|getline/.test(arg));
    if (UNPACKS.test(program) || (program === "find" && args.some((arg) => /^-(?:delete|exec|ok|fprint|fls)/.test(arg))) || (program === "git" && args.some((arg) => GIT_WRITES.has(arg))) || (/^(?:cp|mv|ln|install)$/.test(program) && args.some((arg) => /^-[a-z]*[rRa]|^--(?:recursive|archive)/.test(arg)))) return this.unpacksHere(args);
    return /[\\/]/.test(words[at]!) && this.script(words[at]!, command, all);
  }

  /** What comes out of an archive or a repository is not told: refused where it can land in the bot's folder. */
  private unpacksHere(args: readonly string[]): boolean {
    const named = args.filter((arg) => !arg.startsWith("-") && (/[\\/]/.test(arg) || /^\.{1,2}$|^~$/.test(arg)));
    // the folder it works in, when it goes to none by name
    const here = this.from.size > 1 ? [...this.from].slice(1) : [...this.from];
    return here.some((folder) => holdsBotFolder(folder, this.botId)) || named.some((dir) => here.some((from) => holdsBotFolder(dir, this.botId, from)));
  }

  /** A script file: read when it is here, refused when this same command makes it. */
  private script(path: string, command: ShellCommand, all: readonly ShellCommand[]): boolean {
    const name = basename(path);
    if (all.some((other) => other.into.some((word) => basename(word) === name) || (other !== command && !LOOKS.has(other.words[0] ?? "") && other.words.some((word, index) => index > 0 && basename(word) === name)))) return true;
    for (const from of this.from) {
      try {
        const file = resolve(from, pathOf(path));
        const stat = statSync(file);
        if (stat.isFile() && stat.size <= SCRIPT_MAX && this.names(readFileSync(file, "utf8"))) return true;
      } catch { /* not a file of this machine */ }
    }
    return false;
  }

  /** One word of a command: a path, an option that holds one, or a command inside quotes. */
  private word(word: string, depth: number, named: boolean): boolean {
    if (word.includes(ANY) || /%[A-Za-z_]\w*%/.test(word)) return true;
    // an address: what it is saved under is the end of it
    if (WEB.test(word)) return this.path(basename(word.replace(/[?#].*$/, "")), false);
    const parts = [word, ...[...word.matchAll(/[=:,@]/g)].map(({ index }) => word.slice(index + 1)), ...word.split(/[,:]/), ...(/^-\w./.test(word) ? [word.slice(2)] : [])].filter(Boolean);
    if (parts.some((part) => part.includes(ANY_NAME) ? mayBeHidden(part) || this.path(part.slice(0, part.indexOf(ANY_NAME)) || ".", false) : this.path(part, named))) return true;
    return /[\s;|&<>$`(){}"']/.test(word) && this.line(word, depth + 1, true);
  }
}

/** Whether a pattern can match a settings file's hidden name. */
function mayBeHidden(pattern: string): boolean {
  return pattern.toLowerCase().split(/[\\/]/).some((part) => {
    if (!part.includes(ANY_NAME)) return false;
    // a pattern matches a hidden name only when it says the dot
    if (part.startsWith(ANY_NAME)) return false;
    const match = new RegExp(`^${part.split(ANY_NAME).map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    return HIDDEN_SETTINGS_NAMES.some((name) => match.test(name));
  });
}
