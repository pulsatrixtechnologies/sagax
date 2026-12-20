// The typed-in server address, looked up while the person types
// (mockup A, D-20261215-025): the state of that lookup. The lookup itself
// runs in the desktop (environments.cjs lookupServerAtAddress, one public
// question to the server); this is the debounce in front of it, and only
// while nothing was typed, refused, found or already asked of. No label of
// the state lives here: this lot carries the logic only, the connect form
// shows nothing yet (review 2026-12-16).
import { useEffect, useRef, useState } from "react";

export type ServerAddressLookup =
  | { state: "empty" }
  | { state: "searching" }
  | { state: "invalid"; key: string; problem: string }
  | { state: "found"; name: string; version: string }
  | { state: "notFound" };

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