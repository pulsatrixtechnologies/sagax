/**
 * The motion tokens for code that animates from JavaScript (timers that wait
 * for a CSS transition, Web Animations, View Transitions). The values mirror
 * the `@theme` block at the top of src/styles.css (`--transition-duration-*`,
 * `--ease-*`); src/lib/motion.test.ts keeps the two in step.
 */

/** Durations in milliseconds: one scale (D-20261207-071, M-20261210-020).
 * Short `micro` (a hover, a press, a colour, a menu or popover arriving),
 * medium `ui` (a modal, a panel, the sidebar, a tab, a record window, a toast
 * leaving, a card landing in the conversation), long `enter` (a sheet, a
 * page, a toast arriving).
 * A way out is one step shorter than its way in; `instant` is the way out of
 * a menu or popover. `fast`, `base`, `moderate` and `slow` are the older
 * names of the same steps. */
export const MOTION_MS = {
  instant: 50,
  micro: 120,
  ui: 200,
  enter: 320,
  fast: 120,
  base: 120,
  moderate: 200,
  slow: 320,
} as const;

/** Named easings, as CSS timing functions. */
export const EASE = {
  /** The app's curve: menus, panels, the sidebar. */
  outQuint: "cubic-bezier(0.22, 1, 0.36, 1)",
  /** A two-way change of state. */
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  /** An arrival worth a beat more. */
  emphasized: "cubic-bezier(0.16, 1, 0.3, 1)",
  /** Leaving: accelerates away; always shorter than the way in. */
  exit: "cubic-bezier(0.4, 0, 1, 1)",
  /** The mascots' settle. */
  outSoft: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  /** A travel from one place to another. */
  inOutStrong: "cubic-bezier(0.77, 0, 0.175, 1)",
  /** A short travel that starts and ends gently (a jump to a message nearby). */
  inOutSoft: "cubic-bezier(0.42, 0, 0.58, 1)",
  /** Each leg of a light spring, past its place then back (the bot panel's
   * opening, #6319): on the element's animation, never inside @keyframes. */
  springOut: "cubic-bezier(0.25, 0.9, 0.35, 1)",
} as const;

/** The reduced-motion rule: the system setting, or the in-app switch on the
 * root (`data-reduced-motion="true"`, which the preview pages also flip). */
/** How a scroll the app makes itself travels: smooth, or a jump under
 * reduced motion (a JS `behavior: "smooth"` ignores the CSS
 * `scroll-behavior: auto` the reduced-motion rules set). */
export function scrollMotion(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}

export function prefersReducedMotion(): boolean {
  if (typeof document !== "undefined" && document.documentElement?.dataset?.reducedMotion === "true") return true;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A progress fill drawn at full width and clipped to `percent` (0..100), with
 * its round ends kept: a clip changes paint only, a width would lay the bar
 * out again on every step. */
export function progressClip(percent: number): string {
  const shown = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  return `inset(0 ${Math.round((100 - shown) * 100) / 100}% 0 0 round 9999px)`;
}
