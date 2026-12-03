// @ts-nocheck
/** limitCandidatesNow (#1388). Pure move from server/index.ts. */
import type { AutoEngine } from "../models/model-auto.ts";
export type Host = Record<string, any>;

export function createLimitCandidatesNow(getHost: () => Host): any {
function limitCandidatesNow(botId: string, threadId: string, speaker: unknown) {
  const host = getHost();

  const bot = threadId ? host.store.projectBotForTask(botId, threadId) : host.store.bot(botId);
  if (!bot) return [];
  const guestConfined = host.cloudGuestDriven(threadId) || host.botmailConfined(threadId);
  const backups = host.botRecoveryBackups(bot, host.cfg) as Array<{ instanceId: string; model: string }>;
  const engines = host.autoEnginesFor(bot, (speaker ?? { origin: "person" }) as TurnSpeaker, guestConfined) as AutoEngine[];
  return engines.map((engine) => {
    const models = engine.models.options.map((option) => option.id);
    const localModels = engine.models.options
      .filter((option) => option.local || option.localNetwork)
      .map((option) => option.id);
    // D-20261119-027: a local or local-network row is eligible here only
    // when the person chose it in recovery settings. autoEnginesFor already
    // applied engine access and model switches to these rows.
    for (const { instanceId, model } of backups) {
      if (instanceId === engine.instanceId && !models.includes(model) &&
          engine.unranked?.some((row) => row.id === model && (row.local === true || row.localNetwork === true))) {
        models.push(model);
        localModels.push(model);
      }
    }
    return {
      instanceId: engine.instanceId, driverKind: engine.driverKind,
      models, defaultModel: engine.models.default,
      ...(host.registry.get(engine.instanceId)?.localModel ? { local: true } : {}),
      ...(localModels.length ? { localModels } : {}),
      // D-20261130-040: extra-usage failover keeps only the person's own accounts;
      // without `via`, own vs organization cannot be told apart.
      ...(engine.via ? { via: engine.via } : {}),
    };
  });

}
  return limitCandidatesNow;
}
