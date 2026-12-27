// The sidebar row's second line: what a bot, a room or a person's conversation
// has to say (extracted from Sidebar.tsx, #1383).
import { approvalCardOutcome } from "../ApprovalCard";
import { peerLine } from "@/lib/peer-message";
import { activityPreview, botEngine } from "@/lib/failed-turn";
import { handoffOutcomePreview } from "@/lib/handoff-outcome-words";
import { t } from "@/lib/i18n";
import { waitNoticeSentence } from "@/lib/wait-notice";
import { questionCardTitle } from "@/lib/question-card-title";
import { lastSpokenLine } from "@/lib/receipts";
import { citationPreviewText } from "@/lib/citations";
import { plainPreviewText } from "@/lib/plain-preview";
import { otherAuthorName, viewerActorId } from "@/lib/viewer";
import { nudgeLineText } from "@/lib/nudge-line";
import { sidebarGoalRunPreview } from "@/lib/sidebar-layout";
import { roomSpeakerIds } from "@/lib/room-threads";
import { isPureLeakedSystemHarnessMessage, stripLeakedSystemHarnessMessages } from "../../../shared/system-message-guard";
import { isClientCancellation } from "../../../shared/client-cancel";
import type { Bot, ConfigStatus, Group, InstanceInfo, Message } from "@/state/store";

/** Match the chat before flattening Markdown or adding a speaker name. */
function previewMessage(messages: Message[]): Message | undefined {
  const last = lastSpokenLine(messages, (message) =>
    message.role === "bot" && message.kind === "text" && isPureLeakedSystemHarnessMessage(message.text));
  if (last?.role !== "bot" || last.kind !== "text" || !last.text) return last;
  const text = stripLeakedSystemHarnessMessages(last.text);
  return text === last.text ? last : { ...last, text };
}

/** #9918: a wait's end notice (wait_until) reads in the reader's language,
 * the way the conversation itself draws it, from the key and the values the
 * server stored with it; a row from an older server keeps its words. */
function waitNoticeText(last: Message): string | null {
  const notice = last.kind === "text" ? last.tool?.wait : undefined;
  return notice ? waitNoticeSentence(notice, last.text ?? "") : null;
}

function cardPreview(last: Message): string {
  // a settled approval card says what happened, as the card itself does;
  // its title is the question it asked, which nobody is waiting on now
  // #4093: a question card with no title reads as its first question, so
  // the row keeps its second line as the reference's rows do
  if (last.kind !== "options" || !last.card) return "";
  return (last.card.requestId && last.card.tool && !last.card.questionRequest && approvalCardOutcome(last.card))
    || questionCardTitle(last.card)
    || plainPreviewText(last.card.questionRequest?.questions[0]?.question ?? last.card.subtitle ?? "");
}

/** A room's or a person conversation's sidebar line. A person's message
 * reads "You: ..." only when the viewer wrote it: someone else's message
 * (the other person of a direct conversation, another person in a room)
 * reads as theirs. Before 2026-10-09 every person's message read "You:",
 * a received direct message included. */
export function groupPreview(group: Group, bots: Bot[], config: ConfigStatus | null, instances: InstanceInfo[]): string {
  const viewerId = viewerActorId(config);
  const speakerId = group.busyBotId ?? roomSpeakerIds(group)[0];
  if (speakerId) {
    return t("sidebar.preview.botWorking", {
      name: bots.find((b) => b.id === speakerId)?.name ?? t("sidebar.preview.aBot"),
    });
  }
  if (group.working) return t("sidebar.preview.teamWorking");
  // the bot's last words, never a silent run receipt (#2081)
  const last = previewMessage(group.messages);
  if (!last) return t("sidebar.preview.noMessages");
  const notice = waitNoticeText(last);
  if (notice) return notice;
  if (last.kind === "nudge" && last.nudge) return nudgeLineText(last.nudge, viewerId);
  if (last.kind === "text" && last.role === "bot" && isClientCancellation(last.text ?? "")) {
    const stopped = t("chat.turnStopped");
    return last.from ? `${last.from.name}: ${stopped}` : stopped;
  }
  const text = last.kind === "activity" && last.tool
    ? activityPreview(last.tool, botEngine(bots.find((bot) => bot.id === last.from?.botId), instances), last.dataResult)
    : last.kind === "goal.run" && last.goalRun
      ? sidebarGoalRunPreview(last.goalRun)
      : last.kind === "routine.run" && last.routineRun?.summary
        ? last.routineRun.summary
        : last.attention?.items.length
          ? last.attention.items[0]!.text
          : cardPreview(last) || (last.text ?? "");
  const readable = plainPreviewText(citationPreviewText(text));
  if (last.role !== "bot") {
    // Someone else's words (src/lib/viewer.ts): a direct conversation's row
    // already names them, a room's line says who.
    const author = otherAuthorName(last, config);
    if (author) return group.peopleDm ? readable : `${author}: ${readable}`;
    return t("sidebar.preview.you", { text: readable });
  }
  return last.from ? `${last.from.name}: ${readable}` : readable;
}

/** 2026-11-09: "Waiting for you" says on what (the card's question or
 * approval, WireBot.waitingOn); a server without it keeps the plain line. */
export function waitingLine(bot: Pick<Bot, "waitingOn">): string {
  const text = bot.waitingOn?.text.trim();
  return text ? t("sidebar.preview.waitingFor", { text }) : t("sidebar.preview.waiting");
}

/** How many awaited teammates the row names before it counts them: past
 * that, a list of names pushes the rest of the line out of the row. */
const TEAMMATE_NAMES_SHOWN = 3;

/** "Waiting on a teammate" names who, and what they are asked for
 * (WireBot.waitingOnTeammates): one teammate is named with the work it owes,
 * a few are listed by name, more are counted. */
export function teammateWaitLine(bot: Pick<Bot, "waitingOnTeammates">): string {
  const waits = (bot.waitingOnTeammates ?? []).filter((wait) => wait.name.trim());
  if (!waits.length) return t("sidebar.preview.waitingOnTeammate");
  const names = waits.map((wait) => wait.name.trim());
  if (names.length === 1) {
    const work = waits[0]?.work?.trim();
    return work ? t("sidebar.preview.waitingOnNamedWork", { name: names[0]!, work }) : t("sidebar.preview.waitingOnNamed", { names: names[0]! });
  }
  if (names.length > TEAMMATE_NAMES_SHOWN) return t("sidebar.preview.waitingOnTeammateCount", { count: names.length });
  return t("sidebar.preview.waitingOnNamed", { names: names.join(", ") });
}

/** Where a click on a row's "Waiting on Geo" status goes (TeammateWaitStatus):
 * the conversation of the one teammate it waits on, where the awaited work
 * runs. Several teammates name no single one, so the status is plain text.
 * The row itself always opens its own bot (M-20261207-029). */
export function teammateWaitTarget(bot: Pick<Bot, "waitingOnTeammates">): { botId: string; threadId?: string } | undefined {
  const waits = (bot.waitingOnTeammates ?? []).filter((wait) => wait.name.trim());
  if (waits.length !== 1) return undefined;
  const [only] = waits;
  if (!only?.botId) return undefined;
  return { botId: only.botId, ...(only.threadId ? { threadId: only.threadId } : {}) };
}

/** `visible` is the bot's visible branch (visibleMessages), which the row
 * already works out once per transcript. */
export function preview(bot: Bot, visible: Message[], instances: InstanceInfo[]): string {
  if (bot.activity === "waiting-on-you") return waitingLine(bot);
  if (bot.waitingForTeammates) return teammateWaitLine(bot);
  if (bot.busy) return t("sidebar.preview.working");
  // the visible branch's tail — bot.messages holds every fork, so its last
  // entry can belong to a version the user switched away from — read past
  // the harness's receipts (digest, compaction) to the reply a person reads
  // (#2081) and past a run receipt with nothing to read: the preview is the
  // bot's last words, never "Routine ... failed"
  const last = previewMessage(visible);
  if (!last) return "";
  // #9918: a wait's end notice reads in the reader's language
  const notice = waitNoticeText(last);
  if (notice) return notice;
  // a finished run's report is the bot's message (#2081): its first line
  if (last.kind === "routine.run" && last.routineRun?.summary) return plainPreviewText(citationPreviewText(last.routineRun.summary));
  // what the bot left for the person reads as the bot's own words, never
  // "<bot> has a question for you:" (#2081)
  if (last.attention?.items.length) return plainPreviewText(last.attention.items[0]!.text);
  if (last.kind === "options" && last.card) return cardPreview(last);
  // [M-20261210-002] a teammate's work that did not complete reads as its
  // chat row says it, in the app's language, from the row's record; a row
  // stored without one keeps its words
  // a failed turn reads as the chat row says it, never "error: …"
  if (last.kind === "activity" && last.tool) return handoffOutcomePreview(last.tool, last.from?.name ?? bot.name, !last.from?.botId || last.from.botId === bot.id) ?? activityPreview(last.tool, botEngine(bot, instances), last.dataResult);
  if (last.kind === "screen") return t("sidebar.preview.screenFrame");
  // one line of what the reply says, never the Markdown that draws it
  // (`**[repo](https://…)**` reads as "repo")
  const peer = peerLine(last);
  if (peer) return `${peer.name}: ${plainPreviewText(peer.body)}`;
  if (last.role === "bot" && isClientCancellation(last.text ?? "")) return t("chat.turnStopped");
  return plainPreviewText(citationPreviewText(last.text ?? ""));
}
