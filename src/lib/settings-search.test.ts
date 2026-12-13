// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { applySettingsSearch, clearSettingsSearch, focusSettingsSearchLabel, settingsSearchLabels, settingsTextMatches } from "./settings-search";

function page(): HTMLElement {
  const pane = document.createElement("div");
  pane.innerHTML = `
    <h2>Appearance</h2>
    <div>
      <section data-settings-group="interface">
        <div><h3>Interface</h3></div>
        <div>
          <div data-settings-row="advancedMode" role="group" aria-labelledby="advanced">
            <div id="advanced">Advanced mode</div>
          </div>
          <div data-settings-row="font" role="group" aria-labelledby="font">
            <div id="font">Interface font</div>
          </div>
        </div>
      </section>
      <section data-settings-group="desktop">
        <div><h3>Desktop</h3></div>
        <div>
          <div data-settings-row="appIcon" role="group" aria-labelledby="appIcon" data-settings-keywords="dock taskbar">
            <div id="appIcon">App icon</div>
          </div>
          <div data-settings-row="mascots" role="group" aria-labelledby="mascots">
            <div id="mascots">Desktop mascots</div>
            <div>
              <div data-settings-row="fly" role="group" aria-labelledby="fly"><div id="fly">Fly away during tasks</div></div>
              <div data-settings-row="bark" role="group" aria-labelledby="bark"><div id="bark">Bark</div></div>
            </div>
          </div>
        </div>
      </section>
      <section data-settings-group="skin">
        <div><h3>Skin</h3></div>
        <div data-settings-card="appearance.skin">Family, variant, mode</div>
      </section>
    </div>
  `;
  document.body.append(pane);
  return pane;
}

describe("settingsTextMatches", () => {
  it("folds accents and case", () => {
    expect(settingsTextMatches("Icône de l'application", "icon")).toBe(true);
    expect(settingsTextMatches("App icon", "ICON")).toBe(true);
    expect(settingsTextMatches("Interface font", "icon")).toBe(false);
  });
});

describe("applySettingsSearch", () => {
  it("keeps the matching row and its group, and marks that row", () => {
    const pane = page();
    const hit = applySettingsSearch(pane, "Icon");
    expect(pane.hasAttribute("data-settings-filtering")).toBe(true);
    expect(hit?.getAttribute("data-settings-row")).toBe("appIcon");
    expect(hit?.hasAttribute("data-settings-search-hit")).toBe(true);
    expect(pane.querySelector("[data-settings-group='interface']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(pane.querySelector("[data-settings-row='font']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(pane.querySelector("[data-settings-group='desktop']")?.hasAttribute("data-settings-search-miss")).toBe(false);
    expect(pane.querySelector("[data-settings-group='desktop'] h3")?.textContent).toBe("Desktop");
    expect(settingsSearchLabels(pane)).toEqual(["App icon"]);
  });

  it("matches a row's search words when the label does not say them", () => {
    const pane = page();
    const hit = applySettingsSearch(pane, "taskbar");
    expect(hit?.getAttribute("data-settings-row")).toBe("appIcon");
    expect(settingsSearchLabels(pane)).toEqual(["App icon"]);
  });

  it("keeps a row that holds a nested match", () => {
    const pane = page();
    const hit = applySettingsSearch(pane, "fly");
    expect(hit?.getAttribute("data-settings-row")).toBe("fly");
    const parent = pane.querySelector("[data-settings-row='mascots']");
    expect(parent?.hasAttribute("data-settings-search-miss")).toBe(false);
    expect(pane.querySelector("[data-settings-row='bark']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(pane.querySelector("[data-settings-row='appIcon']")?.hasAttribute("data-settings-search-miss")).toBe(true);
  });

  it("keeps a whole group when its heading matches", () => {
    const pane = page();
    applySettingsSearch(pane, "Desktop");
    expect(pane.querySelector("[data-settings-group='desktop']")?.hasAttribute("data-settings-search-miss")).toBe(false);
    expect(pane.querySelector("[data-settings-row='appIcon']")?.hasAttribute("data-settings-search-match")).toBe(true);
    expect(pane.querySelector("[data-settings-row='mascots']")?.hasAttribute("data-settings-search-match")).toBe(true);
    expect(pane.querySelector("[data-settings-group='interface']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(settingsSearchLabels(pane)).toContain("App icon");
    expect(settingsSearchLabels(pane)).toContain("Desktop mascots");
  });

  it("leaves the page alone when no drawn row matches", () => {
    const pane = page();
    expect(applySettingsSearch(pane, "zzzz-not-a-setting")).toBeNull();
    expect(pane.hasAttribute("data-settings-filtering")).toBe(false);
    expect(pane.querySelectorAll("[data-settings-search-miss]")).toHaveLength(0);
  });

  it("clears the filter when the query is empty", () => {
    const pane = page();
    applySettingsSearch(pane, "Icon");
    clearSettingsSearch(pane);
    expect(pane.hasAttribute("data-settings-filtering")).toBe(false);
    expect(pane.querySelector("[data-settings-search-hit]")).toBeNull();
    expect(applySettingsSearch(pane, "  ")).toBeNull();
  });

  it("moves the highlight onto the row a person names", () => {
    const pane = page();
    applySettingsSearch(pane, "Desktop");
    focusSettingsSearchLabel(pane, "Desktop mascots");
    expect(pane.querySelector("[data-settings-search-hit]")?.getAttribute("data-settings-row")).toBe("mascots");
  });

  it("keeps only the rows this bot has changed, even when the query is empty", () => {
    const pane = page();
    pane.querySelector("[data-settings-row='appIcon']")?.setAttribute("data-settings-changed", "");
    const hit = applySettingsSearch(pane, "", { changedOnly: true });
    expect(pane.hasAttribute("data-settings-filtering")).toBe(true);
    expect(hit?.getAttribute("data-settings-row")).toBe("appIcon");
    expect(pane.querySelector("[data-settings-row='font']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(pane.querySelector("[data-settings-row='mascots']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(pane.querySelector("[data-settings-row='fly']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(settingsSearchLabels(pane)).toEqual(["App icon"]);
  });

  it("hides a changed row that does not match the query, and shows nothing when this bot changed nothing", () => {
    const pane = page();
    pane.querySelector("[data-settings-row='appIcon']")?.setAttribute("data-settings-changed", "");
    pane.querySelector("[data-settings-row='bark']")?.setAttribute("data-settings-changed", "nimbus");
    expect(applySettingsSearch(pane, "font", { changedOnly: true })).toBeNull();
    expect(pane.hasAttribute("data-settings-filtering")).toBe(true);
    expect(pane.querySelector("[data-settings-row='appIcon']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(pane.querySelector("[data-settings-row='font']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    const empty = page();
    expect(applySettingsSearch(empty, "", { changedOnly: true })).toBeNull();
    expect(empty.hasAttribute("data-settings-filtering")).toBe(true);
    expect(empty.querySelectorAll("[data-settings-row]:not([data-settings-search-miss])")).toHaveLength(0);
    expect(applySettingsSearch(empty, "  ")).toBeNull();
    expect(empty.hasAttribute("data-settings-filtering")).toBe(false);
  });

  it("keeps every row this bot changed from the defaults, not a hand-marked row", () => {
    const pane = page();
    pane.querySelector("[data-settings-row='appIcon']")?.setAttribute("data-settings-row", "keepDesktopRunning");
    pane.querySelector("[data-settings-row='keepDesktopRunning']")?.setAttribute("data-settings-changed", "");
    pane.querySelector("[data-settings-row='font']")?.setAttribute("data-settings-row", "autoStartVps");
    pane.querySelector("[data-settings-row='bark']")?.setAttribute("data-settings-row", "theme");
    const hit = applySettingsSearch(pane, "", {
      changedOnly: true,
      bot: { autoStartVps: true, keepDesktopRunning: false },
      defaults: {},
    });
    expect(hit?.getAttribute("data-settings-row")).toBe("autoStartVps");
    expect(pane.querySelector("[data-settings-row='keepDesktopRunning']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(pane.querySelector("[data-settings-row='keepDesktopRunning']")?.hasAttribute("data-settings-changed")).toBe(false);
    expect(pane.querySelector("[data-settings-row='theme']")?.hasAttribute("data-settings-search-miss")).toBe(true);
    expect(settingsSearchLabels(pane)).toEqual(["Interface font"]);
  });

  it("hides a derived change that does not match the query", () => {
    const pane = page();
    pane.querySelector("[data-settings-row='font']")?.setAttribute("data-settings-row", "autoStartVps");
    pane.querySelector("[data-settings-row='appIcon']")?.setAttribute("data-settings-row", "keepDesktopRunning");
    expect(applySettingsSearch(pane, "theme", {
      changedOnly: true,
      bot: { autoStartVps: true, keepDesktopRunning: true },
      defaults: {},
    })).toBeNull();
    expect(pane.hasAttribute("data-settings-filtering")).toBe(true);
    expect(pane.querySelector("[data-settings-row='autoStartVps']")?.hasAttribute("data-settings-search-miss")).toBe(true);
  });
});

// Row ids name controls. Compare their actual fields, including individual nested values.
it("compares each bot control with the same value in the template", () => {
  const pane = document.createElement("div");
  const ids = [
    "botKeepWarm", "botNotifyMe", "botCollaboratorsCreateRoutines", "approvalLevel",
    "askBeforeContact", "botThreads", "botPerPerson", "botFinishUntilRounds",
    "botPayerMode", "botRecoveryEnabled", "botTurnLimit-roomPosts", "directTriggers.email", "botBackup.1",
  ];
  for (const id of ids) {
    const row = document.createElement("div");
    row.dataset.settingsRow = id;
    pane.append(row);
  }
  const bot = {
    cacheKeepWarm: false, notifications: false, collaboratorsCreateRoutines: false, approvalMode: "full",
    approvePeerComms: true, maxConcurrentThreads: 3, maxParallelPerPerson: 2, finishUntilMaxRounds: 7,
    turnPayer: "owner", automaticRecovery: { enabled: true }, turnLimits: { roomPosts: 3 },
    directTriggers: { email: { on: true } }, fallback: [{ instanceId: "demo" }],
  };
  applySettingsSearch(pane, "", { changedOnly: true, bot });
  expect(pane.querySelectorAll("[data-settings-search-match]")).toHaveLength(ids.length);
  const defaults = { ...bot, turnLimits: { roomPosts: 3, roomsCreated: 1 }, automaticRecovery: { enabled: true, backup: {} } };
  expect(applySettingsSearch(pane, "", { changedOnly: true, bot, defaults })).toBeNull();
  expect(pane.querySelector("[data-settings-changed]")).toBeNull();
});
