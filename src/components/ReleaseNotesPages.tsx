// One page of What's new: a picture, a title, two lines. The window around
// it (title, close, backdrop) stays the release notes window.
import { useEffect } from "react";
import { t } from "@/lib/i18n";
import { PILL, PRIMARY_PILL } from "./SettingsPrimitives";

export interface WhatsNewPage {
  title: string;
  lines: readonly [string, string];
  imageUrl: string;
}

export function ReleaseNotesPagesBody({ pages, index }: { pages: readonly WhatsNewPage[]; index: number }) {
  return (
    <div className="overflow-hidden" data-whats-new-track="">
      <div
        className="flex transition-transform duration-enter ease-out-quint motion-reduce:transition-none"
        style={{ transform: `translateX(-${index * 100}%)` }}
      >
        {pages.map((page, pageIndex) => (
          <div
            key={`${page.imageUrl}:${page.title}`}
            className="w-full shrink-0"
            role="group"
            aria-roledescription={t("releaseNotes.highlightPageRole")}
            aria-label={t("releaseNotes.highlightPosition", { index: pageIndex + 1, count: pages.length })}
            aria-hidden={pageIndex !== index}
            data-whats-new-page={pageIndex}
          >
            <div className="aspect-video overflow-hidden rounded-[10px] border border-border bg-panel">
              <img src={page.imageUrl} alt="" className="size-full object-cover" />
            </div>
            <h3 className="mb-1 mt-3.5 text-[15px] font-semibold leading-[22px] text-ink">{page.title}</h3>
            <p className="m-0 text-[13px] leading-5 text-ink-secondary">
              {page.lines[0]}
              <br />
              {page.lines[1]}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReleaseNotesPagesFooter({
  pages,
  index,
  onIndex,
  onDone,
}: {
  pages: readonly WhatsNewPage[];
  index: number;
  onIndex: (next: number) => void;
  onDone: () => void;
}) {
  const last = index >= pages.length - 1;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      const next = event.key === "ArrowRight" ? index + 1 : index - 1;
      onIndex(Math.max(0, Math.min(pages.length - 1, next)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, onIndex, pages.length]);
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <div className="mr-auto flex items-center gap-1.5">
        {pages.map((page, pageIndex) => (
          <button
            key={`${page.imageUrl}:dot:${pageIndex}`}
            type="button"
            aria-label={t("releaseNotes.highlightGoTo", { index: pageIndex + 1 })}
            aria-current={pageIndex === index ? "true" : undefined}
            data-whats-new-dot={pageIndex}
            onClick={() => onIndex(pageIndex)}
            className={`h-[7px] rounded-full transition-[width,background-color] duration-ui ease-out-quint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus motion-reduce:transition-none ${pageIndex === index ? "w-[18px] bg-ink" : "w-[7px] bg-ink/20"}`}
          />
        ))}
        <span className="ml-1.5 text-[12px] tabular-nums text-ink-tertiary" aria-live="polite" data-whats-new-position="">
          {t("releaseNotes.highlightPosition", { index: index + 1, count: pages.length })}
        </span>
      </div>
      {index > 0 && (
        <button type="button" className={PILL} data-whats-new-prev="" onClick={() => onIndex(index - 1)}>
          {t("releaseNotes.highlightPrevious")}
        </button>
      )}
      <button
        type="button"
        className={PRIMARY_PILL}
        data-whats-new-next=""
        onClick={() => (last ? onDone() : onIndex(index + 1))}
      >
        {last ? t("releaseNotes.highlightDone") : t("releaseNotes.highlightNext")}
      </button>
    </div>
  );
}
