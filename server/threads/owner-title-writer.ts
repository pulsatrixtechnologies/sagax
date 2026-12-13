// Which model writes a thread title after the first reply.
//
// A small-task model is used only when one is already chosen and that owner
// can see it on the provider list they already have, and it can write. A
// chosen model that is off that list, refused, or unable to write does not
// fall back to another account. When none is chosen, the bot's own model
// writes. No second picker and no admin gate.
import type { TextGenerationOptions } from "../contracts.ts";
import { readSummaryModel, titleWriter, type SummaryChoice } from "./title-after-reply.ts";

export interface TitleBot {
  id: string;
  name: string;
  modelSelection: { instanceId: string; model: string };
  ownerUserId?: string | null;
}

export interface CatalogRow {
  instanceId: string;
  enabled?: boolean;
  models?: { options?: ReadonlyArray<{ id?: string }> };
}

export interface LiveEngine {
  instanceId: string;
  enabled?: boolean;
  driverKind?: string;
  generateText?: (prompt: string, options?: TextGenerationOptions) => Promise<string>;
}

export interface TitleChoice extends SummaryChoice {
  source: "summary" | "bot";
}

export interface TitleStore {
  bot: (id: string) => TitleBot | undefined;
  taskByThread: (botId: string, threadId: string) => { title?: string } | undefined;
  groupTaskByThread: (groupId: string, threadId: string) => { title?: string } | undefined;
  retitleTask: (botId: string, threadId: string, snippet: string, title: string) => unknown;
  retitleGroupTask: (groupId: string, threadId: string, snippet: string, title: string) => unknown;
}

/** The host pieces a title needs. The caller's host is wider; this names the slice. */
export interface TitleHost {
  IDENTITY?: { kind?: string };
  cfg?: { summaryModel?: unknown };
  personSettings?: { get(owner: string): { summaryModel?: SummaryChoice | null } };
  store: TitleStore;
  registry: { get: (id: string) => LiveEngine | undefined };
  instancesForViewer?: (person: string | null) => Promise<readonly CatalogRow[]>;
  /** The owner-aware summary writer list, when that module is on the host. */
  summaryWritersForViewer?: (host: TitleHost, person: string | null) => Promise<readonly SummaryChoice[]>;
  /** The one reader of the stored choice and the one answer on it, when the
   * summary module is on the host (server/index-leaves/summary-tasks.ts).
   * A title then asks what every other run asks: no second copy here. */
  summaryModelFor?: (bot: TitleBot) => SummaryChoice | null;
  summaryWriterRefusal?: (choice: SummaryChoice, bot: TitleBot) => Promise<string | null>;
  effectiveBotOwner?: (bot: { ownerUserId?: unknown }) => string;
  policyModelRefusal?: (instance: { instanceId: string; driverKind: string }) => string | undefined;
  botTitleEngine: (bot: TitleBot, instance: LiveEngine) => { generateText?: LiveEngine["generateText"] };
  bookedOneShot: (
    bot: TitleBot,
    instance: LiveEngine,
    purpose: string,
  ) => (prompt: string, options?: TextGenerationOptions) => Promise<string>;
  generateThreadTitle: (
    engine: { generateText?: LiveEngine["generateText"] },
    excerpt: string,
    source: string,
  ) => Promise<string | null>;
  personalFeatureOn: (feature: string, installation: boolean, principalId: string | null | undefined) => boolean;
  llmThreadTitlesEnabled: (cfg: unknown) => boolean;
  vaultPrincipalForThread: (threadId: string) => string | null | undefined;
}

/** Models on this owner's catalog whose live engine can write a one-off text. */
export function summaryWritersOnCatalog(
  catalog: readonly CatalogRow[],
  live: (instanceId: string) => { enabled?: boolean; generateText?: unknown } | undefined,
): SummaryChoice[] {
  const seen = new Set<string>();
  const out: SummaryChoice[] = [];
  for (const row of catalog) {
    if (row.enabled === false) continue;
    const engine = live(row.instanceId);
    if (!engine || engine.enabled === false || typeof engine.generateText !== "function") continue;
    for (const option of row.models?.options ?? []) {
      if (typeof option?.id !== "string" || !option.id) continue;
      const key = `${row.instanceId}/${option.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ instanceId: row.instanceId, model: option.id });
    }
  }
  return out;
}

/** A chosen small-task model the owner cannot use does not fall back.
 * No chosen model means the bot's own model. */
export function titleChoiceForOwner(input: {
  summary: SummaryChoice | null;
  offered: readonly SummaryChoice[];
  summaryRefused: boolean;
  summaryCanCall: boolean;
  bot: SummaryChoice;
  botCanCall: boolean;
}): TitleChoice | null {
  const summary = input.summary;
  if (summary) {
    const offered = input.offered.some((row) => row.instanceId === summary.instanceId && row.model === summary.model);
    if (!offered || input.summaryRefused || !input.summaryCanCall) return null;
  } else if (!input.botCanCall) return null;
  return titleWriter({ summary, summaryCanWrite: input.summaryCanCall, bot: input.bot });
}

function catalogPerson(host: TitleHost, bot: TitleBot): string | null {
  if (host.IDENTITY?.kind !== "perspicax") return null;
  const owner = host.effectiveBotOwner?.(bot)?.trim();
  return owner || null;
}

async function offeredWriters(host: TitleHost, person: string | null): Promise<SummaryChoice[]> {
  if (host.summaryWritersForViewer) return [...await host.summaryWritersForViewer(host, person)];
  if (!host.instancesForViewer) return [];
  const catalog = await host.instancesForViewer(person);
  return summaryWritersOnCatalog(catalog, (id) => host.registry.get(id));
}

function refused(host: TitleHost, engine: LiveEngine | undefined): boolean {
  if (!engine || !host.policyModelRefusal) return false;
  return Boolean(host.policyModelRefusal({ instanceId: engine.instanceId, driverKind: engine.driverKind ?? "" }));
}

/** The model that may write this bot's title, or null when a chosen
 * small-task model cannot. The catalog is read only when one is chosen. */
export async function resolveTitleChoice(host: TitleHost, botId: string): Promise<TitleChoice | null> {
  const bot = host.store.bot(botId);
  if (!bot) return null;
  const person = catalogPerson(host, bot);
  const own = person ? host.personSettings?.get(person).summaryModel : undefined;
  const summary = host.summaryModelFor ? host.summaryModelFor(bot) : readSummaryModel(own === undefined ? host.cfg?.summaryModel : own);
  let offered: readonly SummaryChoice[] = [];
  if (summary) {
    try {
      // The one answer accepts the chosen model, or the list is empty for it.
      offered = host.summaryWriterRefusal
        ? (await host.summaryWriterRefusal(summary, bot)) === null ? [summary] : []
        : await offeredWriters(host, person);
    } catch {
      // An unreadable catalog is not a list this owner can use.
      offered = [];
    }
  }
  const summaryEngine = summary ? host.registry.get(summary.instanceId) : undefined;
  const botEngine = host.registry.get(bot.modelSelection.instanceId);
  return titleChoiceForOwner({
    summary,
    offered,
    summaryRefused: refused(host, summaryEngine),
    summaryCanCall: typeof summaryEngine?.generateText === "function",
    bot: { instanceId: bot.modelSelection.instanceId, model: bot.modelSelection.model },
    botCanCall: typeof botEngine?.generateText === "function" && !refused(host, botEngine),
  });
}

/** The one-shot for that choice. The bot's own model reuses its title engine.
 * A small-task model books the same usage on the engine the owner can use. */
export function titleEngineFor(
  host: TitleHost,
  bot: TitleBot,
  choice: TitleChoice,
): { generateText?: LiveEngine["generateText"] } | null {
  const instance = host.registry.get(choice.instanceId);
  if (!instance?.generateText) return null;
  if (choice.source === "summary") {
    const generate = host.bookedOneShot(bot, instance, "title");
    return { generateText: (prompt, options) => generate(prompt, { ...options, model: choice.model }) };
  }
  return host.botTitleEngine(bot, instance);
}
