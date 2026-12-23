import { SearchX } from "lucide-react";
import { t } from "@/lib/i18n";

/** The list with no row: still searching, or nothing found. */
export function PaletteEmpty({ query, searching, hint }: { query: string; searching: boolean; hint: boolean }) {
  const typed = query.trim();
  return (
    <div className="flex flex-col items-center gap-1.5 px-3 py-8 text-center">
      {typed && searching ? (
        <span className="text-[13px] text-ink-secondary">{t("palette.searching")}</span>
      ) : (
        <>
          <SearchX size={20} className="text-ink-secondary" aria-hidden="true" />
          <span className="text-[13px] text-ink">
            {typed ? t("palette.empty.query", { query: typed }) : t("palette.empty.none")}
          </span>
          {typed && hint && <span className="text-[12px] text-ink-secondary">{t("palette.empty.hint")}</span>}
        </>
      )}
    </div>
  );
}
