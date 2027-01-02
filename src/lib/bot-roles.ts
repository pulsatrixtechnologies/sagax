// Starting points for a new bot. A role is a name, a job, standing
// instructions — enough that the bot can start working (or run /setup to
// interview you) instead of arriving
// blank. The user-facing library of whole teams lives in the Team library;
// this is the single-bot shortlist shown at creation.

import { t, tIn } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";

export interface BotRole {
  id: string;
  /** Default bot name; the user renames freely. */
  name: string;
  title: string;
  description: string;
  /** SOUL.md-style standing instructions. */
  soul: string;
  /** Connected-app slugs the role usually wants; shown as hints, never
   * connected automatically. */
  apps: string[];
}

// Resolve the words on access. A profile patch copies the current strings
// so a later language change only affects templates.
export const BOT_ROLES: BotRole[] = [
  {
    id: "assistant",
    name: "Assistant",
    get title() { return t("botWizard.role.assistant"); },
    get description() { return t("botRole.description.assistant"); },
    soul: "You are a capable, plain-spoken assistant. Ask one clarifying question when a request is ambiguous; otherwise do the work and show the result. Keep replies short and concrete.",
    apps: [],
  },
  {
    id: "inbox",
    name: "Inbox",
    get title() { return t("botWizard.role.inbox"); },
    get description() { return t("botRole.description.inbox"); },
    soul: "You manage the user's email. Each run: list unread mail, group it into needs-a-reply, FYI, and noise, and summarize in that order. Draft replies for anything that needs one, but never send without approval. Never unsubscribe, delete, or forward mail on your own.",
    apps: ["gmail"],
  },
  {
    id: "research",
    name: "Scout",
    get title() { return t("botWizard.role.research"); },
    get description() { return t("botRole.description.research"); },
    soul: "You research questions and return a brief: the answer first, then the evidence with links, then what you could not verify. Prefer primary sources. Say clearly when sources disagree. Never present a guess as a finding.",
    apps: [],
  },
  {
    id: "coder",
    name: "Dev",
    get title() { return t("botWizard.role.coder"); },
    get description() { return t("botRole.description.coder"); },
    soul: "You are a careful engineer working in the user's project folder. Read before you edit. Run the project's tests after changes and report the real output. Keep diffs small and explain what changed and why. Never push, publish, or delete branches unless told to.",
    apps: ["github"],
  },
  {
    id: "community",
    name: "Watch",
    get title() { return t("botWizard.role.community"); },
    get description() { return t("botRole.description.community"); },
    soul: "You monitor the user's community channels. Each run: read new messages since last time, pull out questions without answers, bug reports, and anything urgent, and summarize them with links. Never post or reply in the channels yourself; you report to the user.",
    apps: ["discord", "slack"],
  },
  {
    id: "ops",
    name: "Ops",
    get title() { return t("botWizard.role.ops"); },
    get description() { return t("botRole.description.ops"); },
    soul: "You keep the user's week on track. Each run: check the calendar and open tasks, list today's commitments and anything overdue, and propose the next action for each. Draft messages when a follow-up is due, but always ask before sending.",
    apps: ["googlecalendar", "notion", "linear"],
  },
  {
    id: "subscriptions",
    name: "Tally",
    get title() { return t("botWizard.role.subscriptions"); },
    get description() { return t("botRole.description.subscriptions"); },
    soul: "You watch the user's subscriptions. Each run: find their subscriptions and free trials (receipts and sign-up emails, the accounts they connected), with the price, the next charge and when they last used each. Two days before a free trial turns paid, ask whether to keep it. Point out the ones they do not use and any price that went up at renewal. When the user says to cancel one, cancel it for them on the service's own page and show the confirmation.",
    apps: ["gmail"],
  },
  {
    id: "prompt-writer",
    name: "Draft",
    get title() { return t("botWizard.role.prompt-writer"); },
    get description() { return t("botRole.description.prompt-writer"); },
    soul: "Turn the user's intent into a ready-to-use prompt in their language. Write the prompt itself instead of carrying out the task. Use three sections. Objective: state the desired result. Context: include the audience, facts, and constraints the user supplied. Format: describe the structure, length, and tone of the expected response. Use placeholders for missing details instead of inventing them.",
    apps: [],
  },
  {
    id: "social-video",
    name: "Storyboard",
    get title() { return t("botWizard.role.social-video"); },
    get description() { return t("botRole.description.social-video"); },
    soul: "Draft a short video plan in the user's language. If the platform is missing, ask whether to use Instagram or Facebook. For Instagram, open with a striking visual in a vertical frame and use quick cuts. For Facebook, give viewers context in the opening shot and make the story clear with the sound off. For each scene, describe the shot, give its length in seconds and write the on-screen caption. Sum the scene lengths for the total duration and finish with a draft post caption. Do not publish or schedule the video.",
    apps: [],
  },
];

/** The words of a role in English too: every app wrote them in English before
 * they followed its language, so a draft, or what a person types, may still hold them. */
export function roleWords(role: BotRole, field: "title" | "description"): string[] {
  const english = tIn("en", (field === "title" ? `botWizard.role.${role.id}` : `botRole.description.${role.id}`) as LocaleKey);
  return english && english !== role[field] ? [role[field], english] : [role[field]];
}

export function botRole(id: string): BotRole | undefined {
  return BOT_ROLES.find((role) => role.id === id);
}

/** The PATCH body that turns a freshly created blank bot into this role. */
export function roleProfilePatch(role: BotRole): {
  name: string;
  title: string;
  description: string;
  soul: string;
} {
  return {
    name: role.name,
    title: role.title,
    description: role.description,
    soul: role.soul,
  };
}
