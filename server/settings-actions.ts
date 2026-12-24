// sagax_settings: a bot reads and changes any setting of the app for the
// person speaking to it (2026-10-19). The registry
// (shared/settings-actions.ts) names the route the screen calls; the policy
// (shared/settings-actions-policy.ts) decides run or card; the act engine
// (server/bots/bot-act.ts) replays the route with the person's own session, so
// the person's rights, the route's checks, security keys and the audit
// journal apply exactly as by hand. Nothing here writes a setting itself.

import { createHash, randomBytes } from "node:crypto";

import type { AppliedApprovalLevel, ApprovalMode } from "../shared/approval-mode.ts";
import type { TurnFacts } from "../shared/bot-act.ts";
import { acceptablePath, actorForTurn } from "../shared/bot-act.ts";
import { checkPersonQuote, messageNamesCard, normalizeWords, personWrote } from "../shared/primary-request.ts";
import { decideSettingEffect, HOLD_TEXT, type SettingClass } from "../shared/settings-actions-policy.ts";
import { decodePreference, isAppearancePreference, isSyncedPreference, pickValue, SETTING_FAMILIES, SETTINGS, settingSpec, valueFits, type SettingIds, type SettingSpec } from "../shared/settings-actions.ts";
import { DEVICE_APPLY_PATH } from "../shared/device-settings.ts";
import { HARNESS_TOOL_NAME, harnessRole, type HarnessRole } from "../shared/harness-matrix.ts";
import { BULK_TARGETS_MAX, splitBulkTargets } from "../shared/bulk-bot-edit.ts";
import { withRequiredComputer, type RoutineRequirements } from "../shared/routine-readiness.ts";
import { STEP_UP_CLASSES, botActClasses, type StepUpClass } from "../shared/step-up.ts";
import { valueDigest, type ActRuleCandidate, type BotActResult, type BotActService } from "./bots/bot-act.ts";
import { personWord, readerLanguage } from "./people/person-words.ts";

export type SettingsActionDeps = {
  organization: () => boolean;
  facts: (threadId: string, generation: string) => TurnFacts;
  acts: () => BotActService;
  /** The speaker as an owner id: the person, or this computer's operator. */
  operatorId: () => string;
  botOwner: (botId: string) => string | null;
  botOfThread: (threadId: string) => string | null;
  routineBot: (routineId: string) => string | null;
  groupOwner: (groupId: string) => string | null;
  /** The people (principal ids) in a group, or null when unknown. A group
   * with someone else in it is not the owner's alone (othersInvolved). */
  groupHumans?: (groupId: string) => readonly string[] | null;
  /** The speaking bot's level for this turn (approvalModeForTurn). */
  turnMode: (botId: string, threadId: string) => ApprovalMode;
  /** 2026-10-28: a bot's own approval setting, and the level one of its
   * conversations really runs at when that differs (approvalLevelOf), so a
   * read says what the selector shows and what the server applies. */
  approvalLevel?: (botId: string, threadId?: string) => { setting: ApprovalMode; applied?: AppliedApprovalLevel } | null;
  /** The step-up classes the person protects among these (security keys). */
  keyRequired: (person: string | null, classes: StepUpClass[], fallback: string | null) => StepUpClass[];
  audit: (row: { key: string; target?: string; value: unknown; secret: boolean; how: "run" | "allowed" | "rule"; botId: string; actor: string | null; primary?: { botName: string; messageId: string } }) => void;
  /** A screen command to the person's open app (a device preference). */
  screen: (facts: TurnFacts, command: string, input: Record<string, unknown>) => BotActResult;
  /** #1545: post a card in this conversation for a step the person takes
   * themselves (an engine's sign-in): the bot never takes that step. */
  card?: (input: SettingsActionInput, card: { kind: "mascot"; botId: string; key: string; value: unknown } | { kind: "engineSignIn"; instanceId: string; name: string }) => BotActResult;
  /** `quote` (2026-10-20): the person asked their own Primary Bot for this
   * change in this turn's message; true, or why not. */
  personAsked?: (input: SettingsActionInput, quote: unknown) => { message: string; quote?: string; primary?: { botId: string; botName: string; messageId: string } } | string;
  /** The language of the person whose bot speaks (their saved choice, else
   * the language their app asks in): the server's own lines are said in it. */
  language?: (input: SettingsActionInput) => string | undefined;
  /** A rule's own words (its when, its description), for the person's
   * message to name it; undefined when it is not theirs. */
  ruleText?: (person: string | null, kind: "custom" | "owner", id: string) => string | undefined;
  /** An engine instance's label ("Claude API"), for the person's words. */
  instanceName?: (instanceId: string) => string | undefined;
  /** #1545 (2026-10-28): whether another person's bot, or the
   * organization's default model, uses this engine (organization server);
   * undefined when it cannot be told (the card stays). */
  engineShared?: (instanceId: string, speaker: string | null) => boolean | undefined;
  /** #1545 (2026-10-28): one field of the person's own vault item, read on
   * the server to copy a secret by reference ({$secret: copy}); never
   * returned to the bot. Throws when it is not theirs or has no value. */
  vaultValue?: (person: string, itemId: string, field: string) => string;
  /** A record's name for a card (never its id), or undefined. */
  targetName?: (kind: string, id: string, botId?: string) => string | undefined;
  /** #4504: the bots this person owns (target "all" on a bot setting). */
  ownBots?: (person: string) => string[];
};


export type SettingsActionInput = {
  args: Record<string, unknown>;
  botId: string;
  threadId: string;
  generation: string;
  botName: string;
  botColor: string;
};

/** #7963: the value a set writes. Only thread.archived reads the text "null",
 * an empty text, 0 and false as not archived (a bot's tool call does not
 * always carry a JSON null, and every place reads a number, 0 included, as a
 * time, so the thread stayed hidden); it sends the app's own restore, null.
 * Every other key gets its value as is: "" stays "" (bot.voice "" is no voice). */
function settingInput(spec: SettingSpec, value: unknown): unknown {
  if (spec.key !== "thread.archived") return value;
  if (typeof value === "string" && (value.trim() === "" || value.trim() === "null")) return null;
  return value === 0 || value === false ? null : value;
}

/** #3581: quiet mode is retired: what it did is how every bot behaves. A
 * bot that still sets one of its keys (the person said "be quiet") gets the
 * one line it says, in the person's language, and nothing changes. */
const RETIRED_QUIET_KEYS: ReadonlySet<string> = new Set(["bot.quietMode", "notifications.quietMode"]);
/** M-20261207-080: the Coding sessions switch is retired. Sessions follow
 * Execution on this computer. An old client that still gets or sets this key
 * changes nothing. */
const RETIRED_CODING_SESSIONS_KEY = "device.codingSessions";
/** What a Primary Bot may change at once on the person's words (security
 * review 2026-10-20): turning cards off or back on, nothing else. */
const PERSON_ASKED_KEYS: ReadonlySet<string> = new Set([
  "bot.approvalMode",
  "rules.custom", "rules.customUpdate", "rules.customDelete", "rules.owner", "rules.ownerDelete", "rules.commandAllow",
]);
/** The words that name a level, so a quote says which one. */
const LEVEL_WORDS: Readonly<Record<string, readonly string[]>> = {
  ask: ["ask", "demande", "demander", "toujours demander", "carte"],
  edits: ["edit", "modif", "accept"],
  auto: ["auto", "approuver pour moi", "approuve pour moi", "approve for me", "approval mode"],
  full: ["full", "acces complet", "full access"],
  approval: ["ask", "demande", "approbation", "approval"],
  bypass: ["bypass", "contourn", "full", "acces complet"],
};

/** Whether the person's message asks for this change: a key that turns cards
 * off or on, the level named, and the bot named when it is not the one
 * speaking. True, or why not. */
const mascotSettings = new Set(["bot.mascot", "bot.color", "bot.skin"]);

/** Common words that name no rule ("la", "règle", "commande"...). */
const RULE_FILLER = new Set(["regle", "rule", "rules", "regles", "commande", "command", "toujours", "always", "permettre", "allow", "pour", "with", "avec", "dans", "that", "this", "cette", "celle", "exacte", "exact"]);

/** Whether the message names a rule: one of its own words (four letters or more). */
function namesRule(message: string, ruleText: string): boolean {
  const text = normalizeWords(message);
  const own = [...new Set(normalizeWords(ruleText).trim().split(" ").filter((word) => word.length >= 4 && !RULE_FILLER.has(word)))];
  const named = own.filter((word) => text.includes(` ${word} `)).length;
  // two of its words, or its only one
  return named >= Math.min(2, own.length) && named > 0;
}

/** The person speaks of what comes by email or by text: the rule's own setting for it (M-20261224-016). */
const FROM_OUTSIDE = /(?:^| )(?:courriels?|e ?mails?|mails?|textos?|sms|text(?:s|ed)?|text messages?|messages? textes?)(?: |$)/;
const OUTSIDE_OFF = /(?:^| )(?:n'|ne |pas |plus |jamais |sans |sauf |seulement |don't |dont |do not |not |never |no longer |except |only |off |desactiv|ferme|eteins|disable|stop|turn off)/;
const OUTSIDE_ON = /(?:^| )(?:aussi|vaut|valent|valable|repond|appliqu|activ|allum|permet|permettre|autoris|also|appl(?:y|ies)|answer|allow|enable|turn on|even|meme)/;

/** Whether the person's words ask for that setting, on or off. The words of the rule itself say nothing of it: a rule
 * about sending emails is named by "email" too. */
function saysOutside(quote: string, message: string, ruleText: string, on: boolean): boolean {
  const without = (text: string): string => {
    const left = normalizeWords(text).trim().split(" ");
    for (const word of normalizeWords(ruleText).trim().split(" ")) { const at = left.indexOf(word); if (at >= 0) left.splice(at, 1); }
    return ` ${left.join(" ")} `;
  };
  const said = without(quote);
  if (!FROM_OUTSIDE.test(said)) return false;
  // a refusal beside the quote counts too: nothing is turned on by words cut out of it
  return on ? OUTSIDE_ON.test(said) && !OUTSIDE_OFF.test(without(message)) : OUTSIDE_OFF.test(said);
}

/** The behavior a new rule takes, said in the person's words. */
const BEHAVIOR_INTENT: Readonly<Record<string, "allow" | "deny" | "setting">> = { allow: "allow", deny: "deny", ask: "setting" };
const ASK_WORDS = /(?:^| )(?:demande|demander|ask|confirm)/;
const ALL_BOTS = /(?:^| )(?:tous (?:les|mes) (?:robots|bots)|all (?:my )?bots|every bot|chaque bot)(?: |$)/;

/** "mets-toi", "yourself": the person speaks of the bot they talk to. */
const REFLEXIVE = /(?:^| )(?:toi|te|t'|toi meme|yourself|you|your)(?: |$)/;

export function askedChange(message: string, key: string, value: unknown, botName: string | undefined, speakingBot: boolean, ruleText?: string, quote: string = message, speakingName?: string): true | string {
  if (!PERSON_ASKED_KEYS.has(key)) return "only approval levels and rules change at once on the person's words";
  const text = normalizeWords(message);
  // security review 2026-10-20: a rule's content comes from the person's
  // words (a new rule's when, an exact command), and a rule changed or
  // removed is one they named
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (key === "rules.custom") {
    if (!(typeof record.when === "string" && normalizeWords(record.when).trim().split(" ").length >= 3 && personWrote(message, record.when))) return "the rule's words (when, three words or more) are not the person's own";
    // the behavior is said too, and a rule for every bot says so
    const behavior = typeof record.behavior === "string" ? record.behavior : "allow";
    const intent = BEHAVIOR_INTENT[behavior];
    if (!intent) return "unknown behavior";
    const said = intent === "setting" ? ASK_WORDS.test(text) : checkPersonQuote({ quote: message, message, intent }).ok;
    if (!said) return `the person's message does not say ${behavior}`;
    if ((record.botId === null || record.botId === undefined) && !ALL_BOTS.test(text)) return "a rule for every bot needs the person to say every bot";
  }
  if (key === "rules.commandAllow" && !(typeof record.command === "string" && personWrote(message, record.command))) return "the command is not in the person's message";
  if (key === "rules.customUpdate" && typeof record.when === "string" && !personWrote(message, record.when)) return "the rule's new words are not the person's own";
  if ((key === "rules.customUpdate" || key === "rules.owner") && typeof record.behavior === "string") {
    const intent = BEHAVIOR_INTENT[record.behavior];
    const said = intent === "setting" ? ASK_WORDS.test(text) : intent ? checkPersonQuote({ quote: message, message, intent }).ok : false;
    if (!said) return `the person's message does not say ${record.behavior}`;
  }
  // only their own words turn it on or off, never a rule named for another reason
  if ("outside" in record && !saysOutside(quote, message, ruleText ?? "", record.outside === true)) return "the person's words (quote) do not say whether this rule also answers requests by email or text";
  if ((key === "rules.customUpdate" || key === "rules.owner") && record.botId === null && !ALL_BOTS.test(text)) return "a rule for every bot needs the person to say every bot";
  if ((key === "rules.customUpdate" || key === "rules.customDelete" || key === "rules.owner" || key === "rules.ownerDelete") && !(ruleText && namesRule(message, ruleText))) {
    return "the person's message does not name that rule";
  }
  if (key.endsWith("approvalMode") && typeof value === "string") {
    // security review 2026-10-20: the level and its bot are in the quote
    // itself ("ne mets pas Maya en Full, mets Zed en Full" sets Zed only)
    const said = normalizeWords(quote);
    const words = LEVEL_WORDS[value] ?? [value];
    if (!words.some((word) => said.includes(` ${normalizeWords(word).trim()}`))) return `the person's words (quote) do not name the level ${value}`;
    if (!speakingBot && botName && !messageNamesCard(quote, [botName])) return `the person's words (quote) do not name ${botName}`;
    if (speakingBot && !REFLEXIVE.test(said) && !(speakingName && messageNamesCard(quote, [speakingName]))) return "the person's words (quote) do not say this bot itself (\"mets-toi\", or its name)";
  }
  if (!speakingBot && botName && !messageNamesCard(message, [botName])) return `the person's message does not name ${botName}`;
  return true;
}

/** 2026-10-20 ("le bot principal fait tout"): beyond levels and rules,
 * a Primary Bot changes these settings of the person's own bots and
 * routines at once when the person asks for it in their message. Each key
 * needs its own words in the quote (security review 2026-10-20: one quote
 * must not carry another change): a name or title in the person's words,
 * the engine or model, the effort, the team, a word of the setting. Every
 * other key (working folder, tools, grants, sharing, runs as...) keeps its
 * card. */
const WORD = (pattern: string) => new RegExp(`(?:^| )(?:${pattern})`);
const DELETE_WORDS = WORD("supprim|efface|detrui|delete|destroy|erase");
const ARCHIVE_WORDS = WORD("archiv|masque|hide");
const RESTORE_WORDS = WORD("desarchiv|unarchiv|restaur|retabli|reaffiche|unhide");
const ROUTINE_WORDS = WORD("routine|tache|automatisation|planifi|schedul|cron");
const KEY_WORDS: Readonly<Record<string, RegExp | "value" | "model" | "effort" | "teams" | "delete" | "archive" | "bulk">> = {
  "bot.model": "model", "bot.harness": "model", "bot.effort": "effort", "bot.name": "value", "bot.title": "value", "bot.description": "value",
  "bot.persona": WORD("persona|personnalite|soul|instruction|consigne|caractere|personality|ton |tone"),
  "bot.notifications": WORD("notif|alert|avis"), "bot.speakReplies": WORD("voix|voice|parle|lecture|speak|read aloud|a voix haute"),
  "bot.voiceNotes": WORD("note vocale|notes vocales|voice note"), "bot.pinned": WORD("epingl|pin"),
  "bot.managedSections": "teams", "bot.section": "teams", "bot.hidden": "archive", "bot.delete": "delete",
  // 2026-10-20: "fais de Quasar mon bot principal"
  "bot.primary": WORD("bot principal|robot principal|bot principale|primary bot|main bot|chief of staff|bras droit"),
  "routine.enabled": WORD("pause|suspend|desactiv|arret|stop|reprend|resume|reactiv|activ|enable|disable|coupe"),
  "routine.run": WORD("lance|roule|execute|run|demarre|start"), "routine.delete": "delete", "routine.name": "value",
  // 2026-10-29: several routines at once: the words of a deletion, or of on or off
  "routine.bulk": "bulk",
  "routine.schedule": WORD("horaire|heure|chaque|tous les|toutes les|quotidien|hebdo|schedule|daily|weekly|every|cron|minute|matin|soir|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche"),
  "routine.prompt": WORD("consigne|instruction|prompt|demande|texte"),
  "routine.create": ROUTINE_WORDS, "routine.update": ROUTINE_WORDS, "routine.pause": WORD("pause|suspend|desactiv|arret|stop|coupe|disable"),
  "routine.resume": WORD("reprend|resume|reactiv|activ|relance|enable"), "routine.run_now": WORD("lance|roule|execute|run|demarre|start"),
};
/** A refusal or a question right after the quote ("supprime Ember ? non"). */
const AFTER_REFUSAL = /^ *(?:\?|non\b|pas\b|jamais\b|attend|not\b|no\b|don't|dont\b|never\b|wait\b)/i;

/** Whether the person's words (quote, already proved in their message) ask
 * for this change of their own bot or routine: the bot named (or "toi-même"
 * or its name for the speaking bot), and the key's own words. True, or why
 * not. */
export function askedBotChange(input: {
  key: string;
  family: string;
  value: unknown;
  quote: string;
  /** The bot the change touches, then the routine's own name (server-side). */
  names: readonly (string | undefined)[];
  speakingBot: boolean;
  speakingName?: string;
  /** The engine's names (instance id and label, model id) for bot.model. */
  valueNames?: readonly (string | undefined)[];
  /** The person's whole message, to read what follows the quote. */
  message?: string;
}): true | string {
  const want = KEY_WORDS[input.key];
  if (!want) return "only approval levels, rules, and the model, effort, persona, profile, teams, Primary Bot role, archive, deletion and routines of the person's own bots change at once on the person's words";
  const said = normalizeWords(input.quote);
  if (input.speakingBot) {
    if (!SELF_WORDS.test(said) && !messageNamesCard(input.quote, [input.speakingName])) return "the person's words (quote) do not say this bot itself (\"toi-même\", or its name)";
  } else if (!messageNamesCard(input.quote, input.names)) {
    return `the person's words (quote) do not name ${input.names.find(Boolean) ?? "that bot or routine"}`;
  }
  if (input.message) {
    const at = input.message.toLowerCase().indexOf(input.quote.trim().toLowerCase());
    if (at >= 0 && AFTER_REFUSAL.test(input.message.slice(at + input.quote.trim().length).replace(/^[\s.,;:!»"')]*(?=\?)/, ""))) return "the person's words are a question or are refused right after; ask them";
  }
  if (NEGATED_CHANGE.test(said)) return "the person's words refuse it. Do not do it.";
  const value = input.value;
  switch (want) {
    case "value": return typeof value === "string" && value.trim() && personWrote(input.quote, value) ? true : "the person's words (quote) do not hold the new text";
    case "model": return (input.valueNames ?? []).some((name) => name && personWrote(input.quote, name)) ? true : "the person's words (quote) do not name the new engine or model";
    case "effort": return typeof value === "string" && personWrote(input.quote, value) ? true : "the person's words (quote) do not name the effort";
    case "teams": {
      const teams = Array.isArray(value) ? value : [value];
      return teams.every((name) => typeof name !== "string" || !name || personWrote(input.quote, name)) && (teams.length > 0 || WORD("retire|enleve|remove|aucune|none").test(said)) ? true : "the person's words (quote) do not name the team";
    }
    case "delete": return DELETE_WORDS.test(said) ? true : "the person's words (quote) do not ask to delete it";
    case "bulk": return (value as { delete?: unknown } | null)?.delete === true
      ? (DELETE_WORDS.test(said) ? true : "the person's words (quote) do not ask to delete them")
      : ((KEY_WORDS["routine.enabled"] as RegExp).test(said) ? true : "the person's words (quote) do not say on or off");
    case "archive": return (value === false ? RESTORE_WORDS : ARCHIVE_WORDS).test(said) ? true : `the person's words (quote) do not ask to ${value === false ? "restore" : "archive"} it`;
    default: return want.test(said) ? true : `the person's words (quote) do not say which setting (${input.key})`;
  }
}
/** "toi-même", "yourself": the speaking bot, said plainly (not a bare "you"). */
const SELF_WORDS = /(?:^| )(?:toi meme|toi|mets toi|passe toi|yourself)(?: |$)/;
/** A refusal inside the quote worded with a change verb ("ne supprime pas"). */
const NEGATED_CHANGE = /(?:^| )(?:n'|ne |pas |jamais |don't |dont |do not |not |never )(?:\S+'|\S+ ){0,2}(?:supprim|efface|delete|remove|archiv|passe|change|mets|met |switch|set|rename|renomm)/;

/** Settings whose route asks the always-grant key itself. */
const STANDING_GRANTS: ReadonlySet<string> = new Set(["bot.alwaysAllow", "rules.commandAllow", "bot.toolGrant"]);

/** A value as a card shows it: whole up to 600 characters, else its keys and
 * a fingerprint of the whole. */
function describe(value: unknown): string {
  const whole = JSON.stringify(value) ?? "null";
  if (whole.length <= 600) return whole;
  const keys = value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).join(", ") : `${whole.length} characters`;
  return `${keys} (sha256 ${createHash("sha256").update(whole).digest("hex").slice(0, 12)})`;
}

/** The step-up classes a change belongs to: the act route's own (a write is
 * irreversible, a routine a standing grant, a delete destructive) plus the
 * setting's. Full answers every call, so entering it carries every class. */
export function settingStepUpClasses(classes: readonly SettingClass[], route: { method: string; path: string; body?: unknown }, approvalTo?: ApprovalMode, standingGrant = false): StepUpClass[] {
  const out = new Set<StepUpClass>(botActClasses({ kind: "route", method: route.method, path: route.path, body: route.body }));
  if (standingGrant) out.add("always-grant");
  if (classes.includes("rule-change")) out.add("rule-change");
  if (classes.includes("delete")) out.add("destructive");
  if (classes.includes("secret") || classes.includes("others") || classes.includes("org") || classes.includes("bulk")) out.add("irreversible");
  if (approvalTo === "full" || approvalTo === "custom") for (const name of STEP_UP_CLASSES) out.add(name);
  return STEP_UP_CLASSES.filter((name) => out.has(name));
}

/** #4329 lot 5: the words that name an engine choice: its kind, its tool's
 * name, and the first-level words for pi, OpenCode and built in. */
const HARNESS_ROLE_WORDS: Partial<Record<HarnessRole, readonly string[]>> = {
  pi: ["pi"], opencode: ["OpenCode"], builtin: ["Built in", "intégré", "integre"],
};
function harnessNames(value: unknown): string[] {
  if (typeof value !== "string" || !value) return [];
  return [value, HARNESS_TOOL_NAME[value], ...(HARNESS_ROLE_WORDS[harnessRole(value)] ?? [])].filter((name): name is string => Boolean(name));
}

/** The names a person uses for a model selection: its instance id and
 * label, its model id. */
function modelNames(value: unknown, instanceName?: (id: string) => string | undefined): string[] {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const instance = typeof record.instanceId === "string" ? record.instanceId : "";
  return [instance, instance ? instanceName?.(instance) ?? "" : "", typeof record.model === "string" ? record.model : ""].filter(Boolean);
}

function text(status: number, body: string): BotActResult {
  return status >= 400 ? { status, body: { error: body } } : { status, body: { text: body } };
}

/** #3091: a failed sagax_settings call says plainly whether calling again can
 * help, or the model repeats the same call until the loop guard stops the
 * turn. A refusal that already says so is left as it is. */
export function finalRefusal(result: BotActResult): BotActResult {
  if (result.status < 400) return result;
  const said = String(result.body.error ?? result.body.text ?? "").trim();
  if (/\b(?:do not retry|refusal is final)\b/i.test(said)) return result;
  const note = result.status === 400 || result.status === 422
    ? "Do not send this same call again: fix the key, target or value named above (action list shows them), or continue without this setting."
    : result.status === 401 || result.status === 403
      ? "This refusal is final: do not retry this call or a variant of it. Say in your answer or report that this setting could not be read or changed, and continue without it."
      : result.status === 404
        ? "This refusal is final: that record does not exist for this person. Do not retry it; continue without it."
        : "This setting could not be reached now. Do not retry it in this turn: say so in your answer or report and continue without it.";
  return { ...result, body: { ...result.body, error: said ? `${said} ${note}` : note } };
}

/** The family a get names instead of a key: key "rules", or no key with family "rules" (#3126). */
function familyOfGet(args: Record<string, unknown>): string | undefined {
  const isFamily = (name: unknown): name is string => typeof name === "string" && (SETTING_FAMILIES as readonly string[]).includes(name);
  if (isFamily(args.key) && !settingSpec(args.key)) return args.key;
  if ((args.key === undefined || args.key === "") && isFamily(args.family)) return args.family;
  return undefined;
}

/** A get of a rule with no target: the person's whole rule list, not one rule (#3126). Other
 * record kinds (engines, groups) keep their own list keys and their id requirement. */
function readsWhole(spec: SettingSpec, target: unknown): boolean {
  if (typeof target === "string" && target.trim()) return false;
  if (!spec.read || spec.target !== "rule") return false;
  // only a read whose route does not name the record: the collection it is found in
  try {
    const read = spec.read({}, undefined);
    if (read.preference || read.device || !read.path) return false;
    return ![read.path, read.field ?? "", ...Object.values(read.query ?? {})].some((part) => part.includes("undefined"));
  } catch {
    return false;
  }
}

function listText(family: unknown): string {
  const families = typeof family === "string" && (SETTING_FAMILIES as readonly string[]).includes(family) ? [family] : SETTING_FAMILIES;
  const lines: string[] = [];
  for (const name of families) {
    const specs = SETTINGS.filter((spec) => spec.family === name);
    if (!specs.length) continue;
    lines.push(`# ${name}`);
    for (const spec of specs) {
      const target = spec.target === "none" || spec.target === "self" ? "" : ` [target: ${spec.target} id]`;
      lines.push(`${spec.key}${target} = ${spec.value}: ${spec.label} (${spec.where})`);
    }
  }
  return lines.join("\n");
}

/** #1545 (2026-10-28): a strong secret the server makes, letters, digits
 * and symbols, never shown to the bot. */
export function generateSecret(length = 24): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!@#%";
  const size = Math.min(Math.max(Math.trunc(length) || 24, 12), 128);
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  // rejection sampling: every character equally likely
  while (out.length < size) {
    for (const byte of randomBytes(size * 2)) {
      if (byte < limit) out += alphabet[byte % alphabet.length];
      if (out.length === size) break;
    }
  }
  return out;
}

/** #1545 (2026-10-28): the model never sees a secret's value. A value may
 * carry a reference instead, resolved here on the server just before the
 * route is replayed: {"$secret": "generate", length?} or {"$secret":
 * "copy", from: <vault item id>, field: password|apiKey|notes|totp}. A
 * string is why it could not be resolved; `used` says a reference was
 * found (the change then counts as a secret). */
export function resolveSecretRefs(value: unknown, copy: ((itemId: string, field: string) => string) | undefined, depth = 0): { value: unknown; used: boolean } | string {
  if (depth > 6 || !value || typeof value !== "object") return { value, used: false };
  if (Array.isArray(value)) {
    let used = false;
    const out: unknown[] = [];
    for (const item of value) {
      const one = resolveSecretRefs(item, copy, depth + 1);
      if (typeof one === "string") return one;
      used ||= one.used;
      out.push(one.value);
    }
    return { value: out, used };
  }
  const record = value as Record<string, unknown>;
  if ("$secret" in record) {
    if (record.$secret === "generate") return { value: generateSecret(typeof record.length === "number" ? record.length : 24), used: true };
    if (record.$secret === "copy") {
      if (typeof record.from !== "string" || typeof record.field !== "string") return "{$secret: copy} needs from (a vault item's id) and field (password, apiKey, notes or totp).";
      if (!copy) return "Copying a secret is not available here.";
      try {
        const copied = copy(record.from, record.field);
        return copied ? { value: copied, used: true } : "That vault item has no value in that field.";
      } catch (error) {
        return error instanceof Error ? error.message : "That vault item could not be read.";
      }
    }
    return "$secret is generate or copy.";
  }
  let used = false;
  const out: Record<string, unknown> = {};
  for (const [name, child] of Object.entries(record)) {
    const one = resolveSecretRefs(child, copy, depth + 1);
    if (typeof one === "string") return one;
    used ||= one.used;
    out[name] = one.value;
  }
  return { value: out, used };
}

export function createSettingsActions(deps: SettingsActionDeps) {
  /** Fill the ids a setting needs: this bot or this conversation by default. */
  function resolve(spec: SettingSpec, raw: unknown, input: SettingsActionInput, speaker: string | null): SettingIds | string {
    const given = typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
    // an id names one record: never a dot segment or a path; a team name
    // travels in the query
    if (given && (given.length > 200 || (spec.target !== "section" && (!/^[\w.:@+-]+$/.test(given) || /^\.+$/.test(given))))) return "target is an id.";
    switch (spec.target) {
      case "bot": return { target: given ?? input.botId, botId: given ?? input.botId };
      case "thread": {
        const threadId = given ?? input.threadId;
        const botId = deps.botOfThread(threadId);
        return botId ? { target: threadId, botId } : "No such conversation.";
      }
      case "routine": {
        if (!given) return "target is the routine's id (list_routines).";
        const botId = deps.routineBot(given);
        return botId ? { target: given, botId } : "No such routine.";
      }
      case "self": return speaker ? { target: speaker } : "This turn has no person.";
      case "none": return {};
      // no item: a new one
      case "credential": return given ? { target: given } : {};
      default: return given ? { target: given } : `target is the ${spec.target}'s id.`;
    }
  }

  /** Who owns what the change touches, for "the owner's own work". */
  /** Whether a change also reaches other people (2026-10-26): a delete or
   * bulk change of the owner's own things follows the level only when this
   * is false. Undefined when it cannot be told: the card stays. */
  function othersInvolvedFor(spec: SettingSpec, ids: SettingIds, speaker: string | null): boolean | undefined {
    // a shared template's link, and the server's teams, reach other people
    if (spec.key === "template.remove" || spec.family === "section") return true;
    if (spec.target === "group") {
      if (!ids.target || !deps.groupHumans) return undefined;
      const humans = deps.groupHumans(ids.target);
      if (!humans) return undefined;
      return humans.some((human) => human !== speaker);
    }
    // the person's own bot, conversation, routine, model, computers and MCP
    // servers work in their own environment
    // and the person's own device (#1545)
    if (["bot", "thread", "routine", "models", "computer", "connections", "device", "credentials"].includes(spec.family)) return false;
    return undefined;
  }

  function ownerOf(spec: SettingSpec, ids: SettingIds, speaker: string | null): string | null {
    if (spec.target === "bot" || spec.target === "thread" || spec.target === "routine") return ids.botId ? deps.botOwner(ids.botId) : null;
    if (spec.target === "group") return ids.target ? deps.groupOwner(ids.target) : null;
    // the person's own account, device, rules, vault, or a server setting
    // whose classes (org, secret) speak for it
    return speaker;
  }

  /** One value read with the person's own rights, or undefined. */
  async function readValue(facts: TurnFacts, input: SettingsActionInput, path: string, query: Record<string, string> | undefined, list: string | undefined, id: string | undefined, field: string | undefined, match = "id", method: "GET" | "POST" = "GET"): Promise<unknown> {
    const answer = await deps.acts().handlePlanned({
      facts,
      // a read the screen makes with POST (the vault's listing) carries an empty body
      target: { kind: "route", method, path, ...(query ? { query } : {}), ...(method === "POST" ? { body: {} } : {}) },
      plan: { effect: "run", summary: "Read a setting", stepUpClasses: [] },
      threadId: input.threadId, botId: input.botId, botName: input.botName, botColor: input.botColor,
      maxChars: 4_000_000,
    });
    if (answer.status >= 400) throw Object.assign(new Error(String(answer.body.error ?? "refused")), { status: answer.status });
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(answer.body.text ?? ""));
    } catch {
      return undefined;
    }
    let item: unknown = parsed;
    if (list) {
      const rows = (parsed as Record<string, unknown> | null)?.[list];
      item = Array.isArray(rows) ? rows.find((row) => row && typeof row === "object" && (row as Record<string, unknown>)[match] === id) : undefined;
      if (item === undefined) return undefined;
    }
    return pickValue(item, field);
  }

  /** #1545 (2026-10-28): a setting kept on the person's device, read in
   * their open app through the device channel (server/device-settings.ts). */
  async function deviceRead(facts: TurnFacts, input: SettingsActionInput, spec: SettingSpec, key: string, shape?: (value: unknown) => unknown): Promise<BotActResult> {
    const answer = await deps.acts().handlePlanned({
      facts,
      target: { kind: "route", method: "POST", path: DEVICE_APPLY_PATH, body: { op: "get", key, botName: input.botName } },
      plan: { effect: "run", summary: "Read a setting", stepUpClasses: [] },
      threadId: input.threadId, botId: input.botId, botName: input.botName, botColor: input.botColor,
    });
    if (answer.status >= 400) return answer;
    let parsed: { value?: unknown; device?: unknown } = {};
    try {
      parsed = JSON.parse(String(answer.body.text ?? "{}")) as typeof parsed;
    } catch {
      return text(502, "The person's app answered something unreadable.");
    }
    const decoded = parsed.value === null || parsed.value === undefined ? undefined : decodePreference(parsed.value);
    const shaped = shape && decoded !== undefined ? shape(decoded) : decoded;
    return text(200, JSON.stringify({ key: spec.key, value: shaped === undefined ? null : shaped, ...(typeof parsed.device === "string" ? { device: parsed.device } : {}), ...(decoded === undefined ? { note: "Not set on that device: the app's default applies." } : {}) }).slice(0, 8000));
  }

  /** Every readable value of one family, each as its own get answers it (#3126). */
  async function familyRead(input: SettingsActionInput, family: string): Promise<BotActResult> {
    const values: Record<string, unknown> = {};
    const refused: Record<string, string> = {};
    for (const spec of SETTINGS) {
      if (spec.family !== family || !spec.read) continue;
      if (!["none", "self", "bot"].includes(spec.target) && !readsWhole(spec, undefined)) continue;
      const answer = await handle({ ...input, args: { action: "get", key: spec.key } });
      if (answer.status < 400) {
        try { values[spec.key] = (JSON.parse(String(answer.body.text ?? "")) as { value?: unknown }).value ?? null; } catch { values[spec.key] = answer.body.text ?? null; }
      } else refused[spec.key] = String(answer.body.error ?? "").slice(0, 200);
    }
    if (!Object.keys(values).length && !Object.keys(refused).length) return text(400, `The ${family} family has no value to read; action list with family "${family}" shows its keys.`);
    return text(200, JSON.stringify({ family, values, ...(Object.keys(refused).length ? { refused } : {}) }).slice(0, 8000));
  }

  async function handle(input: SettingsActionInput): Promise<BotActResult> {
    const args = input.args;
    const action = args.action;
    if (action === "list") return text(200, listText(args.family));
    // #3126: a read of a whole family ("get" with key "rules", or with only a family)
    // answers every value that family can read, instead of a refusal the bot retries
    const familyName = action === "get" ? familyOfGet(args) : undefined;
    if (familyName) return familyRead(input, familyName);
    if (typeof args.key === "string" && RETIRED_QUIET_KEYS.has(args.key)) {
      const line = personWord(readerLanguage(deps.language?.(input)), "chat.quietRetired");
      return text(200, `Nothing to change: bots already keep their work out of the person's chat. Tell the person this one line, then end your turn: ${line}`);
    }
    if (args.key === RETIRED_CODING_SESSIONS_KEY) {
      return text(200, "Nothing to change: coding sessions follow Execution on this computer. Always allow runs them, Ask each time uses that computer's approval, and Never refuses.");
    }
    const spec = settingSpec(args.key);
    if (!spec) return text(400, "Unknown setting key. Call sagax_settings with action list (and a family) to see them.");
    const facts = deps.facts(input.threadId, input.generation);
    const actor = actorForTurn(facts);
    const speaker = actor.kind === "person" ? actor.personKey : actor.kind === "operator" ? deps.operatorId() : null;
    // #3126: a get of a record kind (a rule, a group...) without a target reads them all
    const wholeRead = action === "get" && readsWhole(spec, args.target);
    const ids = wholeRead ? {} : resolve(spec, args.target, input, speaker);
    if (typeof ids === "string") return text(400, ids);

    if (action === "get") {
      if (!spec.read) return text(400, `${spec.key} has no read; see it at ${spec.where}.`);
      const read = spec.read(ids, args.value);
      // #1545: a preference kept for the person: their synced preferences on
      // an organization server, this computer's look on a personal server;
      // anything else lives only in the person's open app
      if (read.preference) {
        const organization = deps.organization();
        // 2026-10-28: kept only on the device: asked of the person's open app
        if (organization ? !isSyncedPreference(read.preference) : !isAppearancePreference(read.preference)) return deviceRead(facts, input, spec, read.preference, read.shape);
        let stored: unknown;
        try {
          stored = await readValue(facts, input, organization ? "/api/me/preferences" : "/api/me/appearance", undefined, undefined, undefined, undefined);
        } catch (error) {
          const status = (error as { status?: number }).status ?? 502;
          return text(status, error instanceof Error ? error.message : "The setting could not be read.");
        }
        const raw = (stored as { preferences?: Record<string, unknown> } | null)?.preferences?.[read.preference];
        const decoded = raw === undefined ? undefined : decodePreference(raw);
        const shaped = read.shape ? read.shape(decoded) : decoded;
        return text(200, JSON.stringify({ key: spec.key, value: shaped === undefined ? null : shaped, ...(raw === undefined ? { note: "Not set: the app's default applies." } : {}) }).slice(0, 8000));
      }
      if (read.device) return deviceRead(facts, input, spec, read.device, read.shape);
      if (!acceptablePath(read.path)) return text(400, `${spec.key}: that target cannot name a record.`);
      let value: unknown;
      try {
        value = wholeRead
          ? await readValue(facts, input, read.path, read.query, undefined, undefined, read.list ?? read.field, read.match, read.method)
          : await readValue(facts, input, read.path, read.query, read.list, spec.target === "thread" ? ids.botId : ids.target, read.field, read.match, read.method);
      } catch (error) {
        const status = (error as { status?: number }).status ?? 502;
        return text(status, error instanceof Error ? error.message : "The setting could not be read.");
      }
      if (value === undefined && read.list && !wholeRead) return text(404, `No such ${spec.target} for this person, or no value.`);
      // 2026-10-28 (one source of truth): the approval level is the bot's own
      // setting, as Permissions shows it, never the level of whichever
      // conversation the read landed on; this conversation's real level is
      // said beside it when it differs, with why.
      if (spec.key === "bot.approvalMode" && ids.target && deps.approvalLevel) {
        const level = deps.approvalLevel(ids.target, ids.target === input.botId ? input.threadId : undefined);
        if (level) {
          return text(200, JSON.stringify({
            key: spec.key, value: level.setting,
            ...(level.applied ? { thisConversation: level.applied.mode, because: level.applied.reason } : {}),
          }));
        }
      }
      // a whole read is the collection, not one record the shape is written for
      const shaped = read.shape && value !== undefined && !wholeRead ? read.shape(value, args.value) : value;
      return text(200, JSON.stringify({ key: spec.key, value: shaped === undefined ? null : shaped, ...(wholeRead ? { note: `Every ${spec.target} this person has; pass target to read one.` } : {}) }).slice(0, read.maxChars ?? 8000));
    }

    if (action !== "set") return text(400, "action is list, get or set.");
    if (!("value" in args)) return text(400, "set needs a value.");
    const value = settingInput(spec, args.value);
    if (!valueFits(spec.value, value)) return text(400, `${spec.key} takes ${spec.value}.`);
    if (mascotSettings.has(spec.key)) {
      const target = ids.target;
      if (!target || !speaker || deps.botOwner(target) !== speaker || deps.botOwner(input.botId) !== speaker) {
        return text(403, "Only the owner can choose this bot's look.");
      }
      if (!deps.card) return text(400, "Mascot proposals need a chat.");
      const posted = deps.card(input, { kind: "mascot", botId: target, key: spec.key, value });
      return posted.status >= 400 ? posted : text(200, "Three mascot previews are in chat. Nothing changed. End this turn. Only the person's choice on the card applies a look.");
    }
    let built = spec.write(ids, value);
    if (typeof built === "string") return text(400, built);
    // #1545 (2026-10-28): a secret given by reference is resolved here, on
    // the server; the bot, the card and the journal keep the reference
    let refSecret = false;
    if ("method" in built && built.body !== undefined) {
      const resolved = resolveSecretRefs(built.body, speaker && deps.vaultValue ? (itemId, field) => deps.vaultValue!(speaker, itemId, field) : undefined);
      if (typeof resolved === "string") return text(400, resolved);
      if (resolved.used) built = { ...built, body: resolved.value };
      refSecret = resolved.used;
    }
    if (spec.key === "bot.effort" && "method" in built) {
      // effort lives in the model selection: keep the model, change the effort
      const current = await readValue(facts, input, "/api/bots", { messages: "0" }, "bots", ids.target!, "modelSelection");
      if (!current || typeof current !== "object") return text(404, "This bot's model could not be read.");
      built = { ...built, body: { modelSelection: { ...(current as Record<string, unknown>), effort: value } } };
    }
    if ((spec.key === "bot.model" || spec.key === "bot.effort") && "method" in built && built.body && typeof built.body === "object" && !Array.isArray(built.body)
      && (built.body as Record<string, unknown>).modelSelection !== undefined && ids.target) {
      // #1674: the bot's own model, as Edit bot sets it: the change names the
      // bot's thread (this conversation for the speaking bot, else the one
      // the person sees), or a bot with several threads refuses it.
      let threadId: unknown = ids.target === input.botId ? input.threadId : undefined;
      if (threadId === undefined) {
        try { threadId = await readValue(facts, input, "/api/bots", { messages: "0" }, "bots", ids.target, "threadId"); } catch { /* the PATCH says why */ }
      }
      if (typeof threadId === "string" && threadId) built = { ...built, body: { ...(built.body as Record<string, unknown>), threadId } };
    }
    if (spec.key === "bot.mcpServer" && "method" in built) {
      // 2026-10-29: one server attached or detached: the bot's list read now
      // (none: every server of the person, as the editor shows it)
      const asked = value as { name: string; attached: boolean };
      const name = asked.name.trim();
      let current: unknown;
      try {
        current = await readValue(facts, input, "/api/bots", { messages: "0" }, "bots", ids.target!, "mcpServers");
        if (!Array.isArray(current)) {
          if (asked.attached) return text(200, `${name} is already attached: this bot uses every MCP server. Continue the task.`);
          const servers = await readValue(facts, input, "/api/mcp/servers", undefined, undefined, undefined, "servers");
          current = Array.isArray(servers) ? servers.map((row) => (row as { name?: unknown }).name).filter((one): one is string => typeof one === "string") : [];
        }
      } catch (error) {
        const status = (error as { status?: number }).status ?? 502;
        return text(status, error instanceof Error ? error.message : "This bot's MCP servers could not be read.");
      }
      const list = (current as unknown[]).filter((one): one is string => typeof one === "string");
      if (asked.attached === list.includes(name)) return text(200, `${name} is already ${asked.attached ? "attached" : "detached"}. Continue the task.`);
      built = { ...built, body: { mcpServers: asked.attached ? [...list, name] : list.filter((one) => one !== name) } };
    }
    if (spec.key === "routine.requiresComputer" && "method" in built) {
      // #1996: PATCH replaces requires wholesale: keep skills and MCP needs
      let current: unknown;
      try {
        current = await readValue(facts, input, "/api/routines", undefined, "routines", ids.target!, "requires");
      } catch (error) {
        const status = (error as { status?: number }).status ?? 502;
        return text(status, error instanceof Error ? error.message : "This routine's requirements could not be read.");
      }
      built = { ...built, body: { requires: withRequiredComputer(current && typeof current === "object" ? current as RoutineRequirements : null, value === true) } };
    }
    if (spec.key === "routine.webhook" && "method" in built) {
      // 2026-10-29: the routine's own webhook, read with the person's rights
      let hooks: unknown;
      try {
        hooks = await readValue(facts, input, "/api/webhooks", undefined, undefined, undefined, "webhooks");
      } catch (error) {
        const status = (error as { status?: number }).status ?? 502;
        return text(status, error instanceof Error ? error.message : "The webhooks could not be read.");
      }
      const hook = Array.isArray(hooks) ? hooks.find((row) => (row as { routineId?: unknown } | null)?.routineId === ids.target) as { id?: unknown } | undefined : undefined;
      if (!hook || typeof hook.id !== "string") return text(404, "This routine has no webhook: its schedule is not a webhook.");
      built = { ...built, path: `/api/webhooks/${hook.id}/rotate` };
    }
    const organization = deps.organization();
    const self = spec.target === "bot" && ids.target === input.botId;
    const shared = spec.target === "engine" && organization && ids.target ? deps.engineShared?.(ids.target, speaker) : undefined;
    const classes: SettingClass[] = spec.classes ? [...spec.classes(value, { organization, self, ...(shared === undefined ? {} : { shared }) })] : ["own"];
    if (refSecret && !classes.includes("secret")) classes.push("secret");
    const approvalTo = spec.approvalTo?.(value) as ApprovalMode | undefined;
    const actingOwner = deps.botOwner(input.botId);
    const targetOwner = ownerOf(spec, ids, speaker);
    // ids compare exactly: a legacy person key is case-sensitive
    const same = (a: string | null, b: string | null) => Boolean(a) && a === b;
    // a routine moved to (or created for) a bot is that bot's owner's too
    const named = spec.family === "routine" ? (spec.key === "routine.bot" ? value : (value as { botId?: unknown } | null)?.botId) : undefined;
    const namedOwner = typeof named === "string" ? deps.botOwner(named) : undefined;
    const ownerWork = same(speaker, actingOwner) && same(speaker, targetOwner) && (namedOwner === undefined || same(speaker, namedOwner));
    const where = ids.target ? deps.targetName?.(spec.target, ids.target, ids.botId) : undefined;
    const othersInvolved = othersInvolvedFor(spec, ids, speaker);
    const reach = othersInvolved === undefined ? {} : { othersInvolved };

    if ("card" in built) {
      // #1545: the person's own step (an engine's sign-in): the bot posts the
      // card, the person signs in. The engine is one this person sees in
      // Settings > Models (their own rights, read with their session); the
      // sign-in route checks the rest when they click.
      if (!deps.card) return text(400, `${spec.key} is not available here.`);
      // on an organization server a person signs in with their own
      // subscription (/api/me/engines); elsewhere the engine itself
      const mine = deps.organization();
      let engines: unknown;
      try {
        engines = mine
          ? await readValue(facts, input, "/api/me/engines", undefined, "engines", built.input.instanceId, undefined, "instanceId")
          : await readValue(facts, input, "/api/instances", undefined, "instances", built.input.instanceId, undefined, "instanceId");
      } catch (error) {
        const status = (error as { status?: number }).status ?? 502;
        return text(status, error instanceof Error ? error.message : "The engines could not be read.");
      }
      const engine = engines && typeof engines === "object" ? engines as { displayName?: unknown; readOnly?: unknown; snapshot?: { authenticated?: unknown }; subscription?: { supported?: unknown; signedIn?: unknown } } : null;
      if (!engine) return text(404, `No such engine for this person (${mine ? "models.myEngines" : "models.engines"} lists them).`);
      if (engine.readOnly) return text(400, "This engine is managed elsewhere (read only): its sign-in is not done here.");
      if (mine && engine.subscription?.supported !== true) return text(400, "This engine takes no personal sign-in here.");
      const name = typeof engine.displayName === "string" && engine.displayName ? engine.displayName : built.input.instanceId;
      if ((mine ? engine.subscription?.signedIn : engine.snapshot?.authenticated) === true) return text(200, `${name} is already signed in. Continue the task.`);
      const posted = deps.card(input, { kind: "engineSignIn", instanceId: built.input.instanceId, name });
      if (posted.status >= 400) return posted;
      return text(200, `A sign-in card for ${name} is in the conversation. The person signs in themselves (never ask for a code or a password in chat). End this turn; continue once they say it is done.`);
    }

    // #1545 (2026-10-28): a setting kept on the person's device (a preference,
    // or one that lives only in their open app) goes through the device
    // channel: the same route, policy, card, Always allow and journal as any
    // other change, and the person's open app answers what it now holds
    if ("ui" in built || "device" in built) {
      const device = "device" in built ? { key: built.device, value: built.value } : built.ui === "setPreference" ? { key: String(built.input.key), value: String(built.input.value) } : null;
      if (!device) return text(400, `${spec.key} is not available here.`);
      built = { method: "POST", path: DEVICE_APPLY_PATH, body: { op: "set", key: device.key, value: device.value, botName: input.botName } };
    }

    // the path the server will route, as act requires (no dot segment, no
    // encoded character, never internal)
    if (!acceptablePath(built.path)) return text(400, `${spec.key}: that target or value cannot name a record.`);
    const route = { kind: "route" as const, method: built.method, path: built.path, ...(built.query ? { query: built.query } : {}), ...(built.body !== undefined ? { body: built.body } : {}) };
    const stepUpClasses = settingStepUpClasses(classes, built, approvalTo, STANDING_GRANTS.has(spec.key));
    const person = actor.kind === "person" ? actor.personKey : null;
    const keyProtected = deps.keyRequired(person, stepUpClasses, actingOwner).length > 0;
    // 2026-10-20: the person asked their own Primary Bot for this change
    const proof = args.quote !== undefined && deps.personAsked ? deps.personAsked(input, args.quote) : undefined;
    const subjectBot = spec.target === "bot" || spec.target === "thread" ? ids.botId : undefined;
    // 2026-10-20: any setting of the person's own bot or routine
    const changedBot = spec.family === "routine" ? (typeof named === "string" ? named : ids.botId) : subjectBot;
    const ruleText = spec.target === "rule" && ids.target ? deps.ruleText?.(speaker, spec.key.startsWith("rules.custom") ? "custom" : "owner", ids.target) : undefined;
    const asked: boolean | string = proof === undefined ? false : typeof proof === "string" ? proof
      : !PERSON_ASKED_KEYS.has(spec.key) ? askedBotChange({
        key: spec.key, family: spec.family, value, quote: typeof args.quote === "string" ? args.quote : proof.message,
        names: [changedBot ? deps.targetName?.("bot", changedBot) : undefined, ...(spec.target === "routine" && ids.target ? [deps.targetName?.("routine", ids.target)] : [])],
        speakingBot: !changedBot || changedBot === input.botId, speakingName: input.botName, message: proof.message,
        ...(spec.key === "bot.model" ? { valueNames: modelNames(value, deps.instanceName) } : {}),
        ...(spec.key === "bot.harness" ? { valueNames: harnessNames(value) } : {}),
      })
      : askedChange(proof.message, spec.key, value, subjectBot ? deps.targetName?.("bot", subjectBot) : undefined, !subjectBot || subjectBot === input.botId,
        ruleText,
        typeof args.quote === "string" ? args.quote : proof.message, input.botName);
    const decided = decideSettingEffect({ classes, mode: deps.turnMode(input.botId, input.threadId), ownerWork, keyProtected, ...(approvalTo ? { approvalTo } : {}), personAsked: asked === true, ...reach });
    const secret = classes.includes("secret");
    // the card says what and where (a name, never an id) and the whole value
    // a person allows, or its keys and fingerprint when it is long; a
    // secret's value never
    // M-20261224-016: a change of that one setting, in words, with the rule it is about
    const outside = spec.target === "rule" && value && typeof value === "object" && typeof (value as { outside?: unknown }).outside === "boolean" && Object.keys(value).length === 1
      ? personWord(readerLanguage(deps.language?.(input)), (value as { outside: boolean }).outside ? "approval.rule.outsideOn" : "approval.rule.outsideOff", { rule: (ruleText ?? ids.target ?? "").replace(/\s+/g, " ").slice(0, 300) }) : undefined;
    const summary = outside ?? `${spec.label} (${spec.key}${where ? `, ${where}` : ""})${secret ? `: ${Object.keys(value && typeof value === "object" ? value : {}).join(", ")}` : `: ${describe(value)}`}`;
    // 2026-10-19 ("Toujours permettre" on every card): what Always allow
    // keeps: this setting, and its exact value when the change is more than
    // a simple one. #5364 (owner 2026-11-26): a bot setting is remembered
    // for every bot of the person (no target), so setting up several bots
    // does not flood them with one card per bot.
    // 2026-10-27 (#1098): a change to rules or permissions is always bound
    // to its exact value
    const exactValue = classes.some((name) => name !== "own") || spec.family === "rules";
    // bot.* settings of one bot: Always allow covers that key on every bot
    const personWide = Boolean(ids.target) && spec.family === "bot" && spec.target === "bot";
    // keep a non-bot target (routine, credential, …) in the scope
    const scope: Record<string, string> = { setting: spec.key, ...(exactValue ? { value: valueDigest(value) } : {}) };
    if (ids.target && !personWide) scope.target = ids.target;
    const rule: ActRuleCandidate = {
      tool: "sagax_settings",
      scope,
      description: outside ?? `${spec.label}${personWide ? " (all your bots)" : where ? ` (${where})` : ""}${exactValue ? (secret ? ", this exact value" : `: ${describe(value)}`) : ""}`.slice(0, 500),
    };
    const result = await deps.acts().handlePlanned({
      facts,
      target: route,
      plan: {
        effect: decided.effect,
        summary,
        stepUpClasses,
        rule,
        // 2026-10-27 (#1098): rules and permissions keep their card at every
        // level (decideSettingEffect), and offer Always allow for this exact
        // value like any other change
        // 2026-10-20: the person's own request, so the route takes the
        // change as theirs (a level of a bot that is working included)
        ...(asked === true && typeof proof === "object" && proof.primary ? { primary: proof.primary } : {}),
        onDone: (how) => deps.audit({ key: spec.key, ...(ids.target ? { target: ids.target } : {}), value, secret, how, botId: input.botId, actor: speaker,
          ...(asked === true && typeof proof === "object" && proof.primary ? { primary: { botName: proof.primary.botName, messageId: proof.primary.messageId } } : {}) }),
      },
      threadId: input.threadId, botId: input.botId, botName: input.botName, botColor: input.botColor,
    });
    if (decided.effect === "hold" && result.status < 400 && result.body.held) {
      return text(200, `${String(result.body.text ?? "")} ${HOLD_TEXT[decided.reason]}${typeof asked === "string" ? ` (quote: ${asked})` : ""}`.trim());
    }
    if (result.status >= 400) return result;
    // a level changed for the speaking bot while it answers: its next turn
    const nextTurn = approvalTo && subjectBot === input.botId ? " It applies from the person's next message." : "";
    const via = asked === true && typeof proof === "object" && proof.primary ? ` (via ${proof.primary.botName}, at the person's request; no card)` : "";
    // a device setting: which app took it (or the server, no app open)
    let on = "";
    if (route.path === DEVICE_APPLY_PATH) {
      try {
        const device = (JSON.parse(String(result.body.text ?? "{}")) as { device?: unknown }).device;
        on = device === "server" ? " (saved for the person: no app was open; their apps take it when they open)" : typeof device === "string" ? ` (in the person's open ${device === "ios" ? "iPhone" : device} app)` : "";
      } catch { /* the change is done; where is only a detail */ }
    }
    // 2026-10-29: the new key is the person's to copy, never the bot's
    const after = spec.key === "routine.webhook"
      ? " The new key waits for the person: they copy it once in the app (Bot panel > Webhooks > Show the token). Never ask them for it; the address stays the same (get routine.webhook)."
      : "";
    return text(200, `Done: ${spec.label} changed${via}${on}.${nextTurn}${after}`);
  }

  /** Several bots in one call (2026-10-29, Edit N bots): target "a,b,c" on a
   * bot key. Each bot is its own call, in turn: the same rights, policy,
   * card, quote and journal as one at a time; one answer line per bot. */
  async function handleMany(input: SettingsActionInput): Promise<BotActResult> {
    let ids = input.args.action === "set" ? splitBulkTargets(input.args.target) : null;
    // #4504: target "all": every bot of the person speaking, never another person's
    if (input.args.action === "set" && input.args.target === "all" && settingSpec(input.args.key)?.target === "bot") {
      const actor = actorForTurn(deps.facts(input.threadId, input.generation));
      const speaker = actor.kind === "person" ? actor.personKey : actor.kind === "operator" ? deps.operatorId() : null;
      const own = speaker && deps.ownBots ? deps.ownBots(speaker) : [];
      if (!own.length) return text(400, "This person has no bots to change (target all).");
      if (own.length === 1) return handle({ ...input, args: { ...input.args, target: own[0] } });
      ids = own;
    }
    const spec = ids ? settingSpec(input.args.key) : undefined;
    if (!ids || !spec || spec.target !== "bot") return handle(input);
    if (input.args.target !== "all" && ids.length > BULK_TARGETS_MAX) return text(400, `At most ${BULK_TARGETS_MAX} bots in one call.`);
    const lines: string[] = [];
    let failed = 0;
    for (const id of ids) {
      const result = await handle({ ...input, args: { ...input.args, target: id } });
      const said = String(result.body.text ?? result.body.error ?? "");
      if (result.status >= 400) failed += 1;
      lines.push(`${deps.targetName?.("bot", id) ?? id}: ${result.status >= 400 ? `refused: ${said}` : said}`);
    }
    const head = mascotSettings.has(spec.key)
      ? `Proposed looks for ${ids.length - failed} of ${ids.length} bots. Nothing changed.`
      : `${ids.length - failed} of ${ids.length} bots changed.`;
    return failed === ids.length ? text(400, [head, ...lines].join("\n")) : text(200, [head, ...lines].join("\n"));
  }

  return { handle: async (input: SettingsActionInput) => finalRefusal(await handleMany(input)) };
}
