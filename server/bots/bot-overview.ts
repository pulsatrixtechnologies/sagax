// One builder for "what does this bot do" plain-language sentences, so the
// phones (step 5) and the web settings dialog agree on the same wording. The
// route in index.ts (botOverview()) is the only place that reads server-only
// state (engine capabilities, connected-apps inventory, history); everything
// here is pure and takes that state already gathered as OverviewFacts.
import type { BotRecord } from "../store.ts";
import type { Routine } from "../routines/routines.ts";
import type { RoutineRequestSchedule } from "../../shared/routine-request.ts";
import { approvalModeFor } from "../../shared/approval-mode.ts";
import { cronScheduleLabel } from "../../shared/cron-label.ts";
import { githubEventScheduleLabel } from "../../shared/routine-github.ts";
import { productEventScheduleLabel } from "../../shared/routine-product-event.ts";

export interface BotOverview {
  who: { name: string; title: string; blurb: string; soulLead: string };
  does: string[];
  reaches: string[];
  wont: string[];
  recent: Array<{ at: number; summary: string }>;
  /** Optional setup ideas, each pointing at the relevant settings section.
   * These are customization suggestions, not requirements for chatting. */
  setup: SetupStep[];
}

export type SetupStepId = "identity" | "soul" | "folder" | "schedule";
export type SetupStepSection = "details" | "soul" | "access" | "routines";

export interface SetupStep {
  id: SetupStepId;
  label: string;
  done: boolean;
  /** Bot-settings section for this customization. */
  section?: SetupStepSection;
}

export interface OverviewFacts {
  bot: Pick<
    BotRecord,
    | "name"
    | "title"
    | "description"
    | "soul"
    | "computer"
    | "cloudBackend"
    | "cwd"
    | "autoApprove"
    | "approvalMode"
    | "approvePeerComms"
    | "peers"
    | "browser"
    | "chiefOfStaff"
    | "managedSections"
  >;
  routines: Array<{
    id: string;
    name: string;
    enabled: boolean;
    schedule: RoutineRequestSchedule | Routine["schedule"];
    nextRunAt: number | null;
  }>;
  runs: Array<{ routineId: string; status: string; finishedAt?: number; startedAt?: number; scheduledFor: number }>;
  webhooks: Array<{ name: string; enabled: boolean }>;
  skills: Array<{ name: string; description: string; enabled: boolean }>;
  engine: { agentsMcp?: boolean; browserMcp?: boolean; computerMcp?: boolean } | null;
  browserEnabled?: boolean;
  /** This server is a Cloud home (cloud-home.ts): it has no "this computer"
   * of the person's and no Local VM. */
  cloudHome?: boolean;
  sectionPeers: number;
  timeZone: string;
  recent: Array<{ at: number; summary: string }>;
  /** The reader's language (`?lang=` on the route); English when absent. */
  language?: "en" | "fr";
}

type Say = (en: string, fr: string) => string;

function sayIn(facts: Pick<OverviewFacts, "language">): Say {
  return (en, fr) => (facts.language === "fr" ? fr : en);
}

/** The first paragraph of a SOUL.md-style persona, capped at 240 characters
 * so a settings-dialog card never renders a full standing-instructions
 * document inline. */
export function soulLead(soul: string | undefined): string {
  const trimmed = (soul ?? "").trim();
  if (!trimmed) return "";
  const paragraph = (trimmed.split(/\r?\n\s*\r?\n/)[0] ?? trimmed).trim();
  return paragraph.length > 240 ? `${paragraph.slice(0, 240).trimEnd()}…` : paragraph;
}

function lowerFirst(value: string): string {
  return value.length ? value[0]!.toLowerCase() + value.slice(1) : value;
}

function time(at: number, timeZone: string, language: "en" | "fr" = "en"): string {
  return new Date(at).toLocaleTimeString(language === "fr" ? "fr-CA" : "en-US", { hour: "numeric", minute: "2-digit", timeZone });
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "09:05" → "9:05 AM" — the daily schedule's wall-clock time as a person
 * would say it, with no timezone suffix (the Overview is read in the
 * timezone it was built for). */
function clockTime(hhmm: string, language: "en" | "fr" = "en"): string {
  const [h = 0, m = 0] = hhmm.split(":").map((part) => Number.parseInt(part, 10) || 0);
  return time(Date.UTC(2000, 0, 1, h, m), "UTC", language);
}

const FRENCH_DAY_NAMES = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** schedulePhrase's French, shape for shape. */
function frenchSchedulePhrase(schedule: OverviewFacts["routines"][number]["schedule"], timeZone: string): string {
  if (schedule.type === "cron") return cronScheduleLabel(schedule, "fr");
  if (schedule.type === "once") {
    const date = new Date(schedule.at).toLocaleDateString("fr-CA", { month: "long", day: "numeric", timeZone });
    return `Une fois le ${date} à ${time(schedule.at, timeZone, "fr")}`;
  }
  if (schedule.type === "interval") {
    const minutes = schedule.everyMinutes;
    if (minutes < 60) return minutes === 1 ? "Chaque minute" : `Toutes les ${minutes} minutes`;
    if (minutes === 60) return "Toutes les heures";
    if (minutes % 60 === 0) return `Toutes les ${minutes / 60} heures`;
    return `Toutes les ${Math.floor(minutes / 60)} h ${minutes % 60}`;
  }
  if (schedule.type === "webhook") return "Quand un webhook arrive";
  if (schedule.type === "event" && schedule.source === "perspicax") return `Sur un changement (${schedule.resources.join(", ")})`;
  if (schedule.type === "event") return schedule.source === "github" ? `Sur ${githubEventScheduleLabel(schedule)}` : "Quand un courriel arrive";
  if (schedule.type === "limit_reset") {
    const at = "at" in schedule ? schedule.at : null;
    return at === null
      ? `Quand la limite ${schedule.engine} se réinitialise`
      : `Quand la limite ${schedule.engine} se réinitialise (prochaine à ${time(at, timeZone, "fr")})`;
  }
  const days = schedule.weekdays;
  const at = ` à ${clockTime(schedule.time, "fr")}`;
  if (days.length === 7) return `Tous les jours${at}`;
  if (days.join(",") === "1,2,3,4,5") return `En semaine${at}`;
  const names = days.map((day: number) => FRENCH_DAY_NAMES[day]).join(", ");
  if (days.length === 1) return `Chaque ${names}${at}`;
  return `${names.charAt(0).toUpperCase()}${names.slice(1)}${at}`;
}

/** The schedule as the opening phrase of a Does line — "Every 5 minutes",
 * "Every weekday at 9:00 AM", "Once on September 5 at 12:00 PM". The
 * approval card's scheduleText() carries the anchor instant and timezone
 * name because a card must be exact; a plain-language overview must not. */
function schedulePhrase(schedule: OverviewFacts["routines"][number]["schedule"], timeZone: string): string {
  if (schedule.type === "cron") return cronScheduleLabel(schedule);
  if (schedule.type === "once") {
    const date = new Date(schedule.at).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone });
    return `Once on ${date} at ${time(schedule.at, timeZone)}`;
  }
  if (schedule.type === "interval") {
    const minutes = schedule.everyMinutes;
    if (minutes < 60) return `Every ${minutes} minute${minutes === 1 ? "" : "s"}`;
    if (minutes === 60) return "Every hour";
    if (minutes % 60 === 0) return `Every ${minutes / 60} hours`;
    return `Every ${Math.floor(minutes / 60)} hour${Math.floor(minutes / 60) === 1 ? "" : "s"} ${minutes % 60} minutes`;
  }
  if (schedule.type === "webhook") return "When a webhook delivery arrives";
  if (schedule.type === "event" && schedule.source === "perspicax") return `On ${productEventScheduleLabel(schedule)}`;
  if (schedule.type === "event") return schedule.source === "github" ? `On ${githubEventScheduleLabel(schedule)}` : "When email arrives";
  if (schedule.type === "limit_reset") {
    const at = "at" in schedule ? schedule.at : null;
    return at === null
      ? `When ${schedule.engine} limit resets`
      : `When ${schedule.engine} limit resets (next ${time(at, timeZone)})`;
  }
  const days = schedule.weekdays;
  const at = ` at ${clockTime(schedule.time)}`;
  if (days.length === 7) return `Every day${at}`;
  if (days.join(",") === "1,2,3,4,5") return `Every weekday${at}`;
  if (days.length === 1) return `Weekly on ${DAY_NAMES[days[0]!]}${at}`;
  return `${days.map((day: number) => DAY_NAMES[day]).join(", ")}${at}`;
}

/** The most recent run for a routine, by (finishedAt ?? startedAt ??
 * scheduledFor) — not merely the first match in `runs`, since callers may
 * hand this an unsorted or multi-routine list. */
function latestRunFor(runs: OverviewFacts["runs"], routineId: string): OverviewFacts["runs"][number] | undefined {
  let best: OverviewFacts["runs"][number] | undefined;
  let bestAt = -Infinity;
  for (const run of runs) {
    if (run.routineId !== routineId) continue;
    const at = run.finishedAt ?? run.startedAt ?? run.scheduledFor;
    if (at > bestAt) {
      bestAt = at;
      best = run;
    }
  }
  return best;
}

/** A run's stored status in French. */
function frenchRunStatus(status: string): string {
  const words: Record<string, string> = { completed: "terminée", failed: "échouée", running: "en cours", waiting: "en attente", queued: "en file", cancelled: "annulée", missed: "manquée", deferred: "reportée" };
  return words[status] ?? status;
}

function doesLines(facts: OverviewFacts): string[] {
  const lines: string[] = [];
  const say = sayIn(facts);
  const language = facts.language ?? "en";
  for (const routine of facts.routines) {
    if (!routine.enabled) {
      lines.push(say(`Paused: ${routine.name}.`, `En pause : ${routine.name}.`));
      continue;
    }
    const next = routine.nextRunAt != null ? time(routine.nextRunAt, facts.timeZone, language) : undefined;
    const nextRun = next ? say(` Next run ${next}.`, ` Prochaine exécution à ${next}.`) : "";
    const latest = latestRunFor(facts.runs, routine.id);
    const at = latest ? latest.finishedAt ?? latest.startedAt ?? latest.scheduledFor : undefined;
    const last = latest ? time(at!, facts.timeZone, language) : "";
    const lastRun = latest ? say(` Last run ${latest.status} at ${last}.`, ` Dernière exécution (${frenchRunStatus(latest.status)}) à ${last}.`) : "";
    const phrase = language === "fr" ? frenchSchedulePhrase(routine.schedule, facts.timeZone) : schedulePhrase(routine.schedule, facts.timeZone);
    lines.push(`${phrase}${say(":", " :")} ${routine.name}.${nextRun}${lastRun}`);
  }
  for (const skill of facts.skills) {
    if (!skill.enabled) continue;
    const what = skill.description || skill.name;
    lines.push(say(`Knows how to ${lowerFirst(what)}.`, `Sait faire ceci : ${lowerFirst(what)}.`));
  }
  for (const webhook of facts.webhooks) {
    if (!webhook.enabled) continue;
    lines.push(say(`Listens for “${webhook.name}” webhooks.`, `Écoute les webhooks « ${webhook.name} ».`));
  }
  return lines;
}

function computerReach(computer: BotRecord["computer"], cloudHome = false, say: Say = (en) => en): string | null {
  // A Cloud home never offers either; say so rather than list a preference
  // that every task there refuses.
  const unavailable = cloudHome ? say(", which isn't available on My Cloud", ", qui n'est pas offert sur Mon Cloud") : "";
  switch (computer) {
    case "cloud":
      return say("Computer preference: cloud computer.", "Ordinateur préféré : ordinateur infonuagique.");
    case "vm":
      return say(`Computer preference: Local VM${unavailable}.`, `Ordinateur préféré : VM locale${unavailable}.`);
    case "local":
      return say(`Computer preference: this computer${unavailable}.`, `Ordinateur préféré : cet ordinateur${unavailable}.`);
    case "browser":
      return say("Computer preference: browser only.", "Ordinateur préféré : navigateur seulement.");
    case "off":
      return null;
    default:
      return say("Computer preference: Auto; availability is checked when a task starts.", "Ordinateur préféré : Auto ; la disponibilité est vérifiée au début d'une tâche.");
  }
}

function reachesLines(facts: OverviewFacts): string[] {
  const lines: string[] = [];
  const say = sayIn(facts);
  const computer = computerReach(facts.bot.computer, facts.cloudHome, say);
  if (computer) lines.push(computer);
  lines.push(facts.bot.cwd
    ? say(`Works in ${facts.bot.cwd}.`, `Travaille dans ${facts.bot.cwd}.`)
    : say("Works in its private workspace.", "Travaille dans son espace privé."));
  if (facts.browserEnabled && facts.engine?.browserMcp && facts.bot.browser !== false && facts.bot.computer !== "off") lines.push(say("Has the built-in browser.", "A le navigateur intégré."));
  if (facts.engine?.agentsMcp && facts.sectionPeers > 0 && facts.bot.peers?.length !== 0) {
    const scope = facts.bot.chiefOfStaff && facts.bot.managedSections?.length
      ? say("its allowed teams", "ses équipes permises")
      : say("its section", "sa section");
    const plural = facts.sectionPeers === 1 ? "" : "s";
    lines.push(say(`Can talk to ${facts.sectionPeers} other bot${plural} in ${scope}.`, `Peut parler à ${facts.sectionPeers} autre${plural} bot${plural} dans ${scope}.`));
  }
  if (facts.bot.chiefOfStaff) lines.push(say("Coordinates its section as Primary Bot.", "Coordonne sa section comme bot principal."));
  if (facts.bot.chiefOfStaff && facts.bot.managedSections?.length) {
    const teams = facts.bot.managedSections.map(name => name || say("General", "Général")).join(", ");
    lines.push(say(`May also coordinate these teams: ${teams}.`, `Peut aussi coordonner ces équipes : ${teams}.`));
  }
  return lines;
}

function wontLines(facts: OverviewFacts): string[] {
  const lines: string[] = [];
  const mode = approvalModeFor(facts.bot);
  const say = sayIn(facts);
  if (mode === "ask") lines.push(say("Command approvals use Ask mode; saved permissions and provider rules still apply.", "Les commandes s'approuvent en mode Demander ; les permissions enregistrées et les règles du fournisseur s'appliquent toujours."));
  if (mode === "custom") lines.push(say("Command approvals follow the provider's custom configuration.", "Les approbations de commandes suivent la configuration personnalisée du fournisseur."));
  if (facts.bot.peers?.length === 0) lines.push(say("Cannot initiate contact with other bots.", "Ne peut pas contacter d'autres bots de lui-même."));
  else if (mode !== "full" && facts.bot.approvePeerComms) lines.push(say("Asks before contacting other bots.", "Demande avant de contacter d'autres bots."));
  else if (mode !== "full" && facts.bot.approvePeerComms === false) lines.push(say("Contacts other bots without asking first.", "Contacte d'autres bots sans demander."));
  if (facts.bot.computer === "off") lines.push(say("Can't use a computer.", "Ne peut pas utiliser d'ordinateur."));
  if (!facts.routines.some((routine) => routine.enabled)) lines.push(say("Won't act on a schedule.", "N'agit pas selon un horaire."));
  if (mode !== "full") lines.push(say("Profile proposal cards require your approval.", "Les cartes de proposition de profil demandent ton approbation."));
  return lines;
}

export function buildBotOverview(facts: OverviewFacts): BotOverview {
  return {
    who: {
      name: facts.bot.name,
      title: facts.bot.title,
      blurb: facts.bot.description,
      soulLead: soulLead(facts.bot.soul),
    },
    does: doesLines(facts),
    reaches: reachesLines(facts),
    wont: wontLines(facts),
    recent: facts.recent,
    setup: setupSteps(facts),
  };
}

const DEFAULT_BOT_NAMES = /^(new bot|bot|untitled)(\s*\d+)?$/i;

/** Optional customization ideas. Every step is derived from the same facts
 * the sentences use, so "done" here can never disagree with "Can reach". */
export function setupSteps(facts: OverviewFacts): SetupStep[] {
  const named = facts.bot.name.trim() !== "" && !DEFAULT_BOT_NAMES.test(facts.bot.name.trim());
  const described = facts.bot.title.trim() !== "" || facts.bot.description.trim() !== "";
  const routines = facts.routines.some((routine) => routine.enabled);
  const webhooks = facts.webhooks.some((webhook) => webhook.enabled);
  const say = sayIn(facts);
  const steps: SetupStep[] = [
    { id: "identity", label: say("Give it a name and a role", "Donne-lui un nom et un rôle"), done: named && described, section: "details" },
    { id: "soul", label: say("Write its standing instructions", "Écris ses instructions permanentes"), done: (facts.bot.soul ?? "").trim() !== "", section: "soul" },
    { id: "folder", label: say("Choose a working folder", "Choisis un dossier de travail"), done: Boolean(facts.bot.cwd), section: "access" },
  ];
  steps.push({ id: "schedule", label: say("Add a schedule or a trigger", "Ajoute un horaire ou un déclencheur"), done: routines || webhooks, section: "routines" });
  return steps;
}
