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
