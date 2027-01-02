export type PlanDriver = "claude" | "codex" | "grok" | "opencode";

export interface PlanAccount {
  directPlan?: boolean;
  id: string;
  name: string;
  driver: PlanDriver;
  environment: Record<string, string | undefined>;
  configDir?: string;
  cli?: string;
  /** The engine instance this row signs in through (Connect). */
  instanceId?: string;
  /** Instances folded into this row (same login), `instanceId` first. */
  instanceIds?: string[];
  /** api-key: a key row, nothing is read or fetched. Default subscription. */
  access?: "subscription" | "api-key";
  /** Organization server: the person has no sign-in marker for this
   * engine, so nothing is read and the row is signed-out. */
  signedOut?: boolean;
  /** Organization server: read only this account's environment, never the
   * server's own HOME or its default keychain entry. */
  isolated?: boolean;
}

export interface PlanInstance {
  id: string;
  driver: PlanDriver;
  displayName: string | null;
  environment: Record<string, string | undefined>;
  configDir?: string;
  cli?: string;
  apiKey: boolean;
  chatgptPlan: boolean;
}

export interface PlanWindow {
  available: boolean;
  remainingPercent: number | null;
  usedPercent: number | null;
  resetsAt: string | null;
  /** #4418: the short window's length in whole hours, as the vendor sets it
   * (5 for Claude; the reported duration for Codex and Grok). Absent from
   * the weekly window and from servers older than this field. */
  hours?: number;
}

export interface PlanExtra {
  label: string;
  remainingPercent: number;
  usedPercent: number;
  resetsAt: string | null;
  /** #9350: the extra is the account's monthly allowance, which an account
   * row draws beside its two windows; other extras stay out of the rows. */
  monthly?: boolean;
}

/** A model- or product-scoped slice of the plan. `windows` are that slice's
 * own 5-hour, weekly, or other allowance. */
export interface PlanModelUsage {
  name: string;
  windows: PlanExtra[];
}

export interface PlanWindows {
  plan: string | null;
  fiveHour: PlanWindow;
  weekly: PlanWindow;
  extra: PlanExtra[];
  models: PlanModelUsage[];
  /** #9728: the ChatGPT credit balance (Codex only). 0 is an empty balance,
   * null one the provider did not return. */
  creditBalance?: number | null;
}

/** windows: the plan answered. no-windows: an API key, or a plan that
 * reports none. signed-out: no login to read (Connect). error: the reason
 * the windows could not be read (refresh). */
export type PlanRowState = "windows" | "no-windows" | "signed-out" | "error";

export interface PlanProviderRow {
  directPlan?: boolean;
  id: string;
  name: string;
  driver: string;
  plan: string | null;
  /** `ok` and `error` stay for the phone apps, which read only them. */
  ok: boolean;
  error: string | null;
  state: PlanRowState;
  /** subscription: a plan login. api-key: a configured key (no windows). */
  access: "subscription" | "api-key";
  /** The engine instance whose Connect signs this provider in. */
  instanceId: string | null;
  /** Every engine instance this row stands for: `instanceId` first, then the
   * instances folded into it because they read the same login (a second
   * Claude without its own config dir).
   * A bot on any of them shows this row's limits. Always set by baseRow;
   * optional for rows built elsewhere (tests, older history). */
  instanceIds?: string[];
  /** state error: why, for the renderer's own words. */
  failure: PlanFailure | null;
  fiveHour: PlanWindow;
  weekly: PlanWindow;
  extra: PlanExtra[];
  models: PlanModelUsage[];
  /** PlanWindows.creditBalance; absent when no answer was read. */
  creditBalance?: number | null;
}

export interface PlanUsageReport {
  fetchedAt: string;
  providers: PlanProviderRow[];
}

export type PlanFailure =
  | { kind: "network"; code?: string }
  | { kind: "timeout"; seconds?: number }
  | { kind: "http"; code?: import("../../shared/plan-refusal.ts").RefusalCode; reconnect?: boolean; status: number }
  | { kind: "unexpected" }
  | { kind: "renewing" }
  | { kind: "unreadable" };
