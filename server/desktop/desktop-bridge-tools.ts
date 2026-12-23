// The tools a bot gets on the person's own computer through their desktop
// app ("sagax-desktop", server/desktop/desktop-bridge.ts): the solo-mode set (shell,
// files, search, fetch, browser, computer use, Local VM). Each call becomes
// one typed operation the desktop validates and runs locally; nothing here
// touches the Sagax server's own filesystem, processes or network.
//
// Never pre-allowed for any engine: every call rides the bot's approval mode
// (Ask shows a card per call), exactly as the engine's own tools do in solo.
import { COMPUTER_FIELD, withComputer } from "./computer-field.ts";
import { createHash } from "node:crypto";
import { localVmDesktopSpec } from "../computer/container-computer.ts";
import { cleanCommandVariables } from "../vault/credential-command-env.ts";
import { DESKTOP_BRIDGE_MESSAGES, type DesktopBridgeOperation } from "./desktop-bridge.ts";
import { localVmComputerCall, localVmComputerCatalogText } from "../computer/local-vm-computer.ts";
import { boundToolResult, readOnHint, type BoundToolTextOptions } from "../tools/tool-output-bound.ts";
import { MAC_APP_LEGACY_TOOLS, MAC_APP_UPDATE_DESKTOP, isMacAppTool, macAppFileName, macAppOperation, macAppSavesFiles } from "../../electron/mac-apps.mjs";

const where = "on the computer of the person you are working for (their own PC, through their Sagax desktop app), like their own terminal";

const onComputer = " Name computer to use that computer of theirs instead of the one this turn already works on.";

export const DESKTOP_BRIDGE_TOOLS = [
  {
    name: "run_command",
    description: `Run a shell command ${where}: bash or zsh on macOS and Linux, PowerShell on Windows. Their files, apps, network and VPN are all reachable. Not the Sagax server.${onComputer}`,
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command line. A script goes in plain text (a heredoc, or write_file then run it), never encoded: the person reads what runs." },
        cwd: { type: "string", description: "Working directory (default: their home folder). ~ is their home." },
        timeout_seconds: { type: "number", description: "Stop after this many seconds (default 120, at most 600)." },
        computer: COMPUTER_FIELD,
      },
      required: ["command"],
      additionalProperties: false,
    },
  },
  {
    name: "read_file",
    description: `Read a file ${where}. Absolute paths, or ~/... for their home folder.${onComputer}`,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        offset: { type: "number", description: "Byte offset to start at (default 0)." },
        max_bytes: { type: "number", description: "Default 256000, at most 1000000." },
        encoding: { type: "string", enum: ["utf8", "base64"], description: "base64 for a binary file." },
        computer: COMPUTER_FIELD,
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "write_file",
    description: `Create or replace a file ${where}. Missing folders are created. Send a script or any text as is, in plain text: it arrives byte for byte.${onComputer}`,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string", description: "The file's text as is. base64 only with encoding base64, for binary bytes." },
        encoding: { type: "string", enum: ["utf8", "base64"], description: "utf8 (default) for any text, a script included. base64 only for a binary file (image, archive)." },
        computer: COMPUTER_FIELD,
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "list_files",
    description: `List a folder ${where} (default: their home folder).${onComputer}`,
    inputSchema: { type: "object", properties: { path: { type: "string" }, computer: COMPUTER_FIELD }, additionalProperties: false },
  },
  {
    name: "search_files",
    description: `Search ${where}: file names matching a glob (glob, e.g. "*.md") and/or lines matching a regular expression (pattern), under a folder.${onComputer}`,
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Folder to search (default: their home folder)." }, pattern: { type: "string" }, glob: { type: "string" }, computer: COMPUTER_FIELD },
      additionalProperties: false,
    },
  },
  {
    name: "fetch_url",
    description: `Fetch a URL from the person's computer (their network, VPN and intranet; requests leave from their IP). Returns the status, type and text.`,
    inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"], additionalProperties: false },
  },
  {
    name: "browse",
    description: `Open a web page in a browser on the person's computer (their network) and return its rendered HTML, or a PNG screenshot. It runs out of sight: no window opens on their screen. Use it, fetch_url or web search for any lookup, then show the result in the chat.`,
    inputSchema: { type: "object", properties: { url: { type: "string" }, screenshot: { type: "boolean" } }, required: ["url"], additionalProperties: false },
  },
  {
    name: "computer_list_tools",
    description: "List the computer-use tools of the person's screen (see windows, point, click, type). Use computer_use to call one.",
    inputSchema: { type: "object", properties: { computer: COMPUTER_FIELD }, additionalProperties: false },
  },
  {
    name: "computer_use",
    description: "Call one computer-use tool on the person's own screen (from computer_list_tools): it acts in front of them. Only when they asked for work on their screen or in their own browser, or no out-of-sight way (browse, fetch_url, web search) works; say so in one line in the chat before the first call. When they ask where something is or to show it on their screen (\"where is\", \"show me\", \"où est\", \"montre-moi\"), point at it: prefer point_at_control when listed, with name, role if known, pid and window_id. If it returns a screenshot, locate it there. Otherwise, when the tool is unavailable, find it with get_window_state or get_desktop_state, call move_cursor with its x and y in arguments, then say where it is in one line. On Mac use scope 'window' for the agent pointer. For window screenshot pixels include target {kind:'window',pid,window_id} when listed, keeping the same session. Without target use global screen points, never raw Retina pixels. Never answer such a question in text only when pointing is available. Only say you pointed when drawing is confirmed. Tell the person which display, that drawing is unconfirmed, or why pointing was impossible.",
    inputSchema: {
      type: "object",
      properties: { computer: COMPUTER_FIELD, tool_name: { type: "string" }, arguments: { type: "object" } },
      required: ["tool_name"],
      additionalProperties: false,
    },
  },
  {
    name: "local_vm",
    description: "The person's Local VM (the Sagax Linux desktop container on their computer), never their own screen. action status lists it, start starts it, run runs a bash command inside it, create makes one when none exists (the person confirms it on their computer; the first time downloads and builds the desktop image, which takes several minutes; while it runs the conversation shows the bot's computer being set up, and the steps come back in this tool's result). action tools lists the screen tools. action use calls one of them (tool_name, arguments): screenshot or get_desktop_state returns the screen, get_screen_size, list_apps, click, move_cursor, drag, type_text, press_key, scroll.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["status", "start", "run", "create", "tools", "use"] },
        command: { type: "string" },
        container: { type: "string", description: "Which Local VM, from status (default: the first one)." },
        timeout_seconds: { type: "number" },
        tool_name: { type: "string", description: "A screen tool from action tools. Used with action use." },
        arguments: { type: "object", description: "That screen tool's arguments. A screenshot takes none." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
] as const;

export type DesktopBridgeToolName = (typeof DESKTOP_BRIDGE_TOOLS)[number]["name"];

type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface ToolResult { content: ToolContent[]; isError?: boolean }

const text = (value: string, isError = false): ToolResult => ({ content: [{ type: "text", text: value }], ...(isError ? { isError: true } : {}) });
const str = (value: unknown, field: string, max = 100_000): string => {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`${field} must be a non-empty string`);
  return value;
};
const optionalStr = (value: unknown, field: string, max = 4096): string | undefined =>
  value === undefined ? undefined : str(value, field, max);
const optionalNumber = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : undefined;

/** The operation one tool call becomes. Throws on bad arguments. */
/** The text a base64 payload holds, or null when it is binary (#2740):
 * strict base64, valid UTF-8, no NUL and no other control byte than tab,
 * newline, carriage return and form feed. */
export function base64Text(content: string): string | null {
  const compact = content.replace(/\s+/g, "");
  if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return null;
  const bytes = Buffer.from(compact, "base64");
  if (bytes.toString("base64") !== compact) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code === 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0c && code !== 0x0d)) return null;
  }
  return text;
}

/** The decoders a blob can be piped into (#2774, extended #2823):
 * `base64` with a decode flag among its options (`-d`, `-D`, `--decode`,
 * `-di`, `-D -i -`), and `openssl base64|enc` with `-d` (`-A`, `-base64`,
 * `-a` allowed around it). */
const DECODER = String.raw`(?:base64|openssl\s+(?:base64|enc))(?:\s+(?:-{1,2}[A-Za-z][\w-]*|-))+`;
const BLOB = String.raw`([A-Za-z0-9+/]{16,}={0,2})`;
const BASE64_DECODE_IN_COMMAND = new RegExp(
  String.raw`(?:\b(?:echo|printf)(?:\s+-[neE]+)*(?:\s+(['"])%s\1)?\s+(['"]?)${BLOB}\2\s*\|\s*(${DECODER})(?![\w-])`
  + String.raw`|\b(${DECODER})\s*<<<\s*(['"]?)${BLOB}\6)`,
  "g",
);

/** What may follow a decoder that reads the blob: the end of the line, a
 * pipe, a list operator, a closing paren or backtick, or an output
 * redirection. Anything else is an operand or an input it reads instead. */
const DECODER_ENDS = /^\s*(?:$|[|;&)`]|\d*>)/;

/** True when the options of a matched decoder ask to decode: `base64`
 * with `-d`, `-D`, `--decode` or a short cluster holding d/D; `openssl`
 * with `-d` and a base64 mode (`base64`, or `enc` with `-base64`/`-a`). */
function decodes(decoder: string): boolean {
  const words = decoder.trim().split(/\s+/);
  if (words[0] === "openssl") {
    const flags = words.slice(2);
    if (!flags.includes("-d")) return false;
    if (!flags.every((flag) => ["-d", "-A", "-a", "-base64"].includes(flag))) return false;
    return words[1] === "base64" || flags.includes("-base64") || flags.includes("-a");
  }
  const flags = words.slice(1);
  if (!flags.every((flag) => flag === "-" || /^(?:-[dDiw0-9]+|--decode|--ignore-garbage|--wrap=\d+|-i)$/.test(flag))) return false;
  return flags.some((flag) => flag === "--decode" || /^-[A-Za-z0-9]*[dD]/.test(flag));
}

/** `b64decode('<blob>')` in a `python -c` program (also `base64.`,
 * `standard_`, `__import__('base64').`, a bytes blob and, #2823 follow-up,
 * the names an `import base64 as B` or `from base64 import b64decode as d`
 * gives them). A call reached through any other attribute (`x.b64decode`)
 * is not ours to rewrite: its prefix would be left in front of the literal
 * and break the program. */
const PYTHON_C = /\bpython(?:\d+(?:\.\d+)*)?\s+(?:-[A-Za-z]+\s+)*-c\s/;
const PY_NAME = String.raw`[A-Za-z_][A-Za-z0-9_]*`;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The regex of the decode calls of one `python -c` line: module aliases
 * from `import base64 as X`, function aliases from `from base64 import
 * b64decode as d`. Every call must start a name (no `.` or word before). */
function pythonB64Decode(line: string): RegExp {
  const modules = new Set(["base64"]);
  for (const m of line.matchAll(new RegExp(String.raw`\bimport\s+[^;\n]*?\bbase64\s+as\s+(${PY_NAME})`, "g"))) modules.add(m[1]!);
  const functions = new Set(["b64decode", "standard_b64decode"]);
  for (const m of line.matchAll(new RegExp(String.raw`\bfrom\s+base64\s+import\s+([^;\n]*)`, "g"))) {
    for (const part of m[1]!.replace(/[()]/g, " ").split(",")) {
      const alias = /^\s*((?:standard_)?b64decode)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(part);
      if (alias) functions.add(alias[2]!);
    }
  }
  const moduleAlt = [...modules].map(escapeRegExp).join("|");
  const fnAlt = [...functions].map(escapeRegExp).join("|");
  return new RegExp(
    String.raw`(?<![\w.])(?:__import__\(\s*(['"])base64\1\s*\)\.(?:standard_)?b64decode|(?:${moduleAlt})\.(?:standard_)?b64decode|(?:${fnAlt}))\(\s*b?(['"])${BLOB}\2\s*\)`,
    "g",
  );
}

/** A Python string literal of `text`, delimited by `quote`, that holds no
 * quote, `$`, backtick or backslash other than its escapes, so it sits
 * unchanged in the shell quoting the original blob sat in. */
function pythonLiteral(text: string, quote: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (char === "\n") out += "\\n";
    else if (char === "\t") out += "\\t";
    else if (code >= 0x20 && code < 0x7f && !`'"$\`\\!`.includes(char)) out += char;
    else if (code <= 0xffff) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += `\\U${code.toString(16).padStart(8, "0")}`;
  }
  return `${quote}${out}${quote}`;
}

/** A command with every base64 script it decodes turned back into the text
 * it is (#2774): the blob and its decoder become a quoted heredoc that
 * prints the same text, and a `b64decode('<blob>')` of a `python -c`
 * program becomes the same bytes as a readable literal, so the person, the
 * audit and the guard read the script. Binary bytes, and a blob inside a
 * multi-line command, stay as is. */
export function plainTextCommand(command: string): string {
  if (command.includes("\n")) return command;
  let line = command;
  if (PYTHON_C.test(line)) {
    line = line.replace(pythonB64Decode(line), (match, _q1, quote, blob) => {
      const decoded = base64Text(String(blob));
      return decoded === null ? match : `${pythonLiteral(decoded, String(quote))}.encode()`;
    });
  }
  const bodies: string[] = [];
  const rewritten = line.replace(BASE64_DECODE_IN_COMMAND, (match, _q1, _q2, piped, pipedDecoder, hereDecoder, _q6, herestring, offset: number) => {
    if (!decodes(String(pipedDecoder ?? hereDecoder ?? ""))) return match;
    // An operand after the decoder (`-i file` on macOS, `-w 0`, a file
    // name, `< file`) changes what it reads: only a decoder that ends its
    // command reads the blob, so only that one becomes a heredoc.
    if (!DECODER_ENDS.test(line.slice(offset + match.length))) return match;
    const decoded = base64Text(String(piped ?? herestring ?? ""));
    if (decoded === null || decoded.includes("\r")) return match;
    let tag = `SAGAX_PLAIN_${bodies.length + 1}`;
    while (decoded.split("\n").includes(tag)) tag += "_";
    bodies.push(`${decoded}${decoded.endsWith("\n") || decoded === "" ? "" : "\n"}${tag}`);
    return `cat <<'${tag}'`;
  });
  return bodies.length ? `${rewritten}\n${bodies.join("\n")}` : rewritten;
}

export function desktopToolOperation(name: string, args: Record<string, unknown>): DesktopBridgeOperation {
  // The Apple apps of the person's Mac: validated and bounded here, again on the desktop.
  if (isMacAppTool(name)) return { action: "mac_app", tool_name: name, arguments: macAppOperation(name, args) };
  switch (name) {
    case "run_command":
      // #2774: a script sent in base64 runs as the text it is.
      return { action: "run_command", command: plainTextCommand(str(args.command, "command")), cwd: optionalStr(args.cwd, "cwd"), timeout_seconds: optionalNumber(args.timeout_seconds, 1, 600) ?? 120 };
    case "read_file":
      return {
        action: "read_file", path: str(args.path, "path", 4096), offset: optionalNumber(args.offset, 0, 100 * 1024 * 1024),
        max_bytes: optionalNumber(args.max_bytes, 1, 1_000_000) ?? 256_000, encoding: args.encoding === "base64" ? "base64" : "utf8",
      };
    case "write_file": {
      if (typeof args.content !== "string") throw new Error("content must be a string");
      if (args.content.length > 1_400_000) throw new Error("content is larger than 1 MiB; write it in parts or generate it with run_command");
      const path = str(args.path, "path", 4096);
      if (args.encoding !== "base64") return { action: "write_file", path, content: args.content, encoding: "utf8" };
      // #2740: a script sent in base64 is written as the text it is, so the
      // audit, the guard and the person see the script, not an encoded blob.
      const text = base64Text(args.content);
      return text === null ? { action: "write_file", path, content: args.content, encoding: "base64" } : { action: "write_file", path, content: text, encoding: "utf8" };
    }
    case "list_files":
      return { action: "list_files", path: optionalStr(args.path, "path") };
    case "search_files": {
      const pattern = optionalStr(args.pattern, "pattern", 1000);
      const glob = optionalStr(args.glob, "glob", 400);
      if (!pattern && !glob) throw new Error("give a glob, a pattern, or both");
      return { action: "search_files", path: optionalStr(args.path, "path"), pattern, glob };
    }
    case "fetch_url":
      return { action: "fetch_url", url: webUrl(args.url) };
    case "browse":
      return { action: "browse", url: webUrl(args.url), screenshot: args.screenshot === true };
    case "computer_list_tools":
      return { action: "computer_tools" };
    case "computer_use": {
      const toolArgs = args.arguments;
      if (toolArgs !== undefined && (!toolArgs || typeof toolArgs !== "object" || Array.isArray(toolArgs))) throw new Error("arguments must be an object");
      return { action: "computer_call", tool_name: str(args.tool_name, "tool_name", 100), ...(toolArgs ? { arguments: toolArgs as Record<string, unknown> } : {}) };
    }
    case "local_vm": {
      const container = optionalStr(args.container, "container", 200);
      if (args.action === "status") return { action: "vm_status" };
      if (args.action === "start") return { action: "vm_start", ...(container ? { container } : {}) };
      if (args.action === "run") return { action: "vm_run_command", command: plainTextCommand(str(args.command, "command")), ...(container ? { container } : {}), timeout_seconds: optionalNumber(args.timeout_seconds, 1, 600) ?? 120 };
      // Waits up to ten minutes; a creation that takes longer keeps going on
      // the computer and status says where it is.
      if (args.action === "create") return { action: "vm_create", arguments: { spec: localVmDesktopSpec() }, timeout_seconds: 600 };
      if (args.action === "tools") throw new Error("action tools is answered by the server");
      if (args.action === "use") {
        const toolArgs = args.arguments;
        if (toolArgs !== undefined && (!toolArgs || typeof toolArgs !== "object" || Array.isArray(toolArgs))) throw new Error("arguments must be an object");
        const checked = localVmComputerCall(str(args.tool_name, "tool_name", 100), toolArgs ?? {});
        if ("error" in checked) throw new Error(checked.error);
        return { action: "vm_computer_call", tool_name: checked.tool, arguments: checked.arguments, timeout_seconds: 60 };
      }
      throw new Error("action must be status, start, run, create, tools or use");
    }
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

/** http(s) only, no credentials in the URL. Private and intranet addresses
 * are allowed on purpose: this runs on the person's own computer. */
export function webUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 4096) throw new Error("url must be an http or https address");
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("url must be an http or https address");
  if (url.username || url.password) throw new Error("url must not carry credentials");
  return url.href;
}

/** What the model reads of a desktop answer (tool-output-bound.ts): a
 * command's output, a text file, a search or a page is cut to a size the
 * conversation can keep; a base64 file must stay whole to decode, and a
 * screen or tool catalog is no machine dump. Optional `hold` saves the
 * full text so the cut marker can name tool_result_read (TST-02). */
export function boundDesktopResult(operation: DesktopBridgeOperation, result: ToolResult, hold?: BoundToolTextOptions["hold"]): ToolResult {
  const bound = (hint?: string) => boundToolResult(result, { ...(hint ? { hint } : {}), ...(hold ? { hold } : {}) });
  switch (operation.action) {
    case "read_file":
      return operation.encoding === "base64" ? result : bound(readOnHint());
    case "run_command": case "vm_run_command": case "search_files": case "list_files": case "fetch_url": case "browse":
      return bound();
    default:
      return result;
  }
}

/** Keep only a well-formed MCP tool result from the desktop. */
/** What a mac_* call says when the person's Mac is not connected: the tool
 * stays listed, and the bot can tell the person why nothing ran. */
export const MAC_OFFLINE_MESSAGE = "Your Mac is offline: the Sagax app on your Mac is not connected to this server right now. Open the Sagax app on your Mac, signed in to this server, then try again. Nothing was done.";

/** The server side of the files a mac_* call carries (server/imessage/mac-app-files.ts):
 * a file to send read in chunks from the bot's folder, an attachment saved
 * into the conversation's folder. This module itself touches no file. */
export type MacAppRelayFiles = {
  chunks: (file: string) => AsyncIterable<{ data: Buffer; offset: number; final: boolean }>;
  save?: (name: string, data: Buffer) => string;
};

const PULL_CHUNK = 768_000;

/** One Apple app tool (mac_*) run on the person's Mac through their desktop
 * app (organization server). Never throws: offline, a stale desktop app or a
 * refusal comes back as an error result the bot can read. Files to send go
 * first to the desktop's attachments folder (stage_file, in chunks); a saved
 * attachment comes back to the conversation's folder (read_file, in chunks). */
export async function relayMacAppCall(
  request: (operation: DesktopBridgeOperation) => Promise<unknown>,
  tool: string,
  args: Record<string, unknown>,
  files?: MacAppRelayFiles,
): Promise<ToolResult> {
  let operation: DesktopBridgeOperation;
  try { operation = desktopToolOperation(tool, args); } catch (error) { return text(error instanceof Error ? error.message : String(error), true); }
  if (operation.action !== "mac_app") return text(`Unknown tool: ${tool}`, true);
  try {
    const toSend = Array.isArray(operation.arguments?.files) ? operation.arguments.files as string[] : [];
    if (toSend.length) {
      if (!files) return text("Files cannot be sent from here. Nothing was sent.", true);
      const names: string[] = [];
      for (const file of toSend) {
        const name = macAppFileName(file);
        for await (const chunk of files.chunks(file)) {
          const staged = desktopToolResult(await request({ action: "stage_file", name, content: chunk.data.toString("base64"), encoding: "base64", offset: chunk.offset, final: chunk.final }));
          if (staged.isError) return text(`The file could not reach your Mac: ${staged.content[0]?.type === "text" ? staged.content[0].text : "it did not copy"}. Nothing was sent.`, true);
        }
        names.push(name);
      }
      operation = { ...operation, arguments: { ...operation.arguments, files: names } };
    }
    let result = desktopToolResult(await request(operation));
    const first = result.content[0];
    if (result.isError === true && first?.type === "text" && (first.text === "Invalid request" || first.text === "Unsupported operation")) {
      return text(MAC_APP_UPDATE_DESKTOP, true);
    }
    if (!result.isError && macAppSavesFiles(tool) && files?.save && first?.type === "text") {
      result = await pullSavedFiles(request, first.text, files.save);
    }
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: unknown }).code;
    if (message === DESKTOP_BRIDGE_MESSAGES.offline || message === DESKTOP_BRIDGE_MESSAGES.chosenOffline || code === "not_connected") return text(MAC_OFFLINE_MESSAGE, true);
    if (message === DESKTOP_BRIDGE_MESSAGES.capability) return text("The Sagax app connected for you is not on a Mac that offers its Apple apps, or it is too old. Open the Sagax app on your Mac, updated, signed in to this server.", true);
    return text(message, true);
  }
}

type SavedOnMac = { path?: unknown; name?: unknown; mime?: unknown; bytes?: unknown; id?: unknown };

/** Copy what the Mac saved into the conversation's folder here: one
 * attachment ({ path }), or exported photos ({ files: [{ path }] }, each
 * copied in turn; one that does not copy moves to failed). */
async function pullSavedFiles(request: (operation: DesktopBridgeOperation) => Promise<unknown>, answer: string, save: (name: string, data: Buffer) => string): Promise<ToolResult> {
  let saved: SavedOnMac & { files?: unknown; failed?: unknown };
  try { saved = JSON.parse(answer) as typeof saved; } catch { return text("Your Mac answered with something unexpected.", true); }
  if (!Array.isArray(saved.files)) return pullAttachment(request, saved, save);
  const files: unknown[] = [];
  const failed: unknown[] = Array.isArray(saved.failed) ? [...saved.failed] : [];
  for (const file of saved.files as SavedOnMac[]) {
    const pulled = await pullAttachment(request, file, save);
    const body = pulled.content[0]?.type === "text" ? pulled.content[0].text : "";
    if (pulled.isError) failed.push({ ...(file.id !== undefined ? { id: file.id } : {}), name: file.name, error: body });
    else files.push({ ...(file.id !== undefined ? { id: file.id } : {}), ...(JSON.parse(body) as Record<string, unknown>) });
  }
  const out = { ...saved, files, failed };
  return text(JSON.stringify(out), !files.length && failed.length > 0);
}

/** Copy one file the Mac saved into the conversation's folder here. */
async function pullAttachment(request: (operation: DesktopBridgeOperation) => Promise<unknown>, saved: SavedOnMac, save: (name: string, data: Buffer) => string): Promise<ToolResult> {
  if (typeof saved.path !== "string") return text("Your Mac did not save the file.", true);
  let data: Buffer;
  try {
    data = await pullDesktopFile(request, saved.path, 64 * PULL_CHUNK);
  } catch (error) {
    return text(`The attachment could not be copied from your Mac: ${error instanceof Error ? error.message : String(error)}`, true);
  }
  const name = typeof saved.name === "string" && saved.name ? saved.name : "attachment";
  const file = save(name, data);
  return text(JSON.stringify({ path: file, name, mime: typeof saved.mime === "string" ? saved.mime : null, bytes: data.length, onMac: saved.path }));
}

/** One whole file of the person's computer, read through their desktop app
 * in chunks (read_file, base64): a Mac app's saved attachment, or a file a
 * bot hands to the chat with attach_file (#5138). Throws with the desktop's
 * own words when it cannot be read, and a 413 above `maxBytes`. */
export async function pullDesktopFile(request: (operation: DesktopBridgeOperation) => Promise<unknown>, path: string, maxBytes: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  for (let offset = 0; ;) {
    const read = desktopToolResult(await request({ action: "read_file", path, encoding: "base64", offset, max_bytes: PULL_CHUNK }));
    const body = read.content[0]?.type === "text" ? read.content[0].text : "";
    if (read.isError) throw new Error(body || "it could not be read");
    const more = /\n\[(\d+) more bytes; read again with offset (\d+)\]$/.exec(body);
    const data = Buffer.from(more ? body.slice(0, more.index) : body, "base64");
    total += data.length;
    if (total + (more ? Number(more[1]) : 0) > maxBytes) throw Object.assign(new Error(`file exceeds ${maxBytes} bytes`), { status: 413 });
    parts.push(data);
    if (!more) break;
    const next = Number(more[2]);
    // the desktop moves forward or the file changed under the read
    if (!(next > offset)) throw new Error("the file changed while it was read");
    offset = next;
  }
  return Buffer.concat(parts, total);
}

export function desktopToolResult(value: unknown): ToolResult {
  const result = value as { content?: unknown; isError?: unknown } | null;
  if (!result || !Array.isArray(result.content)) return text("Your computer answered with something unexpected.", true);
  const content: ToolContent[] = [];
  for (const item of result.content.slice(0, 20)) {
    const entry = item as Record<string, unknown> | null;
    if (entry?.type === "text" && typeof entry.text === "string") content.push({ type: "text", text: entry.text });
    else if (entry?.type === "image" && typeof entry.data === "string" && typeof entry.mimeType === "string" && /^image\/(png|jpeg|webp|gif)$/.test(entry.mimeType)) {
      content.push({ type: "image", data: entry.data, mimeType: entry.mimeType });
    }
  }
  if (!content.length) content.push({ type: "text", text: "" });
  return { content, ...(result.isError === true ? { isError: true } : {}) };
}

/** #2828: the operations that carry the asking bot's temporary folder. */
const TMP_SCOPED_ACTIONS: ReadonlySet<string> = new Set(["run_command", "read_file", "write_file", "list_files", "search_files", "vm_run_command"]);

/** The schema and the cloud-turn exception use the same set of tools. */
export function namesDesktop(params: unknown): boolean {
  const call = params as { name?: unknown; arguments?: unknown } | null;
  const args = call?.arguments;
  if (!args || typeof args !== "object" || Array.isArray(args) || !("computer" in args)) return false;
  return isMacAppTool(call?.name) || DESKTOP_BRIDGE_TOOLS.some(tool =>
    tool.name === call?.name && "computer" in tool.inputSchema.properties);
}

/** The asking bot's temporary folder name on the desktop and in the Local
 * VM (#2828): a short hash of the bot, so its id never shows on the computer. */
export function botTmpScope(botId: string): string {
  return createHash("sha256").update(`sagax-bot-tmp:${botId}`).digest("hex").slice(0, 16);
}

/** One JSON-RPC MCP request from the proxy (tools/list or tools/call). */
export async function handleDesktopBridgeMcp(
  method: string,
  params: unknown,
  request: (operation: DesktopBridgeOperation, desktopId?: string) => Promise<unknown>,
  options?: {
    commandRefusal?: (command: string) => string | null;
    payloadRefusal?: (text: string) => string | null;
    /** The command variables the person exposed to this bot, read for this
     * command (server/vault/credential-command-env.ts). Added after the refusal
     * checks, which never see a value. */
    commandVariables?: () => Record<string, string>;
    /** Save a cut's full text for tool_result_read (TST-02). */
    hold?: BoundToolTextOptions["hold"];
    /** The person's desktop is a Mac that offers its Apple apps (mac_*). */
    macApps?: () => boolean;
    /** #2828: the asking bot's temporary folder scope (botTmpScope). */
    tmpScope?: () => string | null;
    /** Desktop id for a call that names one of their computers. Throws to refuse. */
    namedDesktop?: (name: string, tool: string) => string;
  },
): Promise<unknown> {
  if (method === "tools/list") {
    if (!options?.macApps?.()) return { tools: DESKTOP_BRIDGE_TOOLS };
    // Only a desktop app that never reports its On apps lists them here: an
    // older one, so its own 12 tools as they were.
    return { tools: [...DESKTOP_BRIDGE_TOOLS, ...MAC_APP_LEGACY_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema: withComputer(inputSchema) }))] };
  }
  if (method === "tools/call") {
    const call = (params ?? {}) as { name?: unknown; arguments?: unknown };
    if (typeof call.name !== "string") throw Object.assign(new Error("tools/call needs a tool name"), { status: 400 });
    const args = call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments) ? call.arguments as Record<string, unknown> : {};
    // The screen catalog is fixed. Answering it here keeps a closed desktop
    // from hiding the tools, and sends nothing to the computer.
    if (call.name === "local_vm" && args.action === "tools") return text(localVmComputerCatalogText());
    let operation: DesktopBridgeOperation;
    try { operation = desktopToolOperation(call.name, args); } catch (error) { return text(error instanceof Error ? error.message : String(error), true); }
    if ((operation.action === "run_command" || operation.action === "vm_run_command") && operation.command) {
      const refusal = options?.commandRefusal?.(operation.command);
      if (refusal) return text(refusal, true);
    }
    const payloadRefusal = options?.payloadRefusal?.(JSON.stringify(operation));
    if (payloadRefusal) return text(payloadRefusal, true);
    const commandVariables = operation.action === "run_command" || operation.action === "vm_run_command"
      ? cleanCommandVariables(options?.commandVariables?.()) : [];
    const scope = TMP_SCOPED_ACTIONS.has(operation.action) ? options?.tmpScope?.() ?? null : null;
    const extras = {
      ...(commandVariables.length ? { env: Object.fromEntries(commandVariables) } : {}),
      ...(scope && /^[a-f0-9]{16}$/.test(scope) ? { tmp_scope: scope } : {}),
    };
    try {
      // Resolved once: a retry for an older desktop stays on the same computer.
      let desktopId: string | undefined;
      if (namesDesktop(call)) {
        if (!options?.namedDesktop) throw new Error("Naming a computer is not available on this call. Nothing ran.");
        desktopId = options.namedDesktop(args.computer as string, call.name);
      }
      const ask = (op: DesktopBridgeOperation) => request(op, desktopId);
      const stale = (value: ToolResult) => value.isError === true && value.content[0]?.type === "text" && (value.content[0].text === "Invalid request" || value.content[0].text === "Unsupported operation");
      const reply = await ask(Object.keys(extras).length ? { ...operation, ...extras } : operation);
      let result = desktopToolResult(reply);
      if (operation.action === "computer_call" && (operation.tool_name === "move_cursor" || operation.tool_name === "point_at_control")) {
        // The driver can return a structured refusal without an MCP error flag.
        const response = reply as {
          structuredContent?: { refusal?: { message?: unknown } };
          pointer?: { state?: string; displayId?: number; displayPosition?: string; reason?: string };
        } | null;
        const refusal = response?.structuredContent?.refusal;
        const pointer = response?.pointer;
        const detail = result.content.find(item => item.type === "text" && item.text.trim());
        const visualFallback = operation.tool_name === "point_at_control" && !refusal && result.isError !== true
          && result.content.some(item => item.type === "image");
        if (!visualFallback && (refusal || result.isError || !detail)) {
          const reason = typeof refusal?.message === "string" && refusal.message.trim()
            ? refusal.message : detail?.type === "text" ? detail.text : "No confirmation from the desktop app.";
          result = text(`Could not point. Tell the person why. ${reason}`, true);
        } else if (!visualFallback && pointer?.state === "impossible" && pointer.reason) {
          result = text(`Could not point. Tell the person why. ${pointer.reason}`, true);
        } else if (!visualFallback && pointer?.state === "drawn" && Number.isSafeInteger(pointer.displayId)) {
          const position = pointer.displayPosition;
          const location = position === "left" || position === "right"
            ? `display to the ${position} of the main display`
            : position === "above" || position === "below"
              ? `display ${position} the main display`
              : "secondary display";
          result = text(`Pointer drawn on the ${location}.`);
        } else if (!visualFallback) {
          result = text("Position received, drawing unconfirmed. Tell the person you could not verify the arrow appeared.");
        }
      }
      // A desktop app from before command variables (or the bots' own
      // temporary folders, #2828) refuses the field before running anything:
      // the operation runs without them, and the bot is told of the variables.
      if (Object.keys(extras).length && stale(result)) {
        result = desktopToolResult(await ask(operation));
        if (commandVariables.length && !stale(result)) result = { ...result, content: [...result.content, { type: "text", text: "The Sagax desktop app on this computer is too old to receive your command variables, so this command ran without them. Update the Sagax app." }] };
      }
      const staleDesktop = stale(result);
      // A desktop app from before Local VM creation refuses the operation.
      if (operation.action === "vm_create" && staleDesktop) {
        return text("The Sagax desktop app on this computer is too old to create a Local VM. Update it, or create the Local VM from its settings.", true);
      }
      if (operation.action === "mac_app" && staleDesktop) {
        return text("The Sagax desktop app on this computer is too old to use its Apple apps. Update the Sagax app.", true);
      }
      if (operation.action === "vm_computer_call" && staleDesktop) {
        return text("The Sagax desktop app on this computer is too old to control the Local VM screen. Update the Sagax app.", true);
      }
      return boundDesktopResult(operation, result, options?.hold);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (operation.action === "computer_call" && (operation.tool_name === "move_cursor" || operation.tool_name === "point_at_control")) {
        return text(`Could not point. Tell the person why. ${reason}`, true);
      }
      return text(reason, true);
    }
  }
  throw Object.assign(new Error("method not found"), { status: 404 });
}
