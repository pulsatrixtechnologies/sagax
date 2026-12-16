// @vitest-environment happy-dom
// 2026-12-16 (visible line): this test guards the connect form's ask and its
// line under the address field (mockup A, D-20261215-025): typing an address
// must ask the desktop once, after the debounce, and the found state must
// show under the field. While the lot was logic only it guarded the opposite
// (the form asks nothing and draws no line, review 2026-12-16) and it failed
// the first day the line existed; the reason moved with the lot it guards.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { ConnectServerWizard } from "./ConnectServerWizard";

it("the typed address asks the desktop and shows the lookup line under the field", async () => {
  setLocale("en");
  const lookupAddress = vi.fn(async () => ({ state: "found" as const, name: "Nimbus", version: "0.4.3" }));
  (window as unknown as { ogb: unknown }).ogb = {
    environments: { lookupAddress, addFromLink: vi.fn() },
    // an active remote client leaves exactly one target: the server form
    remoteClient: { active: true },
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  flushSync(() => root.render(createElement(ConnectServerWizard, { defaultOpen: true })));
  const input = host.querySelector('input[placeholder="https://bots.yourcompany.com"]') as HTMLInputElement;
  expect(input).toBeTruthy();
  // type through React's value tracking, then outlast the 350 ms debounce
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setValue.call(input, "https://nimbus.example.com");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((done) => setTimeout(done, 450));
  expect(lookupAddress).toHaveBeenCalledWith("https://nimbus.example.com");
  const line = host.querySelector("form p[aria-live]");
  expect(line?.textContent).toContain("Nimbus");
  root.unmount();
  host.remove();
  delete (window as unknown as { ogb?: unknown }).ogb;
});