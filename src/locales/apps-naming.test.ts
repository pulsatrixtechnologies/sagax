// What a person reads calls a created and published page an "app" (#6464), and
// the window that adds plugins, skills and servers "Connections", so that "app"
// names one thing only. Reads the catalogs, not the code. A new string that
// calls an app a "page" fails here; a string about another kind of page is
// listed below with its reason.
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

const read = (code: string) => JSON.parse(readFileSync(new URL(`./${code}.json`, import.meta.url), "utf8")) as Record<string, string>;
const en = read("en");
const fr = read("fr");

const PAGE_WORD = /\bpages?\b/i;

// Keys whose "page" is not an app. A prefix ends with ".".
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

const allowed = (key: string) => OTHER_KEYS.has(key) || OTHER_KINDS.some(([prefix]) => key.startsWith(prefix));

it("no string a person reads calls an app a page, in English or in French", () => {
  const offending = [
    ...Object.entries(en).filter(([key, value]) => PAGE_WORD.test(value) && !allowed(key)).map(([key]) => `en ${key}`),
    ...Object.entries(fr).filter(([key, value]) => PAGE_WORD.test(value) && !allowed(key)).map(([key]) => `fr ${key}`),
  ];
  expect(offending).toEqual([]);
});

it("every exception still exists and still reads a page, so the list does not rot", () => {
  const stale = [...OTHER_KEYS].filter((key) => !(key in en) || !PAGE_WORD.test(en[key]!) && !PAGE_WORD.test(fr[key] ?? ""));
  expect(stale).toEqual([]);
});

it("the account menu entry and its page are My apps, and Connect apps is Connections", () => {
  expect(en["settings.section.pages"]).toBe("My apps");
  expect(fr["settings.section.pages"]).toBe("Mes apps");
  expect(en["connectApps.title"]).toBe("Connections");
  expect(fr["connectApps.title"]).toBe("Connexions");
  const old = Object.entries(en).filter(([, value]) => /Connect [Aa]pps/.test(value)).map(([key]) => key);
  expect(old).toEqual([]);
});
