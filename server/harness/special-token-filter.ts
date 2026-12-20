// Chat-template control tokens (`<|eos|>`, `<|im_end|>`, `</s>`...) a model
// wrote as text, taken out of every engine's reply where all of them meet:
// the event bus. #2350 cleaned the OpenAI-compatible driver only; a bot
// on another engine still posted a bubble that read "<|eos|>" (2026-11-06),
// and so did its bot to bot messages. A reply that is nothing but tokens is
// no reply: its item.completed is dropped, so no bubble, notification or
// message to another bot is written, and the turn ends as one that said
// nothing (shared/chat-special-tokens.ts).
import { ChatSpecialTokenStream, stripChatSpecialTokens } from "../../shared/chat-special-tokens.ts";
import { FollowUpTextStream, splitFollowUpSuggestions } from "../messages/follow-up-suggestions.ts";
import { redactSecretsInText } from "../redact.ts";
import { newId, type RuntimeEvent } from "../contracts.ts";

type TextDelta = Extract<RuntimeEvent, { type: "content.delta" }>;

function streamKey(event: TextDelta): string {
  return [event.providerInstanceId ?? "", event.turnId ?? "", event.itemId ?? "", event.streamKind, event.synthetic ? "1" : ""].join("\u0000");
}

// Internal metadata for the transcript fold. Neither log serialization nor
// public runtime frames carry these choices.
const suggestionsByEvent = new WeakMap<RuntimeEvent, string[]>();
export const followUpSuggestionsOf = (event: RuntimeEvent) => suggestionsByEvent.get(event);

function endsAssistantItem(event: RuntimeEvent): boolean {
  return event.type === "turn.started" || event.type === "turn.completed" || event.type === "session.exited"
    || event.type === "cap.exhausted" || (event.type === "runtime.error" && event.terminal)
    || (event.type === "item.completed" && event.itemType === "assistant_text");
}

export class SpecialTokenFilter {
  private readonly followUps: (threadId: string) => boolean;
  /** The turn's engine picture flag per thread: `false` drops suggestions
   * that name a picture the model could never open (absent: unknown, keeps). */
  private readonly pictures: (threadId: string) => boolean | undefined;

  constructor(followUps: (threadId: string) => boolean = () => false, pictures: (threadId: string) => boolean | undefined = () => undefined) {
    this.followUps = followUps;
    this.pictures = pictures;
  }

  /** Per thread: each open text stream, with the last delta that names it. */
  private streams = new Map<string, Map<string, { last: TextDelta; stream: ChatSpecialTokenStream; followUps?: FollowUpTextStream }>>();

  /** The events to publish in place of this one, in order: none when it
   * carried only control tokens, and first the text a stream still held
   * when anything else happens on its thread. */
  filter(event: RuntimeEvent): RuntimeEvent[] {
    if (event.type === "content.delta") {
      let open = this.streams.get(event.threadId);
      if (!open) {
        open = new Map();
        this.streams.set(event.threadId, open);
      }
      const key = streamKey(event);
      let entry = open.get(key);
      if (!entry) {
        entry = { last: event, stream: new ChatSpecialTokenStream(), followUps: event.streamKind === "assistant_text" && this.followUps(event.threadId) ? new FollowUpTextStream(this.pictures(event.threadId)) : undefined };
        open.set(key, entry);
      }
      entry.last = event;
      const clean = entry.stream.feed(event.delta);
      const delta = entry.followUps ? entry.followUps.feed(clean) : clean;
      return delta ? [delta === event.delta ? event : { ...event, delta }] : [];
    }
    const out = this.flushThread(event);
    if (event.type === "item.completed" && event.itemType === "assistant_text" && typeof event.text === "string") {
      const raw = stripChatSpecialTokens(event.text);
      const { text, suggestions } = this.followUps(event.threadId) ? splitFollowUpSuggestions(raw, this.pictures(event.threadId)) : { text: raw };
      if (text !== event.text) {
        if (!suggestions && !text.trim() && event.text.trim()) return out;
        const clean = { ...event, text };
        if (suggestions) suggestionsByEvent.set(clean, suggestions.map((suggestion) => redactSecretsInText(suggestion)));
        out.push(clean);
        return out;
      }
    }
    out.push(event);
    return out;
  }

  /** Flush display text in order. A usage frame can split a fence, a line
   * or a marker. Keep the parser until the assistant item or turn ends. */
  private flushThread(event: RuntimeEvent): RuntimeEvent[] {
    const open = this.streams.get(event.threadId);
    if (!open) return [];
    const out: RuntimeEvent[] = [];
    for (const [key, entry] of open) {
      if (entry.last.streamKind === "assistant_text" && !endsAssistantItem(event)) continue;
      open.delete(key);
      const tail = entry.stream.finish();
      let rest = entry.followUps?.feed(tail) ?? tail;
      rest += entry.followUps?.finish().text ?? "";
      if (rest) out.push({ ...entry.last, eventId: newId(), delta: rest });
    }
    if (!open.size) this.streams.delete(event.threadId);
    return out;
  }
}
