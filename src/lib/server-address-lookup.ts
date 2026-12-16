// The typed-in server address, looked up while the person types
// (mockup A, D-20261215-025): one state the connect form shows under the
// address field. The lookup itself runs in the desktop (environments.cjs
// lookupServerAtAddress, one public question to the server); this is the
// debounce in front of it, and only while nothing was typed, refused, found
// or already asked of.
import { useEffect, useRef, useState } from "react";

import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";

/** The lookup's key-to-label map: the read's refusal key, one label each. */
export const PROBLEM_KEY_LABEL: Record<string, LocaleKey> = {
  hasSpace: "settings.servers.problem.hasSpace",
  codeOnly: "settings.servers.problem.codeOnly",
  notAnAddress: "settings.servers.problem.notAnAddress",
  scheme: "settings.servers.problem.scheme",
  hasCredentials: "settings.servers.problem.hasCredentials",
  codeInQuery: "settings.servers.problem.codeInQuery",
  hasQuery: "settings.servers.problem.hasQuery",
  hasPath: "settings.servers.problem.hasPath",
  oneLabelNoPort: "settings.servers.problem.oneLabelNoPort",
  httpPublic: "settings.servers.problem.httpPublic",
  strayHash: "settings.servers.problem.strayHash",
  badCode: "settings.servers.problem.badCode",
};

export type ServerAddressLookup =
  | { state: "empty" }
  | { state: "searching" }
  | { state: "invalid"; key: string; problem: string }
  | { state: "found"; name: string; version: string }
  | { state: "notFound" };

/** The label under the address field for one state. */
export function serverLookupLabel(lookup: ServerAddressLookup): string {
  switch (lookup.state) {
    case "empty": return t("settings.servers.addressHint");
    case "searching": return t("settings.servers.checking");
    case "found": {
      const named = t("settings.servers.foundVersion", { name: lookup.name, version: lookup.version });
      return lookup.name ? named : t("settings.servers.unnamed", { version: lookup.version });
    }
    case "notFound": return t("settings.servers.notFound");
    case "invalid": return t(PROBLEM_KEY_LABEL[lookup.key] ?? "settings.servers.problem.notAnAddress");
  }
}

/** Debounce of the address lookup, in milliseconds (the form's pause before
 * the desktop asks the server). */
export const LOOKUP_DEBOUNCE_MS = 350;

/** The typed address's lookup state, debounced: after the pause, the desktop
 * is asked once per address and the answer replaces the "searching" state;
 * an empty field clears everything; a refused address reads "invalid" at
 * once, without asking. `lookup` is the desktop bridge call. */
export function useServerAddressLookup(address: string, lookup: ((address: string) => Promise<ServerAddressLookup>) | undefined): ServerAddressLookup {
  const [result, setResult] = useState<ServerAddressLookup>({ state: "empty" });
  // the bridge call in a ref: a caller's inline wrapper must not restart
  // the debounce on every render, only the typed address does
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;
  useEffect(() => {
    const typed = address.trim();
    if (!typed) {
      setResult({ state: "empty" });
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      setResult({ state: "searching" });
      void lookupRef.current?.(typed).then((next) => {
        if (!settled) setResult(next);
      });
    }, LOOKUP_DEBOUNCE_MS);
    return () => {
      settled = true;
      clearTimeout(timer);
    };
  }, [address]);
  return result;
}