import type { ConnectorSetupView } from "../../shared/connector-setup.ts";
import { GROK_CLOUD_CONNECTORS } from "../../shared/grok-cloud-connectors.ts";
import { signInWaits } from "../../shared/sign-in-request.ts";
import { attentionChoices, isRoutineStatementAttention } from "../../shared/person-attention.ts";
import type { WireMessage } from "../../shared/wire.ts";
import type { RoutineRun } from "./routine-run-types.ts";

interface NoticeStore {
  messagesFor(threadId: string): readonly WireMessage[];
  patchMessage(threadId: string, id: string, patch: Partial<WireMessage>): void;
}

function settle(store: NoticeStore, thread: string, rows: readonly WireMessage[], matches: (row: WireMessage) => boolean) {
  for (const row of rows) {
    const card = row.attention;
    if (row.kind !== "routine.run" || !card || card.handledAt || row.inputRequest || !isRoutineStatementAttention(card)) continue;
    if (matches(row)) store.patchMessage(thread, row.id, { attention: { ...card, handledAt: Date.now() } });
  }
}

export function settleQuietNotices(store: NoticeStore, thread: string, run: RoutineRun) {
  if (!run.routineId || run.status !== "completed" || !run.quiet || run.problems) return;
  settle(store, thread, store.messagesFor(thread), ({ routineRun: old }) => {
    if (!old || old.routineId !== run.routineId || old.runId === run.id || old.status === "waiting") return false;
    if (old.scheduledFor != null && run.scheduledFor != null && old.scheduledFor !== run.scheduledFor) {
      return old.scheduledFor < run.scheduledFor;
    }
    return old.startedAt != null && run.startedAt != null && old.startedAt < run.startedAt;
  });
}

const connection = /disconnect|not connected|reconnect|sign[ -]?in|authenticat|connection|déconnect|reconnecter|connexion|authentifi/iu;
const word = (name: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");

export function settleConnectedNotices(store: NoticeStore, thread: string, view: ConnectorSetupView) {
  if (view.status !== "connected") return;
  const rows = store.messagesFor(thread);
  const apps = new Map(GROK_CLOUD_CONNECTORS.map(app => [app.id, app.name]));
  const connected = new Set([view.connector]);
  for (const { connectorSetup: other } of rows) {
    if (!other || other.owner !== view.owner || other.provider !== view.provider) continue;
    apps.set(other.connector, other.label);
    if (other.status === "connected") connected.add(other.connector);
  }
  apps.set(view.connector, view.label);
  const patterns = Array.from(apps, ([id, label]) => ({ id, names: [word(id), word(label)] }));
  settle(store, thread, rows, row => {
    if (row.routineRun?.status === "waiting" || !row.attention?.items.length) return false;
    const named = new Set<string>();
    for (const { text } of row.attention.items) {
      if (!connection.test(text)) return false;
      const matches = patterns.filter(app => app.names.some(pattern => pattern.test(text)));
      if (!matches.length) return false;
      for (const app of matches) named.add(app.id);
    }
    return named.has(view.connector) && [...named].every(id => connected.has(id));
  });
}

/** Whether a routine run's "needs you" card reports the request a sign-in,
 * connection or key card of `thread` carries: the same request, told where the
 * routine reports. `rows` is that thread's transcript. */
export function copiesRunRequest(
  attentionMessage: Pick<WireMessage, "attention" | "inputRequest">, row: WireMessage,
  thread: string, rows: readonly WireMessage[],
): boolean {
  const { signIn, connectorSetup, secret } = row;
  const target = signIn?.site ?? connectorSetup?.label ?? secret?.label;
  const card = attentionMessage.attention;
  if (!target || !card?.routineRunId || card.threadId !== thread || card.handledAt || attentionMessage.inputRequest) return false;
  if (card.kind === "failure" || card.items.length !== 1 || attentionChoices(card).length) return false;
  const text = card.items[0]!.text;
  const action = secret ? /\b(enter|provide|supply|entrer|donner|saisir|fournir)\b/iu
    : /\b(sign[ -]?in|log[ -]?in|(?:re)?connect|authenticate|(?:re)?connecter|authentifier)\b/iu;
  const named = signIn
    ? Boolean(text.toLowerCase().match(/[a-z0-9-]+(?:\.[a-z0-9-]+)*/g)?.includes(target.toLowerCase()))
    : word(target).test(text);
  if (!named || !action.test(text)) return false;
  const index = rows.findIndex(message => message.id === row.id);
  const source = rows.findIndex(line => line.id === card.sourceMessageId);
  return index >= 0 && source >= index && !rows.slice(index + 1, source + 1).some(line =>
    line.role === "user" || line.signIn || line.secret || line.connectorSetup);
}

/** A follow-up in a finished run can leave a question in the main chat
 * while the actual card stays in the run. Match the source of that relay
 * within the same exchange, never a later request for the same account. */
export function settleCopiedRunRequest(
  store: NoticeStore, thread: string, row: WireMessage,
  openRows: () => readonly { threadId: string; message: WireMessage }[],
) {
  const { signIn, connectorSetup, secret } = row;
  const settled = signIn ? !signInWaits(signIn) || signIn.stopped
    : connectorSetup ? connectorSetup.status === "connected"
    : secret ? secret.provided || secret.dismissed || secret.superseded || secret.stopped
    : false;
  if (!settled) return;
  const rows = store.messagesFor(thread);
  for (const { threadId, message } of openRows()) {
    if (threadId === thread || !copiesRunRequest(message, row, thread, rows)) continue;
    store.patchMessage(threadId, message.id, { attention: { ...message.attention!, handledAt: Date.now() } });
  }
}
