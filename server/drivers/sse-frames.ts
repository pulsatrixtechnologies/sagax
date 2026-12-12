// The events of a provider's SSE stream (upstream #9412). Both chat APIs
// (chat completions and Responses, server/drivers/openai-chat-completion.ts)
// used to read the stream one line at a time. The format lets one event hold
// several `data:` lines, joined with newlines, and lets a line end with LF,
// CRLF or a lone CR: a JSON value sent over several lines was a malformed
// frame (the passage missing from the reply, or the turn ended), and a
// stream of lone CRs was never read at all.
import { ChatProtocolError } from "./openai-chat-protocol.ts";

/** A `data:` field's value, or undefined for any other line. */
function dataField(line: string): string | undefined {
  if (line === "data") return "";
  if (!line.startsWith("data:")) return undefined;
  const value = line.slice(5);
  return value.startsWith(" ") ? value.slice(1) : value;
}

function isJson(text: string): boolean {
  try { JSON.parse(text); return true; } catch { return false; }
}

/** A decoded stream's events. A blank line ends an event. Some servers and
 * proxies end each `data:` line with one newline and never send a blank
 * line, so an event also ends as soon as its joined data is a whole JSON
 * value or `[DONE]`, and data lines that do not join into one JSON value are
 * given out one line at a time, as the readers took them before. A CRLF pair
 * may straddle two reads. */
export class SseFrames {
  private partial = "";
  private lines: string[] = [];
  private data: string[] = [];
  private held = 0;
  private afterCr = false;
  private readonly maxChars: number;
  constructor(maxChars: number) { this.maxChars = maxChars; }

  /** Text read but not given out yet, for the reader's own end-of-stream
   * rule (a server that closes after its last JSON with no blank line, or
   * answers a stream request with a plain JSON body). */
  get tail(): string { return this.lines.map((line) => `${line}\n`).join("") + this.partial; }

  /** The events this read completes, each as its lines joined with "\n". */
  push(chunk: string): string[] {
    if (!chunk) return [];
    const start = this.afterCr && chunk.startsWith("\n") ? 1 : 0;
    this.afterCr = chunk.endsWith("\r");
    const lines = (this.partial + chunk.slice(start).replace(/\r\n?/g, "\n")).split("\n");
    this.partial = lines.pop()!;
    const frames: string[] = [];
    for (const line of lines) this.line(line, frames);
    if (this.held + this.partial.length > this.maxChars) throw new ChatProtocolError("provider stream frame exceeded the size limit");
    return frames;
  }

  /** The stream closed: the held event, its unfinished last line included, by the rules of a blank line. */
  end(): string[] {
    const frames: string[] = [];
    if (this.partial) this.line(this.partial, frames);
    this.partial = "";
    this.flush(frames);
    return frames;
  }

  private line(raw: string, frames: string[]): void {
    const line = raw.trimStart();
    if (!line.trim()) { this.flush(frames); return; }
    const value = dataField(line);
    // A leading empty data field adds nothing to the event (a keepalive on some proxies).
    if (value !== undefined && !this.data.length && !value.trim()) return;
    // `[DONE]` is never part of a JSON value: whatever is held before it was its own event.
    if (value?.trim() === "[DONE]") this.flush(frames);
    this.lines.push(line);
    this.held += line.length + 1;
    if (this.held > this.maxChars) throw new ChatProtocolError("provider stream frame exceeded the size limit");
    if (value === undefined) return;
    this.data.push(value);
    const joined = this.data.join("\n").trim();
    // A whole value ends the event now. So does a first line that cannot open a JSON value of several lines.
    if (joined === "[DONE]" || (this.data.length === 1 && !/^[[{]/.test(joined)) || (/[\]}]$/.test(joined) && isJson(joined))) {
      frames.push(this.lines.join("\n"));
      this.reset();
    }
  }

  private flush(frames: string[]): void {
    if (!this.lines.length) return;
    // Lines that do not join into one JSON value were separate events whose blank lines were left out.
    if (this.data.length > 1 && !isJson(this.data.join("\n").trim())) frames.push(...this.lines.filter((line) => dataField(line)?.trim() !== ""));
    else frames.push(this.lines.join("\n"));
    this.reset();
  }

  private reset(): void {
    this.lines = [];
    this.data = [];
    this.held = 0;
  }
}

/** An event's data: its `data:` fields joined with newlines. Undefined for an
 * event with none (a comment, an `event:` or `id:` line alone). */
export function sseFrameData(frame: string): string | undefined {
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    const value = dataField(line);
    if (value !== undefined) data.push(value);
  }
  return data.length ? data.join("\n").trim() : undefined;
}
