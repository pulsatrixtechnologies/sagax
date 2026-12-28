import type { BotActivity } from "../shared/wire.ts";

interface WorkSource {
  bots: readonly {
    id: string;
    tasks?: readonly { busy?: boolean; closedBy?: unknown; activity?: BotActivity }[];
  }[];
  onChange(listener: (change: { type: string }) => void): () => void;
}

/** Local desktop only. A waiting task can mask a working room in the
 * bot-wide badge, and routine tasks are deliberately absent from it. */
export function watchBotWork(
  store: WorkSource,
  rooms: ReadonlyMap<string, BotActivity>,
  busy: ReadonlySet<BotActivity>,
  report: (active: boolean) => void,
): () => void {
  const working = (activity?: BotActivity) =>
    activity !== undefined && activity !== "waiting-on-you" && busy.has(activity);
  let active = false;
  let pending: NodeJS.Immediate | undefined;
  const check = () => {
    pending = undefined;
    const next = store.bots.some(bot => working(rooms.get(bot.id))
      || bot.tasks?.some(task => !task.closedBy && task.busy && working(task.activity)));
    if (active === next) return;
    active = next;
    report(active);
  };
  check();
  const unsubscribe = store.onChange(change => {
    if (change.type === "bot" || change.type === "bot.deleted" || change.type === "thread.deleted") {
      pending ??= setImmediate(check);
    }
  });
  return () => {
    unsubscribe();
    if (pending) clearImmediate(pending);
  };
}
