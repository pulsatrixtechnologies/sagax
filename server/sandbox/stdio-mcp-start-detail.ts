// Why a relayed stdio MCP server stopped before its first answer: exit code
// (or signal) and the last lines it wrote to stderr. Used by the relay's
// start-failure mark, the "could not start" notice, the person's connections
// row, and the console's Test. Secrets are masked the same way as other
// server logs (configured values, then the shared patterns). Never put a
// variable's value or a long argument that looks like a token in a notice
// or a log.
import { constants } from "node:os";

import { redactSecretsInText } from "../redact.ts";
import { maskValues } from "../../shared/redact.ts";

/** Last stderr lines kept for a start failure (issue bound). */
export const STDIO_START_STDERR_LINES = 20;
/** Byte cap on that stderr tail (issue bound). */
export const STDIO_START_STDERR_BYTES = 4 * 1024;

/** What the process left when it stopped: exit code and/or a short stderr. */
export interface StdioStartEndDetail {
  exitCode?: number | null;
  signal?: string | null;
  stderr?: string;
}

/** Status and optional scrubbed stderr for notices and the connections row. */
export interface StdioStartFailureDetail {
  status: string;
  tail?: string;
}

/** Values never to show: every variable's value and every argument long
 * enough to be a token (same rule as server/mcp/mcp-stdio-test.ts). */
export function stdioStartSecrets(spec: { argv?: string[]; args?: string[]; env?: Record<string, string> }): string[] {
  const args = spec.argv?.slice(1) ?? spec.args ?? [];
  return [...Object.values(spec.env ?? {}), ...args.filter((arg) => arg.length >= 8)]
    .filter((value) => typeof value === "string" && value.length > 0)
    .sort((a, b) => b.length - a.length);
}

const ESC = String.fromCharCode(27);
/** CSI, OSC (BEL or ST), other ESC sequences. */
const ESCAPE_SEQUENCES = new RegExp(
  `${ESC}\\][^\\x07\\x1b]*(?:\\x07|${ESC}\\\\)?` +
    `|${ESC}\\[[0-9;?]*[ -/]*[@-~]` +
    `|${ESC}[PX^_][^\\x1b]*${ESC}\\\\` +
    `|${ESC}.`,
  "g",
);
/** C0/C1 controls except the line break (kept for the stderr tail). */
// oxlint-disable-next-line no-control-regex -- strip probe controls from stderr shown to a person
const CONTROL_CHARS = /[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** Mask configured secrets then the shared patterns; strip ANSI and controls. */
export function scrubStdioStartText(text: string, secrets: string[]): string {
  const out = maskValues(text, secrets.filter((secret) => secret.length >= 3), "[redacted]");
  return redactSecretsInText(out)
    .replace(/\r\n?/g, "\n")
    .replace(ESCAPE_SEQUENCES, "")
    .replace(CONTROL_CHARS, "");
}

/** Last N non-empty lines, cut to a byte budget from the end. */
export function stdioStderrTail(raw: string, maxLines = STDIO_START_STDERR_LINES, maxBytes = STDIO_START_STDERR_BYTES): string {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd()).filter((line) => line.trim());
  let tail = lines.slice(-maxLines).join("\n");
  if (Buffer.byteLength(tail, "utf8") > maxBytes) {
    const buf = Buffer.from(tail, "utf8");
    tail = buf.subarray(buf.length - maxBytes).toString("utf8").replace(/^[^\n]*\n/, "");
  }
  return tail.trim();
}

/** Append stderr, mask secrets first, then keep a bounded tail (so a secret
 * across the cut is never left in part). */
export function appendMaskedStderrTail(current: string, chunk: string, secrets: string[], keepBytes: number): string {
  const next = scrubStdioStartText(`${current}${chunk}`, secrets);
  if (next.length <= keepBytes) return next;
  return next.slice(-keepBytes);
}

/** Unix exit above 128 is the signal that stopped the process. */
export function stdioSignalFromExitCode(exitCode: number): string | undefined {
  if (!Number.isFinite(exitCode) || exitCode <= 128) return undefined;
  const num = exitCode - 128;
  return Object.entries(constants.signals).find(([, value]) => value === num)?.[0];
}

/** One short status: exit code, or signal with its exit when above 128. */
export function stdioStartStatus(detail: StdioStartEndDetail): string {
  const signal = typeof detail.signal === "string" && detail.signal.trim()
    ? detail.signal.trim()
    : typeof detail.exitCode === "number"
      ? stdioSignalFromExitCode(detail.exitCode)
      : undefined;
  const code = detail.exitCode;
  if (signal) {
    return typeof code === "number" ? `signal ${signal} (exit code ${code})` : `signal ${signal}`;
  }
  if (typeof code === "number") return `exit code ${code}`;
  return "exited";
}

/** Structured status and scrubbed tail for notices and the connections row. */
export function stdioStartFailureParts(detail: StdioStartEndDetail, secrets: string[] = []): StdioStartFailureDetail {
  const status = stdioStartStatus(detail);
  const tail = detail.stderr ? scrubStdioStartText(stdioStderrTail(detail.stderr), secrets).trim() : "";
  return tail ? { status, tail } : { status };
}

/** One short why for the failure message: "exited with code 127" plus a
 * scrubbed stderr tail when there is one. */
export function formatStdioStartWhy(detail: StdioStartEndDetail, secrets: string[] = []): string {
  const parts = stdioStartFailureParts(detail, secrets);
  if (!parts.tail) return parts.status;
  return `${parts.status}. Last error output:\n${parts.tail}`;
}

/** One JSON line the MCP relay reads as the process's exit (not an MCP frame). */
export function sagaxStdioEndedLine(detail: {
  exitCode?: number | null;
  signal?: string;
  stderr?: string;
}): string {
  return `${JSON.stringify({
    sagaxStdioEnded: true,
    ...(detail.exitCode !== undefined ? { exitCode: detail.exitCode } : {}),
    ...(detail.signal ? { signal: detail.signal } : {}),
    ...(detail.stderr ? { stderr: detail.stderr } : {}),
  })}\n`;
}

/** One log line fragment: exit code (or signal) and the first stderr line. */
export function stdioStartLogFragment(detail: StdioStartEndDetail, secrets: string[] = []): string {
  const signal = typeof detail.signal === "string" && detail.signal.trim()
    ? detail.signal.trim()
    : typeof detail.exitCode === "number"
      ? stdioSignalFromExitCode(detail.exitCode)
      : undefined;
  const code = detail.exitCode;
  const status = signal
    ? (typeof code === "number" ? `signal ${signal}` : `signal ${signal}`)
    : typeof code === "number"
      ? `exit ${code}`
      : "exited";
  const first = detail.stderr
    ? scrubStdioStartText(detail.stderr, secrets).split("\n").map((line) => line.trim()).filter(Boolean)[0]
    : undefined;
  return first ? `${status}: ${first.slice(0, 200)}` : status;
}
