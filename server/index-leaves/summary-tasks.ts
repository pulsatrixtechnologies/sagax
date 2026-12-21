/** Summary model readers, the settings route, titles and follow-up drafts.
 * A chosen model that is off the list, unassigned, refused, or unable to
 * write does not fall back to another account. */
import { cleanAccountSwitchDefaults, type AccountSwitchSetting } from "../../shared/account-switch.ts";
import { cleanContextDefaults } from "../../shared/context-size.ts";
import { cleanHarnessDefaults } from "../../shared/harness-matrix.ts";
import { cleanModeModels, type ModeModels } from "../../shared/mode-models.ts";
import { cleanSummaryModel, type SummaryModel } from "../../shared/summary-choice.ts";
import { keptFollowUpSuggestions } from "../messages/follow-up-suggestions.ts";
import { draftFollowUpLines } from "../messages/summary-follow-ups.ts";
import { summaryChoiceRefusal, summaryOnList } from "../messages/summary-use.ts";

type InstallationSettings = {
  summaryModel?: unknown;
  accountSwitchByProvider?: unknown;
  modeModels?: unknown;
  learnedRouting?: unknown;
  contextByProvider?: unknown;
  harnessByProvider?: unknown;
};

type PersonSettingsRecord = {
  summaryModel?: unknown;
  accountSwitchByProvider?: Record<string, AccountSwitchSetting>;
  modeModels?: ModeModels;
  contextByProvider?: Record<string, number>;
  harnessByProvider?: Record<string, string>;
  learnedRouting?: boolean;
};

type WriterInstance = {
  instanceId: string;
  enabled?: boolean;
  generateText?: (prompt: string, options?: { model?: string; signal?: AbortSignal }) => Promise<string>;
  /** The writer engine's picture flag: `false` keeps picture asks out of the
   * suggestions this engine's model drafts. Absent: unknown, keeps. */
  adapter?: { capabilities?: { images?: boolean } };
};

type TitleBot = { modelSelection: { instanceId: string; model?: string }; ownerUserId?: string | null };

export interface SummaryTaskDeps {
  kind: () => string;
  installation: () => InstallationSettings;
  person: (owner: string) => PersonSettingsRecord;
  personOwner: (principalId: string | null | undefined) => string | null;
  botOwner: (bot: { ownerUserId?: unknown } | null | undefined) => string;
  saveInstallation: (value: SummaryModel | null) => void;
  savePerson: (owner: string, value: SummaryModel | null) => void;
  offered: (owner: string | null) => readonly SummaryModel[] | Promise<readonly SummaryModel[]>;
  assigned: (value: SummaryModel) => boolean;
  policyRefusal: (instanceId: string) => string | undefined;
  instance: (instanceId: string) => WriterInstance | undefined;
  book: (
    bot: object,
    instance: WriterInstance,
    purpose: string,
  ) => (prompt: string, options?: { model?: string; signal?: AbortSignal }) => Promise<string>;
  replies: (threadId: string) => Array<{ id: string; kind?: string; role?: string; turnId?: string; followUpSuggestions?: unknown }>;
  patchReply: (threadId: string, id: string, patch: { followUpSuggestions: string[] }) => void;
}

export function createSummaryTasks(deps: SummaryTaskDeps) {
  /** The one reader of the stored choice. A person's own choice wins, and
   * their explicit reset (null) is a choice. A person who never chose follows
   * the installation's, as the title after a first reply reads it
   * (server/threads/owner-title-writer.ts). */
  function summaryModelOf(owner: string | "installation"): SummaryModel | null {
    const own = owner === "installation" ? undefined : deps.person(owner).summaryModel;
    return cleanSummaryModel(own === undefined ? deps.installation().summaryModel : own);
  }
  function summaryModelFor(bot: { ownerUserId?: string | null } | null | undefined): SummaryModel | null {
    if (deps.kind() !== "perspicax") return summaryModelOf("installation");
    return summaryModelOf(deps.personOwner(deps.botOwner(bot)) ?? "installation");
  }
  function rowsOwner(who: string | null | "installation" | { ownerUserId?: unknown } | undefined): string | null {
    if (who == null || who === "installation") return null;
    if (typeof who === "string") return deps.kind() === "perspicax" ? who : null;
    return deps.kind() === "perspicax" ? deps.personOwner(deps.botOwner(who)) : null;
  }
  async function writerRefusal(choice: SummaryModel, who?: string | null | "installation" | { ownerUserId?: unknown }): Promise<string | null> {
    const offered = await deps.offered(rowsOwner(who));
    // Membership in the writer list is the write test. A second canWrite
    // gate refused a local overlay model that list had already offered, so
    // only a choice that is off the list asks its live engine, for the sentence.
    const live = summaryOnList(offered, choice) ? undefined : deps.instance(choice.instanceId);
    return summaryChoiceRefusal({
      choice,
      offered,
      assigned: deps.assigned(choice),
      policyRefusal: deps.policyRefusal(choice.instanceId),
      ...(summaryOnList(offered, choice) ? {} : { writer: live ? { enabled: live.enabled !== false, canWrite: typeof live.generateText === "function" } : null }),
    });
  }
  function personAccountSwitchDefaults(principalId: string | null | undefined): Record<string, AccountSwitchSetting> {
    if (deps.kind() !== "perspicax") return cleanAccountSwitchDefaults(deps.installation().accountSwitchByProvider);
    const owner = deps.personOwner(principalId);
    return owner ? deps.person(owner).accountSwitchByProvider ?? {} : {};
  }
  function personModeModels(principalId: string | null | undefined): ModeModels {
    if (deps.kind() !== "perspicax") return cleanModeModels(deps.installation().modeModels);
    const owner = deps.personOwner(principalId);
    return owner ? deps.person(owner).modeModels ?? {} : {};
  }
  function modeModelsOf(owner: string | "installation"): ModeModels {
    return owner === "installation" ? cleanModeModels(deps.installation().modeModels) : { ...deps.person(owner).modeModels };
  }
  function accountSwitchDefaultsOf(owner: string | "installation"): Record<string, AccountSwitchSetting> {
    return owner === "installation" ? cleanAccountSwitchDefaults(deps.installation().accountSwitchByProvider) : { ...deps.person(owner).accountSwitchByProvider };
  }
  function personLearnedRouting(person: string | null): boolean {
    if (deps.kind() !== "perspicax") return deps.installation().learnedRouting === true;
    return person ? deps.person(person).learnedRouting === true : false;
  }
  function contextDefaultsOf(owner: string | "installation"): Record<string, number> {
    return owner === "installation" ? cleanContextDefaults(deps.installation().contextByProvider) : { ...deps.person(owner).contextByProvider };
  }
  function harnessDefaultsOf(owner: string | "installation"): Record<string, string> {
    return owner === "installation" ? cleanHarnessDefaults(deps.installation().harnessByProvider) : { ...deps.person(owner).harnessByProvider };
  }
  function botTitleEngine(bot: TitleBot, instance: WriterInstance): { generateText?: WriterInstance["generateText"] } {
    const summary = summaryModelFor(bot);
    if (summary) {
      return {
        generateText: async (prompt, options) => {
          if (await writerRefusal(summary, bot)) return "";
          const target = deps.instance(summary.instanceId);
          if (!target?.generateText) return "";
          const call = deps.book(bot, target, "title");
          return call(prompt, { ...options, model: summary.model });
        },
      };
    }
    const target = deps.instance(bot.modelSelection.instanceId) ?? instance;
    if (!target?.generateText) return instance.generateText ? { generateText: deps.book(bot, instance, "title") } : instance;
    const call = deps.book(bot, target, "title");
    const model = bot.modelSelection.model;
    return { generateText: (prompt, options) => call(prompt, { ...options, ...(model ? { model } : {}) }) };
  }
  async function draftSummaryFollowUps(bot: TitleBot, threadId: string, text: string, turnId?: string): Promise<void> {
    const summary = summaryModelFor(bot);
    // The prompt already checked the sender's preference. The bot owner can be someone else.
    if (!summary) return;
    if (await writerRefusal(summary, bot)) return;
    const instance = deps.instance(summary.instanceId);
    if (!instance?.generateText) return;
    const lines = await draftFollowUpLines(text, deps.book(bot, instance, "follow-up"), summary.model);
    const kept = lines ? keptFollowUpSuggestions(lines, instance.adapter?.capabilities?.images) : lines;
    if (!kept?.length) return;
    const reply = deps.replies(threadId).findLast((row) => row.kind === "text" && row.role === "bot" && (!turnId || row.turnId === turnId));
    if (reply && !reply.followUpSuggestions) deps.patchReply(threadId, reply.id, { followUpSuggestions: kept });
  }
  return {
    summaryModelOf,
    summaryModelFor,
    writerRefusal,
    personAccountSwitchDefaults,
    personModeModels,
    modeModelsOf,
    accountSwitchDefaultsOf,
    personLearnedRouting,
    contextDefaultsOf,
    harnessDefaultsOf,
    botTitleEngine,
    draftSummaryFollowUps,
    route: {
      read: summaryModelOf,
      refusal: (owner: string | "installation", value: SummaryModel) => writerRefusal(value, owner),
      async save(owner: string | "installation", value: SummaryModel | null) {
        const next = value === null ? null : cleanSummaryModel(value);
        if (next && await writerRefusal(next, owner)) return;
        if (owner === "installation") deps.saveInstallation(next);
        else if (next) deps.savePerson(owner, next);
        else deps.savePerson(owner, null);
      },
    },
  };
}
