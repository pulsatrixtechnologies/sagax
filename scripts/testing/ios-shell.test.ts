import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const source = (file: string) => readFileSync("ios/" + file, "utf8");
const catalog = JSON.parse(source("App/Localizable.xcstrings")).strings;
const french = (key: string) => catalog[key]?.localizations.fr.stringUnit.value;

test("routine docking accounts for the measured page and divider even outside the shell", () => {
  const page = source("App/TasksRoutinesView.swift");
  expect(page.includes("columnWidth >= Self.sidePaneWidth + 0.5 + CGFloat(DesktopColumns.minContent)")).toBe(true);
  expect(page.includes(".frame(width: desktop ? pageWidth : nil")).toBe(true);
});

test("the undocked routine replaces the page in the measured column", () => {
  const layout = source("App/TasksRoutinesView.swift").split("var body: some View {")[1].split(".desktopSidePane(")[0];
  expect(layout).not.toContain(".overlay");
  expect(layout).toContain("if !sidePaneOpen || sidePaneDocked");
  expect(layout).toContain(".frame(width: sidePaneDocked ? Self.sidePaneWidth : columnWidth)");
});

test("long routine values can wrap below their labels without cutting the trigger", () => {
  const panel = source("App/Desktop/DesktopRoutinePanel.swift");
  const rows = panel.split("private var rows: some View")[1].split("private var triggerText")[0];
  expect(rows).not.toContain("triggerText).lineLimit(1)");
  expect(rows).toContain("ViewThatFits(in: .horizontal)");
  expect(rows).toContain("VStack(alignment: .leading");
});

test("routine actions wrap inside a narrow bot column", () => {
  expect(source("App/Desktop/DesktopRoutinePanel.swift").split("private var bottomBar")[1].includes("PanelFlow(")).toBe(true);
});

test.each(["iPad", "iPhone"])("secure entry names the %s in both places", (device) => {
  for (const key of ["Enter securely on this " + device, "Enter it securely on this " + device + "."]) {
    expect(french(key)).toContain(device);
    expect(source("App/Cards/CredentialRequestCardView.swift").includes(key)).toBe(true);
  }
});

test("the artifact bubble uses the catalog for server receipts", () => {
  expect(french("Page saved: %@")).toContain("%@");
  expect(source("App/Features/Chat/TextBubble.swift").includes("ServerText.savedPage")).toBe(true);
});

test("the generic approval header is translated in the card and its detail", () => {
  expect(french("Approval needed")).toBe("Approbation requise");
  for (const file of ["CardView", "ApprovalDetailSheet"]) {
    expect(source("App/Cards/" + file + ".swift").includes("card.displayTitle")).toBe(true);
  }
});

test("French thread, computer and built-in reply labels are available", () => {
  for (const key of ["New thread", "Bot's computer", "Show diff", "Run tests", "Explain steps", "What's next?"]) {
    expect(french(key)).toBeTruthy();
    expect(french(key)).not.toBe(key);
  }
});

test("thread suggestions translate the server placeholder", () => {
  expect(source("App/Composer/ComposerStrips.swift").includes("ThreadTitle.shown(thread.title")).toBe(true);
});

test("roster previews use the same approval title as the card", () => {
  expect(source("Sources/CompanionCore/ChatPreferences.swift").includes("card.subtitle : card.displayTitle")).toBe(true);
});

test("routine bounds coverage exercises the French and English action labels", () => {
  const suite = source("UITests/DesktopLot5UITests.swift");
  const bounds = suite.split("func testRoutineActionsStayInsideTheWindow()")[1].split("func testRoutinePanelViewEditAndDisable")[0];
  expect(bounds).toContain('"fr"');
  expect(bounds).toContain('"en"');
  for (const label of ["Run now", "Edit", "Disable", "Enable", "Delete"]) {
    expect(bounds).toContain(french(label));
  }
  expect(bounds).toContain('"toggle"');
  expect(bounds).toContain('"sagax-light"');
  expect(bounds).toContain('"black"');
});

test("the secure connection notice and accessibility status work on either device", () => {
  const card = source("App/Cards/CredentialRequestCardView.swift");
  for (const key of [
    "Switch to HTTPS or Tailscale, then try again. You can still finish this request on your computer.",
    "Use HTTPS or Tailscale, or finish on your computer.",
  ]) {
    expect(card).toContain(key);
    expect(french(key)).toContain("HTTPS ou Tailscale");
    expect(french(key)).not.toContain("téléphone");
  }
});

test("demo banner copy fits both phone and tablet in English and French", () => {
  const banner = source("App/Demo/DemoSupport.swift").split("struct DemoBanner: View")[1];
  const key = "Made-up data, nothing leaves this device.";
  expect(banner.includes('Text("' + key + '")')).toBe(true);
  expect(french(key)).toBe("Données fictives, rien ne quitte cet appareil.");
});
