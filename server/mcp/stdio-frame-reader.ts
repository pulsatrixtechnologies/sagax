// #6093: one reader for the stdio MCP framing, so every MCP stdio reader
// splits frames the same way.
//
// node:readline treats U+2028 (LINE SEPARATOR) and U+2029 (PARAGRAPH
// SEPARATOR) as line terminators, so one pasted line carrying either
// breaks a JSON-RPC frame into pieces. MCP frames are newline delimited:
// this reader splits on "\n" only, drops one trailing "\r", and keeps a
// frame or a character cut across chunk boundaries until it is whole.
//
// Delivery contract:
//   - write(chunk) delivers every complete frame it completes, in order.
//   - end() delivers a final frame with no trailing newline, then closes.
//   - onClose runs once at end or immediately after overflow.
//   - Blank lines are ignored unless onBlankLine requests LF and CRLF.
//   - If onFrame throws for a frame, the frame is reported through
//     onError({ frame, error }) and delivery continues; an error from a
//     frame completed at end() is reported the same way, before onClose.
//     Nothing is swallowed silently, nothing is delivered twice.

import { MessageEnvelope, type SkippedMessage } from "./oversize-message.ts";

/** A string and the error it carried when a handler threw on it. */
export interface FrameError {
  frame: string;
  error: Error;
}

export interface StdioFrameReaderOptions {
  onFrame: (frame: string) => void;
  onError?: (info: FrameError) => void;
  onClose: () => void;
  /** Refuse one frame, or an unfinished frame, longer than this many bytes. */
  maxFrameBytes?: number;
  /** Forward an empty LF or CRLF line after assembling its bytes. */
  onBlankLine?: (ending: string) => void;
  onFrameTooLarge?: () => void;
  /** #9768: skip a frame over the cap and keep reading, instead of closing:
   * told who the skipped message was for once it is over. */
  onOversizedFrame?: (message: SkippedMessage) => void;
}

export interface StdioFrameReader {
  /** Feeds one chunk of input. */
  write(chunk: string | Buffer): void;
  /** Flushes a final frame with no trailing newline, then closes. */
  end(): void;
}

export function createStdioFrameReader(options: StdioFrameReaderOptions): StdioFrameReader {
  const decoder = new TextDecoder("utf8");
  let pending = "";
  let closed = false;
  // The cap runs on raw wire bytes, never on decoded text: a multi byte
  // character counts as its bytes, and an unfinished frame counts while it
  // grows, before any "\n" arrives.
  let held = 0;

  const deliver = (frame: string) => {
    if (frame.trim() === "") return;
    try {
      options.onFrame(frame);
    } catch (error) {
      options.onError?.({ frame, error: error instanceof Error ? error : new Error(String(error)) });
    }
  };

  let skipped: MessageEnvelope | undefined;
  const endSkipped = () => {
    const message = skipped!.result();
    skipped = undefined;
    pending = "";
    held = 0;
    decoder.decode();
    options.onOversizedFrame!(message);
  };

  return {
    write(chunk) {
      if (closed) return;
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      let start = 0;
      while (!closed && start < bytes.length) {
        // LF cannot occur inside a UTF-8 character. Charge every other byte,
        // including CR, a BOM and any incomplete character, before decoding.
        const lf = bytes.indexOf(10, start);
        const end = lf === -1 ? bytes.length : lf;
        held += end - start;
        if (!skipped && options.onOversizedFrame && options.maxFrameBytes !== undefined && held > options.maxFrameBytes) {
          skipped = new MessageEnvelope();
          skipped.push(pending);
          pending = "";
        }
        if (skipped) {
          // latin1: only the ASCII structure and ids are read.
          skipped.push(bytes.toString("latin1", start, end));
          if (lf === -1) return;
          start = lf + 1;
          endSkipped();
          continue;
        }
        if (options.maxFrameBytes !== undefined && held > options.maxFrameBytes) {
          pending = "";
          closed = true;
          try {
            options.onFrameTooLarge?.();
          } finally {
            options.onClose();
          }
          return;
        }
        if (lf === -1) {
          pending += decoder.decode(bytes.subarray(start), { stream: true });
          return;
        }
        // Include LF so the decoder flushes incomplete sequences at the
        // boundary and only consumes a BOM at the start of the stream.
        const line = pending + decoder.decode(bytes.subarray(start, lf + 1), { stream: true }).slice(0, -1);
        pending = "";
        held = 0;
        start = lf + 1;
        if (line === "" || line === "\r") options.onBlankLine?.(line + "\n");
        else deliver(line.endsWith("\r") ? line.slice(0, -1) : line);
      }
    },
    end() {
      if (closed) return;
      closed = true;
      if (skipped) endSkipped();
      const frame = pending + decoder.decode();
      pending = "";
      if (frame) deliver(frame.endsWith("\r") ? frame.slice(0, -1) : frame);
      options.onClose();
    },
  };
}

/** A readable whose chunks are MCP frames. */
interface FrameStream {
  on(event: "data", listener: (chunk: string | Buffer) => void): unknown;
  on(event: "end", listener: () => void): unknown;
  on(event: "error", listener: (error: unknown) => void): unknown;
  off(event: "data", listener: (chunk: string | Buffer) => void): unknown;
  off(event: "end", listener: () => void): unknown;
  off(event: "error", listener: (error: unknown) => void): unknown;
}

/** Stops reading and flushes a final frame, then reports the close once. */
export interface AttachedStdioFrames {
  close(): void;
}

/** Reads one stdio MCP stream with {@link createStdioFrameReader}. */
export function attachStdioFrameReader(
  input: FrameStream,
  onFrame: (frame: string) => void,
  onClose?: () => void,
  options?: { maxFrameBytes: number; onFrameTooLarge: () => void }
    | { maxFrameBytes: number; onOversizedFrame: (message: SkippedMessage) => void }
    | { onBlankLine: (ending: string) => void },
): AttachedStdioFrames {
  let stopped = false;
  const reader = createStdioFrameReader({
    onFrame,
    onClose: () => { onClose?.(); },
    ...options,
  });
  const onData = (chunk: string | Buffer) => {
    if (!stopped) reader.write(chunk);
  };
  const finish = () => {
    if (stopped) return;
    stopped = true;
    input.off("data", onData);
    input.off("end", finish);
    input.off("error", finish);
    reader.end();
  };
  input.on("data", onData);
  input.on("end", finish);
  input.on("error", finish);
  return { close: finish };
}