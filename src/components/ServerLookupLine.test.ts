// @vitest-environment happy-dom
// The visible line under the address field of the connect form (mockup A,
// D-20261215-025): one test per state of the typed address's lookup. The
// line did not exist when this lot started, so every test here fails until
// the line draws it; each keeps its reason in this comment.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { ServerAddressLookup } from "@/lib/server-address-lookup";
import { ServerLookupLine } from "./ServerLookupLine";

function renderLine(state: ServerAddressLookup) {
  setLocale("en");
  const host = document.body.appendChild(document.createElement("div"));
  flushSync(() => createRoot(host).render(createElement(ServerLookupLine, { state })));
  return host;
}

it("shows no line while the address field is empty", () => {
  // nothing typed: the card looks exactly as it did before the line existed
  expect(renderLine({ state: "empty" }).querySelector("p")).toBeNull();
});

it("shows the searching line with a turning wheel while the desktop answers", () => {
  const line = renderLine({ state: "searching" }).querySelector("p[aria-live]");
  expect(line?.textContent).toContain("Looking for the server…");
  expect(line?.querySelector("svg")).toBeTruthy();
});

it("shows the found server with a check, its name and its release", () => {
  const line = renderLine({ state: "found", name: "Nimbus", version: "0.4.3" }).querySelector("p[aria-live]");
  expect(line?.textContent).toContain("Nimbus");
  expect(line?.textContent).toContain("0.4.3");
  expect(line?.innerHTML).toContain("text-success");
});

it("shows the danger line when nobody answers at the address", () => {
  const line = renderLine({ state: "notFound" }).querySelector("p[aria-live]");
  expect(line?.textContent).toContain("No server answered at this address.");
  expect(line?.getAttribute("class")).toContain("text-danger");
});

it("shows the desktop's refusal sentence for a refused address", () => {
  const line = renderLine({ state: "invalid", key: "httpPublic", problem: "http:// works only on your own network." }).querySelector("p[aria-live]");
  expect(line?.textContent).toContain("http:// works only on your own network.");
  expect(line?.getAttribute("class")).toContain("text-danger");
});

// The refusal reads in the app's language through the code's literal locale
// key: a French person never sees the desktop's English sentence. Each of
// these fails while the line renders the desktop's sentence as it is.
function renderLineIn(locale: string, state: ServerAddressLookup) {
  setLocale(locale);
  const host = document.body.appendChild(document.createElement("div"));
  flushSync(() => createRoot(host).render(createElement(ServerLookupLine, { state })));
  return host;
}

it("shows the whitespace refusal in French for a French app", () => {
  const line = renderLineIn("fr", { state: "invalid", key: "whitespace", problem: "The address has a space or a backslash in it: paste only the server's address or its pairing link." }).querySelector("p[aria-live]");
  expect(line?.textContent).toContain("colle uniquement l'adresse du serveur");
  expect(line?.textContent).not.toContain("backslash");
});

it("shows the pairing-code-only refusal in French for a French app", () => {
  const line = renderLineIn("fr", { state: "invalid", key: "codeOnly", problem: "This is a pairing code alone: paste the whole pairing link the server printed, or the server's address." }).querySelector("p[aria-live]");
  expect(line?.textContent).toContain("code d'appariement seul");
  expect(line?.textContent).not.toContain("pairing code alone");
});

it("shows the not-an-address refusal in French for a French app", () => {
  const line = renderLineIn("fr", { state: "invalid", key: "notAnAddress", problem: "This is not a server address. Enter one like bots.example.com, 192.168.1.20:8799 or a pairing link." }).querySelector("p[aria-live]");
  expect(line?.textContent).toContain("Ceci n'est pas une adresse de serveur");
  expect(line?.textContent).not.toContain("This is not a server address");
});