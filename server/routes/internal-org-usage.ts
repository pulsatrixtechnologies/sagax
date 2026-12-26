// GET /api/internal/org-usage: the `org_usage` tool of the agents server
// (#9762).
//
// What the organization, a team or a person used and spent, for the person
// the turn works for and no one else: read from the capability the internal
// block already checked, never from the request. The reach is the one that
// person already has. An admin, or a holder of usage.view, reads the whole
// ledger as GET /api/usage gives it; a manager their teams, by the rule of
// the organization console (org-admin-routes.ts usageInReach); anyone else
// their own turns, the ones Settings > Usage shows them (usageRowsFor).
// Asking for more than that answers with what the person may read, and says
// so. The spending limit is the organization's: only who reads the whole
// ledger gets it. It only reads.
import { readableOr } from "../../shared/human-id.ts";
import { usageByPerson } from "../org/org-admin-people.ts";
import { usageInReach } from "../org/org-admin-routes.ts";
import { NO_ORGANIZATION } from "../org/org-routes.ts";
import { orgUsageSpeaker, parseUsageRange, summarizeUsage, usageRowsFor, type UsageGroup, type UsageRow } from "../usage/usage-ledger.ts";
import type { InternalRouteHandler } from "./internal-route.ts";
import { PASS } from "./table.ts";

const DAY_MS = 24 * 60 * 60_000;
const SCOPES = ["organization", "team", "own"] as const;
type OrgUsageScope = (typeof SCOPES)[number];
/** The most lines of each breakdown, largest first. */
const TOP = 10;

/** What this person may read. */
export interface OrgUsageReader {
  principalId: string;
  email?: string;
  /** The whole ledger: an admin, or usage.view. */
  organization: boolean;
  /** The people of their teams; null when they have no team to read. */
  team: ReadonlySet<string> | null;
}

export interface OrgUsageRouteDeps {
  organization(): boolean;
  ownsThread(botId: string, threadId: string): boolean;
  /** The person the turn works for (principal id), "" for nobody. */
  principal(threadId: string, botId: string): string;
  /** A turn an outside message drives: no member of the organization asks. */
  confined(threadId: string): boolean;
  /** Null when this person is not an active member. */
  reader(principalId: string): OrgUsageReader | null;
  rows(range: { from: Date; to: Date }): UsageRow[];
  /** The ledger as this person reads other people's private chats: one total
   * per person and month (usage/surface-usage.ts). */
  shared(rows: UsageRow[], range: { from: Date; to: Date }, principalId: string): UsageRow[];
  /** The organization's monthly spending limit, null when none is enforced. */
  monthlyLimitUsd(): number | null;
  personName(principalId: string): string;
  now?(): Date;
}

const dayOf = (at: Date) => at.toISOString().slice(0, 10);
const cents = (value: number) => Math.round(value * 100) / 100;

/** This month so far and where its pace leads: the spend divided by the time
 * elapsed, once a day of it has passed. */
function monthOutlook(spentUsd: number, limitUsd: number | null, now: Date) {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const length = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - start;
  const elapsed = now.getTime() - start;
  const projected = elapsed >= DAY_MS ? spentUsd * (length / elapsed) : null;
  return {
    month: dayOf(now).slice(0, 7),
    spentUsd: cents(spentUsd),
    ...(projected === null ? {} : { projectedUsd: cents(projected) }),
    ...(limitUsd === null ? {} : {
      limitUsd,
      ...(spentUsd >= limitUsd ? { exceeded: true }
        : projected !== null && projected > limitUsd ? { limitReachedOn: dayOf(new Date(start + elapsed * (limitUsd / spentUsd))) } : {}),
    }),
  };
}

const line = (group: UsageGroup, fallback: string) => ({ name: readableOr(group.label, fallback), turns: group.turns, costUsd: group.costUsd === null ? null : cents(group.costUsd) });

export function createInternalOrgUsageRoutes(deps: OrgUsageRouteDeps): InternalRouteHandler {
  return async ({ res, url, path, method, json, capability }) => {
    if (!(method === "GET" && path === "/api/internal/org-usage")) return PASS;
    const { botId, threadId } = capability;
    if (!deps.ownsThread(botId, threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
    if (!deps.organization()) return json(res, 404, { ...NO_ORGANIZATION });
    const principalId = deps.confined(threadId) ? "" : deps.principal(threadId, botId).trim().toLowerCase();
    const reader = principalId ? deps.reader(principalId) : null;
    if (!reader) {
      return json(res, 403, { error: "No active member of the organization speaks in this turn, so its usage cannot be read.", code: "not_a_member" });
    }
    const now = deps.now?.() ?? new Date();
    const query = url?.searchParams ?? new URLSearchParams();
    const range = parseUsageRange(query.get("from"), query.get("to"), now);
    if (!range) return json(res, 400, { error: "from and to must be YYYY-MM-DD, from no later than to, at most a year apart" });
    const asked = (query.get("scope") ?? (reader.organization ? "organization" : reader.team ? "team" : "own")) as OrgUsageScope;
    if (!SCOPES.includes(asked)) return json(res, 400, { error: `scope must be one of ${SCOPES.join(", ")}` });
    const scope: OrgUsageScope = asked === "organization" && reader.organization ? "organization" : asked !== "own" && reader.team ? "team" : "own";

    const inTeam = usageInReach(reader.team ?? new Set());
    const read = (period: { from: Date; to: Date }): UsageRow[] => {
      const all = deps.rows(period);
      if (scope === "own") return usageRowsFor(all, { kind: "person", principalId: reader.principalId, ...(reader.email ? { email: reader.email } : {}) });
      const shared = deps.shared(all, period, reader.principalId);
      return scope === "organization" ? shared : shared.filter((row) => inTeam({ speaker: orgUsageSpeaker(row), ownerPrincipalId: row.ownerPrincipalId || null }));
    };
    const rows = read(range);
    const { total, groups: bots } = summarizeUsage(rows, "bot");
    const month = summarizeUsage(read({ from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), to: now }), "model").total;
    // People the directory cannot name share one line.
    const people = new Map<string, { name: string; turns: number; costUsd: number | null }>();
    if (scope !== "own") {
      for (const [id, spent] of usageByPerson(rows)) {
        const name = readableOr(deps.personName(id), "Unknown person");
        const entry = people.get(name === "Unknown person" ? "" : id) ?? { name, turns: 0, costUsd: null };
        entry.turns += spent.turns;
        if (spent.costUsd !== null) entry.costUsd = cents((entry.costUsd ?? 0) + spent.costUsd);
        people.set(name === "Unknown person" ? "" : id, entry);
      }
    }
    return json(res, 200, {
      scope,
      ...(asked === scope ? {} : { asked }),
      // A folded private chat (foldSurfaceUsage) names no conversation: one row
      // stands for a whole month of turns, so the counts are a minimum.
      ...(rows.some((row) => row.surface === true && !row.threadId) ? { privateChatTotals: true } : {}),
      from: dayOf(range.from),
      to: dayOf(range.to),
      total: {
        turns: total.turns, inputTokens: total.input, outputTokens: total.output, costUsd: total.costUsd === null ? null : cents(total.costUsd),
        ...(total.estimatedUsd === null ? {} : { estimatedUsd: cents(total.estimatedUsd) }), unpriced: total.unpriced,
      },
      month: monthOutlook(month.costUsd ?? 0, scope === "organization" ? deps.monthlyLimitUsd() : null, now),
      bots: bots.slice(0, TOP).map((group) => line(group, "Unnamed bot")),
      models: summarizeUsage(rows, "model").groups.slice(0, TOP).map((group) => line(group, "Unknown model")),
      ...(scope === "own" ? {} : { people: [...people.values()].sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || b.turns - a.turns).slice(0, TOP) }),
    });
  };
}
