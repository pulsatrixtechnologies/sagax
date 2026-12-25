// @ts-nocheck
/** peerSpeaker (#1388). Pure move from server/index.ts. */
import { DATA_DIR } from "../config.ts";
import { orgBotAccountStore } from "../org/org-bot-account-store.ts";
export type Host = Record<string, any>;

/** D-20261207-053: a hop carries organization accounts only from the authorized
 * bot's own owner-routine turn. A further hop copies what that caller already
 * carried, so the routine's account wins over a teammate's own. A peer turn
 * that carried nothing attaches nothing, even when the caller is named on an
 * account. A person's chat hop carries none. */
function followedAccounts(host: Host, fromBotId: string, fromThreadId: string | undefined, routine: boolean) {
  if (!routine || host.IDENTITY?.kind !== "perspicax") return undefined;
  const source = fromThreadId ? host.turnSpeakers?.get?.(fromThreadId) : undefined;
  // A peer lineage that arrived with nothing must not pick up this caller's
  // own grants: an unauthorized routine that reached an authorized bot does
  // not start an organization-account chain.
  if (source?.origin === "peer") return source.routineOrgAccounts?.grants?.length ? source.routineOrgAccounts : undefined;
  if (source?.origin !== "owner-routine") return undefined;
  const grants = orgBotAccountStore(host.DATA_DIR ?? DATA_DIR).grantsFor(fromBotId);
  if (!grants.length) return undefined;
  const bot = host.store?.bot?.(fromBotId);
  const homeDriver = host.registry?.get?.(bot?.modelSelection?.instanceId)?.driverKind || grants[0].driver;
  return { grants, homeDriver };
}

export function createPeerSpeaker(getHost: () => Host): any {
function peerSpeaker(fromBotId: string, fromThreadId?: string) {
  const host = getHost();

  const principalId = fromThreadId ? host.turnSpeakerPrincipals.get(fromThreadId) : undefined;
  const routine = fromThreadId ? host.turnRoutineLineage.has(fromThreadId) : false;
  const routinePayer = routine && fromThreadId ? host.turnRoutinePayers.get(fromThreadId) : undefined;
  const routineTrigger = routine && fromThreadId ? host.routineTriggerOf(fromThreadId) : undefined;
  const sourceBot = host.store.bot(fromBotId);
  const authorization = routine && sourceBot && fromThreadId ? host.routineOwnerAuthorizationFor(sourceBot, fromThreadId) : null;
  const routineOrgAccounts = followedAccounts(host, fromBotId, fromThreadId, routine);
  return { origin: "peer", fromBotId, ...(principalId !== undefined ? { principalId } : {}), ...(routine ? { routine: true as const } : {}), ...(routinePayer ? { routinePayer } : {}), ...(routineTrigger ? { routineTrigger } : {}), ...(authorization ? { routineOwnerAuthorization: authorization } : {}), ...(routineOrgAccounts ? { routineOrgAccounts } : {}), ...(fromThreadId && host.botmailConfined?.withheld?.(fromThreadId) ? { withoutSecrets: true as const } : {}) };

}
  return peerSpeaker;
}
