// Versions of a room's plan, on the Details section of the room panel.
// A read-only room shows the plan and hides Save. Older revisions load a page at a time.
import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { ApiError, api } from "@/state/store";

interface RoomPlanRevision {
  revision: number;
  text: string;
  handoff?: string;
}

interface RoomPlanBody {
  canEdit?: boolean;
  current: RoomPlanRevision | null;
  versions: RoomPlanRevision[];
  nextOffset?: number;
}

export function RoomPlanPanel({
  groupId,
  canEdit: galleryCanEdit,
  seed,
}: {
  groupId: string;
  canEdit?: boolean;
  /** A gallery page supplies the plan so the capture does not call the API. */
  seed?: { versions: RoomPlanRevision[]; text: string; status?: string };
}) {
  const [hidden, setHidden] = useState(false);
  const [canEdit, setCanEdit] = useState(seed ? Boolean(galleryCanEdit) : undefined);
  const [handoff, setHandoff] = useState(seed?.versions.at(-1)?.handoff ?? "");
  const [versions, setVersions] = useState<RoomPlanRevision[]>(seed?.versions ?? []);
  const [draft, setDraft] = useState(seed?.text ?? "");
  const [base, setBase] = useState(seed?.versions.at(-1)?.revision ?? 0);
  const [status, setStatus] = useState<string | null>(seed?.status ?? null);
  const [error, setError] = useState<string | null>(null);
  const [nextOffset, setNextOffset] = useState<number | undefined>(undefined);

  function take(body: RoomPlanBody, append: boolean) {
    if (body.canEdit !== undefined) setCanEdit(body.canEdit);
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
      setHandoff(body.current?.handoff ?? "");
      setDraft(body.current?.text ?? "");
      setBase(body.current?.revision ?? 0);
    }
    setNextOffset(body.nextOffset);
    setError(null);
  }

  function failed(caught: unknown) {
    if (caught instanceof ApiError && caught.status === 404) {
      setHidden(true);
      return;
    }
    const code = caught instanceof ApiError ? caught.body?.code : undefined;
    if (code === "read_only") setCanEdit(false);
    else setError(t(code === "too_long" ? "room.plan.tooLong" : "room.plan.conflict"));
  }

  useEffect(() => {
    if (seed) return;
    let live = true;
    api<RoomPlanBody>(`/api/groups/${encodeURIComponent(groupId)}/plan`).then((body) => {
      if (live) take(body, false);
    }, (caught) => { if (live) failed(caught); });
    return () => { live = false; };
  }, [groupId, seed]);

  async function save() {
    setError(null);
    try {
      const body = await api<RoomPlanBody>(`/api/groups/${encodeURIComponent(groupId)}/plan`, {
        method: "POST",
        body: JSON.stringify({ text: draft, handoff, baseRevision: base }),
      });
      take(body, false);
      setStatus(t("room.plan.saved", { revision: body.current?.revision ?? base }));
    } catch (caught) {
      failed(caught);
    }
  }

  if (hidden) return null;
  return (
    <section className="mt-4 flex flex-col gap-2 px-1" data-room-plan="">
      <div className="text-[13px] leading-[18px] text-ink-secondary">{t("room.plan.title")}</div>
      {canEdit === false && <p className="text-[12.5px] text-ink-secondary">{t("room.plan.readOnly")}</p>}
      {!error && versions.length === 0 && <p className="text-[12.5px] text-ink-tertiary">{t("room.plan.empty")}</p>}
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
            void api<RoomPlanBody>(`/api/groups/${encodeURIComponent(groupId)}/plan?offset=${nextOffset}`).then((body) => take(body, true), failed);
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
      <label className="flex flex-col gap-1 text-[13px] text-ink-secondary">
        {t("room.plan.handoff")}
        <textarea
          value={handoff}
          readOnly={!canEdit}
          onChange={(event) => setHandoff(event.target.value)}
          className="min-h-16 rounded-lg bg-inset px-3 py-2 text-[13px] text-ink"
        />
      </label>
      {canEdit && (
        <button type="button" onClick={() => void save()} className="self-start rounded-full bg-accent px-3 py-1 text-[12.5px] text-accent-ink">
          {t("room.plan.save")}
        </button>
      )}
      {status && <p role="status" className="text-[12.5px] text-ink-secondary">{status}</p>}
      {error && <p role="alert" className="text-[12.5px] text-warning">{error}</p>}
    </section>
  );
}
