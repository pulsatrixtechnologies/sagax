// The Automations page's scope control and filters (2026-10-09): Mine,
// My teams and Everyone, then Team, Owner and Status. My teams needs
// routines.viewTeam and Everyone routines.viewAll (an admin holds both);
// #3294: without the key the choice is left out (never shown greyed), and
// with Mine alone the control itself is hidden. Simple mode keeps the scope control, and under
// Mine the Owner filter too (#1676: Me vs shared bots). The server decides
// what each scope answers (server/routines/routine-scope.ts).
// Inside My profile's frame each control is a field of the page's "⋯" menu:
// its grey label over its select (the scope too), the same rules deciding
// which ones show.
import { PAGE_SELECT, PageMenuField, useProfileLook } from "@/components/content-page";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { personLabel } from "@/lib/human-label";
import {
  ROUTINE_SCOPE_STATUSES,
  ROUTINE_SCOPES,
  type RoutineScope,
  type RoutineScopeChoice,
} from "../../../shared/routine-scope";
import type { RoutineScopePrefs } from "@/lib/routine-scope-prefs";

const SCOPE_LABEL = {
  mine: "routines.scope.mine",
  team: "routines.scope.team",
  all: "routines.scope.all",
} as const;

const STATUS_LABEL = {
  active: "routines.scope.status.active",
  paused: "routines.scope.status.paused",
  failing: "routines.scope.status.failing",
} as const;

const SELECT = "max-w-[180px] rounded-lg border border-border bg-ink/[0.03] px-2.5 py-1.5 text-[13px] leading-[18px] text-ink outline-none focus:border-border-strong";

export function RoutineScopeBar({ prefs, allowed, teams, owners, advanced, hideStatus = false, stacked = false, only, viewerPrincipalId = null, onChange }: {
  prefs: RoutineScopePrefs;
  allowed: Record<RoutineScope, boolean>;
  teams: readonly RoutineScopeChoice[];
  owners: readonly RoutineScopeChoice[];
  /** Simple mode: scope control, plus Owner under Mine. */
  advanced: boolean;
  /** Calendar view: it shows plans, not run results, so no status filter. */
  hideStatus?: boolean;
  /** Inside the Automations Filters popover: one control per line, full
   * width; the popover carries the one Clear filters. */
  stacked?: boolean;
  /** The Run logs split the control: the scope segment on the row, the Owner and Team fields in the Filters popover. */
  only?: "scope" | "fields";
  /** The viewer's principal id: Owner offers "Me" under Mine (#1676). */
  viewerPrincipalId?: string | null;
  onChange: (next: RoutineScopePrefs) => void;
}) {
  const scope = allowed[prefs.scope] ? prefs.scope : "mine";
  const meId = viewerPrincipalId?.trim() || "";
  const meKey = meId.toLowerCase();
  const otherOwners = meKey ? owners.filter((owner) => owner.id.toLowerCase() !== meKey) : owners;
  // Mine always offers Owner (Me / shared owners). Wider scopes keep it in
  // advanced mode only, as before.
  const showOwner = scope === "mine"
    ? Boolean(meId || owners.length > 0)
    : advanced && owners.length > 0;
  const filtered = Boolean(prefs.teamId || prefs.ownerId || (advanced && !hideStatus && prefs.status));
  const scopes = ROUTINE_SCOPES.filter((value) => value === "mine" || allowed[value]);
  const framed = useProfileLook();
  const pickScope = (value: RoutineScope) => onChange({ ...prefs, scope: value, ...(value === "mine" ? { teamId: undefined } : {}) });
  const ownerSelect = (className: string) => (
    <select aria-label={t("routines.scope.ownerFilter")} data-routine-filter="owner" value={prefs.ownerId ?? ""} onChange={(event) => onChange({ ...prefs, ownerId: event.target.value || undefined })} className={className}>
      <option value="">{t("routines.scope.allOwners")}</option>
      {meId && <option value={meId}>{t("routines.scope.ownerMe")}</option>}
      {otherOwners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
    </select>
  );
  const teamSelect = (className: string) => (
    <select aria-label={t("routines.scope.teamFilter")} data-routine-filter="team" value={prefs.teamId ?? ""} onChange={(event) => onChange({ ...prefs, teamId: event.target.value || undefined })} className={className}>
      <option value="">{t("routines.scope.allTeams")}</option>
      {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
    </select>
  );
  const statusSelect = (className: string) => (
    <select aria-label={t("routines.scope.statusFilter")} data-routine-filter="status" value={prefs.status ?? ""} onChange={(event) => onChange({ ...prefs, status: (event.target.value || undefined) as RoutineScopePrefs["status"] })} className={className}>
      <option value="">{t("routines.scope.anyStatus")}</option>
      {ROUTINE_SCOPE_STATUSES.map((status) => <option key={status} value={status}>{t(STATUS_LABEL[status])}</option>)}
    </select>
  );
  const showTeam = only !== "scope" && advanced && scope !== "mine" && teams.length > 0;
  const showStatus = only !== "scope" && advanced && !hideStatus;
  if (framed) {
    return (
      <div data-routine-scope-bar className="contents">
        {only !== "fields" && scopes.length > 1 && <PageMenuField label={t("routines.scope.label")}>
          <select data-routine-scope-select="" value={scope} onChange={(event) => pickScope(event.target.value as RoutineScope)} className={PAGE_SELECT}>
            {scopes.map((value) => <option key={value} value={value}>{t(SCOPE_LABEL[value])}</option>)}
          </select>
        </PageMenuField>}
        {only !== "scope" && showOwner && <PageMenuField label={t("routines.scope.owner")}>{ownerSelect(PAGE_SELECT)}</PageMenuField>}
        {showTeam && <PageMenuField label={t("routines.scope.teamLabel")}>{teamSelect(PAGE_SELECT)}</PageMenuField>}
        {showStatus && <PageMenuField label={t("routines.scope.statusLabel")}>{statusSelect(PAGE_SELECT)}</PageMenuField>}
      </div>
    );
  }
  return (
    <div data-routine-scope-bar className={cn("flex gap-2", stacked ? "flex-col items-stretch" : "flex-wrap items-center")}>
      {only !== "fields" && scopes.length > 1 && <div role="radiogroup" aria-label={t("routines.scope.label")} className={cn("flex items-center rounded-lg border border-hairline/50 bg-panel p-0.5", stacked ? "w-full" : "h-9")}>
        {scopes.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={scope === value}
            data-routine-scope={value}
            onClick={() => pickScope(value)}
            className={cn(
              "rounded-md px-3 py-1.5 text-[12px]",
              stacked ? "flex-1 whitespace-nowrap px-2" : "h-full py-0",
              scope === value ? "bg-raised text-ink" : "text-ink-secondary hover:text-ink",
            )}
          >
            {t(SCOPE_LABEL[value])}
          </button>
        ))}
      </div>}
      {only !== "scope" && showOwner && ownerSelect(cn(SELECT, stacked ? "w-full max-w-none" : "h-9 py-0"))}
      {showTeam && teamSelect(cn(SELECT, stacked ? "w-full max-w-none" : "h-9 py-0"))}
      {showStatus && statusSelect(cn(SELECT, stacked ? "w-full max-w-none" : "h-9 py-0"))}
      {only !== "scope" && filtered && !stacked && (
        <button type="button" data-routine-filter-reset onClick={() => onChange({ scope: prefs.scope, ...(prefs.botId ? { botId: prefs.botId } : {}) })} className="h-9 rounded-lg px-2 text-[12px] text-accent hover:underline">
          {t("routines.scope.reset")}
        </button>
      )}
    </div>
  );
}

/** The owner of someone else's routine: their avatar (or initials) and name. */
export function RoutineOwnerBadge({ owner, size = 16, className }: { owner: { id: string; name: string; avatarUrl?: string }; size?: number; className?: string }) {
  const name = personLabel(owner.name, owner.id);
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "?";
  return (
    <span data-routine-owner={owner.id} title={t("routines.scope.ownedBy", { name })} className={cn("inline-flex min-w-0 items-center gap-1", className)}>
      {owner.avatarUrl
        ? <img src={owner.avatarUrl} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
        : <span aria-hidden="true" className="flex shrink-0 items-center justify-center rounded-full bg-raised font-medium text-ink-secondary" style={{ width: size, height: size, fontSize: Math.max(8, size * 0.45) }}>{initials}</span>}
      <span className="truncate">{name}</span>
    </span>
  );
}
