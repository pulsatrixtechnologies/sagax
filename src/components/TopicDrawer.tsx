import { useEffect, useRef, useState } from "react";
import { Hash, House, ChevronRight, Plus } from "lucide-react";
import { streamSegments } from "../../shared/single-stream";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { primaryBotAtLaunch } from "@/lib/primary-bot-launch";
import { citationPreviewText } from "@/lib/citations";
import { plainPreviewText } from "@/lib/plain-preview";
import { lastSpokenLine } from "@/lib/receipts";
import { api, openBotThread, visibleMessages, type Task, type Message } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";

function useTopicPreview({ threadId, updatedAt }: Task) {
  const row = useRef<HTMLButtonElement>(null);
  const [snippet, setSnippet] = useState("");
  useEffect(() => {
    const element = row.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void api<{ messages?: Message[]; activeLeafId?: string }>(
        `/api/threads/${encodeURIComponent(threadId)}/messages?limit=5`, { signal: controller.signal },
      ).then(page => {
        if (controller.signal.aborted) return;
        const line = lastSpokenLine(visibleMessages({ messages: page.messages ?? [], activeLeafId: page.activeLeafId }));
        setSnippet(plainPreviewText(citationPreviewText(line?.text ?? "")));
      }).catch(() => { /* The time remains available offline. */ });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [threadId, updatedAt]);
  return { row, snippet };
}

function TopicRow({ task, main, selected, open }: {
  task: Task; main?: boolean; selected: boolean; open: () => void;
}) {
  const { row, snippet } = useTopicPreview(task);
  const Icon = main ? House : Hash;
  const time = new Date(task.updatedAt ?? task.createdAt).toLocaleTimeString(activeLocale(), { hour: "numeric", minute: "2-digit" });
  return (
    <button ref={row} type="button" aria-current={selected || undefined} onClick={open}
      className={cn("flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-card", selected && "bg-card")}>
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", selected ? "bg-accent text-accent-ink" : "bg-circle text-ink-secondary")}>
        <Icon size={18} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">{main ? t("topics.main") : task.title}</span>
        <span className="mt-0.5 block truncate text-[13px] text-ink-secondary">{main ? [snippet || task.title, time].filter(Boolean).join(" · ") : snippet || time}</span>
      </span>
      <ChevronRight size={16} aria-hidden className="text-ink-secondary" />
    </button>
  );
}

export function TopicDrawer({ close }: { close: () => void }) {
  const drawer = useRef<HTMLElement>(null);
  usePopoverDismiss(true, drawer, close);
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
    close();
  }
  const current = selected === bot?.id ? bot?.threadId : undefined;
  return (
    <aside ref={drawer} aria-label={t("botPanel.memory.topics")} className="flex w-full flex-col bg-app px-3 pt-8 text-ink shadow-xl">
      <div className="mb-4 flex items-center justify-between gap-1 px-2">
        <h1 className="text-[22px] font-semibold">{t("botPanel.memory.topics")}</h1>
        {bot && <button type="button" onClick={() => open()} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink">
          <Plus size={16} aria-hidden />{main ? t("stream.newTopic") : t("topics.main")}
        </button>}
      </div>
      {main && <TopicRow key={main.threadId} task={main} main selected={current === main.threadId} open={() => open(main)} />}
      <h2 className="mb-1 mt-4 px-3 text-[13px] font-medium text-ink-secondary">{t("topics.shared")}</h2>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {topics.map(task => <TopicRow key={task.threadId} task={task} selected={current === task.threadId} open={() => open(task)} />)}
        {!topics.length && <p className="px-3 py-4 text-sm text-ink-secondary">{t("topics.empty")}</p>}
      </div>
    </aside>
  );
}
