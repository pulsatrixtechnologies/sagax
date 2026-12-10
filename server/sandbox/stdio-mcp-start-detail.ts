// Why a relayed stdio MCP server stopped before its first answer: exit code
// (or signal) and the last lines it wrote to stderr. Used by the relay's
// start-failure mark, the "could not start" notice, the person's connections
// row, and the console's Test. Secrets are masked the same way as other
// server logs (configured values, then the shared patterns). Never put a
// variable's value or a long argument that looks like a token in a notice
// or a log.
import { constants } from "node:os";
import { StringDecoder } from "node:string_decoder";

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
  /** Where the start was when it ran out of time (the relay's own note, no
   * paths): shown when the process left no exit code. */
  phase?: string;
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

/** Docker-style environment assignments split at the first equals sign. */
export function stdioExecSecrets(argv: string[], assignments: string[]): string[] {
  const envValues = assignments.flatMap((assignment) => {
    const separator = assignment.indexOf("=");
    return separator > 0 && separator < assignment.length - 1 ? [assignment.slice(separator + 1)] : [];
  });
  return [...envValues, ...stdioStartSecrets({ argv })];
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
  const out = maskValues(text, secrets, "[redacted]");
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

/** Keep the last 5 KiB of stderr for an ended frame. Hold enough raw text
 * to match configured values across chunks, even when one match overlaps
 * another. Only masked text can enter the tail that gets cut or returned. */
export function createStdioStderrCapture(secrets: string[], keepBytes = 5 * 1024) {
  const values = [...new Set(secrets)].filter(Boolean);
  const overlap = values.reduce((max, value) => Math.max(max, value.length - 1), 0);
  const decoder = new StringDecoder("utf8");
  let pending = "";
  let pendingMask = new Uint8Array(0);
  let tail = "";
  let truncated = false;
  let inRedaction = false;

  const append = (chunk: string, final: boolean) => {
    const text = pending + chunk;
    const covered = new Uint8Array(text.length);
    covered.set(pendingMask);
    for (const value of values) {
      for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + 1)) {
        covered.fill(1, at, at + value.length);
      }
    }

    let end = final ? text.length : Math.max(0, text.length - overlap);
    const nextChar = text.charCodeAt(end);
    if (end && nextChar >= 0xdc00 && nextChar <= 0xdfff) end--;
    for (let at = 0; at < end;) {
      const masked = covered[at] === 1;
      const next = covered.indexOf(masked ? 0 : 1, at + 1);
      const until = next === -1 ? end : Math.min(end, next);
      if (!masked) tail += text.slice(at, until);
      else if (!inRedaction) tail += "[redacted]";
      inRedaction = masked;
      at = until;
    }
    pending = text.slice(end);
    pendingMask = covered.slice(end);

    // Apply the shared pattern scrub on the combined tail before any cut.
    if (final || Buffer.byteLength(tail, "utf8") > keepBytes) {
      tail = scrubStdioStartText(tail, []);
      const bytes = Buffer.from(tail);
      if (bytes.length > keepBytes) {
        truncated = true;
        let start = bytes.length - keepBytes;
        while ((bytes[start]! & 0xc0) === 0x80) start++;
        tail = bytes.subarray(start).toString("utf8");
      }
    }
  };

  return {
    get truncated() { return truncated; },
    write(chunk: Buffer) { append(decoder.write(chunk), false); },
    finish() {
      append(decoder.end(), true);
      return tail;
    },
  };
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
  return detail.phase ? `no answer, ${detail.phase}` : "exited";
}

/** Structured status and scrubbed tail for notices and the connections row. */
export function stdioStartFailureParts(detail: StdioStartEndDetail, secrets: string[] = []): StdioStartFailureDetail {
  const status = stdioStartStatus(detail);
  const tail = detail.stderr ? stdioStderrTail(scrubStdioStartText(detail.stderr, secrets)) : "";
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
    ? `signal ${signal}`
    : typeof code === "number"
      ? `exit ${code}`
      : detail.phase ? `no answer, ${detail.phase}` : "exited";
  const first = detail.stderr
    ? scrubStdioStartText(detail.stderr, secrets).split("\n").map((line) => line.trim()).filter(Boolean)[0]
    : undefined;
  return first ? `${status}: ${first.slice(0, 200)}` : status;
}

/** Where a start is, for the failure line when it never answers. */
export interface StartTrace {
  startedAt: number;
  stage: "plugin files" | "environment" | "first answer";
  stageAt: number;
  /** Seconds spent in each finished stage. */
  spent: string[];
}

export function startTrace(now: number): StartTrace {
  return { startedAt: now, stage: "plugin files", stageAt: now, spent: [] };
}

export function traceStage(trace: StartTrace | undefined, stage: StartTrace["stage"], now: number): void {
  if (!trace) return;
  trace.spent.push(`${trace.stage} ${Math.max(0, Math.round((now - trace.stageAt) / 1000))} s`);
  trace.stage = stage;
  trace.stageAt = now;
}

/** One short sentence: the stage it was in and what the earlier ones took. */
export function describeStartTrace(trace: StartTrace, now: number): string {
  const total = Math.max(0, Math.round((now - trace.startedAt) / 1000));
  const earlier = trace.spent.length ? ` (${trace.spent.join(", ")})` : "";
  return `${total} s in, stopped at: ${trace.stage}${earlier}`;
}
