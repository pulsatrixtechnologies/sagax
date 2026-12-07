// The round tab switch of a docked panel's head: the bot panel's Activity / Library (#4151) and a person's Profile /
// Library / Achievements (M-20261207-002) are this one list, so the two panels never drift apart. Once the panel's
// body scrolls past it, the same list moves into the top bar (`inBar`). Arrow keys move between the tabs.
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";
import { TabIndicator, TabIndicatorGroup } from "@/components/TabIndicator";

type DataAttributes = { [key: `data-${string}`]: string | undefined };

export function PanelTabList<Id extends string>({ tabs, current, onChoose, ariaLabel, labelOf, inBar, tabProps, wrap }: {
  tabs: readonly Id[];
  current: Id;
  onChoose: (next: Id) => void;
  ariaLabel: string;
  labelOf: (id: Id) => string;
  /** The copy in the compact top bar. */
  inBar: boolean;
  /** A tab's own attributes (its id, the panel it controls). */
  tabProps?: (id: Id) => { id?: string; "aria-controls"?: string } & DataAttributes;
  /** Wraps each tab (the bot panel's Customize handle). */
  wrap?: (id: Id, tab: ReactNode) => ReactNode;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-panel-tabs-compact={inBar ? "" : undefined}
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!step || tabs.length === 0) return;
        event.preventDefault();
        const next = tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length]!;
        onChoose(next);
        event.currentTarget.querySelector<HTMLElement>(`[data-panel-tab="${next}"]`)?.focus();
      }}
      className="flex max-w-full items-center gap-1"
    >
      <TabIndicatorGroup>
        {tabs.map((id) => {
          const tab = (
            <button
              type="button"
              role="tab"
              data-panel-tab={id}
              {...tabProps?.(id)}
              aria-selected={current === id}
              tabIndex={current === id ? 0 : -1}
              onClick={() => onChoose(id)}
              className={cn(
                "relative rounded-full px-3 py-[3px] text-[14px] font-normal leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                current === id ? "text-ink" : "text-ink-secondary hover:text-ink",
              )}
            >
              {current === id && <TabIndicator className="bg-raised" />}
              <span className="relative">{labelOf(id)}</span>
            </button>
          );
          return <span key={id} className="inline-flex">{wrap ? wrap(id, tab) : tab}</span>;
        })}
      </TabIndicatorGroup>
    </div>
  );
}
