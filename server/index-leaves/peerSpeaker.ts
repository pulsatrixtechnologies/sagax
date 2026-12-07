// @ts-nocheck
/** peerSpeaker (#1388). Pure move from server/index.ts. */
import { DATA_DIR } from "../config.ts";
import { orgBotAccountStore } from "../org/org-bot-account-store.ts";
export type Host = Record<string, any>;

/** D-20261207-053: a hop a routine started carries the routine bot's organization
 * accounts. A further hop copies what the caller already carried, so the
 * routine's account wins over a teammate's own. A person's chat hop carries none. */
function followedAccounts(host: Host, fromBotId: string, fromThreadId: string | undefined, routine: boolean) {
  if (!routine || host.IDENTITY?.kind !== "perspicax") return undefined;
  const source = fromThreadId ? host.turnSpeakers?.get?.(fromThreadId) : undefined;
  const carried = source?.origin === "peer" ? source.routineOrgAccounts : undefined;
  if (carried?.grants?.length) return carried;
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
  return { origin: "peer", fromBotId, ...(principalId !== undefined ? { principalId } : {}), ...(routine ? { routine: true as const } : {}), ...(routinePayer ? { routinePayer } : {}), ...(routineTrigger ? { routineTrigger } : {}), ...(authorization ? { routineOwnerAuthorization: authorization } : {}), ...(routineOrgAccounts ? { routineOrgAccounts } : {}) };

}
  return peerSpeaker;
}
