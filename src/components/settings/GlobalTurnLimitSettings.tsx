import { useState } from "react";
import { t } from "@/lib/i18n";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { DescribedRow, UnitField } from "../SettingsPrimitives";

export function GlobalTurnLimitSettings() {
  const saved = useStoreSelector(state => state.config?.threads?.maxGlobalTurns);
  const dispatch = useStoreDispatch();
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = t("settings.globalTurns");
  const save = async () => {
    if (saving || draft === undefined) return;
    const limit = draft === "" ? null : Number(draft);
    if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) {
      setFailed(true);
      return;
    }
    setSaving(true);
    try {
      const config = await api<ConfigStatus>("/api/config", {
        method: "PUT", body: JSON.stringify({ threads: { maxGlobalTurns: limit } }),
      });
      dispatch({ type: "configStatus", config });
      if ((config.threads?.maxGlobalTurns ?? null) !== limit) setFailed(true);
      else setDraft(undefined);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  return <DescribedRow rowId="globalTurns" label={label} description={t("settings.globalTurns.help")}
    below={failed && <p role="alert" className="text-[12px] text-danger">{t("settings.globalTurns.error")}</p>}>
    <UnitField value={draft ?? String(saved ?? "")} label={label} unit="" min={1} max={Number.MAX_SAFE_INTEGER}
      disabled={saving} invalid={failed} onChange={value => { setDraft(value); setFailed(false); }}
      onCommit={() => void save()} />
  </DescribedRow>;
}
