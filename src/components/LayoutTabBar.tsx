// The tab bar under the message box (src/lib/interface-layout.ts `under:
// "tabs"`, lot D4b of M-20261217-036, #8349), as Claude Duet draws Chat,
// Tasks and Make, in Sagax's own words: Conversation, Tasks, Library. One
// tab per view the frame has (LayoutFrame.tsx); the arrows move between
// them. Library is the main bot's own Library, the panel's LibraryTab, with
// the way to My apps.
import type { KeyboardEvent } from "react";
import { AppWindow, Library, ListChecks, MessageCircle, type LucideIcon } from "lucide-react";
import { LibraryTab } from "@/components/bot-settings/LibraryTab";
import { CIRCLE_LABEL_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { viewerActorId } from "@/lib/viewer";
import type { LocaleKey } from "@/locales";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";

export type LayoutTab = "chat" | "tasks" | "library";

const TABS: Record<LayoutTab, { label: LocaleKey; icon: LucideIcon }> = {
  chat: { label: "shortcuts.group.chat", icon: MessageCircle },
  tasks: { label: "botTasks.title", icon: ListChecks },
  library: { label: "botPanel.tab.library", icon: Library },
};

export function LayoutTabBar({ tabs, tab, onTab }: { tabs: readonly LayoutTab[]; tab: LayoutTab; onTab: (tab: LayoutTab) => void }) {
  const move = (event: KeyboardEvent, from: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = tabs[(from + step + tabs.length) % tabs.length]!;
    onTab(next);
    (event.currentTarget.parentElement?.querySelector(`[data-layout-tab="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div data-layout-tabs="" className="flex w-full shrink-0 justify-center px-6 pb-5 pt-2">
      <div role="tablist" className="flex w-[420px] max-w-full items-center gap-1 rounded-full border border-circle-ring bg-circle p-1.5">
        {tabs.map((id, index) => {
          const { label, icon: Icon } = TABS[id];
          const active = id === tab;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              data-layout-tab={id}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onTab(id)}
              onKeyDown={(event) => move(event, index)}
              className={cn(
                "flex h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[12.5px] font-medium outline-none transition-colors duration-micro focus-visible:ring-2 focus-visible:ring-accent/60",
                active ? "bg-circle-hover text-ink" : "text-ink-secondary hover:text-ink",
              )}
            >
              <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
              <span className="max-w-full truncate px-1">{t(label)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Library: the main bot's Library (the person's Primary Bot, else the
 * conversation's bot), the panel's own tab, with the way to My apps. */
export function LayoutLibraryView() {
  const dispatch = useStoreDispatch();
  const bot = useLayoutMainBot();
  return (
    <div data-layout-library="" role="tabpanel" className="min-h-0 w-full flex-1 overflow-y-auto px-6 pb-6 pt-2">
      <div className="mb-3 flex items-center gap-3 px-1">
        <h1 className="min-w-0 flex-1 truncate text-[22px] font-semibold text-ink">{t("botPanel.tab.library")}</h1>
        <button type="button" data-layout-library-pages="" onClick={() => dispatch({ type: "showPublishedPages" })} className={CIRCLE_LABEL_BUTTON}>
          <AppWindow size={16} strokeWidth={1.75} aria-hidden="true" />
          {t("settings.section.pages")}
        </button>
      </div>
      {bot && <LibraryTab bot={bot} />}
    </div>
  );
}

/** The main bot of the tab bar's views: the person's Primary Bot, else the
 * conversation's bot (Library, and the Tasks view's suggestion). */
export function useLayoutMainBot() {
  return useStoreSelector((state) => {
    const viewer = viewerActorId(state.config);
    return state.bots.find((candidate) => isViewersPrimaryBot(candidate, viewer)) ?? state.bots.find((candidate) => candidate.id === state.selectedId);
  });
}
