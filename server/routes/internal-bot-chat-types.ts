// The shapes the internal bot-chat routes pass around (#1388 slice I5a):
// a bot, a task, the store and the runtime's view of a send. Types only, so
// a route module can name them without loading internal-bot-chat-handlers.ts
// (an import cycle there would load as a loop; see server/import-cycles.ts).
import type { RosterMember } from "../peers/peer-roster.ts";
import type { TaskOpenedBy } from "../../shared/wire.ts";
import type { HandedOver } from "../runtime/coordinator-types.ts";
import type { TeamWorkEnded } from "../../shared/team-work.ts";

export interface InternalBotChatBot extends RosterMember {
  color: string;
  title?: string;
  section?: string;
  hidden?: boolean;
  chiefOfStaff?: boolean;
  busy?: boolean;
  threadId?: string;
  modelSelection?: { model?: string; instanceId?: string; account?: string; auto?: boolean };
  visibility?: unknown;
  [key: string]: unknown;
}

export interface InternalBotChatGroup {
  id: string;
  name: string;
  memberIds: string[];
  threadId: string;
  dm?: boolean;
  cwd?: string | null;
  section?: string;
}

export interface InternalBotChatTask {
  threadId: string;
  title: string;
  confidential?: boolean;
  /** Who opened the thread: a send_to_bot names its sender (#3246). */
  openedBy?: TaskOpenedBy;
  ownerPrincipalId?: string;
}

export interface InternalBotChatMessage {
  id?: string;
  role?: string;
  kind?: string;
  text?: string;
  turnSucceeded?: boolean;
  at?: number;
  [key: string]: unknown;
}

export interface InternalBotChatStore {
  bot(id: string): InternalBotChatBot | null | undefined;
  readonly bots: readonly InternalBotChatBot[];
  group(id: string): InternalBotChatGroup | null | undefined;
  groupByThread(threadId: string): InternalBotChatGroup | null | undefined;
  readonly groups: readonly InternalBotChatGroup[];
  taskByThread(botId: string, threadId: string): InternalBotChatTask | null | undefined;
  /** A bot's threads (send_status lists this conversation's sends). */
  tasks?(botId: string): readonly InternalBotChatTask[];
  activePath(threadId: string): ReadonlyArray<{ turnSucceeded?: boolean; at?: number }>;
  appendMessage(threadId: string, message: Record<string, unknown>): unknown;
  messagesFor(threadId: string): readonly InternalBotChatMessage[];
  isConfidentialThread?(threadId: string): boolean;
  createTask(...args: unknown[]): { threadId: string; title: string } | null | undefined;
  deleteTask(botId: string, threadId: string): void;
  workThread(botId: string, fromBotId: string, fromThreadId: string, confined?: import("../../shared/confined-by.ts").ConfinedBy): { threadId: string; title?: string } | null | undefined;
}

export interface InternalBotChatCoordinator {
  node(taskId: string): { status: string; result: string; executions: number; id?: string; botId?: string; threadId?: string; [key: string]: unknown } | null | undefined;
  has(taskId: string): boolean;
  enqueue(...args: unknown[]): { node: { id: string; botId: string; threadId: string; status: string; [key: string]: unknown }; duplicate?: boolean; joined?: boolean; answered?: boolean };
  tick(): void;
  endTurn(id: string, result: { ok: boolean; text: string }): void;
  status(id: string): AssignmentStatusView | undefined;
  poll(owner: { botId?: string; threadId?: string; runId?: string }): unknown;
  outstandingFor(threadId: string): Array<{ id: string }>;
  /** Every assignment whose turns run in this thread, oldest first (upstream #7611: retry_thread reads the newest). */
  inThread?(botId: string, threadId: string): Array<{ status: string; reply?: string; parentId?: string; mode?: string }>;
  /** #3463: the work this bot's turns handed out (the open names echoed). */
  handedOutBy?(botId: string, since: number): HandedOver[];
  /** #4421: end a piece of work on these hand-overs (coordinate_bots end_work). */
  endWork?(ids: readonly string[], ended: TeamWorkEnded): number;
}

/** One row of the runtime's status read (runtime/coordinator-types StatusView). */
export interface AssignmentRow {
  id: string;
  rootId: string;
  parentId?: string;
  assignee: { botId: string };
  status: string;
  outcome?: string;
  outcomeDetail?: string;
  result: string;
  question?: string;
  mode: string;
  reply: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface AssignmentStatusView {
  assignment: AssignmentRow;
  children: AssignmentRow[];
  inbox: Array<{ deliveredAt?: number; ownerBotId?: string; ownerThreadId?: string; ownerRunId?: string; [key: string]: unknown }>;
}

/** What send_status reads of an opened chat: the sender's messages and the
 * runtime's node for one send. */
export interface SendStatusDeps {
  store: Pick<InternalBotChatStore, "messagesFor">;
  coordinator: Pick<InternalBotChatCoordinator, "node">;
  /** Why this conversation may not read the result of that piece of work
   * (server/index-leaves/turnAudience.ts). */
  resultWithheld?(id: string, reader: { botId: string; threadId: string }): string | undefined;
}
