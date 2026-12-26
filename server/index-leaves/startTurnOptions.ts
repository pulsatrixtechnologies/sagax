/** What a caller of startTurn may pass. Pure move from server/index.ts. */
import type { ResolvedSender } from "../../shared/wire.ts";
import type { ConfinedBy } from "../../shared/confined-by.ts";
import type { DataContext } from "../data-context.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import type { AutoChainEntry } from "../models/model-auto.ts";
import type { WorkOrigin } from "../peers/peer-provenance.ts";
import type { RoutineRunOn, RoutineRunTrigger } from "../routines/routines.ts";
import type { Message } from "../store.ts";
import type { AccountRetry } from "../usage/limit-failover-host.ts";
import type { UsageTrigger } from "../usage/usage-ledger.ts";
import type { DirectTurnOutcome } from "./settleDirectFollowup.ts";

export type StartTurnOptions = {
  commsDepth?: number;
  userMessage?: Message;
  /** The generation of a failed turn of the same request this turn takes
   * again (a usage limit's backup, limit-failover-host.ts): the work that
   * turn handed out stays its, and this turn continues its root rather
   * than opening a second one (docs/runtime-contract.md, I11). */
  continuesGeneration?: string;
  /** Admission must succeed before editing the active transcript branch. */
  editedMessageId?: string;
  /** The person who sent this, when not the desktop owner. */
  sender?: ResolvedSender;
  /** Who this turn speaks for, for the organization engine gate. Paths
   * that know it state it; otherwise it is read from the sender, the
   * peer provenance or the trigger, and nothing known is an unknown
   * person (never the owner). */
  speaker?: TurnSpeaker;
  /** Who the usage ledger books this turn to: the sender of the message
   * that starts it, captured when that message was accepted. Absent on
   * continuations, which stay with the ask they continue. */
  trigger?: UsageTrigger;
  /** Extra transcript ids to omit (every drained queued line, not just the last). */
  excludeMessageIds?: string[];
  /** Routines run in detached tasks; pin the destination for the whole turn. */
  threadId?: string;
  /** Cloud routines use the bot's Boat VM, driven by the bot's own engine
   * through its computer tools. */
  runOn?: RoutineRunOn;
  /** Lets the system prompt put externally supplied payloads behind an
   * explicit untrusted-data boundary without changing ordinary chat. */
  automationSource?: RoutineRunTrigger;
  /** the caller was already running unattended, so this turn is too */
  unattended?: boolean;
  /** Bot delivery (including self-opened jobs): whose words this line carries,
   * recorded on the message itself (Message.peerAsk). */
  peerAsk?: Message["peerAsk"];
  /** Resume an agent after the user completed an inline connection or credential card.
   * The prompt is control-plane context: it reaches the provider without
   * masquerading as another message authored by the user. */
  cardContinuation?: boolean;
  /** Harness-only: the turn that tells the person about a message left at a
   * phone line's public reception (server/bots/public-reception.ts). */
  publicReception?: true;
  /** #4238: the server's own outcome ask in an exchange it already
   * answered: a closed thread stays closed (nobody picked it back up). */
  keepClosed?: boolean;
  /** Harness-only provenance: an explicitly bound continuation, never a
   * client option and never inferred from the latest user on the thread. */
  requestMessageId?: string;
  /** Harness-only: where the work this turn is handed started, from the
   * delegation, the coordinated tree or the opened thread that hands it
   * over (turnOrigin). */
  origin?: WorkOrigin;
  /** A single tool-requested surface change continues the same human ask. */
  computerSelectionContinuation?: boolean;
  /** #2763: computer moves the request already made (continuation only). */
  computerMovesSoFar?: number;
  /** Earlier text message this user turn is replying to. */
  replyTo?: Message;
  voiceCall?: Message["voiceCall"];
  callBrainFallback?: boolean;
  /** Stable identity supplied by the composer so a network retry cannot
   * dispatch the same user action twice. */
  sendId?: string;
  /** The words were spoken in a Live call, not typed. */
  via?: "call";
  /** The Live call they were spoken on (Message.callId); only with via. */
  callId?: string;
  /** An external interface relayed the words through the guarded send
   * route (Message.relayed): nobody typed them in a client here. */
  relayed?: boolean;
  /** One more turn the routine queue gives a run : its line is no new request (server/index-leaves/botmailConfined.ts). */
  continuesRun?: true;
  /** No gesture of the person started it, and what set it off was confined (botmailConfined.setOff). */
  confined?: ConfinedBy;
  /** Whether the person wrote the words (Message.typed); absent: not known. */
  typed?: boolean;
  /** The message a press was made on (Message.pressedOn). */
  pressedOn?: Message["pressedOn"];
  /** Nothing proves who sent the words (Message.unproven). */
  unproven?: true;
  unprovenBy?: string;
  /** The application that wrote them (Message.application). */
  application?: string;
  /** Whose words they are, as what starts the turn says it (Message.provenance). */
  provenance?: Message["provenance"];
  /** The Data result the person was viewing: stored on the user line, and
   * its hint goes in front of the provider text for this turn and for
   * every retry of it (edit/regenerate, backup engine, computer
   * selection), never into the stored words. */
  dataContext?: DataContext;
  onDispatchError?: (message: string) => void;
  /** Summarize this conversation without asking the agent to do more work. */
  compactOnly?: boolean;
  /** Harness-only: never follow a backup failure with another attempt. */
  automaticRecoveryAttempted?: boolean;
  /** Continue this request on a personal account for this turn only. */
  accountRetry?: AccountRetry;
  /** Auto: this turn is work a bot handed out (a parallel task it opened). */
  autoWorker?: boolean;
  /** Auto: models a refusal took out of this turn's pick. */
  autoSkip?: AutoChainEntry[];
  /** One continuation on a checked backup, leaving Auto on the thread. */
  qualityBackup?: AutoChainEntry;
  /** Auto: this turn already climbed the fallback chain once. */
  autoRetried?: boolean;
  /** #2632: restarted once after a reload revoked its tools mid-setup. */
  capabilityRetried?: boolean;
  /** Cursor into this bot's ordered startup-only backups. */
  automaticRecoveryIndex?: number;
  /** Queue receipts outlive the dispatch acknowledgment until this exact turn settles. */
  onTurnSettled?: () => void;
  coordination?: { id: string; resumed: boolean; settle: (outcome: DirectTurnOutcome) => void };
  /** Start the engine for a call that was just accepted. No transcript
   * row, no turn, no model prompt. The first spoken turn joins it. */
  warmOnly?: boolean;
  /** A warm for a teammate's coordinate_bots turn (prewarmNamedTeammates):
   * built as that turn will be, so the turn takes the warm process as is. */
  warmCoordination?: boolean;
  /** QA 0.8.66, D-20261210-013: a warm sent while the person types, or after a start (engines/local-prefix-read.ts): the engine also reads the system prefix ahead of the first turn (start-turn-dispatch). */
  primeCache?: boolean;
  /** Aborted when that call ends before the warm is needed. */
  warmSignal?: AbortSignal;
  /** Fired once the warm has released its claim, whether or not the
   * process is up. The call's first turn waits on this. */
  onWarmSettled?: (ok: boolean, driverKind?: string) => void;
};
