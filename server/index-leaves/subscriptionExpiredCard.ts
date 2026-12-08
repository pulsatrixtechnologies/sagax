// @ts-nocheck
/** subscriptionExpiredCard (#1388). Pure move from server/index.ts. */
import { orgBotAccountSignInRefused } from "./orgBotAccounts.ts";
export type Host = Record<string, any>;

export function createSubscriptionExpiredCard(getHost: () => Host): any {
function subscriptionExpiredCard(bot: BotRecord, instance: { driverKind: string; displayName?: string }, ran: { via: string; payerPrincipalId?: string; routine?: true; orgBotAccount?: string } | undefined, message: string) {
  const host = getHost();
  const { subscriptionDriver } = host;
  // D-20261207-043: the organization account's own sign-in was refused: it is
  // renewed or marked in its holder's folder (the next runs wait for it), and
  // no card asks the bot's owner to reconnect an account that is not theirs
  if (ran?.via === "org-account" && ran.orgBotAccount) {
    if (host.readinessFailureClass(message)?.cause === "signed_out") orgBotAccountSignInRefused(host, ran.orgBotAccount);
    return null;
  }

  const payer = ran?.payerPrincipalId?.trim().toLowerCase();
  const card = host.signInExpiredCard({
    identity: host.IDENTITY.kind, via: ran?.via, subscriptionDriver: subscriptionDriver(instance.driverKind), message,
    payerPrincipalId: payer, botId: bot.id, botName: bot.name, ownerPrincipalId: host.effectiveBotOwner(bot),
    engine: host.engineNameForViewer(host.engineDisplayName(instance), host.driverDisplayName(instance.driverKind), payer ? host.personIsOrgAdmin(payer) : false),
    ...(ran?.routine ? { routine: true } : {})
  });
  return card;

}
  return subscriptionExpiredCard;
}
