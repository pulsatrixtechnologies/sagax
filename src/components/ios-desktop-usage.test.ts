// SwiftUI is outside CompanionCore. Check the wiring that the package tests cannot see.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const desktop = join(__dirname, "../../ios/App/Desktop");
const source = (file: string) => readFileSync(join(desktop, file), "utf8");
const usage = source("DesktopUsageSurfaces.swift");

it("routes View usage through the same dismiss-before-action path as the fallback row", () => {
  const menu = source("DesktopMenu.swift");
  expect(usage).toContain("Button(action: viewUsage)");
  expect(menu).toMatch(/func select\([^{}]+\{\s*dismiss\(\)\s*perform\(\)/);
  expect(menu).toMatch(/DesktopUsageMenuGate[^}]+select\(perform\)/);
  expect(menu).toMatch(/func submenuFlyout[^}]+select\(perform\)/);
});

it("uses the same reset clock even at the plan limit", () => {
  expect(usage).toContain("Text(verbatim: DesktopUsageCopy.resets(span))");
  expect(usage).not.toMatch(/used >= 100 \? DesktopUsageCopy.resets/);
});

it("replaces a stale monthly cost with a localized failure on read error", () => {
  expect(source("DesktopShell.swift")).toMatch(/catch \{\s*accountMonthCost = AppStrings.localized\("Couldn't load"\)/);
});

it("keeps a failed summary or provider read out of the empty month branch", () => {
  const card = usage.split("struct DesktopUsageBreakdownCard")[1]!;
  expect(card).toMatch(/if loading \{\s*ProgressView\(\)\s*\} else if usage == nil/);
  expect(card).toMatch(/if segment == "provider" && engines == nil \{\s*loadError\s*\} else if groups.isEmpty/);
  expect(card).toContain("Your usage could not be loaded. Try again later.");
});

it("retires the superseded plan, cap and breakdown views from the desktop shell", () => {
  const files = readdirSync(desktop).filter((name) => name.endsWith(".swift"));
  expect(files.filter((name) => /struct Desktop(PlanUsageCard|SpendCapGroup|UsageGroupList)\b/.test(source(name)))).toEqual([]);
});
