// @ts-nocheck
/** The page's data schedule (#6378), composed from the host. Pure move
 * from server/index.ts: the pages, their people and the live streams come
 * through the leaf host; the refresher itself is server/pages/page-data-refresh.ts. */
import { createPageDataRefresh } from "../pages/page-data-refresh.ts";
import { reviewCustomRules } from "../rules/custom-rules-review.ts";

export type Host = Record<string, any>;

/** The page's declared data on an interval, as the person who owns the
 * schedule, whether or not that page is open. The same declared sources and
 * the same bounds as their open page's reads: the organization's Deny and
 * Ask first in the person's context, their recorded answer, and the very
 * source.read with the person's own session. The last run and the last
 * error are the page's own (dataRefresh), shown to them in the page list.
 * Declared sources only; a tool of the page that has no source never runs
 * here.
 *
 * The person's session comes from the session registry: their own live
 * durable session (never a secret, only who it is). Without one (nobody
 * signed in since the last restart) the schedule stays idle and its next
 * run picks it up. */
export function createPageDataRefreshHost(getHost: () => Host) {
function pageDataRefreshAuth(ownerId) {
  const { IDENTITY, localPrincipalId, sessions } = getHost();
  const person = IDENTITY.kind === "perspicax" ? ownerId?.trim() || undefined : localPrincipalId();
  if (!person) return null;
  const session = sessions.forPrincipal(person)[0];
  if (!session) return null;
  return { auth: { kind: "session", session, via: "cookie", scopes: ["client"] }, person: person };
}
/** Whether a page's person is still a person here (as its data reads ask). */
function pageDataRefreshOwnerActive(page) {
  const { IDENTITY, principals } = getHost();
  if (IDENTITY.kind !== "perspicax" || !page.ownerId) return true;
  const person = principals.byId(page.ownerId);
  return Boolean(person && person.disabledAt === undefined && !person.consoleDisabled);
}
function pageDataRefresh() {
  const host = getHost();
  const { publishedPages, pageSources, pageDataApprovals, pageLive } = host;
  const refresher = createPageDataRefresh({
    targets: () => publishedPages.list(undefined).map((page) => {
      const identity = pageDataRefreshAuth(page.ownerId);
      const active = page.status === "published" && page.currentVersion !== null
        && (page.expiresAt === null || page.expiresAt > Date.now())
        && pageDataRefreshOwnerActive(page);
      return {
        id: page.id,
        dataRefresh: page.dataRefresh,
        person: identity?.person ?? page.ownerId ?? "owner",
        version: page.currentVersion ?? 0,
        botId: page.botId,
        active,
        declared: publishedPages.capabilities(page.id)?.data ?? [],
        auth: identity?.auth ?? null,
      };
    }),
    save: (pageId, record) => { publishedPages.setDataRefresh(pageId, record); },
    orgRule: (auth, name) => {
      const { customRules } = host;
      const rules = customRules.orgRules().filter((rule) => rule.enabled);
      if (!rules.length) return "none";
      const { decision } = reviewCustomRules(rules, { tool: "page_data", mcpTool: `page_data_${String(name).replace(/-/g, "_")}`, summary: `A page reads ${String(name)} on its interval for its person`, input: JSON.stringify({ source: name }), hints: { readOnly: true } }, "");
      return decision.kind === "deny" ? "deny" : decision.kind === "ask" ? "ask" : "none";
    },
    allowed: (ask) => pageDataApprovals.allowed(ask),
    read: (auth, input) => {
      const source = pageSources.get(input.name);
      if (!source) return Promise.reject(new Error("This page declares a source that is gone."));
      return source.read(auth, { params: {}, fresh: true, page: { id: input.pageId, botId: input.botId } });
    },
    // a run gives every open bar of that person's page its `data` event, so
    // the open page reads the refreshed data on its own
    onChange: ({ kind, pageId }) => {
      if (kind !== "run") return;
      const { IDENTITY } = host;
      const page = publishedPages.get(pageId);
      const owner = (IDENTITY.kind === "perspicax" ? page?.ownerId ?? "" : "owner").toLowerCase();
      for (const entry of pageLive.people(pageId)) {
        if (owner && entry.id.toLowerCase() !== owner) continue;
        for (const name of publishedPages.capabilities(pageId)?.data ?? []) pageLive.data(pageId, entry.id, name);
      }
    },
    log: (line) => console.warn(line),
  });
  refresher.start();
  return refresher;
}
  return { pageDataRefresh };
}

/** Starts the schedule once, from the composition root. */
export function startPageDataRefresh(getHost: () => Host) {
  return createPageDataRefreshHost(getHost).pageDataRefresh();
}