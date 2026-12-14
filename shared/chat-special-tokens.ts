// Chat-template control tokens a model wrote as text. A local server whose
// template or tokenizer config does not match the model (oMLX, llama.cpp
// without --jinja, a GGUF with a stock template) can stream the model's own
// end marker as content: a bot's reply read "<|eos|>" (2026-11-06). These
// tokens are never words a person reads, so they leave the start and the end
// of a reply. One quoted in the middle of a sentence stays as written.

/** End of turn markers that end a local model's reply, so the model's own end
 * marker ends it instead of being written as text when the server's chat
 * template does not know it. Only pipe tokens: a bare `</s>` can be real text
 * (HTML strikethrough).
 *
 * The chat completions contract carries at most four `stop` strings (a fifth
 * is refused: "stop must be up to four strings", #5932), so the order counts:
 * the first four go to the server as `stop` (the end of turn of the observed
 * `<|eos|>` case, ChatML, Llama 3, and the GPT-style end of text); the others
 * end the reply on the received text (openai-chat-completion.ts). `<|end|>`
 * (Phi) is usually followed by `<|endoftext|>`, and `<|im_start|>` (ChatML's
 * next turn) by `<|im_end|>` before it, both on the wire. */
export const CHAT_STOP_SEQUENCES: readonly string[] = ["<|eos|>", "<|im_end|>", "<|eot_id|>", "<|endoftext|>", "<|end|>", "<|im_start|>"];

/** `<|eos|>`, `<|im_end|>`, `<|eot_id|>`, `<|END_OF_TURN_TOKEN|>`... */
const PIPE_TOKEN = String.raw`<\|[A-Za-z0-9_]{1,40}\|>`;
/** Tokens without pipes (Llama 2, Gemma, T5 families). */
const BARE_TOKENS = ["</s>", "<s>", "<eos>", "<bos>", "<pad>", "<end_of_turn>", "<start_of_turn>"];
const TOKEN = `(?:${PIPE_TOKEN}|${BARE_TOKENS.map((token) => token.replace(/[|/]/g, "\\$&")).join("|")})`;
/** `<|im_start|>assistant` and `<start_of_turn>model` name the speaker after the marker. */
const ROLE = String.raw`(?:(?<=<\|im_start\|>|<start_of_turn>)(?:assistant|model|system|user)\b)?`;

const LEADING = new RegExp(String.raw`^\s*(?:${TOKEN}${ROLE}\s*)+`);
const TRAILING = new RegExp(String.raw`(?:\s*${TOKEN})+\s*$`);
const TOKEN_AT_END = new RegExp(`${TOKEN}$`);
const ROLE_PENDING = new RegExp(String.raw`^\s*(?:${TOKEN}\s*)*(?:<\|im_start\|>|<start_of_turn>)[a-z]*$`);
const PIPE_PREFIX = /^<(?:\|[A-Za-z0-9_]{0,40}\|?)?$/;

function isTokenPrefix(tail: string): boolean {
  return PIPE_PREFIX.test(tail) || BARE_TOKENS.some((token) => token.length > tail.length && token.startsWith(tail));
}

function stripLeading(text: string): string {
  return text.replace(LEADING, "");
}

/** Where the first stop marker begins, past the reply's leading tokens when
 * it has not started (a `<|im_start|>assistant` header opens a reply, it does
 * not end it); -1 if none. */
function stopIndex(text: string, stops: readonly string[], started: boolean): number {
  if (!stops.length) return -1;
  const from = started ? 0 : text.length - stripLeading(text).length;
  let at = -1;
  for (const stop of stops) {
    const index = text.indexOf(stop, from);
    if (index !== -1 && (at === -1 || index < at)) at = index;
  }
  return at;
}

/** Where the text's tail that could still become a stop marker begins; the
 * text's length if none. */
function stopPrefix(text: string, stops: readonly string[]): number {
  let start = text.length;
  for (const stop of stops) {
    for (let size = Math.min(stop.length - 1, text.length); size > 0; size--) {
      if (stop.startsWith(text.slice(text.length - size))) {
        start = Math.min(start, text.length - size);
        break;
      }
    }
  }
  return start;
}

/** A whole reply without the control tokens at its start and end; a reply
 * that is nothing but tokens comes back empty. A stop marker (`stops`) ends
 * the reply where it shows, as a server's `stop` would. */
export function stripChatSpecialTokens(text: string, stops: readonly string[] = []): string {
  const stop = stopIndex(text, stops, false);
  if (stop !== -1) return stripChatSpecialTokens(text.slice(0, stop)).trimEnd();
  if (!text.includes("<")) return text;
  const lead = stripLeading(text);
  const out = lead.replace(TRAILING, "");
  return out === text ? text : out.trim() ? out.trimEnd() : "";
}

/** Where the text's tail of control tokens (and the whitespace between them),
 * or of a token still being written, begins; the text's length if none. */
function heldTail(text: string): number {
  let start = text.length;
  const lt = text.lastIndexOf("<");
  if (lt !== -1 && isTokenPrefix(text.slice(lt))) start = lt;
  for (;;) {
    let end = start;
    while (end > 0 && /\s/.test(text[end - 1]!)) end--;
    const match = TOKEN_AT_END.exec(text.slice(0, end));
    if (!match) return start;
    start = end - match[0].length;
  }
}

/**
 * The same cleaning on a stream: a token split across deltas never shows, and
 * one at the end is dropped. A token (and the spaces around it) is held until
 * the next words arrive; then it was part of the sentence and is let through.
 * A stop marker (`stops`) ends the stream: nothing after it shows.
 */
export class ChatSpecialTokenStream {
  private held = "";
  private started = false;
  private ended = false;
  private readonly stops: readonly string[];

  constructor(stops: readonly string[] = []) {
    this.stops = stops;
  }

  /** A stop marker showed: the reply ended there. */
  get stopped(): boolean {
    return this.ended;
  }

  feed(delta: string): string {
    if (this.ended) return "";
    const text = this.held + delta;
    if (!this.started && ROLE_PENDING.test(text)) {
      this.held = text;
      return "";
    }
    const stop = stopIndex(text, this.stops, this.started);
    if (stop !== -1) {
      this.ended = true;
      this.held = "";
      return this.release(text.slice(0, stop).replace(TRAILING, "").trimEnd());
    }
    const cut = Math.min(heldTail(text), stopPrefix(text, this.stops));
    // A separate indentation delta can mark the next line as literal code.
    // Keep it with the first word, even when a partial token follows it.
    if (!this.started && cut && !text.slice(0, cut).trim()) {
      this.held = text;
      return "";
    }
    this.held = text.slice(cut);
    return this.release(text.slice(0, cut));
  }

  /** What is left once the stream ends: never a trailing token. */
  finish(): string {
    const rest = this.held;
    this.held = "";
    return this.release(rest.replace(TRAILING, ""));
  }

  private release(text: string): string {
    const out = this.started ? text : stripLeading(text);
    if (out.trim()) this.started = true;
    return this.started ? out : "";
  }
}
