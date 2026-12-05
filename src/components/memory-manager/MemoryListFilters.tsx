// The Notes list's filters (moved out of MemoryNotesList.tsx for My profile, #6183): Tier, Tags and Author, each
// with the count of the notes it would keep, and Changed. Tools > Memory shows them in the list's Filter popover,
// with "Clear the filters" under them; My profile gives each facet its own scroll area in the toolbar menu.
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { NO_FILTERS, type AgeFilter, type ListView } from "@/lib/memory-page";
import { FIELD, Swatch } from "./memory-ui";
import type { MemoryListState } from "./useMemoryList";

/** The named views' names ("Active notes", "Aging notes"). */
export function listViewLabels(): Record<ListView, string> {
  return {
    active: t("memoryManager.view.active"),
    all: t("memoryManager.view.all"),
    archived: t("memoryManager.view.archived"),
    stale: t("memoryManager.view.stale"),
  };
}

const LEGEND = "mb-1 text-[12px] font-medium text-ink-secondary";

export function MemoryListFacets({ list, compact = false }: { list: MemoryListState; compact?: boolean }) {
  const { filters, tierFacet, tagFacet, authorFacet, tierName, tierColor, toggleIn } = list;
  const block = compact ? "px-2 py-1" : undefined;
  const scroll = cn("max-h-40 overflow-y-auto", compact && "max-h-12");
  return (
    <>
      {tierFacet.length > 1 && (
        <fieldset className={block} data-memory-filter-tiers="">
          <legend className={LEGEND}>{t("memoryManager.tier")}</legend>
          <div className={scroll}>
          {tierFacet.map((facet) => (
            <label key={facet.value} className="flex items-center gap-2 py-0.5 text-[13px] text-ink">
              <input type="checkbox" checked={filters.tiers.includes(facet.value)} onChange={() => toggleIn("tiers", facet.value)} />
              <Swatch color={tierColor.get(facet.value) ?? "var(--color-ink-tertiary)"} />
              <span className="min-w-0 flex-1 truncate">{tierName.get(facet.value) ?? ""}</span>
              <span className="text-[11px] tabular-nums text-ink-tertiary">{facet.count}</span>
            </label>
          ))}
          </div>
        </fieldset>
      )}
      {tagFacet.length > 0 && (
        <fieldset className={block} data-memory-filter-tags="">
          <legend className={LEGEND}>{t("memoryManager.tags")}</legend>
          <div className={cn("flex flex-wrap gap-1", scroll)}>
            {tagFacet.map((facet) => (
              <button key={facet.value} type="button" aria-pressed={filters.tags.includes(facet.value)} onClick={() => toggleIn("tags", facet.value)} className={cn("rounded-full px-2 py-px text-[11px]", filters.tags.includes(facet.value) ? "bg-accent text-accent-ink" : "bg-raised text-ink")}>
                {facet.value} <span className="tabular-nums opacity-70">{facet.count}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {authorFacet.length > 0 && (
        <fieldset className={block} data-memory-filter-authors="">
          <legend className={LEGEND}>{t("memoryManager.author")}</legend>
          <div className={scroll}>
          {authorFacet.map((facet) => (
            <label key={facet.value} className="flex items-center gap-2 py-0.5 text-[13px] text-ink">
              <input type="checkbox" checked={filters.authors.includes(facet.value)} onChange={() => toggleIn("authors", facet.value)} />
              <span className="min-w-0 flex-1 truncate">{facet.value}</span>
              <span className="text-[11px] tabular-nums text-ink-tertiary">{facet.count}</span>
            </label>
          ))}
        </div>
        </fieldset>
      )}
    </>
  );
}

export function MemoryChangedSelect({ list, className }: { list: MemoryListState; className: string }) {
  const { filters, setFilters } = list;
  const ageLabel: Record<Exclude<AgeFilter, "">, string> = {
    week: t("memoryManager.filter.ageWeek"),
    month: t("memoryManager.filter.ageMonth"),
    old: t("memoryManager.filter.ageOld"),
  };
  return (
    <select value={filters.age} onChange={(event) => setFilters((current) => ({ ...current, age: event.target.value as AgeFilter }))} className={className} data-memory-filter-age="">
      <option value="">{t("memoryManager.filter.ageAny")}</option>
      {(Object.keys(ageLabel) as Array<keyof typeof ageLabel>).map((age) => <option key={age} value={age}>{ageLabel[age]}</option>)}
    </select>
  );
}

export function MemoryListFilters({ list }: { list: MemoryListState }) {
  return (
    <>
      <MemoryListFacets list={list} />
      <label className="block">
        <span className="mb-1 block text-[12px] font-medium text-ink-secondary">{t("memoryManager.filter.changed")}</span>
        <MemoryChangedSelect list={list} className={FIELD} />
      </label>
      {list.active > 0 && <button type="button" className="self-start text-[12px] text-accent-text hover:underline" onClick={() => list.setFilters(NO_FILTERS)}>{t("memoryManager.filter.clear")}</button>}
    </>
  );
}
