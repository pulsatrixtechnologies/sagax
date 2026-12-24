import { useEffect, useMemo, useRef, useState } from "react";
import { myDevices, saveComputerOrder, useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { Activity, Monitor, Plus, RefreshCw, Search } from "lucide-react";

import type { RemoteSessionAdminRow } from "../../../shared/remote-session-admin";
import { cn } from "@/lib/cn";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PAGE_ACTION_BUTTON, PAGE_FIELD_LABEL, PAGE_FILTER_RESET, PAGE_FULL, PAGE_HEADER_BUTTON, PAGE_SCROLL, PAGE_SELECT, PAGE_PRIMARY_SMALL_BUTTON, PageEmpty, PageFilters, PageHeader, PageMenu, PageMenuField, PageMenuItem, PageMenuSeparator, PageMenuSwitch, PageSearch, PageSegment, PageToggle, PageTopStrip, useDismissMenus } from "@/components/content-page";
import { PROFILE_CARD_ROWS } from "@/components/profile-card";
import { useProfileInnerBack } from "@/components/my-profile/ProfileViewFrame";
import { readableOr } from "../../../shared/human-id";
import { unattendedHostOnline, type UnattendedHostOs } from "../../../shared/remote-unattended-host";
import { t } from "@/lib/i18n";
import { RemoteTakeover, remoteControllable } from "./RemoteScreenCard";
import {
  endRemoteSessionAdmin,
  revokeUnattended,
  useRemoteSessionsAdmin,
  useUnattendedHosts,
} from "./use-remote-sessions-admin";
import { AddComputerDialog, AddComputerMenu } from "./AddComputerDialog";
import { LogsModal, RemoteSessionLogList } from "./RemoteSessionLogs";
import { RemoteSessionRowView, RemoteSessionsHead, profileSessionLabels, sortSessions, viewFromRow } from "./RemoteSessionsTable";
import { UnattendedHostsSection, type ComputerFilters } from "./UnattendedHostsSection";
import { groupDevices } from "./MyDevicesList";
import { useCloudPeek } from "./computer-order-rows";

// The log list is also drawn by the gallery.
export { RemoteSessionLogList };

export type RemoteComputersTab = "computers" | "sessions";
type Period = "any" | "today" | "week" | "month";
const PERIOD_MS: Record<Exclude<Period, "any" | "today">, number> = { week: 7 * 86_400_000, month: 30 * 86_400_000 };

function sessionCountLabel(count: number): string {
  return count === 1 ? t("remoteSessionsAdmin.countSessionOne") : t("remoteSessionsAdmin.countSessions", { count });
}

function countLabel(sessions: number, hosts: number): string {
  const h = hosts === 1 ? t("remoteSessionsAdmin.countHostOne") : t("remoteSessionsAdmin.countHosts", { count: hosts });
  return `${sessionCountLabel(sessions)} · ${h}`;
}

/** The Sessions tab's narrowing, kept on the client: the list is the person's own and short, and the choices below come from it. */
export function narrowSessions(rows: readonly RemoteSessionAdminRow[], f: { query: string; activeOnly: boolean; host: string; bot: string; period: Period }, now = Date.now()): RemoteSessionAdminRow[] {
  const query = f.query.trim().toLowerCase();
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  return rows.filter((row) => {
    if (f.activeOnly && row.status !== "connected") return false;
    if (f.host && row.host !== f.host) return false;
    if (f.bot && row.botId !== f.bot) return false;
    if (f.period !== "any") {
      const started = Date.parse(row.startedAt) || 0;
      if (started < (f.period === "today" ? midnight : now - PERIOD_MS[f.period])) return false;
    }
    return !query || `${row.host} ${row.user ?? ""} ${row.code} ${row.botLabel}`.toLowerCase().includes(query);
  });
}

function ProfileBackStep({ step }: { step: () => boolean }) {
  useProfileInnerBack(step);
  return null;
}

export function RemoteSessionsAdminPage({ profile }: {
  profile?: { tab: RemoteComputersTab; onTab: (tab: RemoteComputersTab) => void };
} = {}) {
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const [legacyTab, setLegacyTab] = useState<RemoteComputersTab>("computers");
  const tab = profile?.tab ?? legacyTab;
  const setTab = profile?.onTab ?? setLegacyTab;
  const [search, setSearch] = useState("");
  // Computers: Online only, Unattended only, Type. Sessions: Active only, Computer, Bot, Period.
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [unattendedOnly, setUnattendedOnly] = useState(false);
  const [type, setType] = useState<NonNullable<ComputerFilters["type"]>>("all");
  const [activeOnly, setActiveOnly] = useState(false);
  const [host, setHost] = useState("");
  const [bot, setBot] = useState("");
  const [period, setPeriod] = useState<Period>("any");
  const { rows, admin, loading, reload } = useRemoteSessionsAdmin({});
  const [logsFor, setLogsFor] = useState<RemoteSessionAdminRow | null>(null);
  const [controlling, setControlling] = useState<RemoteSessionAdminRow | null>(null);
  const [confirmEnd, setConfirmEnd] = useState<RemoteSessionAdminRow | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<RemoteSessionAdminRow | null>(null);
  // "Add computer": a modal (OS, then mode, then the command), #2723.
  const [adding, setAdding] = useState<true | UnattendedHostOs | null>(null);
  const hosts = useUnattendedHosts();
  // every device of the person, this one first (the Computer menu reads the same list)
  const bridge = useDesktopBridgeStatus();
  const devices = myDevices(bridge);
  const cloudLine = useCloudPeek(bridge !== null);
  const orderSignature = (bridge?.order ?? []).join("\n");
  const [pendingOrder, setPendingOrder] = useState<{ signature: string; order: string[] } | null>(null);
  const savedOrder = pendingOrder?.signature === orderSignature ? pendingOrder.order : bridge?.order ?? null;
  const filtersRef = useRef<HTMLDetailsElement>(null);
  const profileBody = useRef<HTMLDivElement>(null);
  useDismissMenus([filtersRef]);
  // An unattended open from the hosts section: once its row connects (the
  // host picked the session at its beat), take control as from a chat card.
  const [awaiting, setAwaiting] = useState<{ code: string; botId: string } | null>(null);
  useEffect(() => {
    if (!awaiting) return;
    const row = rows.find((candidate) => candidate.code === awaiting.code && (!awaiting.botId || candidate.botId === awaiting.botId));
    if (!row || row.status !== "connected" || !row.reachable || !remoteControllable(viewFromRow(row))) return;
    setAwaiting(null);
    setControlling(row);
  }, [awaiting, rows]);

  const addComputer = () => setAdding(true);
  // The OS a past session read on each computer, by hostname: Perspicax does
  // not report it for an enrolled host.
  const osByHost = useMemo(() => new Map(rows.filter((row) => row.host).map((row) => [row.host.toLowerCase(), row.os] as const)), [rows]);
  const refresh = () => { reload(); hosts.reload(); };

  useEffect(() => {
    if (!controlling || profile) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setControlling(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controlling, profile]);

  const end = async (row: RemoteSessionAdminRow) => {
    setConfirmEnd(null);
    if (await endRemoteSessionAdmin(row.id)) reload();
  };
  const revoke = async (row: RemoteSessionAdminRow) => {
    setConfirmRevoke(null);
    const hostKey = (row.code || row.host).toLowerCase();
    if (await revokeUnattended(hostKey)) reload();
  };

  const deviceGroups = groupDevices(devices);
  const computerCount = hosts.hosts.length + deviceGroups.length;
  const onlineCount = profile
    ? hosts.hosts.filter((host) => unattendedHostOnline(host)).length + deviceGroups.filter(({ device }) => device.online).length
    : 0;
  const sessionsOnTab = tab === "sessions";
  const visible = useMemo(() => sortSessions(narrowSessions(rows, { query: search, activeOnly, host, bot, period })), [rows, search, activeOnly, host, bot, period]);
  const hostChoices = useMemo(() => [...new Set(rows.map((row) => row.host).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows]);
  const profileMode = Boolean(profile);
  const botChoices = useMemo(() => [...new Map(rows.map((row) => [row.botId, profileMode ? profileSessionLabels(row).bot : row.botLabel] as const)).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])), [rows, profileMode]);
  const sessionFilters = Number(activeOnly) + Number(Boolean(host)) + Number(Boolean(bot)) + Number(period !== "any");
  const computerFilters = Number(onlineOnly) + Number(unattendedOnly) + Number(type !== "all");
  const narrowed = Boolean(search.trim()) || (sessionsOnTab ? sessionFilters > 0 : computerFilters > 0);
  const clearFilters = () => {
    setSearch("");
    if (sessionsOnTab) { setActiveOnly(false); setHost(""); setBot(""); setPeriod("any"); }
    else { setOnlineOnly(false); setUnattendedOnly(false); setType("all"); }
  };
  const now = Date.now();
  const addButton = (
    <button type="button" data-remote-admin-add="" onClick={addComputer} className={PAGE_ACTION_BUTTON}>
      <Plus size={15} aria-hidden="true" /><span className="@max-[30rem]/page-header:sr-only">{t("remoteSessionsAdmin.addComputer")}</span>
    </button>
  );
  const chooseOs = (os: UnattendedHostOs) => setAdding(os);
  const addMenu = <AddComputerMenu onChoose={chooseOs} available={hosts.available} />;
  const emptyAdd = <AddComputerMenu onChoose={chooseOs} available={hosts.available} compact />;
  const select = (label: string, value: string, onChange: (next: string) => void, options: ReadonlyArray<readonly [string, string]>, attr: string) => {
    const field = (
      <select aria-label={label} {...{ [attr]: "" }} value={value} onChange={(event) => onChange(event.target.value)} className={PAGE_SELECT}>
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    );
    return profile
      ? <PageMenuField label={label}>{field}</PageMenuField>
      : <label className="block"><span className={PAGE_FIELD_LABEL}>{label}</span>{field}</label>;
  };
  const tabs = (
    <PageSegment label={t("remoteComputers.view")} value={tab} onChange={(next) => {
      if (profile) filtersRef.current?.removeAttribute("open");
      setTab(next);
    }} data-remote-tabs="" options={[
      { value: "computers" as const, label: t("remoteComputers.tab"), icon: Monitor, count: computerCount, data: { "data-remote-tab": "computers" } },
      { value: "sessions" as const, label: t("remoteSessionsAdmin.sessionsTitle"), icon: Activity, count: rows.length, data: { "data-remote-tab": "sessions" } },
    ]} />
  );
  const searchBox = <PageSearch value={search} onChange={setSearch} placeholder={t("remoteSessionsAdmin.search")} label={t("remoteSessionsAdmin.search")} />;
  const fields = sessionsOnTab ? (<>
    {select(t("remoteSessions.filter.computer"), host, setHost, [["", t("remoteSessions.filter.allComputers")], ...hostChoices.map((name) => [name, profile ? readableOr(name, t("myDevices.computer")) : name] as const)], "data-remote-filter-computer")}
    {select(t("remoteSessions.filter.bot"), bot, setBot, [["", t("remoteSessions.filter.allBots")], ...botChoices], "data-remote-filter-bot")}
    {select(t("remoteSessions.filter.period"), period, (next) => setPeriod(next as Period), [["any", t("remoteSessions.filter.anyTime")], ["today", t("remoteSessions.filter.today")], ["week", t("remoteSessions.filter.week")], ["month", t("remoteSessions.filter.month")]], "data-remote-filter-period")}
  </>) : select(t("remoteComputers.filter.type"), type, (next) => setType(next as NonNullable<ComputerFilters["type"]>), [["all", t("remoteComputers.type.all")], ["computer", t("remoteComputers.type.computer")], ["phone", t("remoteComputers.type.phone")]], "data-remote-filter-type");
  const profileToolbar = <>
    {tabs}
    <div className="ml-auto flex min-w-0 flex-[1_1_11rem] items-center justify-end gap-2 [&>[data-page-menu]]:ml-0">
      {searchBox}
      <PageMenu name="remote-sessions" menuRef={filtersRef} label={t("routineCalendar.filters")} badge={sessionsOnTab ? sessionFilters : computerFilters}>
        {sessionsOnTab
          ? <PageMenuSwitch icon={Activity} checked={activeOnly} onChange={setActiveOnly}>{t("remoteSessionsAdmin.filter.active")}</PageMenuSwitch>
          : <>
            <PageMenuSwitch icon={Activity} checked={onlineOnly} onChange={setOnlineOnly}>{t("remoteComputers.filter.online")}</PageMenuSwitch>
            <PageMenuSwitch icon={Monitor} checked={unattendedOnly} onChange={setUnattendedOnly}>{t("remoteSessionsAdmin.filter.unattended")}</PageMenuSwitch>
          </>}
        {fields}
        {narrowed && <PageMenuItem icon={Search} onClick={clearFilters}>{t("remoteSessionsAdmin.clearFilters")}</PageMenuItem>}
        <PageMenuSeparator />
        <PageMenuItem icon={RefreshCw} data-remote-admin-refresh="" onClick={() => {
          filtersRef.current?.removeAttribute("open");
          filtersRef.current?.querySelector("summary")?.focus();
          refresh();
        }}>{t("remoteSessionsAdmin.refresh")}</PageMenuItem>
      </PageMenu>
    </div>
  </>;
  const header = profile ? (
    <PageHeader name="my-computers" icon={Monitor} title={t("myProfile.computers.title")} actions={addMenu}
      subtitle={sessionsOnTab ? t("remoteSessionsAdmin.subtitle") : `${t("myProfile.computers.online", { count: onlineCount })} · ${sessionCountLabel(rows.length)}`}
      primary={profileToolbar} />
  ) : (
      <PageHeader
        name="remote-sessions"
        icon={Monitor}
        title={t("remoteSessionsAdmin.title")}
        count={countLabel(rows.length, computerCount)}
        subtitle={t("remoteSessionsAdmin.subtitle")}
        {...dragProps}
        topbar
        style={dragProps.style}
        primaryStyle={noDragStyle}
        actionsStyle={{ ...noDragStyle, ...controlsShiftStyle }}
        primary={<>
          {tabs}{searchBox}
          {sessionsOnTab ? (
            <PageToggle pressed={activeOnly} onClick={() => setActiveOnly((v) => !v)} data-remote-admin-filter={activeOnly ? "on" : "off"}>{t("remoteSessionsAdmin.filter.active")}</PageToggle>
          ) : (<>
            <PageToggle pressed={onlineOnly} onClick={() => setOnlineOnly((v) => !v)} data-remote-admin-filter-online={onlineOnly ? "on" : "off"}>{t("remoteComputers.filter.online")}</PageToggle>
            <PageToggle pressed={unattendedOnly} onClick={() => setUnattendedOnly((v) => !v)} data-remote-admin-filter-unattended={unattendedOnly ? "on" : "off"}>{t("remoteSessionsAdmin.filter.unattended")}</PageToggle>
          </>)}
          <PageFilters name="remote-sessions" menuRef={filtersRef} activeCount={sessionsOnTab ? sessionFilters - Number(activeOnly) : Number(type !== "all")}>
            {fields}
            {narrowed && <button type="button" className={PAGE_FILTER_RESET} onClick={clearFilters}>{t("remoteSessionsAdmin.clearFilters")}</button>}
          </PageFilters>
        </>}
        actions={<>
          <button type="button" data-remote-admin-refresh="" aria-label={t("remoteSessionsAdmin.refresh")} title={t("remoteSessionsAdmin.refresh")} onClick={refresh} className={PAGE_HEADER_BUTTON}>
            <RefreshCw size={15} aria-hidden="true" className={cn(loading && "animate-spin")} />
          </button>
          {addButton}
        </>}
      />
  );
  const content = (
    <>
      {!sessionsOnTab && (
        <UnattendedHostsSection state={hosts} devices={devices} osByHost={osByHost} onAdd={addComputer} onOpened={(opened) => { setAwaiting(opened); reload(); }}
          filters={{ query: search, onlineOnly, unattendedOnly, type }} onClearFilters={clearFilters} profileAdd={profile ? emptyAdd : undefined}
          order={bridge ? { saved: savedOrder, cloudLine, onChange: (next) => { setPendingOrder({ signature: orderSignature, order: next }); void saveComputerOrder(next).catch(() => setPendingOrder(null)); } } : undefined} />
      )}
      {sessionsOnTab && (
        <section data-remote-admin-sessions="" aria-label={t("remoteSessionsAdmin.sessionsTitle")}>
          {visible.length === 0 ? (
            <div data-remote-admin-empty="" data-loading={loading ? "" : undefined}>
              {profile ? (
                <PageEmpty title={loading ? t("remoteSessionsAdmin.logs.loading") : narrowed ? t("remoteSessionsAdmin.emptyFilteredTitle") : t("remoteSessionsAdmin.emptyTitle")}
                  action={narrowed ? <button type="button" onClick={clearFilters} className={PAGE_PRIMARY_SMALL_BUTTON}>{t("remoteSessionsAdmin.clearFilters")}</button> : loading ? undefined : emptyAdd}>
                  {!loading && (narrowed ? t("remoteSessionsAdmin.emptyFiltered") : t("remoteSessionsAdmin.empty"))}
                </PageEmpty>
              ) : (
                <PageEmpty icon={narrowed ? Search : Monitor} action={narrowed
                  ? <button type="button" onClick={clearFilters} className={PAGE_ACTION_BUTTON}>{t("remoteSessionsAdmin.clearFilters")}</button>
                  : addButton}>
                  <p className="font-medium text-ink">{loading ? t("remoteSessionsAdmin.logs.loading") : narrowed ? t("remoteSessionsAdmin.emptyFilteredTitle") : t("remoteSessionsAdmin.emptyTitle")}</p>
                  {!loading && <p className="mt-1">{narrowed ? t("remoteSessionsAdmin.emptyFiltered") : t("remoteSessionsAdmin.empty")}</p>}
                </PageEmpty>
              )}
            </div>
          ) : (
            <div role={profile ? "list" : "table"} aria-label={t("remoteSessionsAdmin.sessionsTitle")} className={profile ? PROFILE_CARD_ROWS : undefined}>
              {!profile && <RemoteSessionsHead />}
              {visible.map((row) => (
                <RemoteSessionRowView key={row.id} row={row} admin={admin} now={now}
                  profile={Boolean(profile)} logsOpen={logsFor?.id === row.id}
                  onControl={() => setControlling(row)} onLogs={() => setLogsFor(logsFor?.id === row.id ? null : row)} onEnd={() => setConfirmEnd(row)} onRevoke={setConfirmRevoke} />
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
  const layers = (
    <>
      {adding && <AddComputerDialog initialOs={adding === true ? undefined : adding} available={hosts.available} hosts={hosts.hosts} onIssued={hosts.reload} onClose={() => { setAdding(null); hosts.reload(); }} />}
      {!profile && logsFor && <LogsModal row={logsFor} onClose={() => setLogsFor(null)} />}
      {controlling && <RemoteTakeover botId={controlling.botId} view={viewFromRow(controlling)} state="running" onClose={() => setControlling(null)} />}
      {confirmEnd && (
        <ConfirmDialog
          open
          tone="danger"
          title={t("remoteSessions.end.title", { host: profile ? profileSessionLabels(confirmEnd).host : confirmEnd.host })}
          body={t("remoteSessions.end.body")}
          confirmLabel={t("remoteSessions.end")}
          onCancel={() => setConfirmEnd(null)}
          onConfirm={() => void end(confirmEnd)}
        />
      )}
      {confirmRevoke && (
        <ConfirmDialog
          open
          tone="danger"
          title={t("remoteSessionsAdmin.revoke.title", { host: profile ? profileSessionLabels(confirmRevoke).host : confirmRevoke.host })}
          body={t("remoteSessionsAdmin.revoke.body")}
          confirmLabel={t("remoteSessionsAdmin.unattended.revoke")}
          onCancel={() => setConfirmRevoke(null)}
          onConfirm={() => void revoke(confirmRevoke)}
        />
      )}
    </>
  );
  if (profile) {
    return (
      <div ref={profileBody} data-remote-sessions-admin="" data-remote-tab-active={tab}>
        <ProfileBackStep step={() => {
          if (controlling) { setControlling(null); return true; }
          const logsButton = profileBody.current?.querySelector<HTMLButtonElement>('[data-remote-admin-logs-open][aria-expanded="true"]');
          if (!logsButton) return false;
          setLogsFor(null);
          logsButton.focus();
          return true;
        }} />
        {header}
        {content}
        {layers}
      </div>
    );
  }
  return (
    <main data-remote-sessions-admin="" data-frame-main="" data-remote-tab-active={tab} className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink">
      <PageTopStrip />
      {header}
      <div className="content-card-body flex min-h-0 flex-1">
        <div className={PAGE_SCROLL}>
          <div className={cn(PAGE_FULL, "@container/remote")}>{content}</div>
        </div>
      </div>
      {layers}
    </main>
  );
}
