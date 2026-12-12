// @ts-nocheck
/** announceProfileChange (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

/** #7048: switching engines can change image support without changing the
 * public profile. Keep the engine id in the server-side comparison only. */
export function announcedProfileKey(profile: unknown, instanceId?: string | null): string {
  return JSON.stringify([profile, instanceId ?? null]);
}

export function createAnnounceProfileChange(getHost: () => Host): any {
function announceProfileChange(botId: string) {
  const host = getHost();

  const bot = host.store.bot(botId);
  if (!bot) {
    host.announcedProfiles.delete(botId);
    return;
  }
  const profile = announcedProfileKey(host.botPublicProfile(bot), bot.modelSelection?.instanceId);
  const before = host.announcedProfiles.get(botId);
  host.announcedProfiles.set(botId, profile);
  if (before === profile) return;
  for (const group of host.store.groups) {
    if (group.memberIds.includes(botId)) host.broadcast({ kind: "group", group: host.publicGroupState(group) });
  }

}
  return announceProfileChange;
}
