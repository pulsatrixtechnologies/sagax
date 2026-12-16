// @vitest-environment happy-dom
// 2026-12-16 (review): this lot is logic only. The typed-address lookup runs
// in the desktop and is debounced by the hook, but the connect form draws no
// lookup line and asks the desktop nothing: the test fails while the form
// renders a lookup state under the address field or calls bridge.lookupAddress
// for a typed address, and passes once the visible line and its texts are
// out of the lot.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { ConnectServerWizard } from "./ConnectServerWizard";

it("the address field asks the server nothing and shows no lookup line", async () => {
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
  expect(lookupAddress).not.toHaveBeenCalled();
  expect(host.querySelector("form p[aria-live]")).toBeNull();
  root.unmount();
  host.remove();
  delete (window as unknown as { ogb?: unknown }).ogb;
});