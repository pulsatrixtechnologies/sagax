import { pressedOn } from "@/lib/pressed-message";
import { Bookmark, Check, ChevronRight, CircleHelp, Clock, Plus, Sparkles, type LucideIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { BOT_TASK_LIMITS, groupBotTasks, parseBotTaskTitle, type BotTask } from "../../shared/bot-task-list";
import { CIRCLE_LABEL_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { appendComposerDraft, commitDraftText, currentDraftText, subscribeDraftText } from "@/lib/drafts";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { t } from "@/lib/i18n";
import { useShowThreads } from "@/lib/thread-preferences";
import { viewerActorId } from "@/lib/viewer";
import { api, botOpensTo, openBotThread, visibleMessages, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import { botTaskAnswerDraft, botTaskSubtitle, listPath, useBotTaskList } from "./bot-settings/BotTaskSection";

type Approval = { key: string; title: string; botName: string; open?: () => void };
type Props = { bot: Bot; approvals: Approval[]; onOpen: () => void };

function TaskLine({ icon: Icon, title, detail, action, decision, run }: {
  icon: LucideIcon; title: string; detail?: string; action?: string; decision?: boolean; run: () => void;
}) {
  return (
    <button type="button" onClick={run} className={cn("flex w-full items-center gap-3 rounded-2xl p-3 text-left hover:bg-hover", decision && "bg-card")}>
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", decision ? "bg-accent text-accent-ink" : "bg-circle text-ink-secondary")}>
        <Icon size={18} aria-hidden />
      </span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="block text-[15px] font-medium">{title}</span>
        {detail && <span className="mt-0.5 block text-[13px] text-ink-secondary">{detail}</span>}
      </span>
      {action ? <span className={CIRCLE_LABEL_BUTTON}>{action}</span> : <ChevronRight size={16} className="shrink-0 text-ink-secondary" />}
    </button>
  );
}

function Heading({ label }: { label: string }) {
  return <h2 className="mb-1 mt-4 px-3 text-[13px] font-medium text-ink-secondary">{label}</h2>;
}

// A deferred request is an unsent draft. Only a started task belongs in the bot's live list.
function useLater(key: string) {
  const raw = useSyncExternalStore((notify) => subscribeDraftText(key, notify), () => currentDraftText(key));
  const read = (text: string) => text.split("\n").filter(Boolean);
  return {
    saved: read(raw),
    save: (title: string) => commitDraftText(key, [...new Set([...read(currentDraftText(key)), title])].join("\n")),
    remove: (title: string) => commitDraftText(key, read(currentDraftText(key)).filter((item) => item !== title).join("\n")),
  };
}

function AddTask({ available, start, save }: { available: boolean; start: (title: string) => void; save: (title: string) => void }) {
  const [text, setText] = useState("");
  const title = parseBotTaskTitle(text);
  return (
    <form className="mb-3 rounded-2xl bg-card p-3" onSubmit={(event) => { event.preventDefault(); if (available && title) start(title); }}>
      <input autoFocus readOnly={!available} aria-label={t("recordWindow.tasks.add")} maxLength={BOT_TASK_LIMITS.title} className="w-full rounded-xl bg-app p-3 text-base"
        value={text} onChange={(event) => setText(event.target.value)} />
      {available && title && <div className="mt-2 flex flex-wrap justify-end gap-2">
        <button type="button" data-task-save="" className={CIRCLE_LABEL_BUTTON} onClick={() => save(title)}>{t("botTasks.saveLater")}</button>
        <button type="submit" className={CIRCLE_LABEL_BUTTON}>{t("botTasks.start")}</button>
      </div>}
    </form>
  );
}

function useTaskActions(bot: Bot, onOpen: () => void) {
  const { config, connected } = useStoreFields("config", "connected");
  const later = useLater(JSON.stringify(["phone-tasks", viewerActorId(config), bot.id]));
  const dispatch = useStoreDispatch();
  const shown = useShowThreads();
  const main = botOpensTo(bot, false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const open = (task?: BotTask) => {
    const target = task?.threadId ?? main;
    openBotThread(dispatch, bot, target, shown);
    if (task?.state === "waiting") appendComposerDraft(`bot:${bot.id}:${target}`, botTaskAnswerDraft(task));
    onOpen();
  };
  const start = async (title: string, saved = false, messageId?: string) => {
    if (busy || !connected) return;
    setBusy(true);
    setFailed(false);
    const path = listPath(bot.id);
    const fail = () => { setBusy(false); setFailed(true); };
    try {
      const { task } = await api<{ task: BotTask }>(path, { method: "POST", body: JSON.stringify({ title }) });
      dispatch({
        type: "send", botId: bot.id, threadId: main, text: t("botTasks.request", { title: task.title }), ...pressedOn(main, messageId),
        onSent: () => { if (saved) later.remove(title); setBusy(false); open(); },
        onError: () => {
          // Roll back only the row created for this rejected send before offering a retry.
          void api(`${path}/${encodeURIComponent(task.id)}`, { method: "DELETE" }).then(fail, fail);
          return true;
        },
      });
    } catch { fail(); }
  };
  return { later, busy, failed, adding, setAdding, open, start, connected, main };
}

export function PhoneTasks({ bot, approvals, onOpen }: Props) {
  const { tasks, state } = useBotTaskList(bot.id);
  const { later, busy, failed, adding, setAdding, open, start, connected, main } = useTaskActions(bot, onOpen);
  const followUps = followUpSuggestions.use() === "on";
  const last = followUps && main === bot.threadId ? visibleMessages(bot).at(-1) : undefined;
  const suggestion = last?.role === "bot" ? parseBotTaskTitle(last.followUpSuggestions?.[0]) : null;
  const canStart = connected && !busy && state === "ok" && tasks !== null;
  const { waiting, doing: active, done: history } = groupBotTasks(tasks ?? []);
  const line = (item: BotTask) => {
    const decision = item.state === "waiting";
    return <TaskLine key={item.id} icon={decision ? CircleHelp : item.state === "done" ? Check : Clock}
      title={item.title} decision={decision} action={decision ? t("chat.reply") : undefined}
      detail={decision ? [t("botTasks.decision"), item.note].filter(Boolean).join(" · ") : item.note || botTaskSubtitle(item)}
      run={() => open(item)} />;
  };
  return (
    <div data-tasks-view="" role="tabpanel" aria-busy={busy} className="min-h-0 flex-1 overflow-auto px-5 pb-6 pt-2 text-ink">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-2">
        <h1 className="text-[22px] font-semibold">{t("botTasks.title")}</h1>
        {(canStart || (adding && !busy)) && <button type="button" data-task-add="" className="inline-flex h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink"
          onClick={() => setAdding(!adding)}>{adding ? t("common.cancel") : <><Plus size={16} />{t("recordWindow.tasks.add")}</>}</button>}
      </div>
      {adding && <AddTask available={canStart} start={start} save={(title) => { later.save(title); setAdding(false); }} />}
      {failed && <p role="alert">{t("botTasks.startFailed")}</p>}
      {state !== "ok" && <p role="status">{t(state === "needsUpdate" ? "serverRoute.needsUpdate" : "botTasks.loadFailed")}</p>}
      {tasks?.length === 0 && !approvals.length && !later.saved.length && !suggestion && !adding &&
        <p className="px-3 py-8 text-center text-sm text-ink-secondary">{t("botTasks.empty")}</p>}
      {approvals.map((row) => row.open && <TaskLine key={row.key} icon={CircleHelp} decision title={row.title}
        detail={t("botTasks.decision") + " · " + row.botName} run={row.open} action={t("chat.reply")} />)}
      {waiting.map(line)}
      {active.length > 0 && <Heading label={t("botTasks.doing")} />}
      {active.map(line)}
      {later.saved.length > 0 && <Heading label={t("botTasks.later")} />}
      {later.saved.map((title) => canStart
        ? <TaskLine key={title} icon={Bookmark} title={title} action={t("botTasks.start")} run={() => void start(title, true)} />
        : <p key={title} className="break-words p-3">{title}</p>)}
      {canStart && suggestion && <><Heading label={t("botPanel.suggestions.title")} />
        <TaskLine icon={Sparkles} title={suggestion} action={t("botPanel.skills.accept")} run={() => void start(suggestion, false, last?.id)} /></>}
      {history.length > 0 && <Heading label={t("botTasks.detail.history")} />}
      {history.map(line)}
    </div>
  );
}
