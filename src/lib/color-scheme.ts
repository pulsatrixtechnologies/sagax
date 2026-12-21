import { useEffect, useState } from "react";
import { keepsOwnUserBubble } from "./bubble-colors";

export type ColorScheme = "light" | "dark";

/** Which way the active skin leans, read from its --code-color-scheme token
 * (the same token the code blocks and Mermaid diagrams read). The skins are
 * pure CSS, so this is the one place a skin says whether it is light or dark;
 * nothing unreadable falls back to dark, the default skin's value. */
export function readColorScheme(element: Element | null = typeof document === "undefined" ? null : document.documentElement): ColorScheme {
  if (!element || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return "dark";
  try {
    return window.getComputedStyle(element).getPropertyValue("--code-color-scheme").trim() === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/** Whether the worn skin keeps the person's bubble in its own grey
 * (`--skin-user-bubble: own`, bubble-colors.ts keepsOwnUserBubble): the
 * Claude family of the interface presets. */
export function readOwnUserBubble(element: Element | null = typeof document === "undefined" ? null : document.documentElement): boolean {
  if (!element || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return false;
  try {
    return keepsOwnUserBubble(window.getComputedStyle(element).getPropertyValue("--skin-user-bubble"));
  } catch {
    return false;
  }
}

/** The black of a theme that offers the accent choice of a 1:1 conversation
 * (`--skin-accent-black: #rrggbb` in its own block, src/lib/chat-accent.ts);
 * null on every other skin. */
export function readSkinAccentBlack(element: Element | null = typeof document === "undefined" ? null : document.documentElement): string | null {
  if (!element || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return null;
  try {
    const value = window.getComputedStyle(element).getPropertyValue("--skin-accent-black").trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** A value read from the worn skin, following skin changes (the picker stamps
 * data-skin on the document element). */
export function useSkinRead<T>(read: () => T): T {
  const [value, setValue] = useState<T>(read);
  useEffect(() => {
    const update = () => setValue(read());
    update();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(update);
    // the tint too: a colour of the Dots family keeps the person's bubble (#8718)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "data-skin-tint"] });
    return () => observer.disconnect();
  }, [read]);
  return value;
}

const schemeNow = () => readColorScheme();
const ownBubbleNow = () => readOwnUserBubble();
const accentBlackNow = () => readSkinAccentBlack();

/** The scheme, following skin changes. */
export function useColorScheme(): ColorScheme {
  return useSkinRead(schemeNow);
}

/** Whether the worn skin keeps the person's bubble in its own grey, following skin changes. */
export function useOwnUserBubble(): boolean {
  return useSkinRead(ownBubbleNow);
}

/** The worn theme's black when it offers the accent choice, following skin changes. */
export function useSkinAccentBlack(): string | null {
  return useSkinRead(accentBlackNow);
}
