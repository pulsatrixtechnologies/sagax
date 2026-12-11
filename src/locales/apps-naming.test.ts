// The words a person reads for what a bot makes in Sagax. Reads the
// catalogs, not the code.
//
// CHANGED ON PURPOSE, 2026-12-10 [D-20261210-009], an existing check
// weakened with its written reason [D-20261206-088]. Until then this file
// failed any string that called a created page a "page" (#6464: it had to be
// an "app"). The owner's recorded answer to "which word" reverses that part:
// app, page and artifact mean the same thing and any of the three may be
// used; what a bot makes in Sagax is a Sagax page; a Claude artifact is the
// claude.ai one, made when the person asks for it by name. So the word
// "page" is no longer forbidden for that object, and the strings that say
// "app" stay as they are ("My apps" keeps its name, checked below).
//
// What this file still protects:
// - the window that adds plugins, skills and servers is "Connections", and
//   the account menu entry and its page are "My apps" (#6464);
// - the list of the other kinds of page (a web page, a page of a PDF, a
//   sign-in page) stays true: every entry still exists and still reads
//   "page", so the list keeps telling which strings are not about this object;
// - new with the decision: no string calls a thing made in Sagax an
//   "Artifact" as a separate kind. The word stays for a Claude artifact and
//   for the outputs of a coding run, each listed below with its reason;
// - [D-20261210-020] "Page partout": a page's card (its label, its screen
//   reader name) and the Library list say "Page", as the iPhone does; screen
//   names such as "My apps" keep theirs.
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

const read = (code: string) => JSON.parse(readFileSync(new URL(`./${code}.json`, import.meta.url), "utf8")) as Record<string, string>;
const en = read("en");
const fr = read("fr");

const PAGE_WORD = /\bpages?\b/i;

const ARTIFACT_WORD = /\bart[ie]facts?\b/i;

// Keys whose "page" is not what a bot makes in Sagax. A prefix ends with ".".
const OTHER_KINDS: Array<[string, string]> = [
  ["browser.", "a web page in the bot's browser or a login page"],
  ["step.", "the steps 'open a page' and 'read a web page' of the browser tools"],
  ["chat.step.", "the steps 'read a web page' of the browser tools"],
  ["chat.activity.", "the bot opening or reading a web page"],
  ["pdf.", "a page of a PDF file"],
  ["html.", "the preview of an HTML file kept in the Library, not an app"],
  ["mcp.", "a provider's sign-in page or this settings page"],
  ["providers.signIn.", "a provider's sign-in page"],
  ["logins.", "a website's login page"],
  ["settings.logins.", "a website's login page"],
  ["security.keys.", "this web page, served over https"],
  ["security.stepUp.", "this web page, served over https"],
  ["security.reauth.", "the sign-in page"],
  ["sources.", "the GitHub plugin's page"],
  ["connectApps.detail.", "the GitHub plugin's page"],
  ["recordWindow.", "a web page that is being recorded"],
  ["myChrome.", "a web page that is being recorded"],
  ["settings.receive.", "the bot's own page (its profile)"],
  ["page.broken.", "the screen of the application itself hit an error"],
  ["serverError.adminRoute.", "the administration pages of the application"],
  ["serverError.githubNotConnected", "the GitHub plugin's page"],
  ["serverError.noRp", "this web page, served over https"],
];
const OTHER_KEYS = new Set([
  "approval.tool.fetchWebPage", "backup.serverRestarting", "backup.serverRestartSlow", "botCatalog.xai.error.format",
  "botZip.line.marketplaceToken", "botWorkplace.help", "call.live.micAppRefused", "engineSetup.cursor.description",
  "engineSetup.claude.description", "engineSetup.otherComputerHint", "vault.card.explanation", "vault.card.alsoFill",
  "imageGen.customNote", "myConnections.add.oauthHint", "organization.reopen", "people.linkHint",
  "phone.code.appRefusesAddress", "place.view.browser.line", "place.view.browser.short", "routine.problemCard.pausedNow",
  "routine.problemCard.opened", "routine.problemCard.openWhere", "remote.client.server.switchNote", "rich.claudeArtifact.copyPrompt",
  "rich.footnotes", "serverEnvironment.help", "settings.experimental.browserDescription", "settings.profiles.refreshError",
  "grokImport.badLink", "settings.servers.loadError", "settings.share.loadFail", "usage.trace.perPage", "worksOn.offBody",
  "data.card.copyMarkdown", "dataWindow.refused", "teach.nothing", "botPanel.branch.hint.githubNotConnected",
  "settings.signals.channels.urgent.description", "outbound.purchase.declared", "botWizard.mode.manual.body",
  "templateTools.readBotPage", "botProfile.memoryPage", "botProfile.skills.addImportDescription", "connectApps.vendor.pluginPage",
  "teamMap.org.openPage", "ui.customize.zone.botPage", "capabilities.reason.oauthOnComputer", "signIn.private",
  // the tab of Connections that lists the apps keeps its name (#6464: its tabs keep their names)
  "connectApps.manage.tab.pages",
  // the one place that says both: this window is a page, it holds the apps
  "pages.apps.moved",
]);

// Keys whose "artifact" is not a thing made in Sagax. A prefix ends with ".".
const OTHER_ARTIFACTS: Array<[string, string]> = [
  ["rich.claudeArtifact.", "a Claude artifact: the claude.ai one, through the person's own Claude account"],
  ["pageTarget.claude_artifact.", "the Claude artifact as a destination the person names"],
  ["routineReadiness.engine_artifacts", "the claude.ai artifact tools a routine needs"],
  ["code.panel.", "the outputs of a coding run (files, logs), never a page"],
];
const otherArtifact = (key: string) => OTHER_ARTIFACTS.some(([prefix]) => key.startsWith(prefix));

it("the word page names what a bot makes in Sagax, in English and in French (D-20261210-009)", () => {
  // the card under the bot's answer, its side panel, the command palette and the destination
  expect([en["artifacts.chatCard.label"], fr["artifacts.chatCard.label"]]).toEqual(["Page", "Page"]);
  expect([en["artifacts.chatCard.aria"], fr["artifacts.chatCard.aria"]]).toEqual(["Page {title}", "Page {title}"]);
  expect([en["artifacts.sidePanelAria"], fr["artifacts.sidePanelAria"]]).toEqual(["Page {title}", "Page {title}"]);
  expect([en["palette.group.artifacts"], fr["palette.group.artifacts"]]).toEqual(["Pages", "Pages"]);
  expect([en["pageTarget.sagax_page.name"], fr["pageTarget.sagax_page.name"]]).toEqual(["Sagax page", "Page Sagax"]);
  expect([en["pageTarget.claude_artifact.name"], fr["pageTarget.claude_artifact.name"]]).toEqual(["Claude artifact", "Artefact Claude"]);
});

it("a page's card and the Library call it a Page, on the desktop as on the iPhone (D-20261210-020)", () => {
  // the small label under the card's title, and what a screen reader hears
  const card = ["pages.label", "pages.cardAria", "pages.card.deleted", "pages.cardOpen", "pages.untitled", "rich.artifact.title", "rich.artifact.aria"];
  expect(card.map((key) => en[key])).toEqual(["Page", "Page proposed: {title}", "Page deleted", "Open the page {title}", "Untitled page", "Page", "Page: {title}"]);
  expect(card.map((key) => fr[key])).toEqual(["Page", "Page proposée : {title}", "Page supprimée", "Ouvrir la page {title}", "Page sans titre", "Page", "Page : {title}"]);
  // the Library list: a row's tooltip, the shared section and the empty line
  const library = ["botPanel.library.pageTitle", "botPanel.library.sharedPages", "botPanel.library.empty"];
  expect(library.map((key) => en[key])).toEqual(["Page: {state}", "Shared pages", "Files and pages from this chat show up here."]);
  expect(library.map((key) => fr[key])).toEqual(["Page : {state}", "Pages partagées", "Les fichiers et les pages de cette discussion apparaissent ici."]);
});

it("no string a person reads calls a thing made in Sagax an artifact, in English or in French", () => {
  const offending = [
    ...Object.entries(en).filter(([key, value]) => ARTIFACT_WORD.test(value) && !otherArtifact(key)).map(([key]) => `en ${key}`),
    ...Object.entries(fr).filter(([key, value]) => ARTIFACT_WORD.test(value) && !otherArtifact(key)).map(([key]) => `fr ${key}`),
  ];
  expect(offending).toEqual([]);
  // Sagax keeps one destination: the second one's strings are gone
  expect(Object.keys(en).filter((key) => key.startsWith("pageTarget.sagax_artifact"))).toEqual([]);
});

it("every artifact exception still exists and still reads an artifact, so the list does not rot", () => {
  const stale = OTHER_ARTIFACTS.map(([prefix]) => prefix).filter((prefix) =>
    !Object.keys(en).some((key) => key.startsWith(prefix) && (ARTIFACT_WORD.test(en[key]!) || ARTIFACT_WORD.test(fr[key] ?? ""))));
  expect(stale).toEqual([]);
});

it("every other kind of page still exists and still reads a page, so the list does not rot", () => {
  const stale = [...OTHER_KEYS].filter((key) => !(key in en) || !PAGE_WORD.test(en[key]!) && !PAGE_WORD.test(fr[key] ?? ""));
  expect(stale).toEqual([]);
  const gone = OTHER_KINDS.map(([prefix]) => prefix).filter((prefix) => !Object.keys(en).some((key) => key.startsWith(prefix)));
  expect(gone).toEqual([]);
});

it("the account menu entry and its page are My apps, and Connect apps is Connections", () => {
  expect(en["settings.section.pages"]).toBe("My apps");
  expect(fr["settings.section.pages"]).toBe("Mes apps");
  expect(en["connectApps.title"]).toBe("Connections");
  expect(fr["connectApps.title"]).toBe("Connexions");
  const old = Object.entries(en).filter(([, value]) => /Connect [Aa]pps/.test(value)).map(([key]) => key);
  expect(old).toEqual([]);
});
