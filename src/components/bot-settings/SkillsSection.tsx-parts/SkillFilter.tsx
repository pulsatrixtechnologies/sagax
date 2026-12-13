import { t } from "@/lib/i18n";
import { PLAIN_FIELD } from "../../SettingsPrimitives";
import { cn } from "@/lib/cn";

export function SkillFilter({ remaining, query, onChange, searchable, empty }: {
  remaining?: number;
  query: string;
  onChange: (value: string) => void;
  searchable: boolean;
  empty: boolean;
}) {
  if (remaining === undefined && !searchable) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[12px] text-ink-secondary">
      {searchable && <input className={cn(PLAIN_FIELD, "min-w-0 flex-1")} type="search"
        aria-label={t("botPanel.skills.search")} placeholder={t("botPanel.skills.search")}
        value={query} onChange={event => onChange(event.target.value)} />}
      {remaining !== undefined && <span>{t(remaining === 1 ? "botPanel.skills.place" : "botPanel.skills.places", { count: String(remaining) })}</span>}
      {empty && <span role="status" className="basis-full">{t("chat.find.noResults")}</span>}
    </div>
  );
}
