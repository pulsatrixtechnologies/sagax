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
//   - onClose is called exactly once, at the end.
//   - Empty and whitespace-only lines are ignored.
//   - If onFrame throws for a frame, the frame is reported through
//     onError({ frame, error }) and delivery continues; an error from a
//     frame completed at end() is reported the same way, before onClose.
//     Nothing is swallowed silently, nothing is delivered twice.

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
  onFrameTooLarge?: () => void;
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

  const tooLarge = (frame: string) =>
    options.maxFrameBytes !== undefined && Buffer.byteLength(frame) > options.maxFrameBytes;

  const halt = () => {
    pending = "";
    closed = true;
    options.onFrameTooLarge?.();
  };

  const drain = (flush: boolean) => {
    let at = 0;
    for (;;) {
      const newline = pending.indexOf("\n", at);
      if (newline === -1) break;
      const line = pending.slice(at, newline);
      if (tooLarge(line)) { halt(); return; }
      at = newline + 1;
      deliver(line.endsWith("\r") ? line.slice(0, -1) : line);
    }
    pending = pending.slice(at);
    held = Buffer.byteLength(pending);
    if (!flush && options.maxFrameBytes !== undefined && held > options.maxFrameBytes) { halt(); return; }
    if (flush && pending !== "") {
      const frame = pending;
      pending = "";
      held = 0;
      if (tooLarge(frame)) { halt(); return; }
      deliver(frame.endsWith("\r") ? frame.slice(0, -1) : frame);
    }
  };

  return {
    write(chunk: string | Buffer) {
      if (closed) return;
      // stream: true keeps a multi byte character cut across chunks in the
      // decoder until its bytes are complete.
      const text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      pending = pending === "" ? text : pending + text;
      drain(false);
    },
    end() {
      if (closed) return;
      decoder.decode(Buffer.alloc(0)); // flush any character held in the decoder
      drain(true);
      closed = true;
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
  limits?: { maxFrameBytes: number; onFrameTooLarge: () => void },
): AttachedStdioFrames {
  let stopped = false;
  const reader = createStdioFrameReader({
    onFrame,
    onClose: () => { onClose?.(); },
    ...(limits ? { maxFrameBytes: limits.maxFrameBytes, onFrameTooLarge: limits.onFrameTooLarge } : {}),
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