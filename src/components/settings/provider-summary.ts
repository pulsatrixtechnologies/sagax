// #4376 (the owner 2026-11-15 on the Providers list: "The sign out is
// duplicated weirdly", "it's not clickable, it's totally wrongly done"): a
// provider is one row and one click target, with ONE line that sums it up
// in plain words, and no button once it is connected (signing out,
// disconnecting, removing and turning off live on the provider's page).
// The one button a row may carry is the first action of a provider that is
// not connected yet. On the provider's page, an account is named (the
// person can rename it), its sign-in address under the name.
import type { InstanceInfo } from "@/state/store";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { isToolName, type ConnectionAction, type ProviderGroup, type ProviderRow } from "@/lib/provider-rows";
import type { ProviderUse } from "../../../shared/provider-catalog";

/** The words of a provider's one line on the list, and their tone. */
export interface ProviderSummary {
  text: string;
  tone: "neutral" | "warning";
}

/** The plans the person's accounts report, by engine instance (#6870). */
export type AccountPlans = ReadonlyMap<string, string>;

const modelsWords = (count: number, where: "computer" | "server") =>
  where === "computer"
    ? t(count === 1 ? "providers.summary.computerModelOne" : "providers.summary.computerModels", { count })
    : t(count === 1 ? "providers.brings.modelOne" : "providers.brings.models", { count });

/** #5742: the words of what a provider does besides chat, in this order. */
const USE_WORDS: Partial<Record<ProviderUse, LocaleKey>> = {
  images: "providers.brings.images",
  speech: "providers.brings.voice",
  transcription: "providers.brings.transcription",
  call: "providers.brings.calls",
};

/** "Images · Voice · Listening · Calls" for some lines, each said once, or
 * "" when they only chat. */
export function usesWords(rows: readonly Pick<ProviderRow, "brings">[]): string {
  const brings = rows.flatMap((row) => row.brings);
  return (Object.keys(USE_WORDS) as ProviderUse[]).filter((use) => brings.includes(use)).map((use) => t(USE_WORDS[use]!)).join(" · ");
}

/** A server's or this computer's models, then what it does besides chat
 * (#5742): "1 model on this computer · Images", "Images" with no chat model. */
export function modelsAndUses(rows: readonly ProviderRow[], where: "computer" | "server"): string {
  const models = rows.reduce((sum, row) => sum + (row.brings.find((item): item is { models: number } => typeof item === "object")?.models ?? 0), 0);
  const uses = usesWords(rows);
  return [models > 0 || !uses ? modelsWords(models, where) : "", uses].filter(Boolean).join(" · ");
}

/** What the list says of one provider (#4376): "Connected", "2 accounts
 * connected", "Connected · your bots there too", "Sign in to use it",
 * "6 models on this computer", "1 model on this computer · Images · Voice ·
 * Listening" (#5742); a state to fix in its own words. With `plans` (#6870):
 * the plan each connected account's answer carries, said beside the
 * connection ("Connected · Plus"); a provider that reports no plan keeps
 * today's words. */
export function providerSummary(group: ProviderGroup, botsThere = false, plans: AccountPlans = new Map()): ProviderSummary {
  if (group.kind === "computer") return { text: modelsAndUses(group.rows, "computer"), tone: "neutral" };
  if (group.state === "connected") {
    if (group.kind === "server") return { text: modelsAndUses(group.rows, "server"), tone: "neutral" };
    const accounts = group.rows.filter((row) => row.kind === "account" && row.state === "connected").length;
    const base = accounts > 1 ? t("providers.summary.accounts", { count: accounts }) : t("providers.state.connected");
    const state = botsThere ? t("providers.summary.withBots", { state: base }) : base;
    // an account whose sign-in expired beside a connected one is said on the
    // row, in amber, never hidden behind "Connected" (#4376 review)
    const expired = expiredAccounts(group).length;
    if (expired) return { text: t(expired === 1 ? "providers.summary.reconnectOne" : "providers.summary.reconnectSome", { state, count: expired }), tone: "warning" };
    // #6870: the plan the connected accounts report, once ("Connected · Plus").
    // Two accounts on different plans say only the connection: their words
    // belong to the accounts' lines on the provider's page.
    const plan = onePlan(group, plans);
    return { text: plan ? t("providers.summary.withPlan", { state, plan }) : state, tone: "neutral" };
  }
  if (group.state === "reconnect") return { text: t("providers.summary.reconnect"), tone: "warning" };
  if (group.state === "keyMissing") return { text: t("providers.state.keyMissing"), tone: "warning" };
  if (group.state === "offline") return { text: t("providers.state.offline"), tone: "warning" };
  return { text: t("providers.summary.signIn"), tone: "neutral" };
}

/** The accounts of a provider whose sign-in expired. */
function expiredAccounts(group: ProviderGroup): ProviderRow[] {
  return group.rows.filter((row) => row.kind === "account" && row.state === "reconnect");
}

/** The plan to say beside a connected provider's connection (#6870): the one
 * its connected accounts all report, null when none does or two accounts
 * report different plans. The plan the provider's own answer carries; a
 * provider that reports none keeps today's words. */
export function onePlan(group: ProviderGroup, plans: AccountPlans): string | null {
  const said = new Set<string>();
  for (const row of group.rows) {
    if (row.kind !== "account" || row.state !== "connected") continue;
    for (const instanceId of row.instanceIds) {
      const plan = plans.get(instanceId);
      if (plan) said.add(plan);
    }
  }
  return said.size === 1 ? [...said][0]! : null;
}

/** The actions a row of the list may carry: the first step of a provider
 * not connected yet. Everything else is on its page. */
const FIRST_STEPS: ReadonlySet<ConnectionAction> = new Set(["signIn", "signInAgain", "addKey", "turnOn"]);

/** The row of a provider whose first step the list's button takes, or null
 * (a connected provider with no expired account, or one whose fix is not a
 * first step: a server offline). */
export function firstStepRow(group: ProviderGroup, actionOf: (row: ProviderRow) => ConnectionAction | null): ProviderRow | null {
  // a connected provider with an expired account keeps that account's Sign in again
  const row = group.state === "connected" ? expiredAccounts(group)[0] : group.rows[0];
  const action = row ? actionOf(row) : null;
  return row && action && FIRST_STEPS.has(action) ? row : null;
}

/** The account rows of a provider's page (Accounts lists only sign-ins). */
export function accountRows(group: ProviderGroup): ProviderRow[] {
  return group.rows.filter((row) => row.kind === "account");
}

type AccountInstance = Pick<InstanceInfo, "instanceId" | "displayName" | "snapshot">;

/** An account's sign-in address, when the engine says it. */
export function accountAddress(row: ProviderRow, instances: readonly AccountInstance[]): string | null {
  const instance = instances.find((entry) => row.instanceIds.includes(entry.instanceId));
  return instance?.snapshot.account?.email?.trim() || null;
}

/** An account's name (#4376): the one the person gave it, a plan's own
 * name, else a sensible label ("Your account", "Account 2"), never the
 * provider's name again, a tool's name or the address it already shows. */
export function accountName(row: ProviderRow, group: Pick<ProviderGroup, "name">, instances: readonly AccountInstance[], index: number, total: number): string {
  const instance = instances.find((entry) => row.instanceIds.includes(entry.instanceId));
  const name = (instance?.displayName ?? row.name).trim();
  const address = accountAddress(row, instances);
  if (name && name.toLowerCase() !== group.name.trim().toLowerCase() && !isToolName(name) && name !== address) return name;
  return total > 1 ? t("providers.account.numbered", { number: index + 1 }) : t("providers.account.default");
}
