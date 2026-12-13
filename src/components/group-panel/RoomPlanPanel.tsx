// Versions of a room's plan, on the Details section of the room panel.
// A read-only room shows the plan and hides Save. Older revisions load a page at a time.
import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { ApiError, api } from "@/state/store";

interface RoomPlanRevision {
  revision: number;
  text: string;
}

interface RoomPlanBody {
  current: RoomPlanRevision | null;
  versions: RoomPlanRevision[];
  nextOffset?: number;
}

export function RoomPlanPanel({
  groupId,
  canEdit,
  seed,
}: {
  groupId: string;
  canEdit: boolean;
  /** A gallery page supplies the plan so the capture does not call the API. */
  seed?: { versions: RoomPlanRevision[]; text: string; status?: string };
}) {
  const [versions, setVersions] = useState<RoomPlanRevision[]>(seed?.versions ?? []);
  const [draft, setDraft] = useState(seed?.text ?? "");
  const [base, setBase] = useState(seed?.versions.at(-1)?.revision ?? 0);
  const [status, setStatus] = useState<string | null>(seed?.status ?? null);
  const [error, setError] = useState<string | null>(null);
  const [nextOffset, setNextOffset] = useState<number | undefined>(undefined);

  function take(body: RoomPlanBody, append: boolean) {
    const incoming = body.versions ?? [];
    setVersions((current) => {
      if (!append) return incoming;
      const merged = [...current];
      for (const version of incoming) {
        if (!merged.some((item) => item.revision === version.revision)) merged.push(version);
      }
      merged.sort((a, b) => a.revision - b.revision);
      return merged;
    });
    if (!append) {
      setDraft(body.current?.text ?? "");
      setBase(body.current?.revision ?? 0);
    }
    setNextOffset(body.nextOffset);
    setError(null);
  }

  useEffect(() => {
    if (seed) return;
    let live = true;
    api<RoomPlanBody>(`/api/groups/${encodeURIComponent(groupId)}/plan`).then((body) => {
      if (live) take(body, false);
    }, () => { if (live) setError(t("room.plan.empty")); });
    return () => { live = false; };
  }, [groupId, seed]);

  async function save() {
    setError(null);
    try {
      const body = await api<RoomPlanBody>(`/api/groups/${encodeURIComponent(groupId)}/plan`, {
        method: "POST",
        body: JSON.stringify({ text: draft, baseRevision: base }),
      });
      take(body, false);
      setStatus(t("room.plan.saved", { revision: body.current?.revision ?? base }));
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.body?.code : undefined;
      if (caught instanceof ApiError && caught.status === 409) setError(t("room.plan.conflict"));
      else if (code === "read_only") setError(t("room.plan.readOnly"));
      else if (code === "too_long") setError(t("room.plan.tooLong"));
      else setError(t("room.plan.conflict"));
    }
  }

  return (
    <section className="mt-4 flex flex-col gap-2 px-1" data-room-plan="">
      <div className="text-[13px] leading-[18px] text-ink-secondary">{t("room.plan.title")}</div>
      {!canEdit && <p className="text-[12.5px] text-ink-secondary">{t("room.plan.readOnly")}</p>}
      {versions.length === 0 && <p className="text-[12.5px] text-ink-tertiary">{t("room.plan.empty")}</p>}
      {versions.length > 0 && (
        <ol className="flex flex-col gap-1 text-[12px] text-ink-secondary" aria-label={t("room.plan.versions")}>
          {versions.map((version) => (
            <li key={version.revision} data-room-plan-version={version.revision}>
              {t("room.plan.saved", { revision: version.revision })}
            </li>
          ))}
        </ol>
      )}
      {nextOffset !== undefined && (
        <button
          type="button"
          onClick={() => {
            void api<RoomPlanBody>(`/api/groups/${encodeURIComponent(groupId)}/plan?offset=${nextOffset}`).then((body) => take(body, true), () => setError(t("room.plan.conflict")));
          }}
          className="self-start text-[12px] text-ink-secondary underline"
        >
          {t("room.plan.versions")}
        </button>
      )}
      <textarea
        value={draft}
        readOnly={!canEdit}
        onChange={(event) => setDraft(event.target.value)}
        className="min-h-24 rounded-lg bg-inset px-3 py-2 text-[13px] text-ink"
        aria-label={t("room.plan.title")}
      />
      {canEdit && (
        <button type="button" onClick={() => void save()} className="self-start rounded-full bg-accent px-3 py-1 text-[12.5px] text-white">
          {t("room.plan.save")}
        </button>
      )}
      {status && <p role="status" className="text-[12.5px] text-ink-secondary">{status}</p>}
      {error && <p role="alert" className="text-[12.5px] text-warning">{error}</p>}
    </section>
  );
}
