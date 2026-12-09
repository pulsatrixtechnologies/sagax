import { randomUUID } from "node:crypto";
import type { AttachmentDelivery } from "../../shared/attachment-delivery.ts";
import type { Message } from "../store.ts";
import { attachmentDeliveryWords } from "./attachment-delivery-words.ts";
import { attachForTurn, type SavedBotAttachment } from "./bot-attachment.ts";

const processId = randomUUID();
const retries = new Map<string, { principal: string; run: () => Promise<unknown> }>();

type DeliveryPatch = Pick<Message, "text" | "attachmentDelivery" | "attachments">;

function displayName(path: string): string {
  // Keep a display-only basename, with no path, markup or control sequences.
  return (path.trim().split(/[\\/]/).at(-1) ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 180) || "File";
}

export function createAttachmentDelivery(options: {
  name: string;
  threadId: string;
  principal: string;
  turn: { attachedFiles?: number };
  max: number;
  append: (patch: DeliveryPatch) => { id: string };
  patch: (id: string, patch: DeliveryPatch) => void;
  save: (progress: { onStart: () => void; onBytes: (copied: number, total: number) => void }) => Promise<SavedBotAttachment>;
  active: () => boolean;
  discard: (saved: SavedBotAttachment) => void;
  words: (state: AttachmentDelivery) => string;
}) {
  const name = displayName(options.name);
  let messageId: string | undefined;
  let wake: ReturnType<typeof setTimeout> | undefined;
  const key = () => `${options.threadId}:${messageId}`;
  const show = (state: AttachmentDelivery) => {
    const live = state.status === "copying" || (state.status === "failed" && state.canRetry);
    const patch = { text: options.words(state), attachmentDelivery: live ? { ...state, process: processId } : state };
    if (messageId) options.patch(messageId, patch);
    else messageId = options.append(patch).id;
  };
  const fail = (retryable: boolean) => {
    if (!messageId) return;
    const canRetry = Boolean(retryable && options.active() && options.principal);
    show({ name, status: "failed", ...(canRetry ? { canRetry: true } : {}) });
    if (!canRetry) return;
    retries.set(key(), { principal: options.principal, run });
    wake = setInterval(() => {
      if (options.active()) return;
      clearInterval(wake);
      retries.delete(key());
      try { show({ name, status: "failed" }); } catch { /* The conversation or its store is gone. */ }
    }, 1000);
    wake.unref();
  };
  const run = async () => {
    if (wake) clearInterval(wake);
    if (messageId) retries.delete(key());
    if (!options.active()) {
      fail(false);
      return { status: "ended" } as const;
    }
    let percent = 0;
    try {
      const outcome = await attachForTurn(options.turn, options.max, {
        save: () => options.save({
          onStart: () => {
            if (!options.active()) throw Object.assign(new Error("The turn ended before delivery."), { status: 409 });
            show({ name, status: "copying" });
          },
          onBytes: (copied, total) => {
            if (total <= 0 || !messageId || !options.active()) return;
            const next = Math.min(90, Math.floor(copied / total * 10) * 10);
            if (next <= percent) return;
            percent = next;
            show({ name, status: "copying", percent });
          },
        }),
        stillLive: options.active,
        publish: (saved) => {
          const state: AttachmentDelivery = { status: "ready", name: saved.attachment.kind !== "audio" && saved.attachment.name ? displayName(saved.attachment.name) : name };
          const patch = { text: options.words(state), attachmentDelivery: state, attachments: [saved.attachment] };
          if (messageId) options.patch(messageId, patch);
          else messageId = options.append(patch).id;
        },
        discard: options.discard,
      });
      if (outcome.status !== "attached") fail(false);
      return outcome;
    } catch (error) {
      const status = (error as { status?: unknown })?.status;
      // A missing source may be produced later in this turn. Permission,
      // type and size refusals require a new tool call with different input.
      fail(status === 404 || status === undefined || (typeof status === "number" && status >= 500));
      throw error;
    }
  };
  return run;
}

/** A restart cannot resume a source held by an old process. Both the live
 * wire and paged transcripts use this projection. The process marker itself
 * stays on the server. */
export function projectAttachmentDelivery(message: Message): Message {
  const state = message?.attachmentDelivery;
  if (!state?.process) return message;
  const { process, ...delivery } = state;
  if (process === processId) return { ...message, attachmentDelivery: delivery };
  const failed = { name: state.name, status: "failed" as const };
  return {
    ...message,
    text: state.status === "failed" ? message.text : attachmentDeliveryWords("en", failed),
    attachmentDelivery: failed,
  };
}

/** The HTTP route supplies the authenticated person and a visible message
 * ID. A retry consumes the old entry synchronously, before another request
 * can use it, and reuses the held turn's exact file and access checks. */
export async function retryAttachmentDelivery(threadId: string, messageId: string, principal: string): Promise<boolean> {
  const retry = retries.get(`${threadId}:${messageId}`);
  if (!retry || retry.principal !== principal) return false;
  await retry.run().catch(() => undefined);
  return true;
}
