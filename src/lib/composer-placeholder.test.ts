import { INTERFACE_LAYOUTS } from "@/lib/interface-layout";
import { beforeEach, describe, expect, it } from "vitest";
import { setLocale, t } from "@/lib/i18n";
import { composerPlaceholder, type ComposerPlaceholderInput } from "./composer-placeholder";

const base: ComposerPlaceholderInput = { approval: false, attachmentPending: false, recording: false, busy: false, botName: "Scout" };

describe("composerPlaceholder", () => {
  beforeEach(() => setLocale("en"));

  it("keeps the name and role in the Grok prompt and respects pending prompts", () => {
    const input = { ...base, layout: INTERFACE_LAYOUTS.grok.composer.placeholder, botTitle: "Ops" } as const;
    expect(composerPlaceholder(input)).toBe("Message Scout · Ops");
    expect(composerPlaceholder({ ...input, botName: " " })).toBe(t("composer.placeholder.write"));
    expect(composerPlaceholder({ ...input, question: true })).toBe(t("composer.placeholder.question"));
    setLocale("fr");
    expect(composerPlaceholder(input)).toBe("Écrire un message à Scout · Ops");
  });

  it("names the bot of a 1:1 chat, idle or working", () => {
    expect(composerPlaceholder(base)).toBe("Message Scout");
    expect(composerPlaceholder({ ...base, busy: true })).toBe("Message Scout");
    expect(composerPlaceholder({ ...base, busy: true })).not.toContain("working");
  });

  it("names the bot with its role, the sidebar's and the header pill's form (#4152)", () => {
    expect(composerPlaceholder({ ...base, botTitle: "Service Desk Ops" })).toBe("Message Scout · Service Desk Ops");
    expect(composerPlaceholder({ ...base, botTitle: "  " })).toBe("Message Scout");
    expect(composerPlaceholder({ ...base, botTitle: undefined })).toBe("Message Scout");
    // a room keeps its own line
    expect(composerPlaceholder({ ...base, botTitle: "Ops", groupName: "Launch", busy: true })).toBe("Write a message…");
    setLocale("fr");
    expect(composerPlaceholder({ ...base, botTitle: "Chef de cabinet" })).toBe("Écrire un message à Scout · Chef de cabinet");
  });

  it("falls back to the plain line without a name", () => {
    expect(composerPlaceholder({ ...base, botName: "" })).toBe("Write a message…");
  });

  it("says only 'Write a message…' while a room works", () => {
    expect(composerPlaceholder({ ...base, busy: true, groupName: "Launch", groupHint: () => "ignored" })).toBe("Write a message…");
  });

  it("is translated", () => {
    setLocale("fr");
    expect(composerPlaceholder({ ...base, busy: true })).toBe("Écrire un message à Scout");
    expect(composerPlaceholder({ ...base, busy: true, groupName: "Launch" })).toBe("Écris un message…");
  });

  // D-20261206-088: the waiting-question line is the short form from the mockup.
  it("invites an answer to the pinned question (#3214)", () => {
    expect(composerPlaceholder({ ...base, question: true })).toBe("Type your answer, or talk about something else");
    setLocale("fr");
    expect(composerPlaceholder({ ...base, question: true, busy: true })).toBe("Tape ta réponse, ou parle d'autre chose");
    // an approval still wins: it takes the composer over
    expect(composerPlaceholder({ ...base, question: true, approval: true })).toBe(t("composer.placeholder.approval"));
  });

  it("keeps the other states", () => {
    expect(composerPlaceholder({ ...base, groupName: "Launch", groupHint: () => "@ a member" })).toBe(t("composer.placeholder.group", { name: "Launch", hint: "@ a member" }));
    expect(composerPlaceholder({ ...base, groupName: "Launch", goalMode: true })).toBe(t("composer.placeholder.goal", { name: "Launch" }));
    expect(composerPlaceholder({ ...base, approval: true, busy: true })).toBe(t("composer.placeholder.approval"));
    expect(composerPlaceholder({ ...base, attachmentPending: true, busy: true })).toBe(t("composer.placeholder.attaching"));
    expect(composerPlaceholder({ ...base, recording: true, busy: true })).toBe(t("composer.placeholder.listening"));
  });

  // Interface layouts (M-20261217-036, src/lib/interface-layout.ts): a layout
  // may give the empty box of a 1:1 conversation its own words ("Message" for
  // the duet layout, "Reply…" for the claude one); the other states keep theirs.
  // Through the kept `layout` entry: the app passes only that one (useComposerBox),
  // and the same words are checked as before (#8417, D-20261206-089).
  it("says the layout's words in a 1:1 conversation, and only there", () => {
    expect(composerPlaceholder({ ...base, layout: "composer.placeholder.message" })).toBe("Message");
    expect(composerPlaceholder({ ...base, layout: "composer.placeholder.message", busy: true, botTitle: "Ops" })).toBe("Message");
    expect(composerPlaceholder({ ...base, layout: null })).toBe("Message Scout");
    expect(composerPlaceholder({ ...base, layout: "composer.placeholder.message", groupName: "Launch", busy: true })).toBe("Write a message…");
    expect(composerPlaceholder({ ...base, layout: "composer.placeholder.message", approval: true })).toBe(t("composer.placeholder.approval"));
    expect(composerPlaceholder({ ...base, layout: "composer.placeholder.message", question: true })).toBe(t("composer.placeholder.question"));
    setLocale("fr");
    expect(composerPlaceholder({ ...base, layout: "composer.placeholder.reply" })).toBe("Répondre…");
  });
});
