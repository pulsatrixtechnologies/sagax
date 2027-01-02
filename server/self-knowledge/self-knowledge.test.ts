// sagax_help answers from the generated base (scripts/self-knowledge/):
// the 20 questions of the bench (server/self-knowledge/bench-questions.json)
// find their section in the first results, an answer stays short, and the
// server and speaker are said.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bundledKnowledgeIndex, excerpt, HELP_CALLS_PER_TURN, HelpCallCounter, helpAnswer, queryTerms, searchKnowledge } from "./self-knowledge.ts";

const index = (await bundledKnowledgeIndex())!;
const bench = JSON.parse(readFileSync(join(import.meta.dirname, "bench-questions.json"), "utf8")) as Array<{ q: string; expect: string[] }>;

describe("sagax_help", () => {
  it("reads the bundled base", () => {
    expect(index).not.toBeNull();
    expect(index.base.sections.length).toBeGreaterThan(500);
  });

  it.each(bench)("finds the answer to « $q » in its first four sections", ({ q, expect: wanted }) => {
    const ids = searchKnowledge(index, q, 4).map((match) => match.section.id);
    expect(wanted.some((id) => ids.includes(id)), `${q}: ${ids.join(", ")}`).toBe(true);
  });

  it("points to Routines in My profile in the routines and webhook guides", () => {
    const routines = index.base.sections.find((section) => section.id === "guide:routines-where");
    expect(routines?.where).toContain("> My profile > Routines");
    expect(routines?.text).toContain("> My profile (Mon profil) > Routines opens the routines");
    const triggers = index.base.sections.find((section) => section.id === "guide:triggers");
    expect(triggers?.where).toContain("> Routines > Webhooks");
    expect(triggers?.text).toContain("My profile > Routines (account menu) > Webhooks");
  });

  it("finds generated sections for questions no guide was written for", () => {
    const top = (question: string) => searchKnowledge(index, question, 3).map((match) => match.section.id);
    expect(top("Peux-tu changer le thème de l'app en sombre ?")).toContain("setting:general"); // Appearance is a section of General since the seven-entry settings
    expect(top("Peux-tu réagir avec un emoji à mon message ?")).toContain("tool:react_to_message");
    expect(top("Peux-tu chercher dans nos anciennes conversations ?")).toContain("tool:session_search");
    expect(top("Où je mets mon mot de passe pour que tu remplisses un formulaire ?")).toContain("setting:credentials"); // the vault has its own page since the settings split
  });

  it("maps French words to the base's English", () => {
    expect(queryTerms("Peux-tu lire un .zip ?")).toEqual(expect.arrayContaining(["zip", "read"]));
    expect(queryTerms("mode voix équipe")).toEqual(expect.arrayContaining(["voice", "team"]));
  });

  it("answers in a few short sections and says where it runs", () => {
    const member = helpAnswer(index, "Comment donner le mode voix à une équipe ?", { organization: true, role: "member", perspicaxTools: true });
    expect(member.text).toContain("organization server (Perspicax), the person speaking is a member");
    expect(member.text).toContain(`Sagax ${index.base.version} knowledge, ${index.base.generated}`);
    expect(member.text).toContain("Bot rights");
    expect(member.text).toContain("api_list");
    expect(member.text.length).toBeLessThan(4000);
    expect(member.ids.length).toBeLessThanOrEqual(4);
    // the header follows the running release (forkVersion), not the base's
    expect(helpAnswer(index, "Où sont mes routines ?", { organization: false, release: "9.9.9" }).text).toContain(`Sagax 9.9.9 knowledge, ${index.base.generated}`);
    const solo = helpAnswer(index, "Où sont mes routines ?", { organization: false });
    expect(solo.text).toContain("a person's own Sagax (solo, no organization)");
    expect(solo.text).not.toContain("api_list");
    for (const question of bench.map((entry) => entry.q)) {
      expect(helpAnswer(index, question, { organization: true, role: "admin" }).text.length, question).toBeLessThan(4000);
    }
  });

  it("points the security triage guide to the console permissions page", () => {
    const guide = index.base.sections.find((section) => section.id === "guide:security-triage");
    expect(guide?.where).toContain("bot permissions page (/sagax/permissions)");
  });

  // #10416: asked where an admin grants security.triage, sagax_help had no place to give
  it.each([
    "Où un administrateur accorde la permission security.triage ?",
    "Where does an admin grant security.triage?",
    "Mon bot refuse le travail de défense, quelle permission faut-il ?",
  ])("says where security.triage is granted: « %s »", (question) => {
    expect(searchKnowledge(index, question, 4, { organization: true }).map((match) => match.section.id)).toContain("guide:security-triage");
    const answer = helpAnswer(index, question, { organization: true, role: "member", perspicaxTools: true });
    expect(answer.ids).toContain("guide:security-triage");
    expect(answer.text).toContain("/sagax/permissions");
    expect(answer.text).toContain("Do defensive security work");
    expect(answer.text.length).toBeLessThan(4000);
  });

  // #11717: asked for a view of their sessions, the help led to no page
  it.each([
    "a page to watch my coding sessions",
    "dashboard to monitor the terminals of several CLI agents",
    "Fais-moi un tableau de bord pour voir mes consoles",
  ])("leads to the pages guide: « %s »", (question) => {
    expect(searchKnowledge(index, question, 4).map((match) => match.section.id)).toContain("guide:pages");
  });

  it("says where a page's source can run (#11717)", () => {
    const guide = index.base.sections.find((section) => section.id === "guide:pages");
    expect(guide?.text).toContain("only on the bot's Local VM");
    expect(guide?.text).toContain("not an HTML file served or exposed from a computer unless they ask for that by name");
  });

  it("gives a guide that matches best whole, with its steps (#2734)", () => {
    const answer = helpAnswer(index, "install sagax remote access unattended on my Linux server", { organization: false });
    expect(answer.ids).toEqual(["guide:remote-access-unattended"]);
    expect(answer.text).toContain("remote_support_host_code with no arguments");
    expect(answer.text).toContain("Talon is a different product");
    expect(answer.text.length).toBeLessThan(4000);
  });

  it("puts the Perspicax console last on a solo Sagax", () => {
    const question = "Où voir les droits sur les bots ?";
    const org = searchKnowledge(index, question, 6, { organization: true }).map((match) => match.section.kind);
    const solo = searchKnowledge(index, question, 6, { organization: false }).map((match) => match.section.kind);
    expect(org).toContain("perspicax");
    expect(solo.indexOf("perspicax") === -1 || solo.indexOf("perspicax") > org.indexOf("perspicax")).toBe(true);
    expect(helpAnswer(index, question, { organization: false }).text).not.toContain("Perspicax console 1.");
  });

  it("caps the calls of one turn", () => {
    const counter = new HelpCallCounter();
    for (let i = 0; i < HELP_CALLS_PER_TURN; i++) expect(counter.take("t:g")).toBe(true);
    expect(counter.take("t:g")).toBe(false);
    expect(counter.take("t:g2")).toBe(true);
  });

  it("never claims a capability when nothing matches", () => {
    const none = helpAnswer(index, "zzqx wvvy", { organization: false });
    expect(none.ids).toEqual([]);
    expect(none.text).toContain("Do not claim the capability exists or does not");
  });

  it("keeps an excerpt within its size and leads a tool with its first sentence", () => {
    const tool = index.base.sections.find((section) => section.id === "tool:act")!;
    const text = excerpt(tool, "installer un plugin");
    expect(text.length).toBeLessThanOrEqual(520);
    expect(text.startsWith("Act as the signed-in person.")).toBe(true);
    expect(text).toContain("Plugins");
  });
});
