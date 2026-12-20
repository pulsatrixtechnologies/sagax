import { buildOfflineProposal } from "../../shared/offline-proposal.ts";
import { offlineMemoryHead } from "../bots/offline-brief.ts";
import { MEMORY_INDEX } from "../memory/memory-store.ts";
import { returnPayload } from "../offline-reconnect.ts";
import type { OfflineReturnStore } from "../offline-return-store.ts";
import type { BotOfflineBriefRouteDeps } from "./bot-offline-brief.ts";
import { PASS, type RouteHandler } from "./table.ts";

function snapshot(text: string) {
  return { [MEMORY_INDEX]: { key: MEMORY_INDEX, name: MEMORY_INDEX, text } };
}

export function createReconnectRoute(owns: BotOfflineBriefRouteDeps["owns"], returns: OfflineReturnStore): RouteHandler {
  return async ({ req, res, path, method, json, readBody, auth }) => {
    const match = /^\/api\/bots\/([\w-]+)\/offline-proposals$/.exec(path);
    if (!match || method !== "POST") return PASS;
    const parsed = returnPayload.safeParse(await readBody(req));
    if (!parsed.success || parsed.data.botId !== match[1]) return json(res, 400, { error: "Invalid offline return" });
    const { botId, id, principalId, takenAt, conversation, base, local } = parsed.data;
    if (auth.kind !== "session" || auth.session.principalId !== principalId || !owns(auth, botId)) {
      return json(res, 403, { error: "Unknown bot" });
    }
    const prior = returns.get(id);
    if (prior && (prior.botId !== botId || prior.ownerUserId !== principalId)) return json(res, 409, { error: "Invalid return id" });
    if (!prior) {
      const merge = buildOfflineProposal({
        botId, base: snapshot(base), localNotes: snapshot(local),
        serverNotes: snapshot(offlineMemoryHead(botId)),
        conversation: { botId, messages: conversation.map(({ role, text, at }) => ({ sender: role === "user" ? "person" : "bot", text, at })) },
      });
      returns.add({ id, botId, ownerUserId: principalId, takenAt, conversation, merge, status: "pending",
        notes: merge.notes.flatMap(note => note.resolved && local !== base && local !== note.server?.text ? [note.resolved.text] : []) });
    }
    return json(res, 200, { id });
  };
}
