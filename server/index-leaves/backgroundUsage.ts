// D-20261210-017: the usage row of one background one-shot call of a bot (the
// skill review, soul sort, session summaries and the page model through
// botTextEngine; thread titles; topic digests). Booked as those calls always
// were, with no meter of its own: the bot, its engine, the model that
// answered, the trigger `bot` (server/usage/usage-ledger.ts), and a thread id
// of its own named after the job, so each call is its own row. Memory upkeep
// books the same row through server/side-jobs.ts.
import { randomUUID } from "node:crypto";

import { backgroundTextModel, type ModelSelection } from "../../shared/model-selection.ts";
import type { TextGenerationOptions } from "../contracts.ts";

export type Host = Record<string, any>;

type OnUsage = NonNullable<TextGenerationOptions["onUsage"]>;

export function createBackgroundUsage(getHost: () => Host) {
  /** The onUsage of one call of `purpose` ("title", "digest", "skill-review"...). */
  return function backgroundUsage(bot: { id: string; name: string }, instance: { instanceId: string; driverKind: string }, purpose: string): OnUsage {
    const threadId = `${purpose}-${randomUUID()}`;
    return (usage) => getHost().bookTurnUsage({
      botId: bot.id,
      botName: bot.name,
      threadId,
      instanceId: instance.instanceId,
      driverKind: instance.driverKind,
      model: usage.model,
      input: usage.input ?? 0,
      output: usage.output ?? 0,
      ...(usage.cachedInput !== undefined ? { cachedInput: usage.cachedInput } : {}),
      costUsd: usage.costUsd ?? null,
      trigger: { kind: "bot", botId: bot.id },
    }, usage.input !== undefined && usage.output !== undefined);
  };
}

/** A bot's one-shot on `instance`, signed in as its turn is (botOneShotText),
 * with its usage booked under `purpose`: titles and topic digests, which
 * wrote no usage row before. */
export function createBookedOneShot(getHost: () => Host) {
  return function bookedOneShot(bot: { id: string; name: string; modelSelection?: ModelSelection }, instance: { instanceId: string; driverKind: string; generateText?: (prompt: string, options?: TextGenerationOptions) => Promise<string> }, purpose: string) {
    const host = getHost();
    const call = host.botOneShotText(bot, instance, instance.generateText!.bind(instance));
    const botModel = bot.modelSelection?.instanceId === instance.instanceId ? backgroundTextModel(bot.modelSelection) : undefined;
    return (prompt: string, options?: TextGenerationOptions) => call(prompt, { botModel, ...options, onUsage: host.backgroundUsage(bot, instance, purpose) });
  };
}
