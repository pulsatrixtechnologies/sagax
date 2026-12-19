/** The page's data schedule (#6378), composed from the host. Pure move
 * from server/index.ts: the pages, their people and the live streams come
 * through the leaf host; the refresher itself is server/pages/page-data-refresh.ts. */
import type { RequestAuth } from "../auth/request-auth.ts";
import type { SessionRecord } from "../auth/sessions.ts";
import type { PageDataApprovals } from "../pages/page-data-approvals.ts";
import { createPageDataRefresh, type PageConnectorRead, type PageDataRefreshTarget } from "../pages/page-data-refresh.ts";
import { createPageDataEvents } from "../pages/page-data-events.ts";
import type { PageLive } from "../pages/page-live.ts";
import { pageDataChanged } from "../../shared/page-changed.ts";
import type { PageSources } from "../pages/page-sources.ts";
import type { PageRecord, PublishedPages } from "../pages/published-pages.ts";
import { runPageConnectorCall, type PageCapCallDeps } from "../routes/page-cap-calls.ts";
import type { CustomRule } from "../../shared/custom-rules.ts";
import { reviewCustomRules } from "../rules/custom-rules-review.ts";

/** What the schedule reads of the host (bindLeafHost in server/index.ts). */
export interface Host {
  IDENTITY: { kind: string };
  localPrincipalId(): string;
  sessions: { forPrincipal(principalId: string): readonly SessionRecord[] };
  principals: { byId(id: string): { disabledAt?: unknown; consoleDisabled?: unknown } | null | undefined };
  publishedPages: Pick<PublishedPages, "list" | "get" | "capabilities" | "setDataRefresh">;
  pageSources: Pick<PageSources, "get">;
  pageDataApprovals: PageDataApprovals;
  pageLive: Pick<PageLive, "people" | "data" | "connector" | "isOpen">;
  /** The app's live stream (/api/events): the page.changed frame (shared/page-changed.ts). */
  broadcast?(frame: Record<string, unknown>): void;
  customRules: { orgRules(): readonly CustomRule[] };
  /** The reader's own connectors, as a page calls them (server/index.ts). */
  pageReaderConnectors: NonNullable<PageCapCallDeps["connectors"]>;
}

/** The organization's Deny and Ask first for one call a page makes (a data
 * read, a model question, a scheduled read), in the reader's context: no bot
 * of the page's owner is named (an organization rule applies to every bot and
 * person). One function for the page's routes and its schedule (moved from
 * server/index.ts). */
export function pageOrgRule(rules: readonly CustomRule[], call: { tool: string; mcpTool: string; summary: string; input: string; readOnly: boolean }): "deny" | "ask" | "none" {
  const enabled = rules.filter((rule) => rule.enabled);
  if (!enabled.length) return "none";
  const { decision } = reviewCustomRules(enabled, { tool: call.tool, mcpTool: call.mcpTool, summary: call.summary, input: call.input, hints: { readOnly: call.readOnly } }, "");
  return decision.kind === "deny" ? "deny" : decision.kind === "ask" ? "ask" : "none";
}

/** The page's declared data on an interval, as the person who owns the
 * schedule, a source whether or not that page is open. The same declared
 * sources and the same bounds as their open page's reads: the organization's
 * Deny and Ask first in the person's context, their recorded answer, and the
 * very source.read with the person's own session. A declared connector read
 * is the call their page last made for that tool, through the page's own
 * connector path (runPageConnectorCall) with no card, and only while that
 * person has the page open. The last run and the last error are the page's
 * own (dataRefresh), shown to them in the page list. Declared sources only; a tool of the page that has no source never
 * runs here.
 *
 * The person's session comes from the session registry: their own live
 * durable session (never a secret, only who it is). Without one (nobody
 * signed in since the last restart) the schedule stays idle and its next
 * run picks it up. */
export function createPageDataRefreshHost(getHost: () => Host) {
  function pageDataRefreshAuth(ownerId: string | undefined): { auth: RequestAuth; person: string } | null {
    const { IDENTITY, localPrincipalId, sessions } = getHost();
    const person = IDENTITY.kind === "perspicax" ? ownerId?.trim() || undefined : localPrincipalId();
    if (!person) return null;
    const session = sessions.forPrincipal(person)[0];
    if (!session) return null;
    return { auth: { kind: "session", session, via: "cookie", scopes: ["client"] }, person };
  }
  /** Whether a page's person is still a person here (as its data reads ask). */
  function pageDataRefreshOwnerActive(page: PageRecord): boolean {
    const { IDENTITY, principals } = getHost();
    if (IDENTITY.kind !== "perspicax" || !page.ownerId) return true;
    const person = principals.byId(page.ownerId);
    return Boolean(person && person.disabledAt === undefined && !person.consoleDisabled);
  }
  /** One connector read of the page's person, through the page's own path:
   * their verdict, their Ask first answer (no card), the same journal. */
  async function readConnector(target: PageDataRefreshTarget, read: PageConnectorRead): Promise<"ok" | "waiting"> {
    const { publishedPages, pageDataApprovals, pageReaderConnectors } = getHost();
    const viewer = read.by === "owner" ? { computerOwner: true } : { principalId: read.by, computerOwner: false };
    const outcome = await runPageConnectorCall({ connectors: pageReaderConnectors, approvals: pageDataApprovals }, {
      caps: publishedPages.capabilities(target.id, target.version),
      version: target.version,
      scopeId: target.id,
      person: read.by,
      viewer,
      lang: "en",
      unattended: true,
    }, { connector: read.connector, tool: read.tool, arguments: read.arguments, click: false });
    if (outcome.kind === "ok") return "ok";
    if (outcome.kind === "ask" || outcome.code === "ask_first") return "waiting";
    const said = typeof outcome.extra?.error === "string" ? outcome.extra.error : `${read.connector} could not be read now.`;
    throw Object.assign(new Error(said), { code: outcome.code, reason: outcome.extra?.reason });
  }
  /** Tell the page's open bars what was read again: the app's live stream
   * carries the frame and each of the page's person's open bars gets its
   * `data` events, so the open page reads the new data on its own. No model
   * turn. Used by the schedule's runs and by the data-change events (#8509). */
  function announce(pageId: string): void {
    const { IDENTITY, publishedPages, pageLive } = getHost();
    const page = publishedPages.get(pageId);
    const owner = (IDENTITY.kind === "perspicax" ? page?.ownerId ?? "" : "owner").toLowerCase();
    const caps = publishedPages.capabilities(pageId);
    const sources = caps?.data ?? [];
    const connectors = [...new Set([...Object.keys(caps?.connectors ?? {}), ...(caps?.actions?.length ? ["perspicax"] : [])])];
    // the person's pages open in the app, its windows and the phones (D-20261210-026)
    if (sources.length || connectors.length) getHost().broadcast?.({ ...pageDataChanged(pageId, { sources, connectors, ...(page?.ownerId ? { audience: page.ownerId } : {}) }) });
    for (const entry of pageLive.people(pageId)) {
      if (owner && entry.id.toLowerCase() !== owner) continue;
      for (const name of sources) pageLive.data(pageId, entry.id, name);
      for (const connector of connectors) pageLive.connector(pageId, entry.id, connector);
    }
  }

  function pageDataRefresh() {
    const host = getHost();
    const { publishedPages, pageSources, pageDataApprovals, pageLive } = host;
    const refresher = createPageDataRefresh({
      targets: () => publishedPages.list(undefined).map((page): PageDataRefreshTarget => {
        const identity = pageDataRefreshAuth(page.ownerId);
        const active = page.status === "published" && page.currentVersion !== null
          && (page.expiresAt === null || page.expiresAt > Date.now())
          && pageDataRefreshOwnerActive(page);
        const caps = publishedPages.capabilities(page.id);
        return {
          id: page.id,
          dataRefresh: page.dataRefresh ?? null,
          person: identity?.person ?? page.ownerId ?? "owner",
          version: page.currentVersion ?? 0,
          botId: page.botId,
          active,
          declared: caps?.data ?? [],
          ...(caps?.connectors ? { connectors: caps.connectors } : {}),
          auth: identity?.auth ?? null,
        };
      }),
      save: (pageId, record) => { publishedPages.setDataRefresh(pageId, record); },
      orgRule: (_auth, name) => pageOrgRule(host.customRules.orgRules(), { tool: "page_data", mcpTool: `page_data_${String(name).replace(/-/g, "_")}`, summary: `A page reads ${String(name)} on its interval for its person`, input: JSON.stringify({ source: name }), readOnly: true }),
      allowed: (ask) => pageDataApprovals.allowed(ask),
      read: (auth, input) => {
        const source = pageSources.get(input.name);
        if (!source) return Promise.reject(new Error("This app declares a source that is gone."));
        return source.read(auth as RequestAuth, { params: {}, fresh: true, page: { id: input.pageId, botId: input.botId } });
      },
      readConnector,
      // a connector read only for the person's open page, which reads it again
      isOpen: (pageId, person) => pageLive.isOpen(pageId, person),
      // an interval run gives every open bar of that person's page its `data`
      // and `connector` events, so the open page reads the refreshed data on
      // its own. Refresh now: the bar that clicked tells its page itself.
      onChange: ({ pageId, via }) => {
        if (via !== "interval") return;
        announce(pageId);
      },
      log: (line) => console.warn(line),
    });
    return refresher;
  }
  return { pageDataRefresh, announce };
}

/** The schedule, composed once from the composition root. It has no timer
 * of its own: the pages' one refresher (page-source-refresh.ts) runs its
 * pass (M-20261210-003). */
export function composePageDataRefresh(getHost: () => Host, options: { debounceMs?: number } = {}) {
  // #8509: the data-change events' bus lives here, created once at composition
  // (server/index.ts stays within its size pin) and returned to the root.
  const pageDataEvents = createPageDataEvents(options);
  const { pageDataRefresh: makeRefresher, announce } = createPageDataRefreshHost(getHost);
  // a data-change event (GitHub first) announces the pages that
  // declare that source, on the spot and with no model turn.
  pageDataEvents.subscribe((change) => {
    for (const page of getHost().publishedPages.list(undefined)) {
      if (!getHost().publishedPages.capabilities(page.id)?.data?.includes(change.source)) continue;
      announce(page.id);
    }
  });
  return { pageDataEvents, pageDataRefresh: makeRefresher() };
}
