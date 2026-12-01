// Why a relayed stdio MCP server stopped before its first answer: exit code
// (or signal) and the last lines it wrote to stderr. Used by the relay's
// start-failure mark, the "could not start" notice, the person's connections
// row, and the console's Test. Secrets are masked the same way as other
// server logs (configured values, then the shared patterns). Never put a
// variable's value or a long argument that looks like a token in a notice
// or a log.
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

/** Values never to show: every variable's value and every argument long
 * enough to be a token (same rule as server/mcp/mcp-stdio-test.ts). */
export function stdioStartSecrets(spec: { argv?: string[]; args?: string[]; env?: Record<string, string> }): string[] {
  const args = spec.argv?.slice(1) ?? spec.args ?? [];
  return [...Object.values(spec.env ?? {}), ...args.filter((arg) => arg.length >= 8)]
    .filter((value) => typeof value === "string" && value.length > 0)
    .sort((a, b) => b.length - a.length);
}

/** Mask configured secrets then the shared patterns; keep it short. */
export function scrubStdioStartText(text: string, secrets: string[]): string {
  const out = maskValues(text, secrets.filter((secret) => secret.length >= 3), "[redacted]");
  return redactSecretsInText(out).replace(/\r\n?/g, "\n");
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

/** One short why for the failure message: "exited with code 127" plus a
 * scrubbed stderr tail when there is one. */
export function formatStdioStartWhy(detail: StdioStartEndDetail, secrets: string[] = []): string {
  const code = detail.exitCode;
  const signal = typeof detail.signal === "string" && detail.signal.trim() ? detail.signal.trim() : undefined;
  const status = signal
    ? `signal ${signal}`
    : typeof code === "number"
      ? `exit code ${code}`
      : "exited";
  const stderr = detail.stderr ? scrubStdioStartText(stdioStderrTail(detail.stderr), secrets).trim() : "";
  if (!stderr) return status;
  return `${status}. Last error output:\n${stderr}`;
}

/** One log line fragment: exit code (or signal) and the first stderr line. */
export function stdioStartLogFragment(detail: StdioStartEndDetail, secrets: string[] = []): string {
  const code = detail.exitCode;
  const signal = typeof detail.signal === "string" && detail.signal.trim() ? detail.signal.trim() : undefined;
  const status = signal
    ? `signal ${signal}`
    : typeof code === "number"
      ? `exit ${code}`
      : "exited";
  const first = detail.stderr
    ? scrubStdioStartText(detail.stderr, secrets).split("\n").map((line) => line.trim()).filter(Boolean)[0]
    : undefined;
  return first ? `${status}: ${first.slice(0, 200)}` : status;
}
