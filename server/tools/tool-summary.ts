// What a tool call is about to do, in words a chip or a permission card can
// show. Redacted before it is cut: a command line is where credentials get
// pasted, and a key sliced in half would slip past the shapes redaction knows.
import { MAX_QUESTION_TEXT } from "../../shared/ask-question.ts";
import { cwResultText, isCwTool } from "../../shared/cw-widgets/tool-call.ts";
import { toolFailureText } from "../../shared/tool-failure-text.ts";
import { HELD_SECRET_MASK, redactSecrets, redactSecretsInText } from "../redact.ts";

/** Display-only excerpt, never the raw protocol payload. Bound traversal and
 * omit binary bodies before redacting; truncate only AFTER redaction so a
 * credential cannot be cut in half and escape detection. */
/** A file edit's arguments keep more of their text (2026-11-03): the coding
 * chat draws them as a diff (src/lib/coding-chat.ts), and 6,000 characters
 * cut a modest edit in half. Still redacted first, still bounded. */
export const EDIT_PREVIEW_MAX = 24_000;
const EDIT_TOOL = /^(?:Edit|MultiEdit|Write|NotebookEdit|edit|edit_file|write_file|create_file|str_replace|str_replace_editor|str_replace_based_edit_tool|apply_patch|fileChange|file_change)$/;

/** The bound of a call's arguments preview, by its tool's name. */
export function inputPreviewMax(toolName: string | undefined): number | undefined {
  return toolName && EDIT_TOOL.test(toolName.replace(/^mcp__.+?__/, "")) ? EDIT_PREVIEW_MAX : undefined;
}

export function toolDetailPreview(value: unknown, max = 6_000): string | undefined {
  if (value === undefined) return undefined;
  let budget = 200;
  let textBudget = 256_000;
  const bounded = (item: unknown, depth = 0): unknown => {
    if (--budget < 0 || depth > 6) return "[additional data omitted]";
    if (typeof item === "string") {
      if (item.length > textBudget) return "[large content omitted]";
      if (/^data:[^,\s]+;base64,/i.test(item)) return "[binary content omitted]";
      // MCP frequently puts JSON inside text content. Recover its field
      // names so short credentials get the same masking as native objects.
      if (/^\s*[[{]/.test(item)) {
        try { return bounded(JSON.parse(item), depth + 1); }
        catch { /* ordinary text/code: use the content redactor below */ }
      }
      textBudget -= item.length;
      return item;
    }
    if (typeof item === "bigint") return String(item);
    if (item === null || typeof item !== "object") return item;
    if (Array.isArray(item)) return item.slice(0, 40).map((child) => bounded(child, depth + 1)).concat(item.length > 40 ? ["[additional items omitted]"] : []);
    const entries = Object.entries(item);
    const result: Record<string, unknown> = Object.create(null);
    for (const [key, child] of entries.slice(0, 40)) {
      result[key] = /token|secret|password|passwd|cookie|authorization|api.?key|(^|[_.-])keys?$/i.test(key)
        ? "[redacted]"
        : /^(data|base64|blob)$/i.test(key) && typeof child === "string"
          ? "[binary content omitted]"
          : bounded(child, depth + 1);
    }
    if (entries.length > 40) result["…"] = "[additional fields omitted]";
    return result;
  };
  const safe = redactSecrets(bounded(value));
  const text = typeof safe === "string" ? safe : JSON.stringify(safe, null, 2);
  if (!text?.trim() || text === "{}" || text === "[]") return undefined;
  return text.length > max ? `${text.slice(0, max)}\n[… preview shortened]` : text;
}

/** A failed call's result for its step: the error's own words
 * (shared/tool-failure-text.ts), redacted and cut like any preview, else the
 * preview of whatever it returned. Every driver ends a failed call with it,
 * so a card never says "no error message" when the engine gave one. */
export function toolFailurePreview(value: unknown): string | undefined {
  const words = toolFailureText(value);
  return (words ? toolDetailPreview(words) : undefined) ?? toolDetailPreview(value);
}

/**
 * The failure payload whose own words win. Later candidates stand in when an
 * earlier one is null, empty, or only a code with no sentence (2026-11-05,
 * #1988: Codex mcpToolCall with an empty `error` ("" or {}) hid `result.content` /
 * `structuredContent`, so the step card read "returned no error message").
 */
export function toolFailureSource(...candidates: unknown[]): unknown {
  for (const candidate of candidates) {
    if (toolFailureText(candidate)) return candidate;
  }
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== null && candidate !== "") return candidate;
  }
  return undefined;
}

/** The whole result of a ConnectWise call, for its in-chat widget (the
 * preview above is cut at 6,000 characters). Server-private: index.ts reads
 * it when the call completes and drops it before any broadcast or log. */
export function cwToolResult(toolName: string | undefined, value: unknown): { resultText: string } | Record<string, never> {
  if (!toolName || !isCwTool(toolName)) return {};
  const resultText = cwResultText(value);
  return resultText ? { resultText } : {};
}

export const COMMAND_SUMMARY_MAX = 200;
const LIMIT = COMMAND_SUMMARY_MAX;

const NOT_SHOWN = /\[(?:redacted|(?:binary|large) content omitted|additional (?:data|items|fields) omitted|… preview shortened)\]|«redacted \d+ chars»/;

/** Two previews that read the same prove the same call only when neither masked, left out or cut a value. */
export function previewIsPartial(preview: string): boolean {
  return NOT_SHOWN.test(preview) || preview.includes(HELD_SECRET_MASK);
}

function fieldsOf(input: unknown): Record<string, unknown> | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
  return input as Record<string, unknown>;
}

const cut = (text: string, limit: number) => redactSecretsInText(text).trim().slice(0, limit);

/** Each stretch of whitespace that holds a line break becomes one space. Matches
 * whole stretches, so the time grows with the length of the text. */
const oneLine = (text: string) => text.replace(/\s+/g, (space) => (/[\r\n]/.test(space) ? " " : space));

/** The shell command a tool call runs, on one redacted line of at most 200
 * characters — what rides beside the tool name on the chip and what the
 * Verify card reads as a step. Only a command: a Read's path or a fetch's
 * URL is not something the bot ran, so those calls carry no summary. */
export function commandSummary(input: unknown): string | undefined {
  const command = fieldsOf(input)?.command;
  if (typeof command !== "string") return undefined;
  return cut(oneLine(command), LIMIT);
}

/** The permission card's subtitle: the question asked, else the command as
 * the bot wrote it (newlines kept — a multi-line command reads on the card
 * the way it will run), else the URL, else the arguments as JSON. Undefined
 * when there is nothing to say (no input, or an empty object). */
export function askInputSummary(input: unknown): string | undefined {
  const fields = fieldsOf(input);
  if (!fields) return undefined;
  if (typeof fields.question === "string") return cut(fields.question, MAX_QUESTION_TEXT);
  if (typeof fields.command === "string") return cut(fields.command, LIMIT);
  if (typeof fields.url === "string") return cut(fields.url, LIMIT);
  const text = JSON.stringify(fields);
  return text === "{}" ? undefined : cut(text, LIMIT);
}

/** The permission card's full arguments, for its collapsed "technical
 * details": the same redacted, bounded JSON a tool detail shows, or
 * undefined when there are none or they were too long to stay valid JSON
 * (the card then falls back to its one-line subtitle). */
export function askInputDetail(input: unknown, max?: number): string | undefined {
  const fields = fieldsOf(input);
  if (!fields || Object.keys(fields).length === 0) return undefined;
  const text = toolDetailPreview(fields, max);
  if (!text || !text.startsWith("{") || text.endsWith("[… preview shortened]")) return undefined;
  return text;
}
