// @ts-nocheck
/** memoryPromptFor (#1388). Pure move from server/index.ts. */
import { memorySystemPrompt } from "../workspace/workspace.ts";
import { notesDestination } from "./turnAudience.ts";
export type Host = Record<string, any>;

export function createMemoryPromptFor(getHost: () => Host): any {
function memoryPromptFor(bot: BotRecord, opts: { managedWrites?: boolean; fileTools?: boolean; withholdHostTools?: boolean; audience?: MemoryDestination; threadId?: string } = {}) {
  const host = getHost();

  const { threadId, ...rest } = opts;
  // work handed on from a room shows only what that room may be shown
  const audience = (threadId ? notesDestination(host, bot, threadId) : undefined) ?? opts.audience;
  return memorySystemPrompt(bot.id, {
    ...rest,
    ...(audience ? { audience } : {}),
    enabled: bot.memoryEnabled !== false,
    company: bot.memoryEnabled === false ? undefined : host.companyTextForBots({
      ownerKey: host.store.botOwnerKey(bot),
      bots: host.store.bots.map((item) => ({ id: item.id, ownerKey: host.store.botOwnerKey(item) })),
      read: (id) => host.companyMemory.get(id)
    })
  });

}
  return memoryPromptFor;
}
