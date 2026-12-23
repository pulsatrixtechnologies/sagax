import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2, Hash, House, ChevronRight, Plus } from "lucide-react";
import { streamSegments } from "../../shared/single-stream";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { primaryBotAtLaunch } from "@/lib/primary-bot-launch";
import { citationPreviewText } from "@/lib/citations";
import { plainPreviewText } from "@/lib/plain-preview";
import { lastSpokenLine } from "@/lib/receipts";
import { api, openBotThread, visibleMessages, type Task, type Message } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { isWorking, threadUpdatedLabel, useRelativeNow } from "./SidebarThreadRow";
import { StatusDot } from "./StatusDot";

function topicName(task: Task, main: boolean) {
  return main ? t("topics.main") : task.title.trim() || t("task.newShort");
}

function TopicSignals({ tasks }: { tasks: Task[] }) {
  return <>
    {tasks.some(task => task.unread) && <StatusDot label={t("task.unread")} tone="accent" className="absolute right-0 top-0 bg-unread" ringClassName="border-circle" sizeClassName="size-3" />}
    {tasks.some(isWorking) && <Loader2 size={15} role="img" aria-label={t("chat.activity.working")} className="absolute bottom-0 right-0 animate-spin rounded-full bg-circle text-success" />}
  </>;
}

function useTopicPreview({ threadId, updatedAt }: Task, visible: boolean) {
  const row = useRef<HTMLButtonElement>(null);
  const [snippet, setSnippet] = useState("");
  useEffect(() => {
    const element = row.current;
    if (!visible || !element || typeof IntersectionObserver === "undefined") return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void api<{ messages?: Message[]; activeLeafId?: string }>(
        `/api/threads/${encodeURIComponent(threadId)}/messages?limit=5`, { signal: controller.signal },
      ).then(page => {
        if (controller.signal.aborted) return;
        const line = lastSpokenLine(visibleMessages({ messages: page.messages ?? [], activeLeafId: page.activeLeafId }));
        const file = line?.attachments?.[0];
        setSnippet(plainPreviewText(citationPreviewText(line?.text ?? "")) || (file && "name" in file && file.name) || "");
      }).catch(() => { /* The time remains available offline. */ });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [threadId, updatedAt, visible]);
  return { row, snippet };
}

function TopicRow({ task, main, selected, open, visible, now }: {
  task: Task; visible: boolean; now: number; main?: boolean; selected: boolean; open: () => void;
}) {
  const { row, snippet } = useTopicPreview(task, visible);
  const Icon = main ? House : Hash;
  const time = threadUpdatedLabel(task.updatedAt ?? task.createdAt, now);
  return (
    <button ref={row} type="button" aria-current={selected || undefined} onClick={open}
      className={cn("flex w-full shrink-0 items-center focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent gap-3 rounded-2xl px-3 py-3 text-left hover:bg-card", selected && "bg-card")}>
      <span className={cn("relative grid size-9 shrink-0 place-items-center rounded-full", selected ? "bg-accent text-accent-ink" : "bg-circle text-ink-secondary")}>
        <Icon size={18} aria-hidden />
        <TopicSignals tasks={[task]} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">{topicName(task, !!main)}</span>
        <span className="mt-0.5 flex gap-2 text-[13px] text-ink-secondary">
          <span className="truncate">{snippet || (main && task.title)}</span>
          <time className="shrink-0">{time}</time>
        </span>
      </span>
      <ChevronRight size={16} aria-hidden className="shrink-0 text-ink-secondary" />
    </button>
  );
}

/** The main bot's topics, each with its last line and its unread and working
 * marks. It came with the phone layout that left the web (M-20261221-168): no
 * screen draws it now. */
export function TopicDrawer({ close, visible = true, onChoose }: { close: () => void; visible?: boolean; onChoose?: () => void }) {
  const now = useRelativeNow();
  const drawer = useRef<HTMLElement>(null);
  usePopoverDismiss(visible, drawer, close);
  useLayoutEffect(() => {
    if (!visible) return;
    const panel = drawer.current;
    (panel?.querySelector<HTMLElement>("[aria-current]") ?? panel?.querySelector("button") ?? panel)?.focus();
  }, [visible]);
  const dispatch = useStoreDispatch();
  const bot = useStoreSelector(state => primaryBotAtLaunch(state) ?? state.bots.find(candidate => candidate.id === state.selectedId));
  const selected = useStoreSelector(state => state.selectedId);
  // Keep the original conversation at home even as new segments are added.
  const [main, ...topics] = streamSegments(bot?.tasks);
  topics.sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
  function open(task?: Task) {
    if (!bot) return;
    if (!task) {
      dispatch({ type: "select", id: bot.id });
      // A fresh channel must not reuse an empty main conversation.
      dispatch({ type: "newTask", botId: bot.id, stream: false, confidential: false });
    } else {
      openBotThread(dispatch, bot, task.threadId, true);
    }
    onChoose?.();
    close();
  }
  const current = selected === bot?.id ? bot?.threadId : undefined;
  return (
    <aside ref={drawer} tabIndex={-1} aria-label={t("botPanel.memory.topics")} className={cn("flex w-full flex-col bg-app px-3 pt-8 text-ink", visible && "shadow-xl")}>
      <div className="mb-4 flex items-center justify-between gap-1 px-2">
        <h1 className="text-[22px] font-semibold">{t("botPanel.memory.topics")}</h1>
        {bot && <button type="button" onClick={() => open()} className="inline-flex min-h-11 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-accent items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink">
          <Plus size={16} aria-hidden />{main ? t("stream.newTopic") : t("topics.main")}
        </button>}
      </div>
      {main && <TopicRow visible={visible} now={now} key={main.threadId} task={main} main selected={current === main.threadId} open={() => open(main)} />}
      <h2 className="mb-1 mt-4 px-3 text-[13px] font-medium text-ink-secondary">{t("topics.shared")}</h2>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {topics.map(task => <TopicRow visible={visible} now={now} key={task.threadId} task={task} selected={current === task.threadId} open={() => open(task)} />)}
        {!topics.length && <p className="px-3 py-4 text-sm text-ink-secondary">{t("topics.empty")}</p>}
      </div>
    </aside>
  );
}
