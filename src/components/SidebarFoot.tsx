// The sidebar's foot (owner, 2026-10-27): the same row as the profile row of the
// reference design, one state at every width:
//   - the avatar and the FULL name, normal weight, no background pill (it
//     opens the account menu, as before);
//   - to the right, a separate round button with the apps grid icon, which
//     opens Connect apps. The apps that are connected are only a discreet
//     dot on it and the list in its tooltip (no overlapping logos);
//   - an update in progress (downloading, staged, installing) is the same
//     kind of round button beside it; a downloaded one is the account menu's
//     first row, and a dot on the avatar (#4093, the reference's menu);
//   - [M-20261210-019] immediately before Connect apps, the same round button
//     with a bell: the Inbox, its count in an iOS-style badge. The notices are
//     Inbox items (approvals/InboxNotices.tsx); only the update (ready or
//     failed) and its release notes, and the server's state including
//     Perspicax unreachable, stay in the stack above the foot
//     (SidebarNoticeStack, M-20261210-022, D-20261210-037, D-20261210-038).
// No hover animation and no stacked state: the name is cut only when the row
// really has no room left for it.
import { useEffect, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { useAccountMenuAbove } from "@/lib/account-menu-above";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { connectedAppItems, type AccountConnector } from "@/lib/connected-apps";
import type { PluginItem } from "@/lib/plugins-model";
import { SidebarProfileMenu } from "./SidebarProfileMenu";
import { SidebarRoutinesBadge } from "./SidebarRoutinesBadge";
import type { SidebarMenuItem } from "./SidebarPopoverMenu";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import { SidebarNoticeStack } from "./SidebarNoticeStack";
import { FootRoundButton } from "./SidebarFootButton";
import { SidebarInboxBell } from "./SidebarInboxBell";
import { phoneSettingsAction, SidebarPhoneButton } from "./SidebarPhoneButton";

/** The connected apps, read from the same routes as the Connect apps panel
 * (its MCP servers, its catalog, and the Providers list's connectors of the
 * person's own Claude account); read again each time that panel closes
 * (what was just connected shows). The account's connectors can take a while
 * (the engine is asked): the servers show first, the connectors join them. */
export function useConnectedApps(): PluginItem[] {

  const [apps, setApps] = useState<PluginItem[]>([]);
  const panelOpen = useStoreSelector((current) => current.pluginsOpen);
  useEffect(() => {
    if (panelOpen) return;
    let cancelled = false;
    let servers: { servers?: unknown; featured?: unknown } = {};
    let account: AccountConnector[] = [];
    const publish = () => {
      if (cancelled) return;
      setApps(connectedAppItems({
        servers: (servers.servers as Parameters<typeof connectedAppItems>[0]["servers"]) ?? [],
        featured: (servers.featured as Parameters<typeof connectedAppItems>[0]["featured"]) ?? [],
        account,
      }));
    };
    void Promise.all([
      api("/api/mcp/servers").catch(() => null),
      api("/api/plugins/search?registry=0").catch(() => null),
    ]).then(([mcp, search]) => {
      servers = { servers: mcp?.servers ?? [], featured: search?.featured ?? [] };
      publish();
    });
    void api(HARNESS_CONNECTORS_ROUTE, { timeoutMs: 90_000 }).then((answer) => {
      account = answer?.claude?.available && Array.isArray(answer.claude.connectors) ? answer.claude.connectors : [];
      publish();
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [panelOpen]);
  return apps;
}

/** The connectors of the person's own Claude account (server/harness-connectors.ts). */
const HARNESS_CONNECTORS_ROUTE = "/api/me/harness-connectors";

/** The apps grid of the foot's round button: three squares and a plus. */
export function AppsGridIcon({ size = 18 }: { size?: number }) {
  return (
    <svg data-apps-grid-icon="" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <path d="M17.5 14v7M14 17.5h7" />
    </svg>
  );
}

/** The foot's Connect apps button. Wide foot: apps grid on a quiet dark
 * circle. Rail foot (M-20261130-140): bare grid, no disc. The connected apps
 * are the tooltip's list and a small dot. */
export function FootConnectApps({ apps, onOpen, bare = false }: { apps: readonly PluginItem[]; onOpen: () => void; bare?: boolean }) {
  const label = t("connectApps.title");
  const title = apps.length > 0 ? `${label} (${apps.map((app) => app.name).join(", ")})` : label;
  return (
    <FootRoundButton
      bare={bare}
      data-tour="nav-apps"
      data-sidebar-connect-apps=""
      data-connected-count={apps.length}
      onClick={onOpen}
      aria-label={label}
      title={title}
    >
      <AppsGridIcon />
      {apps.length > 0 && (
        <span data-connected-dot="" aria-hidden="true" className={bare ? "absolute right-1.5 top-1.5 size-1.5 rounded-full bg-accent" : "absolute right-1 top-1 size-1.5 rounded-full bg-accent"} />
      )}
    </FootRoundButton>
  );
}

export function SidebarFootExtras({ density }: { density: SidebarDensity }) {
  const dispatch = useStoreDispatch();
  return <>
    <SidebarPhoneButton density={density} onOpen={() => dispatch(phoneSettingsAction())} />
    <SidebarNoticeStack rail={density === "icons"} />
  </>;
}

export function SidebarFoot({ places, onOpenApps }: { places?: SidebarMenuItem[]; onOpenApps: () => void }) {
  const apps = useConnectedApps();
  const menuAbove = useAccountMenuAbove();
  return (
    // the round buttons stay on the name's line when the menu is kept above it
    <div data-sidebar-account-row className={menuAbove ? "-mx-1.5 flex items-end gap-1.5" : "-mx-1.5 flex items-center gap-1.5"}>
      <SidebarProfileMenu avatarOnly withName places={places} noticesInStack />
      {/* an update in progress: the same kind of round button, beside the grid */}
      <SidebarUpdatePill layout="compact" />
      <SidebarInboxBell />
      <FootConnectApps apps={apps} onOpen={onOpenApps} />
      <SidebarRoutinesBadge noticesInStack />
    </div>
  );
}

/** The rail's foot (icons density, chosen or automatic at medium widths):
 * M-20261130-140: bare New, the bare Inbox bell and bare apps (no disc), then
 * the soft avatar chip. Search and the sidebar toggle stay out of this rail (they sit at the
 * top of the wide sidebar, and search keeps ⌘K / Ctrl+K). An update in
 * progress and the active routines still show when there is one. */
export function SidebarRailFoot({ places, onOpenApps, controls }: { places?: SidebarMenuItem[]; onOpenApps: () => void; controls?: ReactNode }) {
  const apps = useConnectedApps();
  return (
    <>
      <div data-sidebar-rail-foot="" className="flex flex-col items-center gap-1.5 pt-1">
        {controls}
        <SidebarUpdatePill layout="compact" />
        <SidebarRoutinesBadge noticesInStack />
        <SidebarInboxBell bare />
        <FootConnectApps apps={apps} onOpen={onOpenApps} bare />
      </div>
      <div data-sidebar-account-rail="" className="flex h-12 items-center justify-center">
        <SidebarProfileMenu avatarOnly places={places} noticesInStack />
      </div>
    </>
  );
}
