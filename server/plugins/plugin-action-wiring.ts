// #6409: one action-required card in the person's conversation with their
// bot, through the keyed item card path (#4233, person-item-cards.ts): one
// keyed ask_choice card with the "Done" and "Not for me" choices, whose
// dismissal the card surface already carries per person. The service only
// asks for a version the person has not been asked about
// (capability-updates.ts actionAsked). It notifies as the other item cards
// do. It reaches the person whose update landed it (an installation update:
// the manager who ran it); an organization plugin's version is the console's.

import type { BotRecord } from "../store.ts";
import type { PersonAttentionItem } from "../../shared/person-attention.ts";
import { pluginActionCard, pluginIdOfItemKey, type PluginAction } from "../../shared/plugin-action.ts";
import { updateKey, type UpdatePerson } from "../capabilities/capability-updates.ts";
import type { InstalledPluginRecord } from "../capabilities/capability-update-providers.ts";

/** The pieces of the host the card raising reads, so the wiring stays out of
 * the host's entry file. */
export interface PluginActionWiringDeps {
  records: (person: UpdatePerson) => Promise<InstalledPluginRecord[]>;
  ownBots: (person: string) => BotRecord[];
  threadFor: (bot: BotRecord, personId?: string) => string | undefined;
  syncCards: (
    bot: BotRecord,
    threadId: string,
    scope: { routineId: string; routineName?: string },
    items: readonly PersonAttentionItem[],
    person: string | undefined,
    options: { retire?: boolean },
  ) => void;
}

/** Raise the raised versions' action cards for one person, in the background. */
export function createPluginActionRaiser(deps: PluginActionWiringDeps): (
  person: UpdatePerson,
  raised: readonly { key: string; version: string; action: PluginAction }[],
) => void {
  return (person, raised) => {
    if (!raised.length) return;
    void (async () => {
      const records = await deps.records(person);
      for (const entry of raised) {
        const record = records.find((candidate) => updateKey("plugin", candidate.scope, candidate.target, candidate.id) === entry.key);
        if (!record) continue;
        const own = deps.ownBots(person.id);
        const bot = (record.scope === "bot" ? own.find((one) => one.id === record.target) : undefined) ?? own[0];
        if (!bot || bot.hidden) continue;
        const threadId = deps.threadFor(bot, person.id);
        if (!threadId) continue;
        const card = pluginActionCard(pluginIdOfItemKey(entry.key), record.name, entry.version, entry.action);
        deps.syncCards(bot, threadId, card.scope, card.items, person.id, { retire: false });
      }
    })().catch((error) => { console.warn(`[capability-updates] the action card could not be raised: ${String(error)}`); });
  };
}