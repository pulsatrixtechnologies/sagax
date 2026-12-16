import { formatEndLabel, publicText, type RemoteSessionOs, type RemoteSessionView } from "../../../shared/remote-session";
import { Fragment, useId, useState } from "react";
import { ChevronDown, Info, Loader2, RefreshCw, Terminal, Wifi } from "lucide-react";
import { api } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

function shown(value: string | undefined): string {
  return publicText(value) ?? t("remoteSession.unknown");
}

const OS_LABEL: Record<RemoteSessionOs, string> = { windows: "Windows", macos: "macOS", linux: "Linux" };

/** What the card says about the OS: the computer's own name for it, else the
 * family, else "OS inconnu" (never a guessed Windows, 8F2NZU). */
export function remoteOsLabel(view: RemoteSessionView): string {
  if (view.osKnown === false) return t("remoteSession.osUnknown");
  return publicText(view.osName) || OS_LABEL[view.os];
}

/** Why the facts are missing, or null when they were read. */
export function remoteFactsNotice(view: RemoteSessionView): { kind: string; text: string } | null {
  const inventory = view.inventory ?? "ready";
  if (inventory === "ready") return null;
  return { kind: inventory, text: t(`remoteSession.inventory.${inventory}`) };
}

export function remoteSessionRows(view: RemoteSessionView): Array<{ id: string; label: string; value: string }> {
  const posteName = publicText(view.hostname);
  const osName = remoteOsLabel(view);
  const poste = posteName ? `${posteName}, ${osName}` : osName;
  const time = formatEndLabel(view.endAt);
  const ends = time ? t("remoteSession.ends", { time }) : "";
  const session = ends ? `${view.code}, ${ends}` : view.code;
  const rows = [
    { id: "poste", label: t("remoteSession.field.poste"), value: poste },
    { id: "user", label: t("remoteSession.field.user"), value: shown(view.user) },
    { id: "rights", label: t("remoteSession.field.rights"), value: view.elevated ? t("remoteSession.rights.admin") : t("remoteSession.rights.standard") },
    { id: "session", label: t("remoteSession.field.session"), value: session },
    { id: "serial", label: t("remoteSession.field.serial"), value: shown(view.serial) },
    { id: "model", label: t("remoteSession.field.model"), value: shown(view.model) },
    { id: "cpu", label: t("remoteSession.field.cpu"), value: shown(view.cpu) },
    { id: "ram", label: t("remoteSession.field.ram"), value: shown(view.ram) },
    { id: "disk", label: t("remoteSession.field.disk"), value: shown(view.disk) },
  ];
  // Not read yet: the notice says why, instead of a column of n/a.
  return (view.inventory ?? "ready") === "ready" ? rows : rows.filter((row) => row.value !== t("remoteSession.unknown"));
}

/** The technician names the OS the computer could not tell. */
function OsChooser({ botId, view }: { botId: string; view: RemoteSessionView }) {
  const [busy, setBusy] = useState<RemoteSessionOs | null>(null);
  const choose = (os: RemoteSessionOs) => {
    setBusy(os);
    void api(`/api/bots/${encodeURIComponent(botId)}/remote-sessions/${encodeURIComponent(view.id)}/os`, { method: "POST", body: JSON.stringify({ os }) })
      .catch(() => undefined)
      .finally(() => setBusy(null));
  };
  return (
    <div data-remote-os-choice="" className="mt-2 flex flex-wrap gap-1.5">
      {(Object.keys(OS_LABEL) as RemoteSessionOs[]).map((os) => (
        <button key={os} type="button" data-remote-os={os} disabled={busy !== null} onClick={() => choose(os)}
          className="ui-button h-[28px] rounded-full px-3 text-[12.5px] disabled:opacity-50">
          {busy === os ? <Loader2 size={13} aria-hidden="true" className="animate-spin" /> : null}
          {OS_LABEL[os]}
        </button>
      ))}
    </div>
  );
}

// The machine's inventory stays folded under "Détails du poste"
// (2026-10-21): the card opens on who and where, not on a block of hardware.
// The folded row still says the model and the memory, so the fold reads as a
// summary rather than a mystery button.
const DETAIL_FIELDS = new Set(["serial", "model", "cpu", "ram", "disk"]);

/** "PowerEdge R650 · 32 Go": the model and the memory, when known. */
export function remoteDetailsSummary(view: RemoteSessionView): string {
  return [publicText(view.model), publicText(view.ram)].filter(Boolean).join(" · ");
}

function FactRow({ id, label, value }: { id: string; label: string; value: string }) {
  return (
    <div data-remote-field={id} className="flex min-w-0 flex-col gap-0.5 border-b border-hairline/40 px-3 py-2 last:border-b-0 @min-[420px]/remote:flex-row @min-[420px]/remote:items-baseline @min-[420px]/remote:justify-between @min-[420px]/remote:gap-4">
      <span className="shrink-0 text-[13px] text-ink-secondary">{label}</span>
      <span className="min-w-0 text-[13px] font-semibold text-ink [overflow-wrap:anywhere] @min-[420px]/remote:text-right">{value}</span>
    </div>
  );
}

/** The "Connection" row: the last bounded measurement (direct, green, or
 * relayed, amber, with the round trip in ms), or "not measured" with a
 * measure button. The measure is never continuous: one tailcat ping per
 * press, and one when control opens (server/remote-support/remote-sessions.ts). */
function ConnectionRow({ view, botId }: { view: RemoteSessionView; botId?: string }) {
  const [busy, setBusy] = useState(false);
  const latency = view.latency;
  const measure = () => {
    if (!botId || busy) return;
    setBusy(true);
    void api(`/api/bots/${encodeURIComponent(botId)}/remote-sessions/${encodeURIComponent(view.id)}/latency`, { method: "POST" })
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  return (
    <div data-remote-field="connection" data-remote-latency={latency?.path ?? "none"} className="flex min-w-0 flex-col gap-0.5 border-b border-hairline/40 px-3 py-2 last:border-b-0 @min-[420px]/remote:flex-row @min-[420px]/remote:items-baseline @min-[420px]/remote:justify-between @min-[420px]/remote:gap-4">
      <span className="shrink-0 text-[13px] text-ink-secondary">{t("remoteSession.field.connection")}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-ink @min-[420px]/remote:text-right">
        {latency ? (
          <>
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${latency.path === "direct" ? "bg-success" : "bg-warning"}`} />
            <Wifi size={13} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
            {latency.path === "direct"
              ? t("remoteSession.connection.direct", { ms: String(latency.ms) })
              : t("remoteSession.connection.relay", { ms: String(latency.ms) })}
          </>
        ) : (
          <>
            <span className="text-ink-secondary">{t("remoteSession.connection.unmeasured")}</span>
            {botId && (
              <button type="button" data-remote-measure="" disabled={busy} onClick={measure}
                className="ui-button ml-1 h-[24px] rounded-full px-2.5 text-[12px] disabled:opacity-50">
                {busy ? <Loader2 size={12} aria-hidden="true" className="animate-spin" /> : <RefreshCw size={12} aria-hidden="true" />}
                {t("remoteSession.connection.measure")}
              </button>
            )}
          </>
        )}
      </span>
    </div>
  );
}

export function RemoteSessionFacts({ view, detailsOpen = false, botId }: { view: RemoteSessionView; detailsOpen?: boolean; botId?: string }) {
  const [open, setOpen] = useState(detailsOpen);
  const bodyId = useId();
  const rows = remoteSessionRows(view);
  const main = rows.filter((row) => !DETAIL_FIELDS.has(row.id));
  const details = rows.filter((row) => DETAIL_FIELDS.has(row.id));
  const summary = remoteDetailsSummary(view);
  const notice = view.state === "connected" ? remoteFactsNotice(view) : null;
  return (
    <div data-remote-session-facts="">
      {notice && (
        <div role="status" data-remote-facts-notice={notice.kind} className="border-b border-hairline/40 px-3 py-2.5 text-[12.5px] text-ink-secondary">
          <p className="flex items-start gap-1.5">
            {notice.kind === "pending"
              ? <Loader2 size={14} aria-hidden="true" className="mt-px shrink-0 animate-spin" />
              : <Info size={14} aria-hidden="true" className="mt-px shrink-0" />}
            <span>{notice.text}</span>
          </p>
          {notice.kind === "os-unknown" && botId && <OsChooser botId={botId} view={view} />}
        </div>
      )}
      {view.state === "connected" && view.headless && (
        <p data-remote-headless="" className="flex items-center gap-1.5 border-b border-hairline/40 px-3 py-2.5 text-[12.5px] text-ink-secondary">
          <Terminal size={14} aria-hidden="true" className="shrink-0" />
          <span>{t("remoteSession.headless")}</span>
        </p>
      )}
      {main.map((row) => (
        <Fragment key={row.id}>
          <FactRow {...row} />
          {row.id === "session" && view.state === "connected" && <ConnectionRow view={view} botId={botId} />}
        </Fragment>
      ))}
      {details.length > 0 && <button
        type="button"
        data-remote-details-toggle=""
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="group flex w-full min-w-0 items-center gap-3 border-b border-hairline/40 px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-hover focus-visible:bg-hover focus-visible:outline-none motion-reduce:transition-none"
      >
        <span className="shrink-0 text-[13px] text-ink-secondary group-hover:text-ink">{t("remoteSession.details")}</span>
        {!open && summary && (
          <span data-remote-details-summary="" className="min-w-0 flex-1 truncate text-right text-[12.5px] text-ink-tertiary">{summary}</span>
        )}
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={cn(
            "ml-auto shrink-0 text-ink-tertiary transition-transform duration-ui ease-out-quint group-hover:text-ink-secondary motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>}
      {open && details.length > 0 && (
        <div
          id={bodyId}
          data-remote-details=""
          className="border-b border-hairline/40 bg-inset/40 transition-[opacity,translate] duration-ui ease-out-quint last:border-b-0 starting:-translate-y-1 starting:opacity-0 motion-reduce:transition-none"
        >
          {details.map((row) => <FactRow key={row.id} {...row} />)}
        </div>
      )}
    </div>
  );
}
