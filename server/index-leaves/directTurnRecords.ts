// The records of a direct turn's dispatch that server/index.ts keeps by thread. Pure move from server/index.ts.
import type { ResolvedSender } from "../../shared/wire.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { DataContext } from "../data-context.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import type { WorkOrigin } from "../peers/peer-provenance.ts";
import type { RoutineRunTrigger } from "../routines/routines.ts";
import type { Message } from "../store.ts";
import type { Surface } from "../surface.ts";
import type { UsageTrigger } from "../usage/usage-ledger.ts";

export type DirectTurnDispatchClaim = {
  id: string;
  botId: string;
  threadId: string;
  phase: "setup" | "dispatching";
  /** A call warm. It must not make the thread look busy: the first utterance
   * joins the process instead of queueing behind it. */
  warm?: boolean;
};

export type DirectRequestOwner = {
  generation: string; messageId?: string; generations: Set<string>; turnId: string | null; stopped?: boolean;
  /** #6089: the delegation's request line this turn answers, where a
   * refused sign-in's cause is kept for await_turn. */
  delegatedMessageId?: string;
  /** Set when a routine run or a webhook started this request (lending
   * provenance on a Cloud home: server/cloud-lending.ts). */
  automation?: RoutineRunTrigger;
  /** Where this request's work started (turnOrigin), settled once when it
   * was admitted. */
  origin?: WorkOrigin;
  /** Words said on a voice call. Only a call turn drops its late output
   * after a stop; a typed turn still records its cancelled tool row. */
  voiceCall?: true;
  /** The request began with the person's own line here (saved-steps journals). */
  personLine?: true;
  /** The routine run whose turn this request is (requestRoutineRun): set
   * when the run started the turn, kept by that request's continuations. */
  routineRunId?: string;
};

export type ComputerSelectionTurn = {
  generation: string;
  botId: string;
  source: Message;
  text: string;
  dataContext?: DataContext;
  mounted?: Surface;
  selected?: Surface;
  previousSurface?: Surface;
};

/** What an auto send carried, kept with its routing handle. */
export interface AutoRouteContext {
  replyTo?: Message;
  sendId?: string;
  sender?: ResolvedSender;
  trigger?: UsageTrigger;
  speaker?: TurnSpeaker;
  principalId?: string;
  auth?: RequestAuth;
}
