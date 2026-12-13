import type { ConnectorSetupView } from "../../shared/connector-setup.ts";
import { GROK_CLOUD_CONNECTORS } from "../../shared/grok-cloud-connectors.ts";
import { isRoutineStatementAttention } from "../../shared/person-attention.ts";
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
