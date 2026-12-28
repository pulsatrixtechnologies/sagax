// @vitest-environment happy-dom
// The remote bar in the takeover window's black band (mockup A,
// D-20261216-024): the screen picker, the clipboard chip and the sound
// button each appear only once the caps announce them, and the Fit /
// Actual size toggle always stays (it is not an extra).
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setLocale, t } from "@/lib/i18n";
import { RemoteTakeoverToolbar } from "./RemoteTakeoverToolbar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
function Toolbar({ caps }: { caps: readonly string[] }) {
  const [actual, setActual] = useState(false);
  return createElement(RemoteTakeoverToolbar, { caps, actual, onActualChange: setActual,
    picker: { screens: [{ id: "a", name: "Left" }, { id: "b", name: "Right" }], current: "all", select() {} },
  });
}
const mount = (caps: readonly string[]) =>
  act(() => root.render(createElement(Toolbar, { caps })));

describe("the remote bar in the takeover window", () => {
  it("keeps only the Fit / Actual size toggle while no caps have landed", () => {
    mount([]);
    expect($("[data-remote-toolbar]")).not.toBeNull();
    expect($("[data-remote-view-toggle]")).not.toBeNull();
    expect($("[data-remote-screen-picker]")).toBeNull();
    expect($("[data-remote-clipboard-chip]")).toBeNull();
    expect($("[data-remote-sound-button]")).toBeNull();
    expect($("[data-remote-view-toggle]")!.textContent).toContain(t("remoteTakeover.viewFit"));
    expect($("[data-remote-view-toggle]")!.textContent).toContain(t("remoteTakeover.viewActual"));
  });

  it("shows each piece once its cap is announced", () => {
    mount(["typed", "clip"]);
    expect($("[data-remote-screen-picker]")).toBeNull();
    expect($("[data-remote-clipboard-chip]")).not.toBeNull();
    expect($("[data-remote-sound-button]")).toBeNull();

    mount(["typed", "screens", "clip", "audio"]);
    expect($("[data-remote-screen-picker]")).not.toBeNull();
    expect($("[data-remote-clipboard-chip]")).not.toBeNull();
    expect($("[data-remote-sound-button]")).not.toBeNull();
  });

  it("switches the Fit / Actual size toggle and keeps one side pressed", () => {
    mount([]);
    const fit = $("[data-remote-view-fit]")!;
    const actual = $("[data-remote-view-actual]")!;
    expect(fit.getAttribute("aria-pressed")).toBe("true");
    expect(actual.getAttribute("aria-pressed")).toBe("false");
    act(() => actual.click());
    expect(fit.getAttribute("aria-pressed")).toBe("false");
    expect(actual.getAttribute("aria-pressed")).toBe("true");
    act(() => fit.click());
    expect(fit.getAttribute("aria-pressed")).toBe("true");
  });
});