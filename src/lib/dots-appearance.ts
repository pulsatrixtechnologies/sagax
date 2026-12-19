// The Dots theme's own appearance controls (#8718), as that app publishes
// them: a contrast apart from light and dark (System, Medium, Increased), and
// a text size moved by minus, plus and Reset, with the chords that go with
// them. Both ride the person's existing accessibility keys
// (accessibility-preferences.ts): no second store, and nothing here is read
// while another theme is worn. The colour choice is the family's colour
// variants (skin-families.ts), drawn in src/styles/skins/dots.css.
import { useSyncExternalStore } from "react";
import { isMacPlatform } from "./is-mac-platform";
import type { LocalChoice } from "./local-choice";

/** The contrast menu, in the published order; "high" is shown as Increased. */
export const DOTS_CONTRAST_CHOICES = ["system", "medium", "high"] as const;
/** The text size steps minus and plus walk, smallest first. */
export const DOTS_TEXT_SIZES = ["small", "default", "large", "xlarge"] as const;
export type DotsTextSize = (typeof DOTS_TEXT_SIZES)[number];

const MORE_CONTRAST = "(prefers-contrast: more)";

/** Whether the Dots theme is worn (its light or its dark skin). */
export function dotsWorn(root: Element | null = typeof document === "undefined" ? null : document.documentElement): boolean {
  const skin = root && typeof root.getAttribute === "function" ? root.getAttribute("data-skin") : null;
  return skin === "dots-light" || skin === "dots-dark";
}

/** The device asks for more contrast; false where it cannot be read. */
export function prefersMoreContrast(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia?.(MORE_CONTRAST).matches === true;
  } catch {
    return false;
  }
}

/** Under Dots: Increased always, System when the device asks for more contrast, Medium never. */
export function dotsContrastHigh(value: string, deviceWantsMore: boolean = prefersMoreContrast()): boolean {
  return value === "high" || (value === "system" && deviceWantsMore);
}

/** One step smaller (-1) or larger (1), held at the ends. */
export function stepDotsTextSize(current: string, delta: -1 | 1): DotsTextSize {
  const at = DOTS_TEXT_SIZES.indexOf(current as DotsTextSize);
  const from = at < 0 ? DOTS_TEXT_SIZES.indexOf("default") : at;
  return DOTS_TEXT_SIZES[Math.min(DOTS_TEXT_SIZES.length - 1, Math.max(0, from + delta))]!;
}

/** Tells when the worn theme changes, or the device's contrast setting does. */
export function subscribeDotsAppearance(listener: () => void): () => void {
  if (typeof document === "undefined") return () => undefined;
  const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(listener);
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  let query: MediaQueryList | undefined;
  try {
    query = window.matchMedia?.(MORE_CONTRAST);
  } catch {
    query = undefined;
  }
  query?.addEventListener?.("change", listener);
  return () => {
    observer?.disconnect();
    query?.removeEventListener?.("change", listener);
  };
}

/** Whether the Dots theme is worn, following theme changes. */
export function useDotsWorn(): boolean {
  return useSyncExternalStore(subscribeDotsAppearance, () => dotsWorn(), () => false);
}

export type DotsTextSizeKey = "smaller" | "larger" | "reset";
type KeyPress = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "isComposing" | "defaultPrevented">;

/** Which text size chord a key press is: Command (Ctrl elsewhere) with plus, minus or 0. */
export function dotsTextSizeKey(event: KeyPress, isMac: boolean = isMacPlatform()): DotsTextSizeKey | null {
  if (event.defaultPrevented || event.isComposing || event.altKey) return null;
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!mod) return null;
  if (event.key === "0") return "reset";
  if (event.key === "+" || event.key === "=") return "larger";
  if (event.key === "-" || event.key === "_") return "smaller";
  return null;
}

/** The chords move the person's text size while Dots is worn, and only then. Returns the remover. */
export function installDotsTextSizeKeys(choice: Pick<LocalChoice<DotsTextSize>, "get" | "set">): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => undefined;
  const onKey = (event: KeyboardEvent) => {
    if (!dotsWorn()) return;
    const key = dotsTextSizeKey(event);
    if (!key) return;
    event.preventDefault();
    choice.set(key === "reset" ? "default" : stepDotsTextSize(choice.get(), key === "larger" ? 1 : -1));
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
