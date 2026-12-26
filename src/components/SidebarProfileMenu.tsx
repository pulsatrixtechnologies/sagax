import { SettingsDot, SettingsNews } from "./settings/SettingsNews";
// The profile row at the very bottom of the sidebar, and the menu it opens.
//
// The row is an avatar and a full name. Under the name, the viewer's own
// title and points, each only while "Show my title" / "Show my points" is on;
// with both off the name sits centred beside the avatar. While the sidebar
// shortcuts (Connected apps, Browse Bots) sit above the row, the line is gone
// for lack of room (`memberLine` false); Settings > Achievements and the
// person panel still show both. The routines badge (icon and count of active
// routines) sits at the right edge of the row and opens Automations. Other
// people's rows never show title or points: those live in a person's detail
// and on Settings > Achievements. The menu (D-20261207-013): Usage alone, a
// hairline, My profile (#6476: Routines, Memory, Team map, My computers and
// Achievements are its views) and My apps, a hairline, Settings and Help,
// then Archived bots when there are any, a hairline, and the foot (Switch
// account or organization, Sign out). Your phone and Help Center
// are not in this menu: the phone stays in Settings and on the collapsed rail,
// and docs stay on About. The Inbox is the foot's bell (SidebarInboxBell,
// M-20261210-019), no longer a row here. Connected apps and Browse Bots stay rows above this
// one while Sidebar shortcuts is on (SidebarPlaces). It opens on click. The
// collapsed rail keeps its own avatar button.
//
// The update entry is the one item that reports progress in place, so it
// keeps the menu open and re-labels itself as it works. Once an update has
// downloaded it is told once (#4093, the reference's menu): the account
// menu's first row, "Update available" and Install, which opens the
// "Update ready" dialog (UpdateBanner, openUpdatePrompt); the avatar wears
// the reference's update dot so the closed menu still points at it, and
// Help > Check for updates steps aside while it waits. The foot's own
// button (SidebarUpdatePill) only shows a download in progress. The Automations
// // item in the menu carries no dot (2026-10-18): a failed run not seen
// yet shows on the Automations page (the problem runs pill in its header,
// a dot on the run in Logs) and in the routines count's label.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  BookOpen,
  Building2,
  Check,
  Gauge,
  Info,
  Keyboard,
  Laptop,
  Loader2,
  LogOut,
  PanelLeft,
  Plus,
  RefreshCw,
  ScrollText,
  Settings as SettingsIcon,
  ShieldCheck,
  Trophy,
  ChevronDown,
} from "lucide-react";
import { useUiCustomize } from "@/components/ui-customize";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { ACCOUNT_PLACES, layOutPlaces, openPlace, PLACES, type PlaceId } from "@/lib/places";
import { PLACE_CONTEXT, placeMenuItem, usePlaceHandlers } from "./PlacesList";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { useOrgApprovalsCount } from "@/lib/org-approvals";
import { useInboxCount } from "@/lib/approvals-inbox";
import { waitingOnPersonCount } from "@/lib/bot-unread";

import { InitialsAvatar } from "./Avatar";
import { SidebarPopoverMenu, type SidebarMenuItem, type SidebarSubmenuEntry } from "./SidebarPopoverMenu";
import { ownProfileShown } from "@/state/store/reduce-profile";
import { useServerMode } from "./ServerModeSettings";
import { api } from "@/state/store";
import { accountChoices, businessAccount, switchAccount, switchTargets as listSwitchTargets, usageSummary, type AccountChoice, type SwitchTarget } from "@/lib/account-menu";
import { toggleUsageFavorite, useUsageFavorite } from "@/lib/usage-favorite";
import { usePlanRows } from "./ChatUsageNotices";
import { usePlanUsageReader } from "./usePlanUsageReader";
import { UsageAccountsDetail } from "./UsageAccountsDetail";
import { connectedPlanRows, listedPlanRows, oneRowPerAccount, type PlanRow } from "@/lib/plan-usage";
import { useEngineLimits } from "@/lib/limit-resets";
import { accountDetails } from "@/lib/usage-pill";
import { useAccountIdentity } from "@/lib/use-account-identity";
import { costOf, formatCost, personalUsagePeriods, usageQuery, type PersonalUsageSummary } from "@/lib/usage-personal";
import { requestAbout } from "@/lib/about-ui";
import { requestReleaseNotes } from "@/lib/release-notes-ui";
import { serverModeBridge } from "@/lib/launch";
import { forgetAllQuestionDrafts } from "@/lib/question-drafts";
import { canViewUsage } from "@/lib/viewer";
import { ShortcutHint } from "./ShortcutHint";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { SidebarRoutinesBadge } from "./SidebarRoutinesBadge";
import { useUpdaterState, type UpdaterState } from "@/lib/updater";
import { openUpdatePrompt, requestUpdateCheck } from "@/lib/update-prompt";
import { brand } from "../lib/brand";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useAchievements } from "@/lib/achievements";
import { useAccountMenuAbove } from "@/lib/account-menu-above";
import { setSidebarDensity, SIDEBAR_DENSITIES, useSidebarDensity, type SidebarDensity } from "@/lib/sidebar-preferences";
import { sidebarDensityLabel } from "@/lib/sidebar-density-label";
import { watchSavedServers } from "@/lib/account-menu";
import { openInboxTray } from "@/lib/inbox-tray";
import { achievementTitleName } from "./achievements/MemberCard";
import { formatPoints } from "./achievements/AchievementsPage";
import "./achievements/achievements.css";

/** "Milind Soni" → "MS", "milind" → "M", "you@x.dev" → "Y", unset → "?" */
export function profileInitials(profile?: { name?: string; email?: string }): string {
  const name = profile?.name?.trim();
  if (name) {
    const words = name.split(/\s+/);
    return words
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("");
  }
  const email = profile?.email?.trim();
  return email ? email[0]!.toUpperCase() : "?";
}

/** The name shown on the row: the profile name, else the email, else "You". */
export function profileLabel(profile?: { name?: string; email?: string }): string {
  return profile?.name?.trim() || profile?.email?.trim() || t("sidebar.profile.you");
}

export type UpdatePhase =
  | UpdaterState["status"]
  /** a check came back with nothing — acknowledged for three seconds so the
   * click is never silent */
  | "up-to-date";

/** One state machine for the update entry, kept pure so the label/verb pairs
 * can be tested without a bridge. `upToDate` is the 3s acknowledgement after
 * a check that found nothing — otherwise a check is silent. */
export function updatePhase(state: UpdaterState | null, upToDate: boolean): UpdatePhase {
  const status = state?.status ?? "idle";
  if (status !== "idle") return status;
  return upToDate ? "up-to-date" : "idle";
}

export function updateLabel(phase: UpdatePhase, state: UpdaterState | null): string {
  switch (phase) {
    case "downloading":
      return state?.percent == null
        ? t("sidebar.update.startingDownload")
        : t("sidebar.update.downloading", { percent: Math.round(state.percent) });
    case "preparing":
      return t("sidebar.update.preparing");
    case "downloaded":
      // Named: on My Cloud's page it is this app that restarts, not the Cloud.
      // An unknown version leaves a double space behind, in every language.
      return (
        state?.installMode === "handoff"
          ? t("sidebar.update.readyInstall", { app: brand().name, version: state?.version ?? "" })
          : t("sidebar.update.ready", { app: brand().name, version: state?.version ?? "" })
      ).replace("  ", " ");
    case "installing":
      return (
        state?.message ||
        (state?.installMode === "handoff"
          ? t("sidebar.update.openingTerminal")
          : t("sidebar.update.installing"))
      );
    case "checking":
      return t("sidebar.update.checking");
    case "handed-off":
      return t("sidebar.update.handedOff");
    case "error":
      return state?.message?.trim() || t("sidebar.update.failed");
    case "up-to-date":
      return t("sidebar.update.upToDate");
    default:
      return t("sidebar.update.check");
  }
}

/** A phase that is mid-flight takes no further clicks. `pending` covers the
 * gap between the click and the bridge reporting the state it started: a
 * check and an install round-trip through main first, and without this the
 * row would sit there looking clickable. */
export function updateBusy(phase: UpdatePhase, pending = false): boolean {
  return pending || phase === "checking" || phase === "downloading" || phase === "preparing" || phase === "installing";
}

function UpdateIcon({ phase, pending, size = 18 }: { phase: UpdatePhase; pending: boolean; size?: number }) {
  if (updateBusy(phase, pending)) return <Loader2 size={size} className="animate-spin" />;
  if (phase === "up-to-date") return <Check size={size} />;
  if (phase === "downloaded") return <ArrowDownToLine size={size} />;
  return <RefreshCw size={size} />;
}

/** Whether the updater has something the profile row should say out loud.
 * An idle updater, and the three-second "up to date" tick that follows a
 * check the user asked for from inside the menu, both stay in the menu. */
export function updateNoteworthy(phase: UpdatePhase, pending = false): boolean {
  return pending || (phase !== "idle" && phase !== "up-to-date" && phase !== "checking");
}

interface UpdateEntry {
  item: SidebarMenuItem;
  phase: UpdatePhase;
  pending: boolean;
  label: string;
}

/** The updater bridge exists only in the packaged app; in dev the entry is
 * absent rather than dead. The desktop app answers only this computer's page
 * and the person's own Cloud page, so until it does there is no entry. */
export function useUpdateItem(): UpdateEntry | null {
  const state = useUpdaterState();
  const updater = window.ogb?.updater;
  const [pending, setPending] = useState(false);
  const [checkedAt, setCheckedAt] = useState(0);
  const status = state?.status ?? "idle";

  // a check and an install both round-trip through main before the status
  // changes — spin on the click itself, and let the new status clear it
  useEffect(() => setPending(false), [status]);

  // a check that found nothing lands back on idle — acknowledge it for 3s
  const upToDate = Boolean(checkedAt) && (!state || state.status === "idle") && Date.now() - checkedAt < 3000;
  useEffect(() => {
    if (!upToDate) return;
    const timer = setTimeout(() => setCheckedAt(0), 3000);
    return () => clearTimeout(timer);
  }, [upToDate]);

  if (!updater || !state) return null;

  const phase = updatePhase(state, upToDate);
  const label = updateLabel(phase, state);
  return {
    phase,
    pending,
    label,
    item: {
      key: "update",
      label,
      icon: <UpdateIcon phase={phase} pending={pending} />,
      // Open while an update checks, downloads or waits: the dialog shows
      // where it stands. Only a started install takes no click.
      disabled: phase === "installing",
      attention: phase === "downloaded" || phase === "error",
      attentionTone: phase === "error" ? "danger" : "accent",
      // Never installs (2026-10-19: on Windows "Check for updates" on a
      // downloaded update quit straight into a silent install). It opens
      // the update dialog, which follows the check and asks before any
      // restart: "Restart to install" or "Later".
      onSelect: () => {
        setCheckedAt(Date.now());
        requestUpdateCheck();
      },
    },
  };
}

/** The phases the foot's update progress (SidebarUpdatePill, beside
 * Connect apps) shows itself, so the avatar adds no dot for them. A
 * downloaded update is not one: the menu's first row offers it and the
 * avatar wears the dot. */
export function footPillCovers(phase: UpdatePhase): boolean {
  return phase === "downloading" || phase === "preparing" || phase === "installing";
}

/** The footer menu: the profile items with the account-level places
 * (Archived bots) added just above the foot's hairline (Switch account or
 * organization, Sign out). Without places it is the profile menu alone. */
export function footerMenuItems(places: SidebarMenuItem[], profileItems: SidebarMenuItem[]): SidebarMenuItem[] {
  if (places.length === 0) return profileItems;
  const at = profileItems.findIndex((item) => ["switch-account", "switch-organization", "sign-out"].includes(item.key));
  if (at < 0) return [...profileItems, ...places];
  return [...profileItems.slice(0, at), ...places, ...profileItems.slice(at)];
}

export interface ProfileMenuHandlers {
  onSettings: () => void;
  /** Published pages: the person's pages and the samples, a full page */
  onPages: () => void;
  onShortcuts: () => void;
  onReleaseNotes: () => void;
  onAbout: () => void;
  onViewUsage: () => void;
  onSwitch: (id: string) => void;
  /** Rename a server (Switch account ›): the row becomes an inline field */
  onRename: (account: { id: string; name: string; defaultName: string }) => void;
  onAddOrganization: () => void;
  onSignOut: () => void;
  onMobile: () => void;
}

/** The account menu (D-20261207-013; src/lib/account-menu.ts): Usage ›
 * alone, a hairline, My profile, Get Sagax on mobile, My apps, a hairline,
 * Settings, Sidebar view › (#7338), Help ›, a hairline, Switch organization › (a business session:
 * Switch account ›), Sign out. A group with no row leaves no hairline. My
 * profile (#6129, #6476) opens every page that was under Tools ›. */
export function profileMenuItems(input: {
  /** null: no plan reports a window, so Usage carries no percent */
  usagePercent: number | null;
  /** the starred plan's short name while its figure is the one shown
   * ("Grok 87%"); null or absent: the usual figure ("100% used") */
  usageName?: string | null;
  /** the account the percent is read from (its tooltip) */
  usageAccount?: string | null;
  /** the sum of every account as the pill names it ("wk 44%"); absent: the bare percent */
  usageFigure?: string | null;
  /** the plan rows that report a window: one row each in Usage › */
  usageRows: PlanRow[];
  /** the starred plan's id, and how a star is toggled; absent: no stars */
  usageFavorite?: { id: string | null; onToggle: (planId: string) => void };
  /** this month's cost of the person's own turns, formatted; null unknown */
  monthCost: string | null;
  mobile: boolean;
  shortcutsTrailing?: ReactNode;
  settingsTrailing?: ReactNode;
  /** Check for updates, where the desktop app answers */
  updateItem: SidebarMenuItem | null;
  /** Switch organization ›: empty where this app has no saved servers */
  switchTargets: SwitchTarget[];
  /** Business mode: Switch account ›. Null keeps Switch organization ›. */
  accounts?: AccountChoice[] | null;
  canAddOrganization: boolean;
  /** Sign out: an organization server only */
  signOut: boolean;
  /** Hide the account menu Usage row (sidebar zone customize, #5443). */
  hideAccountUsage?: boolean;
  /** Lot 6: which Switch account row is being renamed in place. */
  renaming?: { id: string; draft: string; defaultName: string } | null;
  onRenameDraft?: (draft: string) => void;
  onRenameSave?: () => void;
  onRenameCancel?: () => void;
  handlers: ProfileMenuHandlers;
  /** Published pages is the page on screen */
  pagesActive?: boolean;
  /** My profile's row; `active` while one of its views is on screen. */
  myProfile: { active: boolean; onOpen: () => void };
  /** The account menu's own rows (src/lib/places.ts) this layout keeps: a
   * place the layout's list shows leaves the menu. All of them by default. */
  accountPlaces?: readonly PlaceId[];
  /** Sidebar view ›: the densities of Settings > Appearance, two clicks from the list (#7338, D-20261214-014) */
  sidebarView?: { density: SidebarDensity; onChoose: (density: SidebarDensity) => void };
}): SidebarMenuItem[] {
  const usage: SidebarSubmenuEntry[] = [
    // M-20261125-084, #5406, D-20261208-033: the chat bar's own usage detail,
    // one row per account with its limits and favorite; read again when Usage › opens, then every minute while open
    ...(input.usageRows.some((row) => row.state !== "signed-out") ? [{
      key: "accounts",
      label: t("usageDetail.aria"),
      node: <AccountMenuUsage rows={input.usageRows} favorite={input.usageFavorite} />,
    }] : []),
    ...(input.monthCost !== null ? [{ key: "month-cost", label: t("sidebar.account.monthCost"), value: input.monthCost, info: true, foot: true }] : []),
  ];
  const help: SidebarSubmenuEntry[] = [
    { key: "shortcuts", label: t("sidebar.menu.shortcuts"), icon: <Keyboard size={16} />, trailing: input.shortcutsTrailing, onSelect: input.handlers.onShortcuts },
    { key: "release-notes", label: t("releaseNotes.menu"), icon: <ScrollText size={16} />, onSelect: input.handlers.onReleaseNotes },
    ...(input.updateItem ? [{
      key: "update",
      label: input.updateItem.label,
      icon: <RefreshCw size={16} />,
      disabled: input.updateItem.disabled,
      onSelect: input.updateItem.onSelect,
    }] : []),
    { key: "about", label: t("sidebar.menu.about"), icon: <Info size={16} />, onSelect: input.handlers.onAbout },
  ];
  const switching: SidebarSubmenuEntry[] = [
    ...input.switchTargets.map((target) => ({
      key: `switch:${target.id}`,
      label: target.name,
      title: target.host,
      icon: target.local ? <Laptop size={16} /> : <Building2 size={16} />,
      checked: target.active,
      onSelect: target.active ? undefined : () => input.handlers.onSwitch(target.id),
    })),
    ...(input.canAddOrganization ? [{
      key: "add-organization",
      label: t("sidebar.account.addOrganization"),
      icon: <Plus size={16} />,
      separatorBefore: input.switchTargets.length > 0,
      onSelect: input.handlers.onAddOrganization,
    }] : []),
  ];
  const accountEntries: SidebarSubmenuEntry[] = (input.accounts ?? []).map((account) => {
    const defaultName = account.defaultName ?? account.host ?? account.name;
    const editing = input.renaming?.id === account.id;
    return {
      key: `switch:${account.id}`,
      label: account.name,
      icon: account.local ? <Laptop size={16} /> : <Building2 size={16} />,
      checked: account.active,
      // the address stays visible, quiet, under a server's name
      subtitle: account.host && account.host !== account.name ? account.host : undefined,
      title: account.host || undefined,
      rename: account.renamable ? {
        label: t("sidebar.account.rename"),
        onRename: () => input.handlers.onRename({ id: account.id, name: account.name, defaultName }),
        edit: editing && input.renaming ? {
          value: input.renaming.draft,
          placeholder: input.renaming.defaultName,
          onChange: (value) => input.onRenameDraft?.(value),
          onSave: () => input.onRenameSave?.(),
          onCancel: () => input.onRenameCancel?.(),
        } : undefined,
      } : undefined,
      onSelect: account.active || !account.switchable ? undefined : () => input.handlers.onSwitch(account.id),
    };
  });
  const accountMenu = input.accounts != null;
  const lower: SidebarMenuItem[] = [
    ...(accountMenu
      ? (accountEntries.length > 0 ? [{
          key: "switch-account",
          label: t("sidebar.account.switchAccount"),
          icon: <ArrowLeftRight size={18} />,
          submenu: accountEntries,
          submenuWidth: 228,
          onSelect: () => {},
        }] : [])
      : (switching.length > 0 ? [{
          key: "switch-organization",
          label: t("sidebar.account.switchOrganization"),
          icon: <ArrowLeftRight size={18} />,
          submenu: switching,
          submenuWidth: 228,
          onSelect: () => {},
        }] : [])),
    ...(input.signOut ? [{
      key: "sign-out",
      label: t("settings.serverMode.signOut"),
      icon: <LogOut size={18} />,
      onSelect: input.handlers.onSignOut,
    }] : []),
  ];
  // D-20261207-013: Usage alone at the top, My profile and My apps, Settings
  // and Help, then the foot; a hairline opens each later group that has rows
  // (M-20261210-019: the Inbox is the foot's bell, not a row)
  const groups: SidebarMenuItem[][] = [
    input.hideAccountUsage ? [] : [{
      key: "usage",
      label: t("sidebar.account.usage"),
      icon: <Gauge size={18} />,
      // the label "Usage", the percent at the right, no account name (the owner
      // 2026-11-17); the account the figure belongs to is in the tooltip
      value: input.usagePercent === null ? undefined : input.usageFigure || t("usage.limits.figure", { percent: input.usagePercent }),
      tooltip: input.usagePercent === null
        ? undefined
        : input.usageAccount
          ? t("sidebar.account.usageTooltip", { account: input.usageAccount, percent: input.usagePercent })
          : t("sidebar.account.usageTooltipBare", { percent: input.usagePercent }),
      submenu: [
        ...usage,
        { key: "view-usage", label: t("sidebar.account.viewUsage"), foot: true, onSelect: input.handlers.onViewUsage },
      ],
      submenuInlineFoot: true,
      submenuWidth: input.usageRows.some((row) => row.state !== "signed-out") ? 400 : 228,
      onSelect: () => {},
    }],
    // My profile, where Tools › was (it keeps the tour's anchor that Routines
    // had there), Get Sagax on mobile, then My apps (activeView "pages"):
    // their name, icon and anchor come from the places registry
    (input.accountPlaces ?? ACCOUNT_PLACES).flatMap((id) => {
      if (id === "my-profile") return [placeMenuItem(PLACES[id], { active: input.myProfile.active, onSelect: input.myProfile.onOpen })];
      if (id === "mobile") return input.mobile ? [placeMenuItem(PLACES[id], { onSelect: input.handlers.onMobile })] : [];
      if (id === "pages") return [placeMenuItem(PLACES[id], { active: input.pagesActive === true, onSelect: input.handlers.onPages })];
      return [];
    }),
    [
      { key: "settings", label: t("sidebar.menu.settings"), icon: <SettingsIcon size={18} />, trailing: input.settingsTrailing, onSelect: input.handlers.onSettings },
      ...(input.sidebarView ? [{
        key: "sidebar-view",
        label: t("sidebar.account.sidebarView"),
        icon: <PanelLeft size={18} />,
        submenu: SIDEBAR_DENSITIES.map((density) => ({ key: density, label: sidebarDensityLabel(density), checked: density === input.sidebarView!.density, onSelect: () => input.sidebarView!.onChoose(density) })),
        submenuWidth: 190,
        onSelect: () => {},
      }] : []),
      { key: "help", label: t("sidebar.account.help"), icon: <BookOpen size={18} />, submenu: help, onSelect: () => {} },
    ],
    lower,
  ];
  return groups.filter((group) => group.length > 0)
    .flatMap((group, index) => group.map((item, at) => (index > 0 && at === 0 ? { ...item, separatorBefore: true } : item)));
}

/** Tells whether the menu it sits in is open, each time that changes. */
function WhenOpen({ open, onChange }: { open: boolean; onChange: (open: boolean) => void }) {
  useEffect(() => { onChange(open); }, [open, onChange]);
  return null;
}

/** #5342: the Usage figures are read again every minute while the menu is open. */
const USAGE_REFRESH_MS = 60_000;

interface AccountMenuData {
  percent: number | null;
  /** the starred plan's short name while it drives the percent */
  percentName: string | null;
  percentAccount: string | null;
  /** the sum as the pill names it ("wk 44%"), null for a starred plan */
  percentFigure: string | null;
  rows: PlanRow[];
  monthCost: string | null;
  targets: SwitchTarget[];
}

/** Usage ›'s accounts (#5406): the usage pill's own detail (UsageAccountsDetail),
 * every signed-in account. Drawn only while Usage › is open:
 * it reads the figures again when it opens, then every minute while it stays
 * open (D-20261125-014); `rows` (the menu's own read) show until then. */
export function AccountMenuUsage({ rows, favorite }: { rows: PlanRow[]; favorite?: { id: string | null; onToggle: (planId: string) => void } }) {
  const live = usePlanRows(true, rows, listedPlanRows);
  const limits = useEngineLimits();
  const identity = useAccountIdentity();
  return <UsageAccountsDetail accounts={accountDetails(live, limits, Date.now(), identity)} favorite={favorite} />;
}

/** Usage ›'s plan windows (GET /api/plan-usage) and this month's cost (GET
 * /api/me/usage, or /api/usage?mine=1 on an older server), the same reads
 * as Settings > Usage; and Switch organization ›'s saved servers.
 * #5342: the Usage figures (the plan windows and the month's cost) are read
 * again each time the menu opens (`open`), then every minute while it stays
 * open. The plain read, never the forced one: the server's own cache of the
 * providers' answers (45 seconds) is what answers it. */
function useAccountMenuData(enabled: boolean, refresh = 0, open = false): AccountMenuData {
  const readPlans = usePlanUsageReader();
  const config = useStoreSelector((current) => current.config);
  const favorite = useUsageFavorite();
  const org = usePerspicaxOrg();
  const plans = enabled && (org !== null || canViewUsage(config));
  const [rows, setRows] = useState<PlanRow[]>([]);
  // the usage table's own rows: the ones whose read failed too (listedPlanRows)
  const [listed, setListed] = useState<PlanRow[]>([]);
  const [monthCost, setMonthCost] = useState<string | null>(null);
  const [environments, setEnvironments] = useState<Parameters<typeof listSwitchTargets>[0]>(null);
  // one more at each opening and at each minute the menu stays open; 0: never opened
  const [figuresTick, setFiguresTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    setFiguresTick((tick) => tick + 1);
    const timer = window.setInterval(() => setFiguresTick((tick) => tick + 1), USAGE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [open]);
  useEffect(() => {
    if (!plans || figuresTick === 0) return;
    let alive = true;
    void readPlans().then((report) => { if (alive) { setRows(connectedPlanRows(report)); setListed(listedPlanRows(report)); } }, () => {});
    return () => { alive = false; };
  }, [plans, figuresTick, readPlans]);
  useEffect(() => {
    if (!enabled || figuresTick === 0) return;
    let alive = true;
    const month = personalUsagePeriods().month;
    void api<PersonalUsageSummary>(usageQuery(month, "day"))
      .catch(() => api<PersonalUsageSummary>(usageQuery(month, "day", true)))
      .then((summary) => { if (alive) setMonthCost(formatCost(costOf(summary))); }, () => {});
    return () => { alive = false; };
  }, [enabled, figuresTick]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    // #5353: asked again when this page comes on screen (account-menu.ts)
    const unwatch = watchSavedServers(window.ogb?.environments, (next) => { if (alive) setEnvironments(next); });
    return () => { alive = false; unwatch(); };
  }, [enabled, refresh]);
  // #5421 review M5: the Usage row says the pill's own sum, with the limit
  // report's verdict, read once the menu has opened
  const limits = useEngineLimits(plans);
  // one reading per account, as the table lists it (M-20261209-024)
  const identity = useAccountIdentity();
  const summary = usageSummary(oneRowPerAccount(rows, identity), favorite, limits);
  return {
    percent: summary.percent,
    percentName: summary.name,
    percentAccount: summary.account,
    percentFigure: summary.figure ?? null,
    rows: listed,
    monthCost,
    targets: listSwitchTargets(environments, t("sidebar.account.solo")),
  };
}

/** The footer avatar, always in its real colours; no presence dot (the
 * reference design's foot, 2026-10-16). Kept out of SidebarProfileMenu so
 * that function stays under the client function-size ratchet (#1383). */
function FootAvatar({ url, initials, size }: { url?: string | null; initials: string; size: number }) {
  return (
    <span className="relative flex shrink-0 rounded-full">
      {url ? (
        <img src={url} alt="" style={{ width: size, height: size }} className="rounded-full object-cover" />
      ) : (
        // the reference's monogram: 14px medium from 36px up, 12px below
        <InitialsAvatar initials={initials} size={size} fontSize={size >= 36 ? 14 : 12} />
      )}
    </span>
  );
}

export function SidebarProfileMenu({ avatarOnly = false, withName = false, line = false, places = [], memberLine = true, noticesInStack = false }: {
  /** just the avatar, for the collapsed (icons) rail; the name moves to the
   * tooltip and the menu keeps its width */
  avatarOnly?: boolean;
  noticesInStack?: boolean;
  /** with avatarOnly: the wide foot's rounded pill, the avatar then the
   * name (the foot's own update and routines buttons stay beside it) */
  withName?: boolean;
  /** with withName: one quiet line, a small avatar, the name, the points, a chevron (Claude's foot, #10941) */
  line?: boolean;
  /** Items listed before the profile items (Archived bots). */
  places?: SidebarMenuItem[];
  /** the title and points line under the name; false while the sidebar
   * shortcuts take the room above the row */
  memberLine?: boolean;
}) {
  const dispatch = useStoreDispatch();
  const state = useStoreSelector((current) => ({ config: current.config, activeView: current.activeView, memoryManagerOpen: current.memoryManagerOpen, ownProfile: ownProfileShown(current) }), shallowEqual);
  const update = useUpdateItem();
  const sidebarDensity = useSidebarDensity();
  // Settings > Appearance "Show the account menu above my name": the wide
  // foot keeps the menu open above the name (SidebarPopoverMenu `docked`)
  const menuAbove = useAccountMenuAbove();
  // the menu's figures (plan, cost, saved servers) are read the first time
  // it opens, not with every sidebar; a menu kept open above the name reads them with the row
  const [menuOpened, setMenuOpened] = useState(withName && menuAbove);
  useEffect(() => {
    if (withName && menuAbove) setMenuOpened(true);
  }, [withName, menuAbove]);
  // open right now (#5342): the Usage figures are read again at each opening
  const [menuOpen, setMenuOpen] = useState(false);
  const onMenuOpenChange = useCallback((open: boolean) => {
    setMenuOpen(open);
    if (open) setMenuOpened(true);
  }, []);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const achievements = useAchievements();
  const waitingSignal = useStoreSelector((current) => waitingOnPersonCount(current.bots));
  // the avatar's dot only where the notices are not the Inbox's (the bell counts them there)
  const approvalsWaiting = useInboxCount(state.config?.viewer?.principalId, waitingSignal, !noticesInStack);
  const openAchievements = () => dispatch({ type: "showAchievements" });
  // The routines badge sits at the right edge of the row; under the name,
  // the viewer's own title and points, each only while its "Show my ..."
  // switch is on. Nothing under the name when both are off.
  const snapshot = memberLine && achievements.status === "ready" ? achievements.snapshot : undefined;
  const titleName = snapshot && snapshot.settings.showTitle !== false ? achievementTitleName(snapshot.settings.title) : null;
  const pointsText = snapshot && snapshot.settings.showPoints !== false ? formatPoints(snapshot.points) : null;
  const showLine = Boolean(titleName || pointsText);
  const [gamertagSlot, setGamertagSlot] = useState<HTMLElement | null>(null);
  const [footRoot, setFootRoot] = useState<HTMLElement | null>(null);
  const gamertagLabel = t("achievements.gamertag.label", { points: snapshot?.points ?? 0, level: snapshot?.level.level ?? 1 });
  // Organization admins: the approvals waiting for an admin, live
  // (org.approvals frames); the count opens Settings > Organization.
  const perspicaxOrg = usePerspicaxOrg();
  const orgAdmin = perspicaxOrg?.viewerRole === "admin";
  const adminApprovals = useOrgApprovalsCount(orgAdmin, () => api<{ approvals?: unknown[] }>("/api/org/approvals"));
  const openAdminApprovals = () => dispatch({ type: "toggleAppSettings", open: true, section: "organization" });

  const profile = state.config?.profile;
  const viewer = state.config?.viewer;
  // the server fills the profile with whoever is looking; an older server
  // that only names the viewer still gets their name on the row
  const name = profileLabel({
    name: profile?.name?.trim() || viewer?.name?.trim(),
    email: profile?.email?.trim() || viewer?.email?.trim(),
  });
  const initials = profileInitials({
    name: profile?.name?.trim() || viewer?.name?.trim(),
    email: profile?.email?.trim() || viewer?.email?.trim(),
  });

  // bumped when a server is renamed, so the lists read the new name
  const [namesTick, setNamesTick] = useState(0);
  // Lot 6: rename stays in the Switch account row (no window on the menu).
  const [renaming, setRenaming] = useState<{ id: string; name: string; defaultName: string; draft: string } | null>(null);
  const account = useAccountMenuData(menuOpened, namesTick, menuOpen);
  const usageFavorite = useUsageFavorite();
  const serverMode = useServerMode(namesTick);
  // The desktop opens on an organization server (server mode) and this is
  // that server's page; Personal's own page (it has the saved-server list)
  // is not, even in server mode.
  const lockedServer = serverMode?.active === true && !window.ogb?.environments;
  // A business session is an organization server (Perspicax) or the desktop
  // in server mode on its page. Its page is not given the saved-server list,
  // so the submenu names the account in use and Personal, which the desktop
  // opens at once without signing out.
  const business = lockedServer || perspicaxOrg !== null || viewer?.profileManagedBy === "perspicax";
  const canSwitch = Boolean(window.ogb?.environments?.switch);
  // An organization server's page opens Personal through the desktop, at once
  // and still signed in to the server (never by leaving it).
  const canOpenPersonal = Boolean(window.ogb?.accounts?.openPersonal);
  const leaveBridge = serverModeBridge(window.ogb);
  const setServerName = lockedServer ? leaveBridge?.setName : window.ogb?.environments?.setName;
  const announcedOrg = perspicaxOrg?.org.name?.trim() ?? "";
  const accounts = business
    ? accountChoices(account.targets, businessAccount(serverMode, announcedOrg), t("sidebar.account.personal")).map((entry) => ({
        ...entry,
        // Personal, from an organization server, is a switch: the server's
        // session and page stay as they are (Sign out is its own item)
        switchable: entry.local ? (canSwitch || canOpenPersonal) : canSwitch && entry.switchable,
        renamable: entry.renamable === true && Boolean(setServerName),
      }))
    : null;
  // The organization name the server announces becomes the default name of
  // its saved entry (the person's own name still wins).
  const announcedSaved = lockedServer && serverMode?.active ? serverMode.orgName ?? "" : null;
  useEffect(() => {
    if (announcedSaved === null || !announcedOrg || announcedOrg === announcedSaved || !leaveBridge?.setName) return;
    void Promise.resolve(leaveBridge.setName({ orgName: announcedOrg })).then(() => setNamesTick((tick) => tick + 1), () => {});
  }, [announcedSaved, announcedOrg, leaveBridge]);
  const saveServerName = (id: string, label: string) => {
    const done = () => setNamesTick((tick) => tick + 1);
    if (lockedServer) void Promise.resolve(leaveBridge?.setName?.({ label })).then(done, () => {});
    else void Promise.resolve(window.ogb?.environments?.setName?.(id, { label })).then(done, () => {});
  };
  const updateWaits = !noticesInStack && update?.phase === "downloaded";
  const uiCustomize = useUiCustomize();
  const storedLayout = useUiLayout();
  const interfaceLayout = useInterfaceLayout();
  const placeHandlers = usePlaceHandlers();
  const accountUsageHidden = uiCustomize.active
    ? uiCustomize.draft.zones.sidebar.hidden.includes("accountUsage")
    : storedLayout.zones.sidebar.hidden.includes("accountUsage");
  const profileItems = profileMenuItems({
    usagePercent: account.percent,
    usageName: account.percentName,
    usageAccount: account.percentAccount,
    usageFigure: account.percentFigure,
    usageRows: account.rows,
    usageFavorite: { id: usageFavorite, onToggle: toggleUsageFavorite },
    monthCost: account.monthCost,
    mobile: PLACES.mobile.shown?.(PLACE_CONTEXT) ?? true,
    accountPlaces: layOutPlaces(interfaceLayout.left, uiCustomize.active ? uiCustomize.draft.zones.places : storedLayout.zones.places, PLACE_CONTEXT).account.map((place) => place.id),
    pagesActive: state.activeView === "pages",
    // My profile (#6129, #6476): the one row in Tools' place, for everyone
    myProfile: { active: state.ownProfile, onOpen: () => openPlace(PLACES["my-profile"], placeHandlers, PLACE_CONTEXT) },
    sidebarView: { density: sidebarDensity, onChoose: setSidebarDensity },
    settingsTrailing: <SettingsNews person={viewer?.principalId} page="menu"><SettingsDot /></SettingsNews>,
    shortcutsTrailing: <ShortcutHint id="shortcuts-cheat-sheet" />,
    // #4093: a downloaded update is offered at the top of the menu (the
    // banner below), so Help does not tell it a second time.
    updateItem: update && !updateWaits ? { ...update.item, label: t("sidebar.update.check") } : null,
    switchTargets: business ? [] : account.targets,
    accounts,
    canAddOrganization: !business && Boolean(window.ogb?.environments),
    signOut: lockedServer,
    hideAccountUsage: accountUsageHidden,
    renaming,
    onRenameDraft: (draft) => setRenaming((current) => (current ? { ...current, draft } : current)),
    onRenameSave: () => {
      if (!renaming) return;
      saveServerName(renaming.id, renaming.draft.trim().replace(/\s+/g, " "));
      setRenaming(null);
    },
    onRenameCancel: () => setRenaming(null),
    handlers: {
      onSettings: () => dispatch({ type: "toggleAppSettings" }),
      onShortcuts: () => {
        // The menu item unmounts; let the dialog restore the profile button.
        triggerRef.current?.closest("button")?.focus();
        dispatch({ type: "toggleShortcuts", open: true });
      },
      onReleaseNotes: () => requestReleaseNotes("browse"),
      onAbout: () => requestAbout(),
      onViewUsage: () => dispatch({ type: "toggleAppSettings", open: true, section: "usage" }),
      onPages: () => openPlace(PLACES.pages, placeHandlers, PLACE_CONTEXT),
      // Switching never signs out: from an organization server's page,
      // Personal opens through the desktop and the server stays signed in.
      onSwitch: (id) => { void switchAccount(id, window.ogb).catch(() => {}); },
      onRename: (entry) => setRenaming({
        ...entry,
        draft: entry.name === entry.defaultName ? "" : entry.name,
      }),
      onAddOrganization: () => dispatch({ type: "toggleAppSettings", open: true, section: "organization" }),
      onSignOut: () => {
        const bridge = serverModeBridge(window.ogb);
        if (!bridge) return;
        forgetAllQuestionDrafts();
        void bridge.leave().catch(() => {});
      },
      onMobile: () => openPlace(PLACES.mobile, placeHandlers, PLACE_CONTEXT),
    },
  });
  const items = footerMenuItems(places, profileItems);
  // Beside Connect apps (avatarOnly, the reference design's foot) the foot's
  // own button (SidebarUpdatePill) shows a download and its install, so the
  // avatar's dot is left for a waiting update (the reference's dot: the
  // menu's first row offers it) and a failed one.
  const footPill = avatarOnly && update !== null && footPillCovers(update.phase);
  // the sidebar stack offers a ready update and a failed one (M-20261210-022, D-20261210-037)
  const stackOffersUpdate = noticesInStack && (update?.phase === "downloaded" || update?.phase === "error");
  const noteworthy = update && updateNoteworthy(update.phase, update.pending) && !footPill && !stackOffersUpdate ? update : null;
  // a place in the menu asking for attention while the menu is folded away
  const placeAttention = places.some((item) => item.attention);

  const avatar = (size: number) => <FootAvatar url={profile?.avatarUrl} initials={initials} size={size} />;

  // The approvals dot on the avatar's bottom-right corner opens the
  // Inbox tray on Waiting. It is a button of its own, a
  // sibling laid over the account button (never nested in it), so a click
  // never opens the account menu. Placed from the avatar's box in each
  // variant: its left edge, its size, centred vertically in the trigger.
  const dotAt = avatarOnly && withName ? { left: 2, size: line ? 20 : 36 } : avatarOnly ? { left: 0, size: 36 } : { left: 0, size: 40 };
  const approvalsDotLabel = t("sidebar.profile.openApprovals", { count: approvalsWaiting });
  const approvalsDot = approvalsWaiting > 0 && !noticesInStack ? (
    <button
      type="button"
      data-avatar-approvals={approvalsWaiting}
      title={approvalsDotLabel}
      aria-label={approvalsDotLabel}
      // a native button: Enter and Space arrive as this same click
      onClick={(event) => {
        event.stopPropagation();
        openInboxTray();
      }}
      style={{ left: dotAt.left + dotAt.size - 10, top: `calc(50% + ${dotAt.size / 2 - 10}px)` }}
      // 12px on screen, a 24px target through the invisible ::before
      className="absolute size-3 rounded-full border-2 border-sidebar bg-warning before:absolute before:-inset-1.5 before:rounded-full before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar"
    />
  ) : null;

  // The routines count opens Automations, so it stays outside the menu
  // button. The highlight is the wrapper around both, one rounded block.
  const accountRow = (
    <SidebarPopoverMenu
      items={items}
      ariaLabel={name}
      banner={updateWaits ? (close) => <AccountMenuUpdateBanner onInstall={() => { close(); openUpdatePrompt(); }} /> : undefined}
      menuClassName={avatarOnly ? "left-0" : undefined}
      docked={avatarOnly && withName && menuAbove}
      renderTrigger={({ open }) => avatarOnly && withName ? (
        // The foot's profile (reference design): the avatar and the full
        // name, 14/20 medium as the reference's (#4093), no background pill;
        // the update dot on the avatar.
        <span
          ref={triggerRef}
          title={name}
          data-sidebar-account-pill=""
          data-menu-opened={open || undefined}
          className={cn(
            "flex h-[var(--foot-tile-h,2.25rem)] w-full min-w-0 items-center gap-2 rounded-full py-0.5 pl-0.5 pr-1 text-left transition-colors [button:focus-visible:not([data-pointer-focus])>&]:ring-2 [button:focus-visible:not([data-pointer-focus])>&]:ring-focus",
            // #4156: open, the reference's soft fill only, never an outline
            open ? "bg-sidebar-hover" : "hover:bg-sidebar-hover",
          )}
        >
          <span className="relative flex shrink-0">
            {avatar(line ? 20 : 36)}
            {noteworthy && (
              <span
                title={noteworthy.label}
                aria-label={noteworthy.label}
                className={cn(
                  "absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-sidebar",
                  noteworthy.phase === "error" ? "bg-danger" : "bg-accent",
                )}
              />
            )}
          </span>
          <WhenOpen open={open} onChange={onMenuOpenChange} />
          {line ? (
            <span data-account-pill-line="" className="flex min-w-0 flex-1 items-center gap-1.5 text-[14px] leading-5 text-sidebar-ink">
              <span data-account-pill-name="" className="min-w-0 truncate">{name}</span>
              {showLine && pointsText && <>
                <span aria-hidden="true" className="-mr-1 text-sidebar-ink-secondary">·</span>
                <GamertagSlot points={pointsText} size={12} slotRef={setGamertagSlot} />
              </>}
              <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-sidebar-ink-secondary" />
            </span>
          ) : showLine ? (
            // name on top, then the viewer's title and points (the same line
            // as the account row); the row's custom property grows both foot
            // tiles to fit it (styles.css, --foot-tile-h)
            <span data-account-pill-line="" className="flex min-w-0 flex-1 flex-col justify-center overflow-hidden">
              <span data-account-pill-name="" className="min-w-0 truncate text-[14px] font-medium leading-[18px] text-sidebar-ink">{name}</span>
              <span data-member-line="" className="flex min-w-0 items-center gap-1.5 text-[12px] leading-[16px] text-sidebar-ink-secondary">
                {titleName && <span data-member-title="" className="min-w-0 truncate">{titleName}</span>}
                {pointsText && (
                  <GamertagSlot points={pointsText} size={12} slotRef={setGamertagSlot} />
                )}
              </span>
            </span>
          ) : (
            <span data-account-pill-name="" className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5 text-sidebar-ink">{name}</span>
          )}
          {placeAttention && !open && (
            <span data-testid="footer-attention" aria-hidden="true" className="size-2 shrink-0 rounded-full bg-danger" />
          )}
        </span>
      ) : avatarOnly ? (
        <span
          ref={triggerRef}
          title={name}
          data-menu-opened={open || undefined}
          className={cn(
            // the rail's avatar: the keyboard ring the wide pill has
            "relative flex size-9 items-center justify-center rounded-full transition-[filter] [button:focus-visible:not([data-pointer-focus])>&]:ring-2 [button:focus-visible:not([data-pointer-focus])>&]:ring-focus",
            open ? "brightness-90" : "hover:brightness-90",
          )}
        >
          {avatar(36)}
          <WhenOpen open={open} onChange={onMenuOpenChange} />
          {/* the wide pill's place-attention dot, on the rail's avatar */}
          {placeAttention && !open && !noteworthy && (
            <span data-testid="footer-attention" aria-hidden="true" className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-sidebar bg-danger" />
          )}
          {noteworthy && (
            <span
              title={noteworthy.label}
              aria-label={noteworthy.label}
              className={cn(
                "absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-sidebar",
                noteworthy.phase === "error" ? "bg-danger" : "bg-accent",
              )}
            />
          )}
        </span>
      ) : (
        // One row, like Perspicax's account footer: the avatar and the full
        // name, which ellipsizes only when it truly runs out of room.
        <span
          ref={triggerRef}
          data-sidebar-account
          className="flex w-full min-w-0 items-center gap-2.5 text-left"
        >
          {avatar(40)}
          <WhenOpen open={open} onChange={onMenuOpenChange} />
          <span
            data-account-name=""
            className={cn(
              "flex min-w-0 max-w-[240px] flex-1 flex-col justify-center overflow-hidden",
            )}
          >
            <span title={name} className="min-w-0 truncate text-[14px] font-medium leading-[18px] text-sidebar-ink">{name}</span>
            {showLine && !avatarOnly && (
              <span data-member-line="" className="flex min-w-0 items-center gap-2 text-[13px] leading-[18px] text-sidebar-ink-secondary">
                {titleName && <span data-member-title="" className="min-w-0 truncate">{titleName}</span>}
                {pointsText && (
                  <GamertagSlot points={pointsText} size={13} slotRef={setGamertagSlot} />
                )}
              </span>
            )}
          </span>
          {/* an update is the one thing worth interrupting the name for, so
            * it sits on the row rather than waiting to be found in the menu */}
          {noteworthy && (
            <span
              title={noteworthy.label}
              aria-label={noteworthy.label}
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full",
                noteworthy.phase === "error" ? "bg-danger/15 text-danger" : "bg-accent/15 text-accent",
              )}
            >
              <UpdateIcon phase={noteworthy.phase} pending={noteworthy.pending} size={14} />
            </span>
          )}
          {placeAttention && !open && (
            <span data-testid="footer-attention" aria-hidden="true" className="size-2 shrink-0 rounded-full bg-danger" />
          )}
        </span>
      )}
    />
  );
  const routinesBadge = !avatarOnly ? <SidebarRoutinesBadge /> : null;

  const approvalsLabel = t("organization.adminApprovals.badge", { count: adminApprovals });
  const approvalsBadge = adminApprovals > 0 ? (
    <button
      type="button"
      data-admin-approvals={adminApprovals}
      title={approvalsLabel}
      aria-label={approvalsLabel}
      onClick={(event) => {
        event.stopPropagation();
        openAdminApprovals();
      }}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md px-1 tabular-nums text-warning hover:bg-sidebar-hover",
        avatarOnly ? "absolute -left-1 -top-1 z-10 rounded-full bg-sidebar py-0 text-[11px]/[18px]" : "text-[13px]/[18px]",
      )}
    >
      <ShieldCheck size={avatarOnly ? 11 : 13} strokeWidth={2.2} aria-hidden="true" />
      <span>{adminApprovals}</span>
    </button>
  ) : null;

  return (
    <div ref={setFootRoot} className={cn("relative", avatarOnly && withName && "min-w-[3.5rem] flex-1")} data-foot-profile={avatarOnly && withName ? "" : undefined}>
      {pointsText && gamertagSlot && (
        <GamertagButton points={pointsText} label={gamertagLabel} size={avatarOnly ? 12 : 13} slot={gamertagSlot} root={footRoot} onOpen={openAchievements} />
      )}
      {avatarOnly && approvalsBadge}
      {avatarOnly ? <div className="relative">{accountRow}{approvalsDot}</div> : (
        <div className="flex items-center gap-2">
          <div
            data-sidebar-account-row=""
            className="min-w-0 flex-1 rounded-lg px-2 py-1.5 transition-colors hover:bg-sidebar-hover has-[[aria-expanded=true]]:bg-sidebar-hover"
          >
            <div className="flex items-center gap-1">
              <div className="relative min-w-0 flex-1">{accountRow}{approvalsDot}</div>
              {approvalsBadge}
              {routinesBadge}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The account menu's first row while a downloaded update waits (#4093, the
 * reference's banner): "Update available" in the accent, then Install,
 * which opens the "Update ready" dialog (its notes, then Restart to
 * install), the same path as the foot's update button. */
export function AccountMenuUpdateBanner({ onInstall }: { onInstall: () => void }) {
  return (
    <div data-account-update-banner="" className="flex items-center justify-between gap-4 rounded-[10px] bg-accent/15 py-2.5 pl-3 pr-2.5 text-accent">
      <span className="min-w-0 truncate">{t("update.card.title")}</span>
      <button
        type="button"
        role="menuitem"
        data-account-update-install=""
        onClick={onInstall}
        className="shrink-0 rounded-full bg-accent px-3 py-1 text-[13px] font-medium leading-[18px] text-accent-ink hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {t("settings.updates.install")}
      </button>
    </div>
  );
}

/** The trophy and the points under the person's name (#4586). The account
 * button cannot hold a second button, so inside it this is only the
 * invisible slot that keeps the room; the real control is `GamertagButton`,
 * a native button laid over the slot outside the account button. */
export function GamertagSlot({ points, size, slotRef }: { points: string; size: number; slotRef: (node: HTMLSpanElement | null) => void }) {
  return (
    <span ref={slotRef} data-gamertag-slot="" aria-hidden="true" className="achievement-gamertag invisible shrink-0 hover:!bg-transparent" data-footer="">
      <Trophy size={size} strokeWidth={2.4} />
      <span>{points}</span>
    </span>
  );
}

/** Opens Achievements; its own tab stop, name and tooltip. */
export function GamertagButton({ points, label, size, slot, root, onOpen }: { points: string; label: string; size: number; slot: HTMLElement | null; root: HTMLElement | null; onOpen: () => void }) {
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (!slot || !root) { setBox(null); return; }
    const measure = () => {
      const a = slot.getBoundingClientRect();
      const b = root.getBoundingClientRect();
      setBox({ left: a.left - b.left, top: a.top - b.top, width: a.width, height: a.height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    observer.observe(root);
    // on one line the name beside it moves it
    for (const beside of slot.parentElement?.children ?? []) if (beside !== slot) observer.observe(beside);
    return () => observer.disconnect();
  }, [slot, root, points]);
  if (!box) return null;
  return (
    <button
      type="button"
      data-gamertag=""
      data-footer=""
      data-gamertag-open=""
      title={label}
      aria-label={label}
      onClick={onOpen}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      className="achievement-gamertag absolute z-10 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      <Trophy size={size} strokeWidth={2.4} aria-hidden="true" />
      <span>{points}</span>
    </button>
  );
}
