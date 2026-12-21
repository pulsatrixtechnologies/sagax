// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { projectPresentation, resolveProjectPresentation } from "./project-presentation";

beforeEach(() => localStorage.clear());

it.each([
  ["grok", "conversation"], ["sagax", "card"],
  ["claude", null], ["dots", null], ["duet", null],
] as const)("follows %s only in automatic mode", (layout, expected) => {
  expect(resolveProjectPresentation(layout, "auto")).toBe(expected);
  for (const choice of ["conversation", "card"] as const) {
    expect(resolveProjectPresentation(layout, choice)).toBe(choice);
  }
});

it("falls back to automatic and keeps the override across reloads without enabling Projects", async () => {
  localStorage.setItem(projectPresentation.key, "unknown");
  expect(projectPresentation.get()).toBe("auto");
  projectPresentation.set("card");
  vi.resetModules();
  const fresh = await import("./project-presentation");
  expect(fresh.projectPresentation.get()).toBe("card");
  expect(localStorage.getItem("sagax.projects.v1")).toBeNull();
});
