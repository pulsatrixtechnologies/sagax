import { useEffect, useState } from "react";
import { api } from "@/state/store";
import { t } from "@/lib/i18n";
import { ShareRecipientRows, ShareRecipientSearch } from "../ShareRecipients";
import { PanelRow } from "./PanelRows";

type Access = { people: { principalId: string; name: string; avatarUrl?: string }[]; invited: string[] };

export function RoutineSharing({ id, owner }: { id: string; owner: string }) {
  const path = "/api/routines/" + encodeURIComponent(id);
  const [access, setAccess] = useState<Access>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api<Access>(path + "?sharing=1", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setAccess(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [path]);
  const change = (principalId: string, grant: boolean) => {
    setBusy(true);
    setError(false);
    void api<Access>(path, { method: "PATCH", body: JSON.stringify({ share: { principalId, grant } }) })
      .then(setAccess).catch(() => setError(true)).finally(() => setBusy(false));
  };
  const directory = { people: (access?.people ?? []).map(person => ({ ...person, login: "", disabled: false, role: "member" as const })) };
  const value = { people: access?.invited ?? [], teams: [] };
  return <PanelRow data-routine-sharing="" label={t("botSettings.sharing.title")} hint={t("routines.shareRuns")} below={<>
    {error && <p role="alert" className="text-xs text-ink-secondary">{t("botPanel.viewerLocal.saveError")}</p>}
    {access && <ShareRecipientSearch directory={directory} value={value} viewerId={owner} disabled={busy}
      inputClassName="w-full rounded-xl border border-hairline/50 bg-inset px-3 py-2 text-[13px] placeholder:text-ink-tertiary focus:border-accent/60 focus:outline-none"
      menuClassName="rounded-xl border border-hairline/50"
      label={t("room.people.search")} teamLine={() => ""} onAdd={entry => change(entry.id, true)} />}
    <ul className="space-y-2">
      <ShareRecipientRows directory={directory} value={value} disabled={busy} unknownTeam="" rowAttribute="data-invited-person" onRemove={entry => change(entry.id, false)} />
    </ul>
  </>} />;
}
