import { useSyncExternalStore } from "react";
import { localChoice } from "./local-choice";
import { prefersReducedMotion } from "./motion";

// A layer over the current layout. Never rewrite density, panel or draft preferences.
export const focusPins = localChoice("sagax.focusPins.v1", ["on", "off"] as const, "off");
export const fullPage = localChoice("sagax.fullPage.v1", ["on", "off"] as const, "off");

export function changeFocus(on: boolean) {
  const update = () => focusPins.set(on ? "on" : "off");
  if (typeof document === "undefined" || !document.startViewTransition || prefersReducedMotion()) update();
  else document.startViewTransition(update);
}

// Named hooks keep the subscription visible to the React compiler.
export function useFocusPins() {
  return useSyncExternalStore(focusPins.subscribe, focusPins.get, focusPins.get) === "on";
}

export function useFullPage() {
  return useSyncExternalStore(fullPage.subscribe, fullPage.get, fullPage.get) === "on";
}
