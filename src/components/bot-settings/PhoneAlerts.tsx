import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import { DescribedRow, Switch } from "../SettingsPrimitives";

export function PhoneAlerts({ botId }: { botId: string }) {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ devices: { mutedBots?: string[] }[] }>("/api/push/devices", { signal: controller.signal })
      .then(({ devices }) => {
        if (devices?.length && !controller.signal.aborted) setEnabled(devices.some(phone => !phone.mutedBots?.includes(botId)));
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [botId]);
  if (enabled === undefined && !error) return null;
  const label = t("botPanel.reachMe.push.label");
  return <DescribedRow label={label} description={error ? t("botPanel.viewerLocal.saveError") : undefined}>
    <Switch checked={Boolean(enabled)} disabled={busy || enabled === undefined} aria-label={label} onClick={() => {
      setBusy(true);
      void api("/api/push/devices", { method: "POST", body: JSON.stringify({ botId, muted: enabled }) })
        .then(() => { setEnabled(!enabled); setError(false); })
        .catch(() => setError(true)).finally(() => setBusy(false));
    }} />
  </DescribedRow>;
}
