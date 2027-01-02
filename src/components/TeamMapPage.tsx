import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Loader2, Puzzle, Monitor, MonitorSmartphone, Network, Plus, Save, Trash2, Users, X } from "lucide-react";

import { api, type Bot } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import {
  EMPTY_TEAM_MAP_SNAPSHOT,
  buildTeamMapPairs,
  buildTeamMapSections,
  teamMapBotCount,
  type TeamMapSnapshot,
} from "@/lib/team-map";
import { canManageTeamMap, teamMapMutationError } from "@/lib/team-map-access";
import { cn } from "@/lib/cn";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import { placeOffered } from "@/lib/place";
import { isOwnerOrAdmin, readSessionState } from "@/lib/session";
import { TeamMapOrgChart } from "./team-map/TeamMapOrgChart";
import { TeamDialog } from "./TeamDialog";
import { PluginTeamImportDialog } from "./PluginTeamImportDialog";
import { TeamMemoryDialog } from "./TeamMemoryDialog";
import { discardConfirmRequest, useConfirm } from "@/components/ConfirmProvider";
import { ConfirmDialog } from "./ConfirmDialog";
import { DetailPanel } from "./DetailPanel";
import { PILL, PRIMARY_PILL } from "./SettingsPrimitives";
import { t, activeLocale } from "@/lib/i18n";
import { AddComputerDialog } from "./remote-session/AddComputerDialog";
import { fetchRemoteHosts, type RemoteHostCard } from "./remote-session/remote-hosts-client";
import { moveMenuFocus } from "@/lib/menu-keys";
import { PAGE_HEADER_BUTTON, PAGE_MENU_IN_PAGE, PageHeader, useDismissMenus, usePageActionButton, useProfileLook } from "./content-page";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE, MenuGlyph } from "./menu-look";
import { MarkdownEditor } from "./markdown/MarkdownEditor";
import { unattendedHostLabel } from "./remote-session/UnattendedHostsSection";
import { useMacInsetChrome } from "./DesktopCapabilities";
import { readableError } from "@/lib/plain-error";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { EMPTY_PERSONAL_SECTIONS, personalSectionNames, usePersonalSections, withPersonalSections } from "@/lib/personal-sections";
import { orderSectionTree, useSectionParents } from "@/lib/section-tree";
import { UiMovable, useUiCustomize, useUiZoneProps } from "./ui-customize";
import { useUiLayout } from "@/lib/ui-layout/preference";
import type { LocaleKey } from "@/locales";
import { zoneComponent } from "@/lib/ui-layout/registry";
import { useTeamCleanup } from "./team-map/useTeamCleanup";
import { emptyTeams, deleteTeam, moveBotToTeam, type TeamWriteContext } from "@/lib/team-writes";
import { viewerActorId } from "@/lib/viewer";

interface SectionContextResponse {
  section: string;
  label: string;
  text: string;
  updatedAt: number | null;
  maxBytes: number;
}

/** Exported for tests. */
export function SectionContextDialog({ section, label, onClose }: { section: string; label: string; onClose: () => void }) {
  const confirm = useConfirm();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const savingRef = useRef(false);
  const dirtyRef = useRef(false);
  const [text, setText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [maxBytes, setMaxBytes] = useState(24_000);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = text !== savedText;
  const bytes = useMemo(() => new TextEncoder().encode(text).byteLength, [text]);
  onCloseRef.current = onClose;
  savingRef.current = saving;
  dirtyRef.current = dirty;

  const requestClose = useCallback(() => {
    if (savingRef.current) return;
    if (!dirtyRef.current) {
      onCloseRef.current();
      return;
    }
    void confirm(discardConfirmRequest(t("team.instructionsDiscard"))).then((ok) => {
      if (ok) onCloseRef.current();
    });
  }, [confirm]);


  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void api(`/api/section-context?section=${encodeURIComponent(section)}`)
      .then((result: SectionContextResponse) => {
        if (cancelled) return;
        setText(result.text);
        setSavedText(result.text);
        setUpdatedAt(result.updatedAt);
        setMaxBytes(result.maxBytes);
      })
      .catch((cause) => {
        if (!cancelled) setError(readableError(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [section]);

  const save = async () => {
    if (bytes > maxBytes) return;
    setSaving(true);
    setError(null);
    try {
      const result: SectionContextResponse = await api(
        `/api/section-context?section=${encodeURIComponent(section)}`,
        { method: "PUT", body: JSON.stringify({ text }) },
      );
      setSavedText(result.text);
      setText(result.text);
      setUpdatedAt(result.updatedAt);
      setMaxBytes(result.maxBytes);
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setSaving(false);
    }
  };

  const title = t("team.instructionsTitle", { name: label });
  return (
    <DetailPanel
      label={title}
      title={
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex items-center gap-2">
            <BookOpen size={16} className="shrink-0 text-accent" aria-hidden="true" />
            <span className="min-w-0 truncate">{title}</span>
          </span>
          <span className="text-[12px] font-normal leading-relaxed text-ink-secondary">{t("team.instructionsHint")}</span>
        </span>
      }
      onClose={requestClose}
      closeLabel={t("team.instructionsClose")}
      data-section-context-panel=""
      footer={
        <>
          <button type="button" onClick={requestClose} disabled={saving} className={PILL}>{t("common.cancel")}</button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={loading || saving || !dirty || bytes > maxBytes}
            className={cn(PRIMARY_PILL, "gap-2")}
          >
            {saving ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
            {t("team.instructionsSave")}
          </button>
        </>
      }
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="outline-none"
        onKeyDown={(event) => {
          // DetailPanel closes on Escape; claim it first when unsaved so we can ask.
          if (event.key !== "Escape" || event.defaultPrevented || savingRef.current) return;
          event.preventDefault();
          event.stopPropagation();
          requestClose();
        }}
      >
        {loading ? (
          <div className="flex min-h-[260px] items-center justify-center text-ink-secondary">
            <Loader2 size={20} className="animate-spin" aria-label={t("team.instructionsLoading")} />
          </div>
        ) : (
          <MarkdownEditor
            value={text}
            onChange={setText}
            autoFocus
            minHeight={280}
            dataField="team-instructions"
            placeholder={"Goals\n- Ship the Windows onboarding refresh\n\nDecisions\n- Keep customer data local\n\nPreferences\n- Use concise weekly updates"}
            ariaLabel={title}
            invalid={bytes > maxBytes}
            footer={
              <span>
                {t("teamMap.memoryFooter")}
                {updatedAt ? ` ${t("teamMap.lastSaved", { when: new Date(updatedAt).toLocaleString(activeLocale()) })}` : ""}{" "}
                <span className={cn("tabular-nums", bytes > maxBytes && "text-danger")}>
                  {bytes.toLocaleString()} / {maxBytes.toLocaleString()} bytes
                </span>
              </span>
            }
          />
        )}
        {error && <div className="mt-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>}
      </div>
    </DetailPanel>
  );
}

function TeamMapAdd({ canEditTeams, ownComputers, localVm, onCreate, onImport, onComputer, onLocalVm, onRemoveEmpty, onOpen }: {
  onOpen: () => void;
  onRemoveEmpty?: () => void;
  canEditTeams: boolean;
  ownComputers: boolean;
  localVm: boolean;
  onCreate: () => void;
  onImport: () => void;
  onComputer: () => void;
  onLocalVm: () => void;
}) {
  const profile = useProfileLook();
  const action = usePageActionButton();
  const zone = useUiZoneProps("teamMenu");
  const customize = useUiCustomize();
  const layout = useUiLayout();
  const { order } = (customize.active ? customize.draft : layout).zones.teamMenu;
  const actions = new Map([
    ["create", canEditTeams && { Icon: Users, run: onCreate }],
    ["import", canEditTeams && { Icon: Puzzle, run: onImport }],
    ["computer", ownComputers && { Icon: MonitorSmartphone, run: onComputer }],
    ["vm", localVm && { Icon: Monitor, run: onLocalVm }],
    ["removeEmpty", canEditTeams && onRemoveEmpty && { Icon: Trash2, run: onRemoveEmpty }],
  ]);
  const visible = order.filter(id => actions.get(id));
  const menu = useRef<HTMLDetailsElement>(null);
  useDismissMenus(profile ? [menu] : []);
  if (!visible.length) return null;
  const close = () => {
    menu.current?.querySelector("summary")?.focus();
    menu.current?.removeAttribute("open");
  };
  return (
    <details ref={menu} data-team-map-add="" onToggle={event => { if (event.currentTarget.open) onOpen(); }} className="relative" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.removeAttribute("open"); }}
      onKeyDown={(event) => {
        if (!event.currentTarget.open || event.defaultPrevented) return;
        const list = event.currentTarget.querySelector<HTMLElement>('[role="menu"]');
        if (event.key === "Escape") close();
        else if (!list || !moveMenuFocus(list, event.key, document.activeElement)) return;
        event.preventDefault();
        event.stopPropagation();
      }}>
      <summary aria-label={t("teamMap.addAria")} className={action}><Plus size={15} /> {t("common.add")}</summary>
      <div {...zone} role="menu" aria-label={t("teamMap.addAria")} className={profile ? PAGE_MENU_IN_PAGE : cn(MENU_SURFACE, MENU_FIT_ROW, "absolute right-0 top-full z-40 mt-1.5")}>
        {visible.map(id => {
          const action = actions.get(id);
          if (!action) return null;
          const label = t(zoneComponent("teamMenu", id)!.labelKey as LocaleKey);
          return (
            <UiMovable key={id} zoneId="teamMenu" id={id} list={visible} className="w-full min-w-0" inertContent label={label}>
              <button type="button" role="menuitem" className={cn(MENU_ROW, customize.active && "h-auto min-h-8 min-w-0 flex-1 py-1")} onClick={() => { close(); action.run(); }}
                data-team-map-import-plugin={id === "import" ? "" : undefined}
                data-team-map-unattended={id === "computer" ? "" : undefined}>
                <MenuGlyph><action.Icon size={16} /></MenuGlyph>{label}
              </button>
            </UiMovable>
          );
        })}
      </div>
    </details>
  );
}

export function TeamMapPage() {
  const state = useStoreFields("config", "bots", "groups", "sections");
  const dispatch = useStoreDispatch();
  const profile = useProfileLook();
  const { dragProps, controlsShiftStyle } = useCaptionChrome();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  // Pulsatrix Light's navy top band mirrors the sidebar's own macOS-inset
  // strip, so the two stay vertically aligned; every other skin ignores it.
  const { macInset, browser } = useMacInsetChrome();
  const [snapshot, setSnapshot] = useState<TeamMapSnapshot>(EMPTY_TEAM_MAP_SNAPSHOT);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [contextEditor, setContextEditor] = useState<{ section: string; label: string } | null>(null);
  const [memoryEditor, setMemoryEditor] = useState<{ section: string; label: string } | null>(null);
  const [teamEditor, setTeamEditor] = useState<{ section?: string; rename?: boolean } | null>(null);
  const [pluginImport, setPluginImport] = useState(false);
  const [deletingTeam, setDeletingTeam] = useState<string | null>(null);
  // "Add computer": the same modal as Remote sessions (OS, install mode, code).
  const [addingComputer, setAddingComputer] = useState(false);
  const [hostAnswer, setHostAnswer] = useState<{ available: boolean; hosts: RemoteHostCard[] }>({ available: true, hosts: [] });
  const [pendingMove, setPendingMove] = useState<{ bot: Bot; destination: string; resolve: (moved: boolean) => void } | null>(null);
  // null until the session answers: never flash Create team at a member on solo.
  const [manageTeams, setManageTeams] = useState<boolean | null>(null);
  const [adminTeams, setAdminTeams] = useState(false);
  // Computers panel: the person's own enrolled hosts and teams, no admin.
  const [ownComputers, setOwnComputers] = useState(false);
  const pendingMoveRef = useRef(pendingMove);
  pendingMoveRef.current = pendingMove;
  useEffect(() => () => pendingMoveRef.current?.resolve(false), []);
  // #2045: on an organization server the teams are the person's own sidebar
  // sections. They create, fill, nest and delete them without any admin
  // right. The Computers panel is theirs too (their own Unattended Remote
  // Control hosts, /api/remote-hosts, scoped to the person); only the
  // server-wide cloud team computers and the Local VM stay with the admins.
  const orgMode = usePerspicaxOrg() !== null;
  useEffect(() => {
    if (remoteClient) {
      setManageTeams(false);
      setAdminTeams(false);
      setOwnComputers(false);
      return;
    }
    let alive = true;
    void readSessionState()
      .then((session) => {
        if (!alive) return;
        setManageTeams(canManageTeamMap(session, false, orgMode));
        setAdminTeams(isOwnerOrAdmin(session));
        setOwnComputers(session.kind === "session" || (session.kind === "loopback" && session.trust !== "service"));
      })
      .catch(() => {
        if (!alive) return;
        setManageTeams(false);
        setAdminTeams(false);
        setOwnComputers(false);
      });
    return () => { alive = false; };
  }, [remoteClient, orgMode]);
  const loadHosts = useCallback(() => {
    void fetchRemoteHosts().then((answer) => setHostAnswer({ available: answer.available, hosts: answer.hosts })).catch(() => {});
  }, []);
  useEffect(() => { if (ownComputers) loadHosts(); }, [ownComputers, loadHosts]);
  const personalStored = usePersonalSections();
  const personal = orgMode ? personalStored ?? EMPTY_PERSONAL_SECTIONS : null;
  const sectionParents = useSectionParents();
  const viewerId = viewerActorId(state.config);
  const canEditTeams = manageTeams === true;
  const laidOut = useMemo(() => personal ? withPersonalSections(state.bots, state.groups, personal) : { bots: state.bots, groups: state.groups }, [personal, state.bots, state.groups]);
  const bots = useMemo(() => laidOut.bots.filter((bot) => !bot.hidden), [laidOut.bots]);
  const sections = useMemo(() => {
    const names = personal
      ? personalSectionNames(personal)
      // #2045: an organization room (it carries ownerId) never adds a team
      // name; the server's list is already the viewer's own teams.
      : [...new Set([...(state.sections ?? []), ...state.groups.flatMap((group) => group.section && group.ownerId === undefined ? [group.section] : [])])];
    const rows = orderSectionTree(names, sectionParents);
    const place = new Map(rows.map((row, index) => [row.name, { index, row }]));
    // Nest and sort by the displayed team name. A collision split may use a
    // sectionId as `key` (#2083); the parent tree still names teams by label.
    const order = (section: { key: string; name: string }) => {
      if (!section.key) return -1;
      return place.get(section.name)?.index ?? place.get(section.key)?.index ?? rows.length;
    };
    return buildTeamMapSections(bots, names, { viewerId: orgMode ? viewerId : undefined })
      .map((section) => {
        const row = place.get(section.name)?.row ?? place.get(section.key)?.row;
        return row && row.depth > 0 ? { ...section, depth: row.depth, parent: row.parent } : section;
      })
      .sort((a, b) => order(a) - order(b));
  }, [bots, personal, sectionParents, state.sections, state.groups, viewerId, orgMode]);
  useEffect(() => {
    if (contextEditor && !sections.some(team => team.key === contextEditor.section)) setContextEditor(null);
  }, [contextEditor, sections]);
  const cleanup = useTeamCleanup(canEditTeams, state.sections);
  const names = personal ? personal.sections.map(row => row.name) : state.sections ?? [];
  const shared = cleanup.occupancy ? Object.keys(cleanup.occupancy) : state.sections ?? [];
  const candidates = personal ? personal.sections.filter(row => !row.items.length).map(row => row.name) : names;
  const empty = cleanup.occupancy ? emptyTeams(
    candidates.filter(name => !state.sections?.includes(name) || shared.includes(name)),
    cleanup.occupancy, laidOut.bots, laidOut.groups, hostAnswer.hosts,
  ) : [];
  const writeContext: TeamWriteContext = { orgMode, dispatch, viewerId, bots: state.bots, serverSections: state.sections ?? [] };
  const pairs = useMemo(() => buildTeamMapPairs(bots, snapshot), [bots, snapshot]);
  // The lead on top of the chart is the viewer's own Primary Bot.
  const leadId = useMemo(() => sections.flatMap((section) => section.chiefs)[0]?.id ?? null, [sections]);

  const refresh = useCallback(async () => {
    try {
      setSnapshot(await api("/api/team-map"));
      setRefreshError(null);
    } catch (requestError) {
      setRefreshError(teamMapMutationError(requestError));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const moveBot = async (bot: Bot, destination: string) => {
    setError(null);
    try {
      const refused = await moveBotToTeam(writeContext, bot.id, destination);
      if (refused) throw new Error(refused);
    } catch (cause) {
      setError(teamMapMutationError(cause));
      throw cause;
    }
  };

  const requestMove = (bot: Bot, destination: string) => new Promise<boolean>((resolve) => {
    pendingMoveRef.current?.resolve(false);
    setPendingMove({ bot, destination, resolve });
  });
  const cancelMove = useCallback(() => {
    pendingMoveRef.current?.resolve(false);
    setPendingMove(null);
  }, []);

  const localVm = adminTeams && placeOffered("vm", state.config);
  const Root = profile ? "div" : "main";
  const teamCount = sections.filter((team) => team.key).length;
  const handoffs = pairs.reduce((total, pair) => total + pair.count, 0);
  const summary = [
    teamMapBotCount(bots.length),
    t(teamCount === 1 ? "teamMap.org.oneTeam" : "settings.card.teams", { count: teamCount }),
    t(handoffs === 1 ? "teamMap.org.oneHandoff" : "teamMap.org.handoffCount", { count: handoffs }),
  ].join(" · ");
  const moveDestination = sections.find((team) => team.key === pendingMove?.destination)?.name;
  return (
    <Root {...(!profile && { "data-frame-main": "" })} className={profile ? "flex min-w-0 flex-col gap-3" : "flex min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink"}>
      {!profile && (macInset || browser) && <div className="content-topbar-strip" />}
      <PageHeader
        name="team-map"
        className="has-[[data-team-map-add][open]]:z-50"
        icon={Network}
        title={t("sidebar.nav.teamMap")}
        count={teamMapBotCount(bots.length)}
        subtitle={profile ? summary : t("canvas.description")}
        {...(profile ? {} : dragProps)}
        topbar={!profile}
        actionsStyle={profile ? undefined : controlsShiftStyle}
        actions={!remoteClient && <>
          {!profile && ownComputers && <button onClick={() => setAddingComputer(true)} aria-label={t("settings.group.computers")} aria-haspopup="dialog" data-team-map-computers="" className={PAGE_HEADER_BUTTON}><Monitor size={16} /></button>}
          {(canEditTeams || ownComputers || (profile && localVm)) && <TeamMapAdd
            canEditTeams={canEditTeams} ownComputers={ownComputers} localVm={localVm}
            onOpen={cleanup.refresh}
            onRemoveEmpty={empty.length ? () => {
              setError(null);
              void cleanup.remove({ ...writeContext, serverSections: shared }, empty, names.length).catch(cause => setError(teamMapMutationError(cause)));
            } : undefined}
            onCreate={() => setTeamEditor({})}
            onImport={() => { setTeamEditor(null); setPluginImport(true); }}
            onComputer={() => setAddingComputer(true)}
            onLocalVm={() => dispatch({ type: "toggleAppSettings", section: "computer", open: true })}
          />}
        </>}
      />
      <div className={profile ? "flex min-w-0 flex-col gap-3" : "content-card-body flex min-h-0 flex-1 flex-col"}>
      {manageTeams === false && !orgMode && !remoteClient && <p data-team-map-admin-only className="shrink-0 border-b border-hairline/40 bg-panel px-6 py-2 text-[12px] text-ink-secondary">{t("team.adminOnly")}</p>}
      {(error || refreshError || cleanup.result) && <div role={error || refreshError ? "alert" : "status"}
        className={cn("flex shrink-0 items-center justify-between gap-3 border-b px-6 py-2 text-[12px]",
          error || refreshError ? "border-danger/20 bg-danger/10 text-danger" : "border-hairline bg-panel text-ink")}>
        {error || refreshError || cleanup.result}
        <button aria-label={t("common.close")} className="rounded p-1 hover:bg-menu-hover" onClick={() => { setError(null); setRefreshError(null); cleanup.dismiss(); }}><X size={14} /></button>
      </div>}
      <div data-team-map="" className={profile ? "relative flex min-w-0 flex-col" : "relative flex min-h-0 flex-1"}>
      <TeamMapOrgChart editingSection={teamEditor?.section} sections={sections} pairs={pairs} leadId={leadId} canManage={canEditTeams} onMove={requestMove}
        onComputer={(bot) => dispatch({ type: "toggleSettings", botId: bot.id, section: "access", open: true })}
        teamComputers={Object.fromEntries(hostAnswer.hosts.filter((host) => host.state === "enrolled" && host.section !== null).map((host) => [host.section!, { name: unattendedHostLabel(host), state: host.online ? t("myDevices.onlineNow") : undefined }]))}
        onTeamComputer={() => dispatch({ type: "showRemoteSessions" })}
        onInstructions={(section, label) => setContextEditor({ section, label })}
        onMemory={(section, label) => setMemoryEditor({ section, label })}
        onEditTeam={(section, rename) => setTeamEditor({ section, rename })}
        onDeleteTeam={setDeletingTeam} />
      {ownComputers && addingComputer && <AddComputerDialog available={hostAnswer.available} hosts={hostAnswer.hosts as never} onIssued={loadHosts} onClose={() => { setAddingComputer(false); loadHosts(); }} />}
      </div>
      </div>
      {contextEditor && (
        <SectionContextDialog
          section={contextEditor.section}
          label={contextEditor.label}
          onClose={() => setContextEditor(null)}
        />
      )}
      {teamEditor && <TeamDialog {...teamEditor} onClose={() => setTeamEditor(null)} />}
      {pluginImport && !teamEditor && <PluginTeamImportDialog onClose={() => setPluginImport(false)} />}
      {memoryEditor && <TeamMemoryDialog key={memoryEditor.section} {...memoryEditor} onClose={() => setMemoryEditor(null)} />}
      <ConfirmDialog open={pendingMove !== null} tone="neutral" title={profile ? t("teamMap.org.moveTitle", { name: pendingMove?.bot.name ?? "", team: pendingMove?.destination ? moveDestination ?? pendingMove.destination : t("sidebar.section.general") }) : `Move ${pendingMove?.bot.name ?? "bot"} to ${pendingMove?.destination || t("sidebar.section.general")}?`}
        body={profile ? t("teamMap.org.moveBody") : "This changes the bot's home team and shared instructions, not just its position. Its conversations and model stay with it. To arrange visually, drag within the same team."}
        confirmLabel={profile ? t("teamMap.org.moveConfirm") : "Move bot"} onCancel={cancelMove} onConfirm={() => {
          const move = pendingMoveRef.current;
          if (!move) return;
          setPendingMove(null);
          void moveBot(move.bot, move.destination).then(() => move.resolve(true), () => move.resolve(false));
        }} />
      <ConfirmDialog open={deletingTeam !== null} title={t("team.deleteTitle", { name: deletingTeam ?? "" })}
        body={t("team.deleteKeepBotsDescription")}
        confirmLabel={t("team.delete")} onCancel={() => setDeletingTeam(null)} onConfirm={() => {
          const name = deletingTeam;
          setDeletingTeam(null);
          if (!name) return;
          void deleteTeam(writeContext, name).catch((cause) => setError(teamMapMutationError(cause)));
        }} />
    </Root>
  );
}
