// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { forkVersion } from "../../../package.json";
import { SettingBadge, SettingsNews, SettingsDot, useSettingChanged, additions, validSince, recent } from "./SettingsNews";

vi.mock("@/lib/app-links", () => ({ desktopAppVersion: () => "0.8.214" }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("rejects malformed and future introductions and ages out older releases", () => {
  for (const { since } of Object.values(additions)) expect(validSince(since, forkVersion)).toBe(true);
  for (const bad of ["0.8.x", "0.8.214", "0.08.212", "0.8"]) expect(validSince(bad, "0.8.212")).toBe(false);
  expect(recent("0.8.211", "0.8.212")).toBe(true);
  expect(recent("0.8.209", "0.8.212")).toBe(false);
});

function Row() {
  const changed = useSettingChanged();
  return h("button", { onClick: () => changed("interfacePresets") }, h(SettingBadge, { id: "interfacePresets" }));
}

it.each(["view", "edit"])("keeps the badge during a %s and clears the row and navigation on exit", mode => {
  localStorage.setItem("sagax.settingsSeen.v1.ada", "messageBar");
  vi.useFakeTimers();
  let visible: (on: boolean) => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      visible = on => callback([{ isIntersecting: on }]);
    }
    observe() {}
    disconnect() {}
  });
  const host = document.createElement("div");
  let root = createRoot(host);
  const show = (person = "ada", page = "general.appearance") => act(() => root.render(
    h(SettingsNews, { person, page }, h(SettingsDot, { section: "general" }), h(Row))
  ));
  show();
  expect(host.textContent).toBe("New");
  expect(host.querySelector('[role="img"]:not([data-setting-new])')).toBeTruthy();
  visible!(true);
  act(() => vi.advanceTimersByTime(999));
  visible!(false);
  show("ada", "account");
  expect(host.textContent).toBe("New");
  if (mode === "edit") act(() => host.querySelector("button")!.click());
  else {
    visible!(true);
    act(() => vi.advanceTimersByTime(1000));
  }
  expect(host.textContent).toBe("New");
  show("ada", "general");
  expect(host.querySelector("[data-setting-new]")).toBeNull();
  expect(host.querySelector('[role="img"]')).toBeNull();
  act(() => root.unmount());
  root = createRoot(host);
  show();
  expect(host.textContent).toBe("");
  expect(host.querySelector('[role="img"]:not([data-setting-new])')).toBeNull();
  show("bea");
  expect(host.textContent).toBe("New");
  act(() => root.unmount());
});


// D-20261221-213: amber in the website's palette only; the other themes set no --news-mark and keep the blue.
it("takes the theme's own mark colour, and only the Sagax theme names one", () => {
  const sheets = ["src/styles.css", ...readdirSync("src/styles", { recursive: true }).filter(file => String(file).endsWith(".css")).map(file => `src/styles/${file}`)];
  const named = sheets.flatMap(file => readFileSync(file, "utf8").split("}").filter(block => /--news-mark(-ink)?:/.test(block)));
  expect(named).toHaveLength(1);
  expect(named[0]!.match(/\[data-skin="[^"]+"\]/g)).toEqual(['[data-skin="sagax-light"]', '[data-skin="sagax-dark"]']);
  expect(named[0]).toContain("--news-mark: var(--color-accent);");
  expect(named[0]).toContain("--news-mark-ink: var(--color-accent-ink);");
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(h(SettingsNews, { page: "general" }, h(SettingsDot), h(Row))));
  expect(host.querySelector("[data-setting-new]")!.className).toContain("bg-[var(--news-mark,color-mix(in_srgb,var(--identity-blue,var(--color-unread))_78%,black))]");
  expect(host.querySelector("[data-setting-new]")!.className).toContain("text-[var(--news-mark-ink,white)]");
  expect(host.querySelector('[role="img"]:not([data-setting-new])')!.className).toContain("bg-[var(--news-mark,var(--identity-blue,var(--color-unread)))]");
  act(() => root.unmount());
});

it("renders neither the badge nor the dot three releases later", () => {
  localStorage.setItem("sagax.settingsSeen.v1.local-owner", "messageBar");
  const previous = additions.interfacePresets.since;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    additions.interfacePresets.since = "0.8.209";
    act(() => root.render(h(SettingsNews, { page: "general" }, h(SettingsDot), h(Row))));
    expect(host.querySelector("[data-setting-new], [role=img]")).toBeNull();
  } finally {
    additions.interfacePresets.since = previous;
    act(() => root.unmount());
  }
});
