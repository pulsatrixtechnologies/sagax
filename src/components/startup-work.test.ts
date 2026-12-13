import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// One eager import in either surface defeats the deferred chunk.
it.each(["../App.tsx-parts/ShellLayout.tsx", "./SplitWorkspace.tsx"])("defers room and setup views in %s", (path) => {
  expect(source(path)).not.toMatch(/from ".*\/(GroupView|NoEngines)"/);
});

it("keeps the CSV parser out of chat table rendering", () => {
  expect(source("./RichTable.tsx")).not.toContain('from "@/lib/table-data"');
});

it.each(["ComputerSharingSettings", "LocalVmWorkspace"])("pauses %s polling in the background", (name) => {
  expect(source(`./${name}.tsx`)).toContain("visibilitychange");
});

it("schedules desktop previews at their deadline without waking once a second", () => {
  expect(source("./remote-desktop-panel.tsx")).not.toContain("setInterval(shoot");
});

// Small startup modules should not pull in schemas or invalidate the whole dictionary cache.
it("reads sidebar lists without loading a schema library", () => {
  expect(source("../lib/sidebar-preferences.ts")).not.toContain('from "zod"');
});

it("keeps the English fallback in a separately cacheable chunk", () => {
  expect(source("../../vite.config.ts")).toContain('name: "locale-en"');
});

it("shares the inbox clock with visible thread lists", () => {
  expect(source("./approvals/useInboxTrayList.ts")).toContain("useSharedClock(30_000");
});
