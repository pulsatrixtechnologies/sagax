import { AlarmClock, Check, CircleOff } from "lucide-react";
import { t } from "@/lib/i18n";
import { MENU_ROW } from "./menu-look";

export interface ThreadFollowUpProps {
  minutes: number;
  save: (minutes: number) => void;
}

export function ThreadFollowUp({ minutes, save, editing, edit }: ThreadFollowUpProps & {
  editing: boolean;
  edit: () => void;
}) {
  if (!editing) return (
    <button type="button" role="menuitem" data-follow-up="" className={MENU_ROW} onClick={edit}>
      <AlarmClock size={16} />
      {minutes ? t("chat.followUp.active", { minutes }) : t("chat.followUp.set")}
    </button>
  );
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      const value = Number(new FormData(event.currentTarget).get("minutes"));
      if (Number.isSafeInteger(value) && value > 0) save(value);
    }}>
      <label className="block px-2 pt-1 text-sm text-ink">{t("chat.followUp.delay")}
        <input autoFocus required type="number" min={1} name="minutes" defaultValue={minutes || undefined}
          onKeyDown={(event) => { if (event.key !== "Escape") event.stopPropagation(); }}
          className="mt-1 block w-full rounded-lg border border-hairline bg-transparent px-2 py-1" />
      </label>
      <button type="submit" role="menuitem" className={MENU_ROW}><Check size={16} />{t("common.save")}</button>
      {minutes > 0 && <button type="button" role="menuitem" className={MENU_ROW} onClick={() => save(0)}>
        <CircleOff size={16} />{t("chat.followUp.off")}
      </button>}
    </form>
  );
}
