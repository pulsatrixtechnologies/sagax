import { captureDeletionAudience } from "../bots/bot-deletion-audience.ts";
import type { BotRecord, Store } from "../store.ts";

interface Host {
  store: Pick<Store, "onChange" | "deletionAudience">;
  principals: { list(): readonly { id: string }[] };
  listedBotVisible(bot: BotRecord, viewerId: string): boolean;
  broadcast(payload: Record<string, unknown>): void;
}

export function observeBotErasure({ store, principals, listedBotVisible, broadcast }: Host): void {
  store.deletionAudience = (bot) =>
    captureDeletionAudience(bot.visibility, principals.list(), (id) => listedBotVisible(bot, id));
  store.onChange((change) => {
    if (change.type === "bot.erased") {
      broadcast({ kind: "bot.erased", botId: change.botId, deletionAudience: change.audience });
    }
  });
}
