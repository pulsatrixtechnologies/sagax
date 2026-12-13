// Design system mode of an open design (#2717): Sagax, the built-in systems
// and the person's own (taken from their code by a bot). A pick saves a new
// version of the design with that system; the one in use is checked. The
// person's own can be removed here.
import { useEffect, useState } from "react";
import { Check, Palette, Trash2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import type { PublishedPageSummary } from "../../../shared/published-pages";
import { PageModePanel, PANEL_ICON_BUTTON, PANEL_ROW, PANEL_ROW_LIST, PanelEmpty, PanelIntro, PanelLoading, PanelNotice, PanelRetry, type PanelShell } from "./PageModePanel";
import { designSwatches, type DesignSystemEntry, type PageCall, type PanelRead } from "./page-mode-data";

export function PageDesignSystemPanel({ shell, version, page, busy, call, onSaved }: {
  shell: PanelShell;
  version: number;
  page: PublishedPageSummary;
  busy: boolean;
  call: PageCall;
  onSaved(page: PublishedPageSummary, version: number): void;
}) {
  const [systems, setSystems] = useState<DesignSystemEntry[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [read, setRead] = useState<PanelRead>("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setRead("loading");
    const listed = api<{ systems: DesignSystemEntry[] }>("/api/pages/design-systems")
      .then((answer) => { if (live) setSystems(answer.systems); return true; })
      .catch(() => { if (live) setSystems((list) => list ?? []); return false; });
    const drawn = api<{ content: string }>(`/api/pages/${encodeURIComponent(page.id)}/versions/${version}/source`)
      .then((answer) => {
        if (!live) return true;
        setSource(answer.content);
        setCurrent(/data-sagax-design-system="([^"]*)"/.exec(answer.content)?.[1] ?? null);
        return true;
      })
      // without the version's source a pick would save empty content the
      // server refuses: the source stays unavailable until a retry succeeds
      .catch(() => { if (live) setSource(null); return false; });
    void Promise.all([listed, drawn]).then((done) => { if (live) setRead(done.every(Boolean) ? "ready" : "failed"); });
    return () => { live = false; };
  }, [page.id, version, attempt]);
  const pick = async (id: string) => {
    if (source === null || id === current) return;
    const answer = await call<{ page: PublishedPageSummary; version: number }>("/versions", { method: "POST", body: JSON.stringify({ kind: "design", content: source, designSystem: id }) });
    if (answer) { setCurrent(id); onSaved(answer.page, answer.version); }
  };
  const remove = async (id: string) => {
    try {
      await api(`/api/pages/design-systems/${encodeURIComponent(id)}`, { method: "DELETE" });
      setSystems((list) => (list ?? []).filter((entry) => entry.id !== id));
    } catch { /* stays listed */ }
  };
  return (
    <PageModePanel {...shell} panel="design" icon={Palette}>
      <PanelIntro>{t("pages.designSystem.intro")}</PanelIntro>
      {read === "failed" && <PanelNotice tone="danger" action={<PanelRetry onRetry={() => setAttempt((n) => n + 1)} />}>{t("pages.designSystem.loadFailed")}</PanelNotice>}
      {systems === null && <PanelLoading rows={3} />}
      {read === "ready" && systems?.length === 0 && <PanelEmpty icon={Palette} title={t("pages.designSystem.empty")} />}
      {systems !== null && systems.length > 0 && (
        <ul aria-label={t("pages.designSystem")} data-design-systems="" className={PANEL_ROW_LIST}>
          {systems.map((entry) => {
            const picked = entry.id === current;
            return (
              <li key={entry.id} data-design-system={picked ? "picked" : ""} className={cn("flex items-center transition-colors duration-micro ease-standard motion-reduce:transition-none", picked ? "bg-hover" : "hover:bg-hover/60")}>
                <button type="button" aria-pressed={picked} disabled={busy || source === null} onClick={() => void pick(entry.id)} title={entry.summary} className={cn(PANEL_ROW, "flex-1 hover:bg-transparent")}>
                  <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center text-accent">{picked && <Check size={15} strokeWidth={2} />}</span>
                  <span className="flex shrink-0 -space-x-1" aria-hidden="true">
                    {designSwatches(entry.tokens).map((color, index) => (
                      <span key={index} className="size-4 rounded-full border border-hairline/60" style={{ background: color }} />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium leading-[18px] text-ink">{entry.name}</span>
                    {entry.summary && <span className="block truncate text-[12px] leading-4 text-ink-secondary">{entry.summary}</span>}
                  </span>
                  {entry.own && <span className="ui-chip shrink-0 bg-hover text-ink-secondary">{t("pages.designSystem.own")}</span>}
                </button>
                {entry.own && (
                  <button type="button" data-design-system-remove className={cn(PANEL_ICON_BUTTON, "mr-2")} aria-label={t("pages.designSystem.remove")} title={t("pages.designSystem.remove")} onClick={() => void remove(entry.id)}><Trash2 size={14} aria-hidden="true" /></button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </PageModePanel>
  );
}
