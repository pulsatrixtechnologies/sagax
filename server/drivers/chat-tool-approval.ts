// Per-turn ask gate, adapted from the approval lifecycle in #780.
// Register before publishing: a harness listener may answer synchronously.
import { harnessAnswerSource, newId, type RequestOutcome } from "../contracts.ts";
import type { AskQuestion } from "../../shared/ask-question.ts";
import { argumentsDigest } from "../approvals/unproven-rule.ts";

/** `grant`: what "Always allow this session" on this card would keep allowed
 * (ChatToolCallView.grant). Absent when the card can only allow once.
 * `heldItemId`: the itemId of the tool call row this permission ask holds
 * (call.id, one turn's scope), carried onto request.opened so the card pairs
 * with its row by id, never by position (D-20261215-013).
 * `inputDigest`: every argument of the call, whole (approvals/unproven-rule.ts); `args`: the arguments themselves
 * (harness/call-arguments.ts), never on the event. */
interface Ask { id: string; tool: string; summary: string; grant?: string; mcpTool?: string; heldItemId?: string; inputDigest?: string; args?: unknown }
type Source = "user" | "auto" | "timeout" | "system";

interface Card {
  kind: "permission" | "question";
  ask: Ask;
  /** Exactly-once: a second finish is a no-op because the card left the map. */
  finish(source: Source, decision?: { allowed?: boolean; always?: boolean; message?: string }): void;
}

export function createChatToolApproval(options: {
  signal: AbortSignal;
  open(ask: Ask): void;
  resolved(ask: Ask, allowed: boolean, source: Source): void;
  openQuestion(ask: Ask, questions: AskQuestion[]): void;
  resolvedQuestion(ask: Ask, answered: boolean, source: Source): void;
  /** The conversation's "Always allow this session" grants. The driver keeps
   * the set across the conversation's turns; an ask it covers is allowed
   * without a card, as Claude and ACP agents do with their own. */
  granted?: Set<string>;
  timeoutMs?: number;
}) {
  const pending = new Map<string, Card>();
  let closed = false;
  /** The answer and who gave it: a person's or a rule's deny is a refusal, a deadline or a closing turn is not. */
  const askWithSource = (tool: string, summary: string, grant?: string, mcpTool?: string, heldItemId?: string, args?: unknown): Promise<{ allowed: boolean; source: Source }> => {
    if (closed || options.signal.aborted) return Promise.resolve({ allowed: false, source: "system" });
    if (grant !== undefined && options.granted?.has(grant)) return Promise.resolve({ allowed: true, source: "system" });
    const ask: Ask = { id: newId(), tool, summary, ...(grant !== undefined && options.granted ? { grant } : {}), ...(mcpTool ? { mcpTool } : {}), ...(heldItemId ? { heldItemId } : {}), ...(args !== undefined ? { args, inputDigest: argumentsDigest(mcpTool ?? tool, args as Record<string, unknown>) } : {}) };
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      const card: Card = {
        kind: "permission",
        ask,
        finish(source, decision) {
          if (!pending.delete(ask.id)) return;
          clearTimeout(timer);
          options.signal.removeEventListener("abort", abort);
          const allowed = decision?.allowed === true;
          if (allowed && decision?.always && ask.grant !== undefined) options.granted?.add(ask.grant);
          options.resolved(ask, allowed, source);
          resolve({ allowed, source });
        },
      };
      const abort = () => card.finish("system");
      timer = setTimeout(() => card.finish("timeout"), options.timeoutMs ?? 15 * 60_000);
      timer.unref?.();
      pending.set(ask.id, card);
      options.signal.addEventListener("abort", abort, { once: true });
      options.open(ask);
    });
  };
  return {
    ask: (tool: string, summary: string, grant?: string, mcpTool?: string, args?: unknown) => askWithSource(tool, summary, grant, mcpTool, undefined, args).then(({ allowed }) => allowed),
    askWithSource,
    question(tool: string, summary: string, questions: AskQuestion[]): Promise<string | null> {
      if (closed || options.signal.aborted) return Promise.resolve(null);
      const ask = { id: newId(), tool, summary };
      return new Promise((resolve) => {
        let timer: ReturnType<typeof setTimeout>;
        const card: Card = {
          kind: "question",
          ask,
          finish(source, decision) {
            if (!pending.delete(ask.id)) return;
            clearTimeout(timer);
            options.signal.removeEventListener("abort", abort);
            // Only the person's reply resolves a question; a timeout or
            // abort resolves null so no system note can occupy the answer
            // slot the model reads as the person's words.
            const reply = typeof decision?.message === "string" && decision.message.length > 0 ? decision.message : null;
            options.resolvedQuestion(ask, reply !== null, source);
            resolve(reply);
          },
        };
        const abort = () => card.finish("system");
        timer = setTimeout(() => card.finish("timeout"), options.timeoutMs ?? 15 * 60_000);
        timer.unref?.();
        pending.set(ask.id, card);
        options.signal.addEventListener("abort", abort, { once: true });
        options.openQuestion(ask, questions);
      });
    },
    answer(id: string, behavior: "allow" | "deny" | "answer", message?: string, always?: boolean, source?: "auto"): RequestOutcome {
      const card = pending.get(id);
      if (!card || options.signal.aborted) return "unavailable";
      const who = harnessAnswerSource({ source });
      if (behavior === "deny") {
        card.finish(who);
        return "rejected";
      }
      if (card.kind === "permission") {
        // An answer is not a permission: only allow or deny settles it.
        if (behavior !== "allow") return "unavailable";
        card.finish(who, { allowed: true, always: always === true });
        return "allowed-once";
      }
      // And an allow is not an answer: a question settles only on a real
      // reply, never a blank the model would have to interpret.
      if (behavior === "answer" && typeof message === "string" && message.trim()) {
        card.finish(who, { message });
        return "answered";
      }
      return "unavailable";
    },
    close() {
      closed = true;
      for (const card of pending.values()) card.finish("system");
    },
  };
}
