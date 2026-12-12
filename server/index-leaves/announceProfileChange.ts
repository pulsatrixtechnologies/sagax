// @ts-nocheck
/** announceProfileChange (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createAnnounceProfileChange(getHost: () => Host): any {
function announceProfileChange(botId: string) {
  const host = getHost();

  const bot = host.store.bot(botId);
  if (!bot) {
    host.announcedProfiles.delete(botId);
    return;
  }
  const profile = JSON.stringify(host.botPublicProfile(bot));
  const before = host.announcedProfiles.get(botId);
  host.announcedProfiles.set(botId, profile);
  // #7048: the room's picture of this member, the engine it runs on included,
  // is what decides whether its bot opens a picture for someone who does not
  // own it. An engine switch alone leaves the public profile unchanged, so the
  // room must be told again whenever the engine changes, not only when the
  // profile does: otherwise a colleague keeps pasting on the old engine's
  // answer. The first sight of a bot (before === undefined) is not a change.
  const engine = bot.modelSelection?.instanceId ?? null;
  const engineBefore = host.announcedEngines?.get(botId);
  const engineChanged = engineBefore !== undefined && engineBefore !== engine;
  if (host.announcedEngines) host.announcedEngines.set(botId, engine);
  if (before !== undefined && before === profile && !engineChanged) return;
  for (const group of host.store.groups) {
    if (group.memberIds.includes(botId)) host.broadcast({ kind: "group", group: host.publicGroupState(group) });
  }

}
  return announceProfileChange;
}
