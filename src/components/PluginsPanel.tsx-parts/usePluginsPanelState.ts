import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "@/state/store";
import { useStoreFields, useStoreDispatch, useStoreCommands } from "@/state/store-selector";
import { t, tIn } from "@/lib/i18n";
import { useActiveLocale } from "@/lib/render-reads";
import type { LocaleKey } from "@/locales";
import { imeComposing } from "@/lib/ime-composing";
import { readableError } from "@/lib/plain-error";
import { skillsLibraryEnabled } from "@/lib/feature-flags";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { viewerOwnsBot } from "@/lib/primary-bot";
import { viewerActorId, viewerBotsReadOnly, viewerCan } from "@/lib/viewer";
import type { SkillsLibrarySkillWire } from "../../../shared/wire";
import { TAILSCALE_KEY, buildPluginItems, type PluginFilter, type PluginItem, type PluginTypeFilter } from "@/lib/plugins-model";
import { readFeaturedCache, writeFeaturedCache } from "@/lib/featured-cache";
import { fetchBotTailscale, type BotTailscaleView } from "@/lib/bot-tailscale";
import { GROK_CLOUD_CONNECTORS } from "../../../shared/grok-cloud-connectors";
import { grokProviderConfigured } from "@/lib/providers-model";
import {
  loadBotPlugins,
  PERSONAL_PLUGIN_TARGET,
  type BotPluginsView,
} from "@/lib/my-connections";
import { botScopeMarketplaces, initialPluginScope, pluginScopeBot, type PluginScope } from "@/lib/plugin-scope";
import { useMcpServers } from "../McpServersPanel";
import { useServerMode } from "../ServerModeSettings";
import { isProvidersLink, normalizeConnectAppsTab, type ConnectAppsTab } from "../plugins/ConnectAppsView";
import { useBotCatalogSources } from "../bot-catalog/use-bot-catalog-sources";
import type { SearchGroupId } from "@/lib/connect-apps-search";
import { isBackShortcut, pageKeyAction } from "@/lib/back-shortcut";
import { historyTakesBack } from "@/lib/place-history";
import { BotCatalogPane } from "../lazy-bot-catalog";
import { loadMacApps } from "@/lib/mac-apps-setup";
import { macAppsSectionVisible, type MacAppsSetupStatus } from "../../../shared/mac-apps-setup.ts";
import { useBotCapabilities } from "@/lib/capabilities";
import { normalizeKind, type ConnectAppsKind } from "@/lib/capability-kinds";
import type { DataCenter } from "../plugins/DataCenterDialog";
import { useHarnessConnectors } from "./useHarnessConnectors";
import type { FeaturedListing, MarketplaceListing, Page } from "./types";

/** Navigation, scope, catalog loads and derived item lists for PluginsPanel. */
export function usePluginsPanelState() {
  const state = useStoreFields("pluginsSurface", "config", "pluginsBotId", "selectedId", "groups", "bots", "pluginsPage", "botCatalogTarget", "instances", "pluginsFocusApps");
  const dispatch = useStoreDispatch();
  const { flushBotPatches } = useStoreCommands();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const dialogRef = useRef<HTMLDivElement>(null);
  const mcp = useMcpServers();
  const [stack, setStack] = useState<Page[]>([{ page: "main" }]);
  const page = stack[stack.length - 1]!;
  /** Open a page above the current one. */
  const push = useCallback((next: Page) => setStack((current) => [...current, next]), []);
  /** Back to the page at this depth (0: Connect apps). */
  const popTo = useCallback((depth: number) => setStack((current) => current.slice(0, Math.max(1, depth + 1))), []);
  /** A detail page after an install: in place of the detail it came from
   * (no second crumb for the same item), else above the current page. */
  const showDetail = useCallback((key: string) => setStack((current) => {
    const rest = current[current.length - 1]?.page === "detail" && current.length > 1 ? current.slice(0, -1) : current;
    return [...rest, { page: "detail", key }];
  }), []);
  const botsBack = useRef<(() => boolean) | null>(null);
  // Browse Bots' lists, read once for the Bots tab and the search
  const botSources = useBotCatalogSources({ remoteClient });
  /** a bot or a template the search opened in the Bots tab */
  const [botFocus, setBotFocus] = useState<{ key: string; nonce: number } | null>(null);
  // The one search (2026-10-29): what it found, the groups opened past
  // their first rows, the row the keyboard lit
  const [search, setSearch] = useState("");
  const [openedGroups, setOpenedGroups] = useState<ReadonlySet<SearchGroupId>>(() => new Set());
  const [activeResult, setActiveResult] = useState(-1);
  const [filter, setFilter] = useState<PluginFilter>("all");
  const [type, setType] = useState<PluginTypeFilter>("any");
  // [M-20261207-078] the window opens on one list. `kind` only names the
  // section a page was opened from (the back crumb). A link to a kind scrolls
  // to that section. Sent to add an MCP server (#3910): the list scrolls to
  // Connectors, whose "+ Add" adds it.
  const [kind, setKindState] = useState<ConnectAppsKind>("connectors");
  const [connectedOnly, setConnectedOnly] = useState(false);
  const toggleConnected = () => setConnectedOnly((value) => !value);
  // [M-20261211-003] the window opens on the catalog, as the reference does;
  // "N connected ›" opens the manage page (the tab "installed")
  const [tab, setTab] = useState<ConnectAppsTab>("discover");
  /** the person (or a link) chose Yours or Discover: no automatic move */
  const viewChosen = useRef(state.pluginsSurface === "mcp");
  /** the last of Yours and Discover shown: where "< Connect Apps" of Bots,
   * Pages and Sources leads back */
  const homeView = useRef<"installed" | "discover">("discover");
  if (tab === "installed" || tab === "discover") homeView.current = tab;
  const harness = useHarnessConnectors();
  const claudeConnectors = harness.connected;
  const ownerOrAdmin = useOwnerOrAdmin();
  // 2026-10-09: a profile with skills.library changes the library too.
  const libraryEditor = ownerOrAdmin === true || (ownerOrAdmin === false && viewerCan(state.config, "skills.library"));
  const serverMode = useServerMode();
  const perspicaxOrg = usePerspicaxOrg();
  const organization = Boolean(serverMode?.active) || perspicaxOrg !== null;
  const mayManageOrganization = organization ? perspicaxOrg?.viewerRole === "admin" : ownerOrAdmin === true;
  const [featured, setFeatured] = useState<FeaturedListing[] | null>(() => readFeaturedCache());
  const [dataCenterFor, setDataCenterFor] = useState<{ item: PluginItem; regions: DataCenter[]; defaultUrl: string; anchor: HTMLElement } | null>(null);
  // Plugins > This Mac: only in the desktop app on macOS (never on Windows,
  // Linux or the web); solo reads the local server, an organization server
  // reads this Mac over IPC (src/lib/mac-apps-setup.ts).
  const macAppsVisible = macAppsSectionVisible(typeof window === "undefined" ? null : window.ogb);
  const [macAppsSetup, setMacAppsSetup] = useState<MacAppsSetupStatus | null>(null);
  useEffect(() => {
    if (!macAppsVisible) return;
    let alive = true;
    loadMacApps().then((status) => { if (alive) setMacAppsSetup(status); }, () => { if (alive) setMacAppsSetup(null); });
    return () => { alive = false; };
  }, [page.page, macAppsVisible]);
  useEffect(() => {
    const openMacMessages = () => {
      setTab("installed");
      setStack([{ page: "main" }, { page: "mac-messages" }]);
    };
    window.addEventListener("sagax:open-mac-messages", openMacMessages);
    return () => window.removeEventListener("sagax:open-mac-messages", openMacMessages);
  }, []);
  const [skills, setSkills] = useState<SkillsLibrarySkillWire[] | null>(null);
  // what is being added, updated or removed, one entry per card: several run at
  // once (queued one after the other, see usePluginsPanelActions), none blocks
  // the others; an error stays on its own card
  const [installing, setInstalling] = useState<ReadonlySet<string>>(() => new Set());
  const [itemErrors, setItemErrors] = useState<Readonly<Record<string, string>>>({});
  /** just added: the card shows its Added state for a moment before it moves to Installed */
  const [justAdded, setJustAdded] = useState<ReadonlySet<string>>(() => new Set());
  const markInstalling = (id: string, on: boolean) => setInstalling((previous) => {
    if (previous.has(id) === on) return previous;
    const next = new Set(previous);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const setItemError = (id: string, message: string | null) => setItemErrors((previous) => {
    if (message === null && !(id in previous)) return previous;
    const { [id]: _dropped, ...rest } = previous;
    return message === null ? rest : { ...rest, [id]: message };
  });
  const markJustAdded = (id: string, on: boolean) => setJustAdded((previous) => {
    if (previous.has(id) === on) return previous;
    const next = new Set(previous);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const [panelError, setPanelError] = useState<string | null>(null);
  const [mcpAccountDraft, setMcpAccountDraft] = useState<{ server: string; label: string } | null>(null);
  const [marketplaces, setMarketplaces] = useState<MarketplaceListing[] | null>(null);
  /** official catalogs the automatic add could not add yet (id to error) */
  const [officialErrors, setOfficialErrors] = useState<Record<string, string>>({});
  const [marketBusy, setMarketBusy] = useState<string | null>(null);
  const [marketError, setMarketError] = useState<string | null>(null);
  /** the git host refused "add" or a marketplace's refresh: offer a token */
  const [marketNeedsToken, setMarketNeedsToken] = useState<string | null>(null);
  const [panelNotice, setPanelNotice] = useState<string | null>(null);
  /** the workspace's marketplace routes answered (its managers only) */
  const [workspaceMarkets, setWorkspaceMarkets] = useState(false);
  const scopeBot = pluginScopeBot({ pluginsBotId: state.pluginsBotId, selectedId: state.selectedId, bots: state.bots });
  const scopeBotId = scopeBot?.id ?? null;
  const [scopeChoice, setScopeChoice] = useState<PluginScope>(() => initialPluginScope(state.pluginsBotId, scopeBot, state.pluginsSurface));
  // #4453 (2026-11-16): the window has no scope control; the scope is chosen
  // on each item. Opened from a bot it is that bot's; otherwise it is the
  // person's own (Me). On a server with no organization the person is the
  // installation: their own server is what "Me" lists there.
  const wantedScope: PluginScope = scopeChoice === "me" && !organization && mayManageOrganization ? "workspace" : scopeChoice;
  const scope: PluginScope = (wantedScope === "bot" && !scopeBot) || (wantedScope === "workspace" && !mayManageOrganization) ? "me" : wantedScope;
  const [botView, setBotView] = useState<BotPluginsView | null>(null);
  const [personalView, setPersonalView] = useState<BotPluginsView | null>(null);
  const scopeBotIdRef = useRef(scopeBotId);
  scopeBotIdRef.current = scopeBotId;
  const scopedPluginView = scope === "me" ? personalView : botView;
  const scopedPluginTarget = scope === "me" ? PERSONAL_PLUGIN_TARGET : scopeBotId;
  const scopedPluginName = scope === "me" ? t("connectApps.scope.me") : scopeBot?.name ?? "";
  const setScopedPluginView = (view: BotPluginsView, target: typeof scopedPluginTarget | null = scopedPluginTarget) => {
    if (typeof target !== "string") setPersonalView(view);
    else if (scopeBotIdRef.current === target) setBotView(view);
  };
  // the bot's one resolved list (lot 1b): its engine, its organization Flow
  // and Roles for Installed, read again after each change of its plugins
  const orgRevision = state.config?.orgCapabilities?.revision;
  const capabilityRevision = useMemo(() => ({ botView, personalView, skills, marketplaces, orgRevision }), [botView, personalView, skills, marketplaces, orgRevision]);
  const botCapabilities = useBotCapabilities(scopeBotId, { revision: capabilityRevision });
  const [botBusy, setBotBusy] = useState<string | null>(null);

  const loadFeatured = useCallback(() => api("/api/plugins/search?registry=0")
    .then((result) => {
      const next: FeaturedListing[] = result.featured ?? [];
      writeFeaturedCache(next);
      setFeatured(next);
    })
    .catch(() => setFeatured((current) => current ?? [])), []);
  const viewer = viewerActorId(state.config);
  const skillBots = scope === "bot" || viewerBotsReadOnly(state.config) ? [] : state.bots.filter(bot =>
    !bot.hidden && viewerOwnsBot(bot, viewer));
  const skillsRoute: "/api/me/skills-library" | "/api/skills-library" = scope === "me" ? "/api/me/skills-library" : "/api/skills-library";
  const skillsRouteRef = useRef(skillsRoute);
  skillsRouteRef.current = skillsRoute;
  const loadSkills = useCallback(() => api(skillsRoute)
    .then((result) => { if (skillsRouteRef.current === skillsRoute) setSkills(result.skills ?? []); })
    // the skills library is an option: off, there are no private skills
    .catch(() => { if (skillsRouteRef.current === skillsRoute) setSkills([]); }), [skillsRoute]);
  const loadMarketplaces = useCallback(() => api("/api/marketplaces")
    .then((result) => {
      setMarketplaces(result.marketplaces ?? []);
      setOfficialErrors(result.officialErrors ?? {});
      setWorkspaceMarkets(true);
    })
    // only an admin or this computer's owner manages marketplaces; a member
    // reads the same list through a bot ("For this bot")
    .catch(() => {
      setMarketplaces([]);
      setWorkspaceMarkets(false);
    }), []);
  const loadBotView = useCallback(async () => {
    if (!scopeBotId) {
      setBotView(null);
      return;
    }
    try {
      const view = await loadBotPlugins(scopeBotId);
      if (scopeBotIdRef.current === scopeBotId) setBotView(view);
    } catch {
      if (scopeBotIdRef.current === scopeBotId) setBotView(null);
    }
  }, [scopeBotId]);
  const loadPersonalView = useCallback(async () => {
    try { setPersonalView(await loadBotPlugins(PERSONAL_PLUGIN_TARGET)); }
    catch (cause) { setPersonalView(null); setPanelError(readableError(cause)); }
  }, []);
  useEffect(() => {
    void loadFeatured();
    void loadSkills();
    void loadMarketplaces();
  }, [loadFeatured, loadSkills, loadMarketplaces]);
  useEffect(() => {
    void loadBotView();
    void loadPersonalView();
  }, [loadBotView, loadPersonalView]);

  const close = useCallback(() => dispatch({ type: "togglePlugins", open: false }), [dispatch]);
  // A link to one tab of Connect apps: Pages (the published pages, moved
  // here from Settings 2026-10-26, a tab of their own since 2026-10-28),
  // Providers (once My accounts), Sources (the organization's sources and
  // access, Settings > Organization, 2026-10-27) or Bots (every link to
  // Browse Bots, 2026-10-29; a link to its Templates opens them there).
  const requestedTab = normalizeConnectAppsTab(state.pluginsPage);
  const botCatalogTarget = state.botCatalogTarget;
  useEffect(() => {
    const providersLink = isProvidersLink(state.pluginsPage);
    // #4453: a link to one kind opens it, on Yours
    const requestedKind = normalizeKind(state.pluginsPage);
    if (requestedKind) {
      setStack([{ page: "main" }]);
      setKindState(requestedKind);
      setConnectedOnly(false);
      setTab("installed");
      viewChosen.current = true;
      revealLater(`#connections-section-${requestedKind}`);
      return;
    }
    // [M-20261211-003] the Messages page of This Mac, over the manage page
    if (state.pluginsPage === "mac-messages") {
      setTab("installed");
      setStack([{ page: "main" }, { page: "mac-messages" }]);
      viewChosen.current = true;
      return;
    }
    // [M-20261211-003] a "Manage" link: the manage page, on the scope it was opened with
    if (state.pluginsPage === "manage") {
      const key = state.pluginsFocusApps?.[0];
      const stack: Page[] = [{ page: "main" }];
      if (key) stack.push(key.startsWith("account:")
        ? { page: "account", key: "claude:" + key.slice("account:".length) }
        : { page: "detail", key });
      setStack(stack);
      setSearch("");
      setTab("installed");
      viewChosen.current = true;
      return;
    }
    // adding an MCP server: the Connectors section, where "+ Add" adds it
    if (state.pluginsSurface === "mcp" && requestedTab === null && !providersLink) {
      setStack([{ page: "main" }]);
      setKindState("connectors");
      setTab("installed");
      viewChosen.current = true;
      revealLater("#connections-section-connectors");
      return;
    }
    if (requestedTab === null || (requestedTab !== "pages" && !providersLink && requestedTab !== "sources" && requestedTab !== "bots")) return;
    // the organization-wide scope is the console's, not the window's (#4453)
    if (requestedTab !== "bots") setScopeChoice((current) => current === "bot" ? "bot" : "me");
    setStack([{ page: "main" }]);
    setSearch("");
    setTab(requestedTab);
    viewChosen.current = true;
    // the old Providers tab: Connectors, Yours, on its Providers section
    if (providersLink) {
      setKindState("connectors");
      revealLater("[data-plugins-providers]");
    }
  }, [requestedTab, botCatalogTarget, state.pluginsPage, state.pluginsSurface, state.pluginsFocusApps]);
  const skillsLibraryOn = skillsLibraryEnabled(state.config);
  const back = useCallback(() => setStack((current) => current.length > 1 ? current.slice(0, -1) : current), []);
  useEffect(() => { void BotCatalogPane.preload().catch(() => undefined); }, []);

  // Closing a page returns focus to the row that opened it (the list is drawn again, so the row is found by what names it)
  const lastRow = useRef<string | null>(null);
  const openers = useRef<string[]>([]);
  const lastDepth = useRef(0);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      const dialog = dialogRef.current;
      if (!target || !dialog?.contains(target)) return;
      const row = target.closest<HTMLElement>("[data-installed-entry], [data-plugin-row], [data-plugin-skill], [data-vendor-bundle], [data-person-product], [data-bundle-open]");
      if (!row) return;
      for (const name of ["data-installed-entry", "data-plugin-row", "data-plugin-skill", "data-vendor-bundle", "data-person-product", "data-bundle-open"]) {
        const value = row.getAttribute(name);
        if (value !== null) { lastRow.current = `[${name}="${CSS.escape(value)}"]`; return; }
      }
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
    // the dialog ref is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Bring a row of the tab just opened into view, its first control
   * focused, once it is drawn (a list may still be reading). The look stops
   * with the panel: a look left running outlives the window it was scheduled
   * on and throws once the panel's window is gone (#6986). */
  const revealTimer = useRef<number | null>(null);
  const revealLater = (selector: string) => {
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    let tries = 0;
    const look = () => {
      revealTimer.current = null;
      const row = dialogRef.current?.querySelector<HTMLElement>(selector);
      if (row) {
        row.scrollIntoView?.({ block: "center" });
        const control = row.querySelector<HTMLElement>("button:not([disabled]), a[href], input:not([disabled])");
        (control ?? row).focus?.({ preventScroll: true });
        return;
      }
      tries += 1;
      if (tries < 40) revealTimer.current = window.setTimeout(look, 100);
    };
    revealTimer.current = window.setTimeout(look, 0);
  };
  useEffect(() => () => { if (revealTimer.current !== null) window.clearTimeout(revealTimer.current); }, []);

  useEffect(() => {
    const depth = stack.length - 1;
    const before = lastDepth.current;
    lastDepth.current = depth;
    if (depth > before) { openers.current[depth] = lastRow.current ?? ""; return; }
    if (depth < before) {
      const selector = openers.current[before];
      openers.current.length = depth + 1;
      if (selector) revealLater(selector);
    }
    // revealLater only reads the dialog
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stack.length]);

  // Focus and keys (centred modal, decided exception like Settings): Escape
  // steps back one page (the Bots tab's own steps first), then closes;
  // Cmd+[ steps back and never closes. A search with text takes Escape
  // first: it empties (ConnectAppsSearch). Tab stays inside the dialog.
  const pageRef = useRef(page);
  pageRef.current = page;
  const botsTabRef = useRef(false);
  botsTabRef.current = tab === "bots" && page.page === "main" && search.trim() === "";
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const depthRef = useRef(stack.length - 1);
  depthRef.current = stack.length - 1;
  useEffect(() => {
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) ?? []);
    (dialog?.querySelector<HTMLElement>("input") ?? focusable()[0] ?? dialog)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (imeComposing(event)) return;
      if (event.key === "Escape" || isBackShortcut(event)) {
        // The catalog menu handles Escape on window after the panel.
        if (event.key === "Escape" && dialog?.querySelector('[data-plugins-more-button][aria-expanded="true"]')) return;
        // A dialog opened inside this one (Browse Bots' confirmations) owns its keys.
        const nested = dialog?.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
        if (event.defaultPrevented || (nested && nested.getClientRects().length > 0)) return;
        if (document.body.querySelector("[data-data-center-dialog]")) return;
        event.preventDefault();
        // [M-20261211-003] Escape goes back, then closes: a view past the
        // catalog (the manage page, Pages, Sources, Bots at its home) goes
        // back to it first
        const innerBack = () => {
          if (botsTabRef.current && (botsBack.current?.() ?? false)) return true;
          if (depthRef.current > 0 || tabRef.current === "discover") return false;
          setTab(tabRef.current === "pages" || tabRef.current === "sources" || tabRef.current === "bots" ? homeView.current : "discover");
          return true;
        };
        const action = pageKeyAction(event, { depth: depthRef.current, innerBack });
        // nothing of its own to step back from: the window's history (#9858)
        if (!action && historyTakesBack(event)) return;
        if (action === "back") back();
        else if (action === "close") close();
        return;
      }
      // a page (the Claude layout) keeps no focus to itself
      if (event.key !== "Tab" || !dialog || dialog.getAttribute("aria-modal") !== "true") return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items.at(-1)!;
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      returnFocus?.focus();
    };
  }, [back, close]);

  // The bot scope reads the same marketplaces through the bot: installed
  // there means on that bot.
  const shownMarketplaces = useMemo<MarketplaceListing[] | null>(
    () => (scope !== "workspace" ? (scopedPluginView ? botScopeMarketplaces(scopedPluginView) : null) : marketplaces),
    [scope, scopedPluginView, marketplaces],
  );
  const grokConfigured = grokProviderConfigured(state.instances);
  const [tailscaleView, setTailscaleView] = useState<BotTailscaleView | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetchBotTailscale()
      .then((view) => { if (!cancelled) setTailscaleView(view); })
      .catch(() => { /* row stays available; the page loads its own error */ });
    return () => { cancelled = true; };
  }, []);
  const locale = useActiveLocale();
  const items = useMemo(() => buildPluginItems({
    servers: mcp.servers,
    // Keep the server text for listings this client has never translated.
    featured: featured?.map((listing) => {
      const key = `connectApps.catalogDescription.${listing.id}` as LocaleKey;
      return { ...listing, description: tIn(locale, key) ?? listing.description };
    }),
    skills,
    marketplaces: shownMarketplaces,
    whop: { description: t("whop.description"), server: mcp.whopServer?.name, connected: mcp.whopConnected },
    tailscale: {
      description: t("connectApps.tailscale.rowDescription"),
      connected: tailscaleView?.phase === "connected",
      pending: tailscaleView?.phase === "pending_approval" || tailscaleView?.phase === "joining",
    },
    grok: grokConfigured ? { connectors: GROK_CLOUD_CONNECTORS, description: t("connectApps.grok.description") } : null,
  }), [locale, mcp.servers, featured, skills, shownMarketplaces, mcp.whopServer?.name, mcp.whopConnected, grokConfigured, tailscaleView?.phase]);
  // For a bot, only marketplace plugins: apps, servers and skills are the
  // workspace's (a bot chooses among them in its own Access). Tailscale is
  // person-scoped (sealed vault + bot computer join), so it stays visible
  // under Me and workspace.
  const scopedItems = useMemo(() => {
    if (scope === "workspace") return items;
    return items.filter((item) =>
      item.key === TAILSCALE_KEY
      || item.kind === "plugin"
      || (scope === "me" && item.kind === "skill"));
  }, [scope, items]);

  const refreshAll = () => {
    void mcp.load(true);
    void loadFeatured();
    void loadSkills();
    void loadMarketplaces();
    void loadBotView();
    void loadPersonalView();
  };
  const refreshing = mcp.busy === "load";

  /** A tab: that tab's list (a page opened from a tab closes). The search
   * belongs to the catalog. Leaving it with text would hide every page,
   * and the manage page has no field to empty it. */
  const chooseTab = (next: ConnectAppsTab) => {
    setStack([{ page: "main" }]);
    setTab(next);
    viewChosen.current = true;
    if (next !== "discover") {
      setSearch("");
      setActiveResult(-1);
    }
  };
  /** The section a page was opened from, for its back crumb. The list itself
   * shows every section. */
  const setKind = (next: ConnectAppsKind) => {
    setKindState(next);
  };

  return {
    state, dispatch, flushBotPatches, dialogRef, mcp, stack, setStack, page, push, popTo, showDetail, botsBack,
    botSources, botFocus, setBotFocus, search, setSearch, openedGroups, setOpenedGroups,
    activeResult, setActiveResult, filter, setFilter, type, setType, tab, setTab,
    harness, claudeConnectors, ownerOrAdmin, libraryEditor,
    perspicaxOrg, organization, mayManageOrganization, featured, setFeatured, dataCenterFor, setDataCenterFor,
    macAppsVisible, macAppsSetup, skills, setSkills, installing, markInstalling, itemErrors, setItemError, justAdded, markJustAdded, panelError, setPanelError,
    mcpAccountDraft, setMcpAccountDraft, marketplaces, setMarketplaces, officialErrors, marketBusy, setMarketBusy,
    marketError, setMarketError, marketNeedsToken, setMarketNeedsToken, panelNotice, setPanelNotice,
    workspaceMarkets, scopeBot, scopeBotId, setScopeChoice, scope, botView, personalView,
    scopedPluginView, scopedPluginTarget, scopedPluginName, setScopedPluginView, orgRevision, botCapabilities,
    botBusy, setBotBusy, loadFeatured, skillBots, skillsRoute, loadSkills, loadMarketplaces, loadBotView,
    loadPersonalView, close, skillsLibraryOn, back, revealLater, shownMarketplaces, grokConfigured,
    tailscaleView, setTailscaleView, items, scopedItems, refreshAll, refreshing, chooseTab,
    kind, setKind, viewChosen, homeView: homeView.current,
    connectedOnly, toggleConnected,
  };
}

export type PluginsPanelState = ReturnType<typeof usePluginsPanelState>;
