// What the message bar's context and plan rings read and say (#10385,
// M-20261223-082): pure rules, drawn by src/components/ComposerMeter.tsx.
// The context is one the app already has: a thread's last measured prompt
// against its model's window (task usage, lib/usage.ts). The accounts are
// those that can serve the bot (lib/usage-pill.ts, the one list); the plan's
// figure is one account's own, never a mean of several, which no screen can
// explain: the account that serves the conversation, or, while that one
// refuses work and another is free, the one that takes over.
import { t } from "@/lib/i18n";
import { clockLocale } from "@/lib/limit-failover";
import type { Message, TaskUsage } from "@/state/store";
import { compactedSinceReading } from "./context-warning";
import { contextShare, formatTokens } from "./usage";
import { resetClock, usageDetailLayout, WARNING_FROM, type MeasureTone, type UsageAccount, type UsagePillValues } from "./usage-pill";

export interface ContextHalf {
  /** The share of the model's window this conversation uses, 0 to 999. */
  percent: number;
  tokens: number;
  window: number;
}

/** Null when the engine gives no window, when nothing was measured yet, and
 * once the thread was compacted after its last reading (the old figure then
 * describes the context before the summary). */
export function contextHalf(usage: TaskUsage | undefined, messages: readonly Pick<Message, "role" | "kind">[]): ContextHalf | null {
  const share = usage ? contextShare(usage) : null;
  if (!share || share.window === undefined || share.percent === undefined) return null;
  if (compactedSinceReading(messages)) return null;
  return { percent: share.percent, tokens: share.tokens, window: share.window };
}

/** Why there is no figure: the next reply brings one, or this engine reports none. */
export function unmeasuredBecause(usage: TaskUsage | undefined, messages: readonly Pick<Message, "role" | "kind">[]): "next" | "never" {
  return usage && usage.turns > 0 && !compactedSinceReading(messages) && contextShare(usage)?.window === undefined ? "never" : "next";
}

/** When the person last compacted the conversation, by the receipt in it. The
 * app's own compactions leave none there, so they are not claimed. */
export function lastCompaction(messages: readonly Pick<Message, "kind" | "at">[]): number | null {
  return messages.findLast((message) => message.kind === "compaction")?.at ?? null;
}

const RANK: Record<MeasureTone, number> = { quiet: 0, warning: 1, danger: 2 };

/** One colour for a figure, its ring and its bar: amber from 75%, red once it
 * is full or refuses work. `strict` (two rings): red from 90% already, as the
 * reference is near its end. */
export function meterTone(percent: number | null, stopped: boolean, strict: boolean): MeasureTone {
  if (stopped || (strict && percent !== null && percent >= 90)) return "danger";
  return percent !== null && percent >= WARNING_FROM ? "warning" : "quiet";
}

export const contextMeterTone = (context: ContextHalf | null, strict: boolean) =>
  meterTone(context?.percent ?? null, (context?.percent ?? 0) >= 100, strict);

export interface AccountWindow {
  key: "session" | "week" | "other";
  label: string;
  /** Null: the account has no such limit. */
  percent: number | null;
  resetsAt?: number;
}

/** 100 only when it is full: a figure under 100 never rounds to it. */
const whole = (percent: number | null) => (percent === null ? null : percent >= 100 ? 100 : Math.min(99, Math.round(percent)));

/** An account's two limits, each with its own reset; none when the account has no figure at all. */
export function accountWindows(account: UsageAccount): AccountWindow[] {
  if (account.fiveHour === null && account.weekly === null) return [];
  const session: AccountWindow = { key: "session", label: t("composer.meter.session", { hours: account.hours }), percent: whole(account.fiveHour), resetsAt: account.fiveHourResetsAt };
  if (account.weekly === null) return [session];
  const week: AccountWindow = { key: account.otherWindow ? "other" : "week", label: t(account.otherWindow ? "composer.meter.other" : "composer.meter.week"), percent: whole(account.weekly), resetsAt: account.weeklyResetsAt };
  // a limit report names one limit alone: it says nothing of a session's
  return account.fiveHour === null && !account.row ? [week] : [session, week];
}

/** The limit that presses: the fuller one, the week on a tie. */
export function fullestWindow(account: UsageAccount): (AccountWindow & { percent: number }) | null {
  return accountWindows(account).filter((entry): entry is AccountWindow & { percent: number } => entry.percent !== null)
    .reduce<(AccountWindow & { percent: number }) | null>((best, entry) => (best === null || entry.percent >= best.percent ? entry : best), null);
}

/** Red only for the limit that stops the account: the full one, or the fuller one while the provider refuses. */
export function windowTone(account: UsageAccount, entry: AccountWindow, strict: boolean): MeasureTone {
  const stops = account.blocked && ((entry.percent ?? 0) >= 100 || fullestWindow(account)?.key === entry.key);
  return meterTone(entry.percent, stops, strict);
}

/** Every account, in the order of the accounts' detail: the serving one's
 * provider first, the free ones before the ones at their limit. */
export const orderedAccounts = (accounts: readonly UsageAccount[]) => usageDetailLayout(accounts).groups.flatMap((group) => group.accounts);

/** The account that takes the turns over while the serving one refuses them. */
export function relayAccount(accounts: readonly UsageAccount[]): UsageAccount | null {
  return accounts.some((account) => account.serving && account.blocked) ? orderedAccounts(accounts).find((account) => !account.blocked) ?? null : null;
}

export interface PlanLead {
  account: UsageAccount;
  /** The limit the figure is of; null: the account reports none. */
  window: (AccountWindow & { percent: number }) | null;
  tone: MeasureTone;
  /** Every account that can serve refuses work, as the server says. */
  blocked: boolean;
  /** The account took over from the serving one. */
  relay: boolean;
}

/** What the plan's ring stands for. `values`: the server's verdict on the whole list (usagePill). */
export function planLead(accounts: readonly UsageAccount[], values: Pick<UsagePillValues, "blocked"> | null, strict: boolean): PlanLead | null {
  const relay = relayAccount(accounts);
  const account = relay ?? accounts.find((entry) => entry.serving) ?? orderedAccounts(accounts)[0];
  if (!account) return null;
  const blocked = Boolean(values?.blocked);
  const window = fullestWindow(account);
  // until the server has said who can serve, nothing is called blocked (#5421 review H2)
  const tone = blocked ? "danger" : meterTone(window?.percent ?? null, false, strict);
  return { account, window, tone, blocked, relay: relay !== null };
}

/** Whether one ring shows the plan: only once it presses more than the
 * conversation or stops it, or when the conversation has no figure to show. */
export function planPresses(lead: PlanLead | null, context: ContextHalf | null, strict: boolean, contextNever = false): boolean {
  if (!lead) return false;
  if (lead.blocked || RANK[lead.tone] > RANK[contextMeterTone(context, strict)]) return true;
  return contextNever && context === null;
}

// ---------------------------------------------------------------- words

/** "89.3k", "89,3 k": the app's token figure in the reader's own decimals. */
export function tokensText(tokens: number): string {
  const text = formatTokens(tokens);
  if (!clockLocale().startsWith("fr")) return text;
  return text.replace(".", ",").replace(/([kM])$/, " $1");
}

const figure = (percent: number) => t("usage.limits.figure", { percent });

/** A part of the window to the unit: an estimate never claims a decimal. */
export function shareText(tokens: number, window: number): string {
  const percent = Math.round((tokens / window) * 100);
  return percent === 0 && tokens > 0 ? `< ${figure(1)}` : figure(percent);
}

/** "Sat 9 PM", "at 7 PM"; "sam. 21 h", "à 19 h": never broken across lines. */
export function atTime(time: number): string {
  const clock = resetClock(time).replace(/\s/g, " ");
  return /^\d/.test(clock) ? t("composer.meter.at", { time: clock }) : clock;
}

/** "Claude Max": the provider and its plan. */
export const accountTitle = (account: UsageAccount) => [account.provider || account.name, account.plan].filter(Boolean).join(" ");

/** "2 of 3 accounts available". */
export function availableText(accounts: readonly UsageAccount[]): string {
  const free = accounts.filter((account) => !account.blocked).length;
  return t(free <= 1 ? "composer.meter.available.one" : "composer.meter.available", { free, total: accounts.length });
}

export function contextTip(context: ContextHalf | null): string {
  return context
    ? t("composer.meter.contextTip", { tokens: tokensText(context.tokens), window: tokensText(context.window), percent: context.percent })
    : t("composer.meter.unmeasured");
}

/** The plan in a line: the limit, whose, and when it is back; two while another account has taken over. */
export function planTip(lead: PlanLead, accounts: readonly UsageAccount[], backAt: number | null): string[] {
  const { window, account } = lead;
  const line = (...parts: string[]) => parts.filter(Boolean).join(" · ");
  const limit = window ? t("composer.meter.limit", { name: window.label, percent: window.percent }) : "";
  if (lead.blocked) return [line(limit || t("usageDetail.limitReached"), backAt ? t("composer.meter.back", { when: atTime(backAt) }) : "")];
  if (lead.relay) return [t("composer.meter.relayBy", { name: line(accountTitle(account), account.account) }), line(limit, availableText(accounts))];
  if (accounts.length > 1) return [line(accountTitle(account), limit, availableText(accounts))];
  return [line(limit, window?.resetsAt ? t("composer.meter.resets", { when: atTime(window.resetsAt) }) : "")];
}

/** The words beside one ring, from 75%: what presses, in a few words; empty below. */
export function meterWords(lead: PlanLead | null, onPlan: boolean, context: ContextHalf | null, backAt: number | null): string {
  if (onPlan && lead) {
    if (lead.blocked) return backAt ? t("composer.meter.back", { when: atTime(backAt) }) : t("usageDetail.limitReached");
    return lead.tone === "quiet" || !lead.window ? "" : t("composer.meter.limit", { name: lead.window.label, percent: lead.window.percent });
  }
  if (!context || context.percent < WARNING_FROM) return "";
  return t(context.percent >= 100 ? "composer.meter.full" : "composer.meter.almostFull");
}
