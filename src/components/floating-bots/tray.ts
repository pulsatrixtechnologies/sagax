// The desktop mascot's activity tray, on the brain's side (tested in
// tray.test.ts): this bot's running work, the same list as the bot panel's
// Details > Coding and Activity (GET /api/bots/:id/activity, running entries
// only), with the approvals its conversations wait on first. The window gets
// short texts and opaque ids ("a0", "r1"); the thread and the request stay
// here, so a window can only answer what the brain listed.
import { activityLive, activityStatusActive, activitySubtitle, activityTitle, codingLive, type BotActivityList } from "@/lib/bot-activity";
import type { FloatingTray, FloatingTrayItem } from "./protocol";
import { readableOr } from "../../../shared/human-id";
import { groupWaitingCards, waitingCardFace, type WaitingCardFace } from "../../../shared/waiting-items";
import { t } from "@/lib/i18n";

/** At most this many rows (approvals first). */
export const TRAY_MAX = 8;
/** A row's detail is cut to this length. */
const DETAIL_MAX = 140;

export interface TrayApproval {
  threadId: string;
  requestId: string;
  tool: string;
  detail: string;
  /** The card's message. The shared rule reads the question off it. Absent: the row is never grouped. */
  message?: unknown;
  /** Confirmed only once its whole request was read (lib/request-review.ts): Allow opens the chat. */
  review?: boolean;
}

function trayFace(approval: TrayApproval, botId: string): WaitingCardFace {
  const at = Number((approval.message as { at?: unknown } | undefined)?.at);
  return waitingCardFace({
    key: `${approval.threadId}:${approval.requestId}`,
    at: Number.isFinite(at) ? at : 0,
    botId,
    threadId: approval.threadId,
    kind: "approval",
    message: approval.message,
  });
}

function similarNote(count: number): string {
  if (count <= 0) return "";
  return count === 1 ? t("waitingGroup.showOne") : t("waitingGroup.showMany", { n: count });
}

/** What a row stands for, kept by the brain. */
export type TrayTarget =
  | { kind: "approval"; botId: string; threadId: string; requestId: string; review?: boolean }
  | { kind: "running"; botId: string; threadId: string | null; canStop: boolean };

const cut = (text: string, max = DETAIL_MAX) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/**
 * The tray's rows and their targets. `title` names an approval
 * ("Needs you: <tool>"); running entries keep their own title and the
 * panel's subtitle (status, elapsed time, current step).
 */
export function buildTray({ botId, list, approvals, loading, now, title }: {
  botId: string;
  list: BotActivityList | null;
  approvals: readonly TrayApproval[];
  loading: boolean;
  now: number;
  title: (tool: string) => string;
}): { tray: FloatingTray; targets: Map<string, TrayTarget> } {
  const items: FloatingTrayItem[] = [];
  const targets = new Map<string, TrayTarget>();
  // Cards that ask the same thing fold before the rows are cut, so a strict
  // repeat does not take a second row. The folded card stays open. The row
  // names it. Allow still answers only the visible card.
  groupWaitingCards(approvals, (approval) => trayFace(approval, botId)).slice(0, TRAY_MAX).forEach((group, index) => {
    const approval = group.visible;
    const id = `a${index}`;
    // The count of folded cards is never cut: the card's own detail gives it the room.
    const note = similarNote(group.folded.length);
    const detail = note ? [cut(approval.detail, Math.max(1, DETAIL_MAX - note.length - 3)), note].filter(Boolean).join(" · ") : cut(approval.detail);
    items.push({ id, kind: "approval", title: cut(title(approval.tool), 80), detail, canStop: true, canOpen: true, ...(approval.review ? { review: true } : {}) });
    targets.set(id, { kind: "approval", botId, threadId: approval.threadId, requestId: approval.requestId, ...(approval.review ? { review: true } : {}) });
  });
  if (list) {
    const seen = new Set<string>();
    const running = [...codingLive(list.items), ...activityLive(list.items, list.subagents)]
      .filter((item) => activityStatusActive(item.status) && !seen.has(item.id) && Boolean(seen.add(item.id)));
    running.slice(0, Math.max(0, TRAY_MAX - items.length)).forEach((item, index) => {
      const id = `r${index}`;
      items.push({ id, kind: "running", title: cut(readableOr(activityTitle(item) || item.id, t("ids.untitled")), 80), detail: cut(activitySubtitle(item, now)), canStop: Boolean(item.canStop && item.threadId), canOpen: Boolean(item.threadId) });
      targets.set(id, { kind: "running", botId: item.botId, threadId: item.threadId ?? null, canStop: Boolean(item.canStop && item.threadId) });
    });
  }
  return { tray: { loading: loading && items.length === 0, items }, targets };
}
