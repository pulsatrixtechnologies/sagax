import { z } from "zod";
import { readConversations, saveConversations, type OfflineBatch } from "./offline-brief.ts";
import { hashMemoryText } from "./memory/memory-store.ts";
import { offlineMemoryHead } from "./bots/offline-brief.ts";
import { redactSecretsInText } from "./redact.ts";
import type { ParentPortLike } from "./parent-port.ts";
import type { Store } from "./store.ts";
import type { OfflineReturnLine } from "../shared/offline-return.ts";

export const returnPayload = z.object({
  id: z.string().uuid(), botId: z.string(), principalId: z.string(), takenAt: z.number(),
  base: z.string(), local: z.string(),
  conversation: z.array(z.object({ role: z.enum(["user", "bot"]), text: z.string(), at: z.number() })).min(1),
});

export function localMemoryHash(botId: string) {
  return hashMemoryText(offlineMemoryHead(botId));
}

export interface OfflineDesktop {
  root: string;
  port: ParentPortLike;
  busy?: (botId: string, threadId: string) => boolean;
}

function collect(store: Pick<Store, "activePath">, threadId: string, batch: OfflineBatch) {
  const requests = new Set(batch.requests);
  const conversation: OfflineReturnLine[] = [];
  for (const row of store.activePath(threadId)) {
    if (row.kind !== "text" || !row.text || (row.role !== "user" && row.role !== "bot")) continue;
    if (!requests.has(row.role === "user" ? row.id : row.requestMessageId ?? "")) continue;
    conversation.push({ role: row.role, text: redactSecretsInText(row.text), at: row.at });
  }
  if (!conversation.length) return null;
  const { id, botId, principalId, at, base } = batch;
  const memory = offlineMemoryHead(botId);
  const local = hashMemoryText(memory) === batch.localStart ? base : memory;
  return { id, botId, principalId, takenAt: at, conversation, base: redactSecretsInText(base), local };
}

// Keep the desktop's authenticated reachability signal with its private port.
// A saved brief can outlive an outage. It must not intercept a recovered turn.
const connected = new WeakMap<ParentPortLike, { origin: string; principalId: string }>();

export function organizationReconnected(port: ParentPortLike | undefined, owner?: { origin: string; principalId: string } | null) {
  const session = port && connected.get(port);
  return !!session && session.origin === owner?.origin && session.principalId === owner.principalId;
}

export function listenForOfflineReturn({ root, port, busy }: OfflineDesktop, store: Pick<Store, "activePath">) {
  port.on("message", ({ data }) => {
    const event = data as { type?: string; origin?: string; principalId?: string; id?: string } | undefined;
    if (event?.type === "offline:unreachable") {
      if (connected.get(port)?.origin === event.origin) connected.delete(port);
      return;
    }
    if (event?.type === "offline:connected" && event.origin && event.principalId) {
      connected.set(port, { origin: event.origin, principalId: event.principalId });
    }
    if (event?.type !== "offline:connected" && event?.type !== "offline:received") return;
    const marks = readConversations(root);
    for (const [threadId, mark] of Object.entries(marks)) {
      if (!mark.batches?.length) continue;
      if (event.type === "offline:received") {
        mark.batches = mark.batches.filter(batch => batch.id !== event.id);
        continue;
      }
      for (const batch of mark.batches) {
        if (batch.origin !== event.origin || batch.principalId !== event.principalId || busy?.(batch.botId, threadId)) continue;
        const payload = collect(store, threadId, batch);
        if (!payload) continue;
        batch.sent = true;
        port.postMessage({ type: "offline:submit", origin: batch.origin, payload });
      }
    }
    if (Object.keys(marks).length) saveConversations(root, marks);
  });
}
