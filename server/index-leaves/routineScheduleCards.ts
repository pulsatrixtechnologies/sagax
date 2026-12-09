import type { BotRecord, Store } from "../store.ts";
import type { Routine, RoutineManager } from "../routines/routines.ts";
import { canReachPeer } from "../peers/peer-roster.ts";
import { routineScheduleCard, routineScheduleCardZone } from "../routines/routine-schedule-card.ts";
import { cardLocale, routineScheduleSummary } from "../routines/routine-schedule-copy.ts";

interface ScheduleCardHost {
  IDENTITY: { kind: string };
  effectiveRunAs(routine: { botId: string; runAs?: string }): string | undefined;
  isPrincipalId(person: string): boolean;
  botSettings: { person(id: string): { timeZone?: string | null } };
  routines?: Pick<RoutineManager, "routineById">;
  store: Pick<Store, "bot">;
  routineSeenBy(routine: Routine, viewerId: string): boolean;
  primaryBotSameOwner(from: BotRecord, target: BotRecord): boolean;
  languageOfPerson(person: string | null | undefined): string;
}

export function createRoutineScheduleCards(getHost: () => Record<string, unknown>) {
  const host = () => getHost() as unknown as ScheduleCardHost;
  const routineWallClockZone = ({ botId, runAs }: { botId?: string; runAs?: string }): string | undefined => {
    const { IDENTITY, effectiveRunAs, isPrincipalId, botSettings } = host();
    if (IDENTITY.kind !== "perspicax" || !botId) return undefined;
    const person = effectiveRunAs({ botId, runAs });
    return person && isPrincipalId(person) ? botSettings.person(person).timeZone ?? undefined : undefined;
  };
  const routineScheduleForChat = (id: string, owning: BotRecord, person: string | null | undefined, roomId?: string) => {
    const { routines, store, routineSeenBy, primaryBotSameOwner, languageOfPerson } = host();
    const routine = routines?.routineById(id);
    const target = routine && store.bot(routine.botId);
    if (!routine || !target) return undefined;
    if (roomId ? routine.groupId !== roomId : person && !routineSeenBy(routine, person)) return undefined;
    if (target.id !== owning.id && (!primaryBotSameOwner(owning, target) || (!canReachPeer(owning, target) && !owning.chiefOfStaff))) return undefined;
    const language = cardLocale(languageOfPerson(person));
    const zone = routineScheduleCardZone(routine, routineWallClockZone(routine));
    return routineScheduleCard(routine, routineScheduleSummary(routine, zone, language), Date.now(), zone, language);
  };
  return { routineWallClockZone, routineScheduleForChat };
}
