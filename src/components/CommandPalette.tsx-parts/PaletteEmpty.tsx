import { SearchX } from "lucide-react";
import { t } from "@/lib/i18n";

/** The list with no row: still searching, or nothing found. `prompt` is what a
 * search with nothing to browse says before a query is typed. */
export function PaletteEmpty({ query, searching, hint, prompt }: { query: string; searching: boolean; hint: boolean; prompt?: string }) {
  const typed = query.trim();
  return (
    <div className="flex flex-col items-center gap-1.5 px-3 py-8 text-center">
      {typed && searching ? (
        <span className="text-[13px] text-ink-secondary">{t("palette.searching")}</span>
      ) : (
        <>
          <SearchX size={20} className="text-ink-secondary" aria-hidden="true" />
          <span className="text-[13px] text-ink">
            {typed ? t("palette.empty.query", { query: typed }) : prompt ?? t("palette.empty.none")}
          </span>
          {typed && hint && <span className="text-[12px] text-ink-secondary">{t("palette.empty.hint")}</span>}
        </>
      )}
    </div>
  );
}
