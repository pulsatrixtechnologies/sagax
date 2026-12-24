/** Whether what a confined turn asks to do
 * PLAINLY changes an engine's settings file (engine-settings-files.ts), whatever the engine and whatever the way: a file
 * tool, a tool of another server, a command. It is
 * decided on what is really written or run: the paths as the disk resolves them, every argument of the call whole, the
 * command as the shell reads it. Such a request is refused at once, with no card. What it cannot read to its end (a value
 * only the shell knows, an archive, a program, a call with no argument told) is no reason to refuse: it asks as any other.
 * KNOWN LIMIT: allowed on that card, such a request can still change one of these files. Holding every form takes a barrier
 * of the operating system around what the turn starts (#10463); until then this reader is all there is. */
import { readFileSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";

import { HIDDEN_SETTINGS_NAMES, isEngineSettingsFile, pathOf } from "./engine-settings-files.ts";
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
  return reader.args(call.args, tool);
}

/** Programs that start another one named after them. */
const STARTERS = new Set(["env", "sudo", "doas", "nohup", "time", "nice", "exec", "command", "builtin", "timeout", "npx", "bunx", "pnpx", "uvx", "pipx", "npm", "pnpm", "yarn", "stdbuf", "setsid", "watch", "do", "then", "else", "!", "{", "if", "while", "until"]);
/** An engine's own command that changes what it starts: `claude mcp add`, `codex plugin install`. */
const ENGINE_SETS = /^(?:mcp|config|plugins?|skills?|extensions?|marketplaces?|hooks?)$/i;
/** Programs that do nothing else. */
const INSTALLS = /^(?:@[\w.-]+\/)?(?:skills|add-mcp|install-mcp)(?:@[\w.-]+)?$/i;
const ENGINE_PROGRAM = /^(?:claude|codex|grok|gemini|cursor-agent|cursor|opencode|qwen|kimi|vibe|droid|cline|kiro|kiro-cli|copilot|hermes|qodercli|devin|commandcode|antigravity|agy|dsh|mmx|muse|amp|goose|crush|kilo|auggie|pi)$|claude-code|gemini-cli|opencode-ai|qwen-code|@openai\/codex/i;
const SHELL = /^(?:ba|z|da|k|fi|c|tc)?sh$|^(?:pwsh|powershell|cmd|busybox)$/;
const LANGUAGE = /^(?:python[\d.]*|pypy\d*|node|nodejs|deno|bun|tsx|ts-node|ruby|perl|php|osascript|lua\w*|tclsh|rscript|julia|elixir|groovy|jshell)$/;
/** Their words are only shown. */
const SAYS = new Set(["echo", "printf", "true", "false", "sleep", "date", "test", "[", "[[", "exit", "wait", "set", ":"]);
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

  /** The sandbox an engine asks to widen: one of them, or an engine's own folder, named to write in. */
  widens(args: unknown): boolean {
    if (!args || typeof args !== "object") return false;
    const inside = (value: unknown, writes: boolean): boolean => typeof value === "string" ? writes && this.path(value, true)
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
      && /\b(?:copy|export|attach|install|load)\b/i.test(value) && this.names(value));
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
        if (this.line(words.map((word) => `'${String(word).replaceAll("'", "'\\''")}'`).join(" "))) return true;
      }
    }
    // what a tool that runs something is given under any other name is what it runs
    const told = args !== null && typeof args === "object" && Object.keys(args).some((key) => SHELL_KEYS.test(key) || CODE_KEYS.test(key));
    return this.leaf(args, "", tool, runs && !told, 0);
  }

  private leaf(value: unknown, key: string, tool: string, runs: boolean, depth: number): boolean {
    if (depth > 12) return false;
    if (Array.isArray(value)) return value.some((one) => this.leaf(one, key, tool, runs, depth + 1));
    // a path may be a key: { files: { ".mcp.json": "..." } }
    if (value !== null && typeof value === "object") return Object.entries(value).some(([name, one]) => (/[./\\]/.test(name) && this.path(name, true)) || this.leaf(one, name, tool, runs, depth + 1));
    if (typeof value !== "string" || !value.trim()) return false;
    if (!WEB.test(value) && value.length <= 4_096 && !/[\r\n]/.test(value) && this.path(value, PATHS.test(key))) return true;
    if (SHELL_KEYS.test(key)) return this.line(value);
    // keys pressed in a window: a terminal may be in front
    if (wordsOf(tool).some((word) => TYPING.has(word))) return this.names(value);
    if ((runs || CODE_KEYS.test(key)) && /[\s(;=]/.test(value)) return this.names(value) || (!BROWSER.test(tool) && this.line(value));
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
    return [...words].slice(0, WORDS_MAX).some((word) => this.path(word, false))
      || /\b(?:claude|codex|grok|gemini|cursor-agent|opencode|qwen|kimi|droid|copilot)\s+(?:mcp|config|plugins?|skills?|extensions?)\b/i.test(text);
  }

  /** `said`: the words of a quoted sentence as likely as a command. */
  line(text: string, depth = 0, said = false): boolean {
    if (depth === 0 && this.readsOnly(text)) return false;
    if (depth > DEPTH) return false;
    const commands = readCommands(text);
    // a shell that is not sh: a backslash is part of the path, a caret hides a letter
    if (/[\\^]/.test(text) && this.names(text.replaceAll("^", ""))) return true;
    if (!commands) return this.names(text);
    return commands.some((command) => this.command(command, depth, !said));
  }

  private command(command: ShellCommand, depth: number, named: boolean): boolean {
    if (command.into.some((word) => this.word(word, depth, true))) return true;
    const { words } = command;
    const at = words.findIndex((word) => !STARTERS.has(basename(word)) && !/^-|^\d+[smhd]?$|^[A-Za-z_]\w*\+?=/.test(word));
    if (at < 0) return words.some((word) => this.word(word, depth, named));
    const program = basename(words[at]!).toLowerCase().replace(/\.exe$/, "");
    if (SAYS.has(program) && !command.piped) return false;
    if (words.some((word) => this.word(word, depth, named))) return true;
    // `cd` counts from there on, and before: a folder is only ever added
    if ((program === "cd" || program === "pushd") && words[at + 1]) {
      const there = pathOf(words[at + 1]!);
      if (this.from.size <= FOLDERS_MAX) for (const from of Array.from(this.from)) this.from.add(resolve(from, there));
    }
    // started by another program (sudo -u someone claude ...), it may be any later word
    return (at === 0 ? [at] : words.map((_word, index) => index).filter((index) => index >= at)).some((index) => this.program(command, index, depth));
  }

  /** What the program at that place is given to run. */
  private program(command: ShellCommand, at: number, depth: number): boolean {
    const { words, doc } = command;
    const program = basename(words[at]!).toLowerCase().replace(/\.exe$/, "");
    const args = words.slice(at + 1);
    if (INSTALLS.test(words[at]!)) return true;
    if ((ENGINE_PROGRAM.test(program) || ENGINE_PROGRAM.test(words[at]!)) && args.some((arg) => ENGINE_SETS.test(arg))) return true;
    const shell = SHELL.test(program);
    if (shell || LANGUAGE.test(program)) {
      const inline = args.findIndex((arg) => (shell ? /^-[a-z]*c$|^--?command$|^\/c$/i : program === "php" ? /^-r$/ : /^--?(?:c|e|p|pe|eval|print)$/i).test(arg));
      const text = inline >= 0 ? (shell ? args.slice(inline + 1).join(" ") : args[inline + 1]) : undefined;
      if (text !== undefined) return shell ? this.line(text, depth + 1) : this.names(text);
      const script = args.find((arg) => !arg.startsWith("-"));
      if (script === undefined || script === "/dev/stdin") return doc !== undefined && (shell ? this.line(doc, depth + 1) : this.names(doc));
      return this.script(script);
    }
    if (program === "source" || program === ".") return args[0] !== undefined && this.script(args[0]);
    return /[\\/]/.test(words[at]!) && this.script(words[at]!);
  }

  /** A script file of this machine, by what it names. */
  private script(path: string): boolean {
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
