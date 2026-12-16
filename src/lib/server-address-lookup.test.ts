// @vitest-environment happy-dom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { LOOKUP_DEBOUNCE_MS, useServerAddressLookup, type ServerAddressLookup } from "./server-address-lookup";

/** The hook's state as the form sees it: the rendered line's text. */
function renderLookup(address: string, lookup?: (a: string) => Promise<ServerAddressLookup>) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const asked: string[] = [];
  function Fixture() {
    const lookupState = useServerAddressLookup(address, lookup ? (a) => { asked.push(a); return lookup(a); } : undefined);
    if (lookupState.state === "empty") return null;
    return createElement("p", null, lookupState.state);
  }
  const render = () => flushSync(() => root.render(createElement(Fixture)));
  render();
  return {
    asked,
    line: () => host.querySelector("p")?.textContent ?? null,
    render,
    done: () => { root.unmount(); host.remove(); },
  };
}

it("debounces the address lookup and answers one state per address", async () => {
  vi.useFakeTimers();
  const pending: Array<(value: ServerAddressLookup) => void> = [];
  const view = renderLookup("https://nimbus.example.com", () => new Promise((done) => { pending.push(done); }));
  expect(view.asked).toEqual([]);
  await vi.advanceTimersByTimeAsync(LOOKUP_DEBOUNCE_MS);
  expect(view.asked).toEqual(["https://nimbus.example.com"]);
  view.render();
  expect(view.line()).toBe("searching");
  pending[0]?.({ state: "found", name: "Nimbus", version: "0.4.3" });
  await vi.waitFor(() => { view.render(); expect(view.line()).toBe("found"); });
  expect(view.line()).toBe("found");
  view.done();
  vi.useRealTimers();
});

it("asks nothing while the field is blank", async () => {
  vi.useFakeTimers();
  const view = renderLookup("   ", async () => ({ state: "found", name: "x", version: "1" }));
  expect(view.line()).toBeNull();
  await vi.advanceTimersByTimeAsync(LOOKUP_DEBOUNCE_MS * 3);
  expect(view.asked).toEqual([]);
  view.done();
  vi.useRealTimers();
});

// 2026-12-16 (review): the per-state labels and their locale keys left with
// the visible line: this lot carries the logic only, so no test here reads
// a label. The debounce above and the states below are what stays.