import type { ComponentProps, ReactNode } from "react";
import { t } from "@/lib/i18n";
import { ShowMoreFold } from "./ShowMoreFold";
import { keepWhenHidingSettled, type SidebarThreadRow, visibleSidebarThreads } from "./SidebarThreadRow";

const PREVIEW_ROWS = 10;

/** The folder rows have their own disclosure. Keep search and explicit views whole. */
export function UngroupedThreads<T extends ComponentProps<typeof SidebarThreadRow>["task"]>({
  tasks, visible, projectIds, showAll, setShowAll, activeId, apart, hideSettled, expanded, render,
}: {
  tasks: T[];
  visible: T[];
  projectIds: string[];
  showAll: boolean;
  setShowAll: (all: boolean) => void;
  activeId: string;
  apart?: (task: T) => boolean;
  hideSettled: boolean;
  expanded: boolean;
  render: (task: T) => ReactNode;
}) {
  const folders = new Set(projectIds);
  const loose = (task: T) => !task.projectId || !folders.has(task.projectId);
  const rows = visible.filter(loose);
  if (expanded) return rows.map(render);
  const count = hideSettled ? tasks.filter((task) => keepWhenHidingSettled(task, activeId)).length : tasks.length;
  const candidates = tasks.filter(loose);
  // Bot rows have their own six slots and never displace a person's rows.
  const eligible = !showAll && candidates.length > PREVIEW_ROWS
    ? visibleSidebarThreads(candidates, activeId, "", [], false, apart, hideSettled, false, candidates.length)
    : [];
  const limit = PREVIEW_ROWS + (apart ? eligible.filter(apart).length : 0);
  // Keep the sidebar's selection intact, including its attention rows and bot quota.
  const kept = new Set(rows.map((task) => task.threadId));
  const current = eligible.findIndex((task) => task.threadId === activeId);
  if (current > 0) eligible.unshift(...eligible.splice(current, 1));
  return <>
    {eligible.length > limit
      ? <ShowMoreFold items={eligible} shown={limit} keep={(task) => kept.has(task.threadId)}
          render={render} buttonClassName={BUTTON} toggleAttr="data-sidebar-ungrouped-disclosure" />
      : rows.map(render)}
    {(showAll || count > visible.length) && <button type="button" aria-expanded={showAll}
      onClick={() => setShowAll(!showAll)} className={BUTTON}>
      {showAll ? t("fold.showLess") : t("task.showAll", { count })}
    </button>}
  </>;
}

const BUTTON = "ps-6 pe-3 py-1.5 text-[11px] text-sidebar-ink-secondary hover:text-sidebar-ink";
