// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { RollingNumber } from "./RollingNumber";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  delete document.documentElement.dataset.reducedMotion;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function show(value: string) {
  act(() => {
    root.render(createElement(RollingNumber, { value }));
  });
}

const strips = () => [...host.querySelectorAll<HTMLElement>("[data-rolling-strip]")];

describe("RollingNumber", () => {
  it("reads as the value itself, with tabular columns and the motion tokens", () => {
    show("41%");
    expect(host.textContent).toBe("41%");
    expect(host.querySelector(".sr-only")?.textContent).toBe("41%");
    expect(host.querySelector("[aria-hidden='true']")).not.toBeNull();
    expect(host.querySelectorAll("[data-rolling-slot]")).toHaveLength(3);
    expect(strips()).toHaveLength(2);
    expect(host.querySelectorAll(".rolling-static")).toHaveLength(1);
    const css = readFileSync(resolve(process.cwd(), "src/components/rolling-number.css"), "utf8");
    expect(css).toContain("var(--transition-duration-enter)");
    expect(css).toContain("var(--ease-out-quint)");
    expect(css).toContain("tabular-nums");
    expect(css).toContain("grid-template-columns");
  });

  it("rolls a digit forward past nine and widens when a digit is added", () => {
    show("9");
    expect(host.querySelectorAll("[data-rolling-slot]")).toHaveLength(1);
    show("10");
    expect(host.textContent).toBe("10");
    expect(host.querySelectorAll("[data-rolling-slot]")).toHaveLength(2);
    const ones = strips().at(-1);
    expect(ones?.style.transform).toContain("10");
  });

  it("shows the new value at once when motion is reduced", () => {
    document.documentElement.dataset.reducedMotion = "true";
    show("19");
    show("20");
    expect(host.textContent).toBe("20");
    expect(strips().at(-1)?.style.transform).not.toContain("10");
    expect(strips()).toHaveLength(2);
  });
});
