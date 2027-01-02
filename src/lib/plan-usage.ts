import { refusalCode, refusalReason } from "../../shared/plan-refusal";
// Settings > Usage > Plan usage: the rows GET /api/plan-usage returns, one
// state per row (server/usage/plan-usage.ts). Pure, so the card's states are
// tested without a server.
import { t } from "@/lib/i18n";
import { accountIdentityKey } from "../../shared/account-identity";

/** How often GET /api/plan-usage is read again in the background (the chat
 * bar's notices, the menu bar's icon). One minute is kept for a usage detail
 * that is open (D-20261125-014). */
export const PLAN_USAGE_REFRESH_MS = 10 * 60_000;

export interface PlanWindow {
  available: boolean;
  remainingPercent: number | null;
  usedPercent: number | null;
  resetsAt: string | null;
  /** The short window's length in hours, as the vendor sets it (#4418).
   * Absent from the week and from older servers (then five). */
  hours?: number;
}

export interface PlanExtra {
  label: string;
  remainingPercent: number;
  usedPercent: number;
  resetsAt: string | null;
  /** #9350: the account's monthly allowance, drawn in its rows; other
   * extras (a model's slice) stay out of the rows. Absent on older servers. */
  monthly?: boolean;
}

export interface PlanModelUsage {
  name: string;
  windows: PlanExtra[];
}

export type PlanRowState = "windows" | "no-windows" | "signed-out" | "error";

export type PlanFailure =
  | { kind: "network"; code?: string }
  | { kind: "timeout"; seconds?: number }
  | { kind: "http"; code?: import("../../shared/plan-refusal.ts").RefusalCode; reconnect?: boolean; status: number; retryAfterSeconds?: number }
  | { kind: "unexpected" }
  | { kind: "renewing" }
  | { kind: "unreadable" };

/** What the server sends. `state`, `access`, `instanceId` and `failure` are
 * absent from servers older than this card; planRows derives them. */
export interface PlanProvider {
  creditBalance?: number | null;
  directPlan?: boolean;
  id: string;
  name: string;
  driver?: string;
  plan?: string | null;
  ok: boolean;
  error: string | null;
  state?: PlanRowState;
  access?: "subscription" | "api-key";
  instanceId?: string | null;
  /** Every instance the row stands for (folded on the same login). Absent
   * from servers older than #0867: then only `instanceId`. */
  instanceIds?: string[];
  failure?: PlanFailure | null;
  fiveHour?: PlanWindow;
  weekly?: PlanWindow;
  extra?: PlanExtra[];
  models?: PlanModelUsage[];
  /** Client side: this row's last read failed (`error`, `failure`) and the
   * windows are the ones of the last good read, taken at this time. */
  staleSince?: string;
}

export interface PlanUsageReport {
  fetchedAt?: string;
  providers: PlanProvider[];
}

/** One row as the card draws it. */
export interface PlanRow {
  creditBalance?: number | null;
  directPlan?: boolean;
  id: string;
  name: string;
  driver: string;
  plan: string | null;
  state: PlanRowState;
  access: "subscription" | "api-key";
  instanceId: string | null;
  /** `instanceId` plus the instances folded into this row because they read
   * the same login: a bot on any of them shows this row's limits. */
  instanceIds: string[];
  /** state error: the sentence to show. */
  message: string | null;
  /** The ids of every row folded into this one (same account name), the
   * favourite star matches any of them. */
  aliasIds?: string[];
  /** A failed refresh next to figures that are still shown: the short muted
   * line under the bars ("Claude is limiting requests, retrying shortly"). */
  note?: string | null;
  /** The time the shown figures were read, when the last refresh failed. */
  asOf?: string | null;
  reconnect?: boolean;
  /** The failure is a rate limit: the card retries by itself. */
  rateLimited?: boolean;
  fiveHour: PlanWindow;
  weekly: PlanWindow;
  extra: PlanExtra[];
  models: PlanModelUsage[];
}

const CLOSED: PlanWindow = { available: false, remainingPercent: null, usedPercent: null, resetsAt: null };

const PRODUCT: Record<string, string> = { claude: "Claude", codex: "Codex", grok: "Grok" };

function productName(row: Pick<PlanProvider, "driver" | "name">): string {
  return (row.driver && PRODUCT[row.driver]) || row.name;
}

/** An account row split for a list grouped by provider (M-20261204-030):
 * the provider's name, once, and the account's own label with no provider
 * prefix ("" when the row names nothing beyond its provider). A row whose
 * provider is not known is its own group, unnamed inside it. */
export function accountRowParts(row: Pick<PlanRow, "driver" | "name">): { provider: string; account: string } {
  const provider = PRODUCT[row.driver];
  if (!provider) return { provider: row.name, account: "" };
  const name = row.name.trim();
  const lead = provider.toLowerCase();
  const lower = name.toLowerCase();
  if (lower === lead) return { provider, account: "" };
  return { provider, account: lower.startsWith(`${lead} `) ? name.slice(lead.length).trim() : name };
}

/** An account row's name with its provider (#5342): "Claude · ada@acme.example",
 * so one address signed in at two providers reads as two accounts. Usage
 * limits and the account menu's Usage both draw it. A name that already
 * starts with its provider ("Claude", "Claude (API key)") and a row whose
 * provider is not known stay as they are. */
export function accountRowName(row: Pick<PlanRow, "driver" | "name" | "directPlan">): string {
  if (row.directPlan) return row.name;
  const provider = PRODUCT[row.driver];
  if (!provider) return row.name;
  const lead = provider.toLowerCase();
  const name = row.name.trim().toLowerCase();
  if (name === lead || name.startsWith(`${lead} `)) return row.name;
  return `${provider} · ${row.name}`;
}

/** Plan ids a provider sends that have a known name (lower case). Codex
 * reports the ChatGPT plan type, Claude its subscription type. Product
 * names: the same in every language. */
const PLAN_NAMES: Record<string, string> = {
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  prolite: "Pro Lite",
  pro_lite: "Pro Lite",
  max: "Max",
  max5x: "Max 5x",
  max_5x: "Max 5x",
  max20x: "Max 20x",
  max_20x: "Max 20x",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
  education: "Edu",
  supergrok: "SuperGrok",
  supergrok_heavy: "Ultra",
  supergrok_lite: "SuperGrok Lite",
  supergroklite: "SuperGrok Lite",
  ultra: "Ultra",
  premium: "Premium",
  premium_plus: "Premium+",
};

/** Words an id may lead with that name no plan (self_serve_business_...,
 * default_claude_max_20x). */
const PLAN_ID_PREFIX = /^(?:self_serve|default|claude|chatgpt|openai|grok|xai)[_-]+/;

/**
 * The plan as the person reads it, never a raw id (2026-11-03: "Codex
 * self_serve_business_prolite" was shown as is). A name the provider already
 * wrote for people ("Ultra") is kept. An id is looked up as sent,
 * then without its leading words; a Business or Enterprise id of any flavor
 * is that plan; anything else is cleaned and title-cased
 * ("team_annual" -> "Team Annual").
 */
export function humanPlanName(plan: string | null | undefined): string | null {
  const raw = plan?.trim();
  if (!raw) return null;
  // xAI still sends "Ultra" for the plan it now sells as Ultra
  if (/^super\s*grok[\s_-]*heavy$/i.test(raw)) return "Ultra";
  // spaces or capitals and no id separators: already a name
  if (!/[_]/.test(raw) && (/\s/.test(raw) || /[A-Z]/.test(raw))) return raw;
  let id = raw.toLowerCase().replace(/[\s.]+/g, "_");
  if (PLAN_NAMES[id]) return PLAN_NAMES[id]!;
  for (let stripped = id.replace(PLAN_ID_PREFIX, ""); stripped !== id && stripped; stripped = id.replace(PLAN_ID_PREFIX, "")) {
    id = stripped;
    if (PLAN_NAMES[id]) return PLAN_NAMES[id]!;
  }
  const words = id.split(/[_-]+/).filter(Boolean);
  if (words.includes("enterprise")) return "Enterprise";
  if (words.includes("business")) return "Business";
  if (words.length === 0) return null;
  return words.map((word) => PLAN_NAMES[word] ?? (/^\d/.test(word) ? word : word[0]!.toUpperCase() + word.slice(1))).join(" ");
}

/** The reason in the person's language. */
export function planFailureText(failure: PlanFailure): string {
  switch (failure.kind) {
    case "network": return failure.code ? t("planUsage.reason.networkCode", { code: failure.code }) : t("planUsage.reason.network");
    case "timeout": return t("planUsage.reason.timeout", { seconds: failure.seconds ?? 8 });
    case "unexpected": return t("planUsage.reason.unexpected");
    case "renewing": return t("planUsage.reason.renewing");
    case "unreadable": return t("planUsage.reason.unreadable");
    case "http":
      if (failure.status === 429) return t("planUsage.reason.rateLimited");
      if (failure.status === 403) return t("planUsage.reason.forbidden");
      if (failure.status >= 500) return t("planUsage.reason.server", { status: failure.status });
      return t("planUsage.reason.status", { status: failure.status });
  }
}

/** The short muted line of a failed read: a rate limit said plainly, any
 * other failure as "Could not reach Claude: <reason>". */
function failureNote(name: string, failure: PlanFailure): string {
  if (failure.kind === "http" && failure.status === 429) return t("planUsage.note.rateLimited", { name });
  return t("planUsage.couldNotReach", { name, reason: planFailureText(failure) });
}

/** A row from a server older than this card: its state from ok and error.
 * "Sign in again in X" was its only way to say a login was missing. */
function legacyState(provider: PlanProvider): PlanRowState {
  if (provider.ok) return "windows";
  return /^sign in again\b/i.test(provider.error ?? "") ? "signed-out" : "error";
}

function rowOf(provider: PlanProvider): PlanRow {
  const refused = provider.failure?.kind === "http" && provider.failure.reconnect !== undefined ? provider.failure : null;
  const state = provider.state === "signed-out" && refused ? "error" : provider.state ?? legacyState(provider);
  const access = provider.access ?? "subscription";
  const name = productName(provider);
  let message: string | null = null;
  if (state === "error") {
    message = provider.failure
      ? t("planUsage.couldNotReach", { name, reason: planFailureText(provider.failure) })
      : provider.error || t("planUsage.fetchError");
  }
  const failedNow = state === "windows" && !!provider.staleSince;
  const failure = provider.failure ?? null;
  if (failedNow) message = failure ? failureNote(name, failure) : provider.error || t("planUsage.fetchError");
  else if (state === "error" && failure?.kind === "http" && failure.status === 429) message = failureNote(name, failure);
  const code = refusalCode(refused?.code);
  // without a known reason, the status already says it: rate limited, service error, access refused
  if (refused && (refused.reconnect || (code && !(refused.status === 429 && refusalReason(code) === "rate")))) {
    const reason = refused.reconnect || !code ? t("planUsage.reason.signin")
      : refusalReason(code) === "permission" ? t("planUsage.reason.permission")
      : refusalReason(code) === "limit" ? t("usageDetail.limitReached")
      : refusalReason(code) === "rate" ? t("planUsage.reason.throttled")
      : refusalReason(code) === "service" ? t("planUsage.reason.service")
      : t("planUsage.reason.request");
    message = t("planUsage.couldNotReach", { name, reason: reason + " (" + [refused.status, code].filter(Boolean).join(", ") + ")" });
  }
  return {
    ...(refused?.reconnect ? { reconnect: true } : {}),
    id: provider.id,
    creditBalance: !provider.staleSince && provider.ok && typeof provider.creditBalance === "number"
      && Number.isFinite(provider.creditBalance) && provider.creditBalance >= 0 ? provider.creditBalance : null,
    ...(provider.directPlan ? { directPlan: true } : {}),
    aliasIds: [provider.id],
    note: failedNow ? message : null,
    asOf: failedNow ? provider.staleSince ?? null : null,
    rateLimited: (state === "error" || failedNow) && failure?.kind === "http" && failure.status === 429,
    name: access === "api-key" ? t("planUsage.apiKeyName", { name }) : provider.state ? provider.name : name,
    driver: provider.driver ?? "",
    plan: humanPlanName(provider.plan),
    state,
    access,
    instanceId: provider.instanceId ?? null,
    instanceIds: provider.instanceIds?.length ? provider.instanceIds : provider.instanceId ? [provider.instanceId] : [],
    message: failedNow ? null : message,
    fiveHour: provider.fiveHour ?? CLOSED,
    weekly: provider.weekly ?? CLOSED,
    extra: provider.extra ?? [],
    models: provider.models ?? [],
  };
}

function sameOutcome(a: PlanRow, b: PlanRow): boolean {
  if (a.directPlan || b.directPlan) return a.id === b.id;
  const outcome = (row: PlanRow) => JSON.stringify([row.state, row.message, row.plan, row.fiveHour, row.weekly, row.extra, row.models, row.creditBalance]);
  return a.driver === b.driver && a.access === b.access && outcome(a) === outcome(b);
}

/** The rows to draw: one per provider. Rows of the same provider with the
 * same outcome are one row (an older server listed "Codex" and "ChatGPT
 * plan", which read the same login), and the subscription rows come before
 * the API-key rows. */
export function planRows(report: PlanUsageReport | null): PlanRow[] {
  // a report the server did not shape (an empty answer) draws nothing
  if (!report || !Array.isArray(report.providers)) return [];
  const rows: PlanRow[] = [];
  for (const provider of report.providers) {
    const row = rowOf(provider);
    if (rows.some((kept) => sameOutcome(kept, row))) continue;
    rows.push(row);
  }
  return [...rows.filter((row) => row.access !== "api-key"), ...rows.filter((row) => row.access === "api-key")];
}

/** The last good read of a row: its figures and when they were read. */
export type KnownRow = { provider: PlanProvider; at: string };

/** A row whose read failed after one that worked keeps the last figures, marked
 * with the time they were read; `known` holds the last good row of each id.
 * Settings > Usage, and every reader of the viewer's reports
 * (src/state/plan-reports.ts: the usage pill, the account menu, #8292). */
export function keepLastFigures(report: PlanUsageReport, known: Map<string, KnownRow>, at = report.fetchedAt ?? new Date().toISOString()): PlanUsageReport {
  if (!Array.isArray(report.providers)) return report;
  const providers = report.providers.map((provider) => {
    if (provider.state === "windows" || (provider.state === undefined && provider.ok)) {
      known.set(provider.id, { provider, at });
      return provider;
    }
    const before = provider.state === "error" ? known.get(provider.id) : undefined;
    if (!before) return provider;
    return { ...before.provider, ok: true, error: provider.error, failure: provider.failure ?? null, staleSince: before.at };
  });
  return { ...report, providers };
}

/** Rows with windows to meter (sidebar Usage %, chat notices). Settings >
 * Usage draws every row via planRows, including signed-out and error
 * (#1774: an expired token must stay listed with its reason). */
export function connectedPlanRows(report: PlanUsageReport | null): PlanRow[] {
  return planRows(report).filter((row) => row.state === "windows" || row.state === "no-windows");
}

/** The usage table's rows: every account the person is signed in to, the
 * ones whose read failed included (their reason says so), never a signed-out
 * one (the sidebar's reconnect notice says that, once). */
export function listedPlanRows(report: PlanUsageReport | null): PlanRow[] {
  return planRows(report).filter((row) => row.state !== "signed-out");
}

/** Settings > Usage > Usage limits (#4418): one line per account the person
 * is signed in to, under the name they gave it. A provider with no
 * signed-in account and an API key (no plan windows) show nothing there:
 * connecting and keys live in Providers. A signed-in account whose read
 * failed stays, with its reason and Try again (#1774). */
export function accountLimitRows(report: PlanUsageReport | null, identity: RowIdentity = {}): PlanRow[] {
  return oneRowPerAccount(planRows(report).filter((row) => row.access === "subscription" && row.state !== "signed-out"), identity);
}

/** What a place that knows the person's sign-ins tells about an instance, so
 * two rows on one address are one account (shared/account-identity.ts). */
export interface RowIdentity {
  orgMode?: boolean;
  of?: (instanceId: string) => { email?: string | null; sharesSignInWith?: string | null } | undefined;
}

/** The identity keys of a row: one per instance it stands for, by the one rule
 * (shared/account-identity.ts), per provider (the same address signed in at two
 * providers is two accounts). The row's own name stands for the address when
 * it is one and the instance is not known. A key's row is its own account. */
export function rowAccountKeys(row: PlanRow, identity: RowIdentity = {}): string[] {
  const ids = row.instanceIds?.length ? row.instanceIds : [row.instanceId ?? row.id];
  const named = row.name.includes("@") ? row.name : null;
  return ids.map((instanceId) => {
    if (row.directPlan) return `direct:${instanceId}`;
    if (row.access === "api-key") return `${row.driver}|key:${instanceId}`;
    const known = identity.of?.(instanceId);
    return `${row.driver}|${accountIdentityKey({ instanceId, email: known?.email ?? named, sharesSignInWith: known?.sharesSignInWith, orgMode: identity.orgMode })}`;
  });
}

const readAt = (row: PlanRow) => (row.asOf ? Date.parse(row.asOf) || 0 : Number.POSITIVE_INFINITY);

/** The same account listed twice (two sign-ins of one address, or two
 * instances on one login) is one row, by the one identity rule. Which reading
 * stays: the one with figures over one without; between two with figures, the
 * most recently refreshed (a reading kept from an earlier refresh carries the
 * time it was taken, `asOf`; a fresh one is newer than any of those; two fresh
 * ones are as new as each other, so the first listed stays). The other
 * reading is not drawn: its instances and ids join the row (a bot on it, the
 * star), its failure becomes the row's note when the row has none. */
export function oneRowPerAccount(rows: PlanRow[], identity: RowIdentity = {}): PlanRow[] {
  const hasFigures = (row: PlanRow) => row.state === "windows";
  const out: PlanRow[] = [];
  const keys: string[][] = [];
  for (const row of rows) {
    const mine = rowAccountKeys(row, identity);
    const at = keys.findIndex((kept) => kept.some((key) => mine.includes(key)));
    if (at < 0) { out.push(row); keys.push(mine); continue; }
    const kept = out[at]!;
    const primary = hasFigures(row) !== hasFigures(kept) ? (hasFigures(row) ? row : kept) : readAt(row) > readAt(kept) ? row : kept;
    const other = primary === row ? kept : row;
    const failedOther = other.state === "error" ? other : null;
    out[at] = {
      ...primary,
      plan: primary.plan ?? other.plan,
      aliasIds: [...new Set([...(primary.aliasIds ?? [primary.id]), ...(other.aliasIds ?? [other.id])])],
      instanceIds: [...new Set([...primary.instanceIds, ...other.instanceIds])],
      ...(hasFigures(primary) && !primary.note && failedOther?.reconnect ? { reconnect: true } : {}),
      note: primary.note ?? (hasFigures(primary) ? failedOther?.message ?? null : null),
      rateLimited: primary.rateLimited || (hasFigures(primary) && !!failedOther?.rateLimited),
    };
    keys[at] = [...new Set([...keys[at]!, ...mine])];
  }
  return out;
}

/** How long until a window resets ("2d 3h", "45m"); null once past. */
export function formatResetDistance(resetsAt: string | null, now: number): string | null {
  if (!resetsAt) return null;
  const at = Date.parse(resetsAt);
  if (!Number.isFinite(at) || at <= now) return null;
  const minutes = Math.floor((at - now) / 60_000);
  if (minutes < 1) return "less than a minute";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}
