// #9768: an MCP message over the size limit is not kept, only skimmed for who
// it was for, so the one request it answered can fail with a size error while
// the connection stays.

/** Who a skipped message was for. `id` is its JSON-RPC id, when one could be
 * read; `method` says it is the server's own request or notification. */
export interface SkippedMessage {
  id: number | string | undefined;
  method: boolean;
}

/** Longest key or id kept while skimming. */
const TOKEN_MAX = 64;

/** Skims a JSON-RPC message fed in pieces for its top-level `id` and
 * `method`, holding none of the rest. Text before the first bracket (an event
 * stream's field names) is ignored; a batch (an array) names no one request. */
export class MessageEnvelope {
  private depth = 0;
  private batch = false;
  private inString = false;
  private escaped = false;
  private token = "";
  private key = "";
  private value = false;
  private id: number | string | undefined;
  private method = false;

  push(text: string): void {
    for (const char of text) {
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (char === "\\") this.escaped = true;
        else if (char === '"') {
          this.inString = false;
          if (this.depth === 1 && this.value && this.key === "id") {
            this.id = this.token;
            this.value = false; // text stays text, never read as a number
          }
          continue;
        }
        if (this.depth === 1 && this.token.length < TOKEN_MAX) this.token += char;
      } else if (char === '"' && this.depth > 0) {
        this.inString = true;
        this.token = "";
      } else if (char === "{" || char === "[") {
        if (this.depth === 0 && char === "[") this.batch = true;
        this.depth += 1;
      } else if (this.depth === 1 && char === ":") {
        this.key = this.token;
        this.token = "";
        this.value = true;
        if (this.key === "method") this.method = true;
      } else if (this.depth === 1 && (char === "," || char === "}")) {
        this.endNumber();
        if (char === "}") this.depth -= 1;
      } else if (char === "}" || char === "]") {
        this.depth -= 1;
      } else if (this.depth === 1 && this.value && this.key === "id" && this.token.length < TOKEN_MAX) {
        this.token += char;
      }
    }
  }

  result(): SkippedMessage {
    return this.batch ? { id: undefined, method: false } : { id: this.id, method: this.method };
  }

  private endNumber(): void {
    if (this.value && this.key === "id") {
      const number = Number(this.token.trim() || Number.NaN);
      if (Number.isFinite(number)) this.id = number;
    }
    this.value = false;
    this.key = "";
    this.token = "";
  }
}

/** The same skim for a server-sent event: only what its `data:` lines carry
 * is the message, so field names never land inside it. Lines may be cut
 * anywhere between two pieces. */
export class EventEnvelope extends MessageEnvelope {
  /** The current line's field name, until its colon. */
  private field = "";
  private reading: "field" | "data" | "other" = "field";

  override push(text: string): void {
    let at = 0;
    while (at < text.length) {
      if (this.reading === "field") {
        const char = text[at++]!;
        if (char === ":") this.reading = this.field === "data" ? "data" : "other";
        if (char === ":" || char === "\n") this.field = "";
        else if (this.field.length < TOKEN_MAX) this.field += char;
        continue;
      }
      const newline = text.indexOf("\n", at);
      const end = newline === -1 ? text.length : newline + 1;
      if (this.reading === "data") super.push(text.slice(at, end));
      if (newline !== -1) this.reading = "field";
      at = end;
    }
  }
}

/** What a request whose answer was over the limit fails with: a size error,
 * never a lost connection. */
export function tooLargeText(maxBytes: number): string {
  const mib = maxBytes / (1024 * 1024);
  const limit = Number.isInteger(mib) ? `${mib} MiB` : `${maxBytes} byte`;
  return `MCP result too large: over the ${limit} limit. The app is still connected; ask for less at a time.`;
}
