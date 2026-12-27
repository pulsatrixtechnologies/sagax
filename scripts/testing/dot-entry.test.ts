import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const source = (file: string) => readFileSync("ios/" + file, "utf8");

it("offers private actions on the home screen without rendering an update or a message", () => {
  expect(source("Widgets/SagaxWidgets.swift")).toContain("DotWidget()");
  const widget = source("Shared/DotWidgetCard.swift");
  expect(widget).toContain("MascotStill");
  expect(widget).not.toMatch(/\.line\b|\.messages\b|\.card\b/);
  expect(source("App/ChatView.swift")).toContain("takeDotAction");
});

it("registers all three watch complications and keeps calls and replies in the watch app", () => {
  const widgets = source("WatchWidget/WatchWaitingWidget.swift");
  for (const name of ["Read", "Dictate", "Call"]) {
    expect(widgets).toContain(name + "DotWidget()");
    expect(widgets).toContain("struct " + name + "DotWidget: Widget {");
    expect(widgets).toContain("DotComplication(action: ." + name.toLowerCase() + ")");
  }
  expect(source("WatchApp/SagaxWatchApp.swift")).toContain("DotAction");
  expect(source("WatchApp/WatchChat.swift")).toContain("dotActions");
});

it("uses the same Dot layout controls in both bot panels and settings", () => {
  for (const file of ["App/Profile/BotPanelPhone.swift", "App/Desktop/BotPanel.swift"]) {
    expect(source(file)).toContain("UILayoutEditor(zones: UILayout.Zone.panel)");
  }
  expect(source("App/UILayoutEditor.swift")).toContain("panel ? UILayout.Zone.panel");
});

it("renders the configured row order on both Dot surfaces", () => {
  expect(source("Shared/DotWidgetCard.swift")).toContain("DotAction.rows(dot.order)");
  expect(source("WatchApp/WatchChat.swift")).toContain("DotAction.rows(dotOrder)");
});

it("keeps dictation and retry prominent and the Dot identity visible on failure", () => {
  const watch = source("WatchApp/WatchChat.swift");
  const actions = watch.slice(watch.indexOf("private var dotActions:"), watch.indexOf("var body: some View"));
  expect(actions.match(/\.buttonStyle\(dotPrimary\)/g)).toHaveLength(2);
  expect(actions.slice(actions.indexOf("if let unsent"), actions.indexOf("else if sending"))).toContain("dotIdentity");
});

it.each([
  ["DotWidget", "systemMedium"],
  ["BotWidget", "systemSmall"],
  ["PinnedWidget", "systemMedium"],
])("offers %s on the lock screen and keeps its home screen size", (name, home) => {
  const widget = source(`Widgets/${name}.swift`);
  const families = widget.match(/\.supportedFamilies\(\[([^\]]+)\]/)?.[1];
  expect(families).toContain("." + home);
  expect(families).toContain(".accessoryRectangular");
  expect(widget).toContain(".widgetAccessoryBackground()");
});

it("qualifies stale lock screen chat status before presenting a current update", () => {
  const widget = source("Widgets/BotWidget.swift");
  const accessory = widget.slice(widget.indexOf("private var accessory:"), widget.indexOf("// MARK: - Intent"));
  expect(accessory).toMatch(/case \.stale\(let snapshot\).*As of .*snapshot\.writtenAt.*else if let row = entry\.row/s);
});

it("uses the saved pinned row order on the lock screen too", () => {
  const widget = source("Widgets/PinnedWidget.swift");
  const accessory = widget.slice(widget.indexOf("private var accessory:"), widget.indexOf("struct SelectPin:"));
  expect(accessory).toContain("entry.order");
  expect(accessory).not.toContain("pin.items.first");
});
