// Settings > Appearance > Accessibility (parity 2E): motion, contrast and
// text size, each kept on this computer and followed across the person's
// devices on an organization server (shared/user-preferences.ts). They are
// written on <html> as data attributes the stylesheet reads (styles.css).
//
// #8718: while the Dots theme is worn, contrast and text size follow that
// app's published controls on the same two keys (src/lib/dots-appearance.ts):
// contrast is System (the device's own setting), Medium or Increased, and
// text size has a step under the default. Every other theme reads those two
// extra values as its own default, so nothing changes outside Dots.
import { localChoice } from "./local-choice";
import { dotsContrastHigh, dotsWorn, installDotsTextSizeKeys, subscribeDotsAppearance } from "./dots-appearance";

export const MOTION_CHOICES = ["system", "reduce"] as const;
export const CONTRAST_CHOICES = ["system", "high"] as const;
export const TEXT_SIZE_CHOICES = ["default", "large", "xlarge"] as const;
/** What the keys may hold: the rows' choices, then the values only Dots offers (#8718). */
export const CONTRAST_VALUES = [...CONTRAST_CHOICES, "medium"] as const;
export const TEXT_SIZE_VALUES = [...TEXT_SIZE_CHOICES, "small"] as const;
export type ContrastValue = (typeof CONTRAST_VALUES)[number];
export type TextSizeValue = (typeof TEXT_SIZE_VALUES)[number];

export const TEXT_SIZE_ZOOM: Record<TextSizeValue, number> = { small: 0.9, default: 1, large: 1.1, xlarge: 1.25 };

/** The arrow in place of the hand over buttons and menus (#11694); links keep the hand. */
export const arrowPointerChoice = localChoice("sagax.a11y.arrowPointer.v1", ["on", "off"] as const, "off");
export const motionChoice = localChoice("sagax.a11y.motion.v1", MOTION_CHOICES, "system");
export const contrastChoice = localChoice<ContrastValue>("sagax.a11y.contrast.v1", CONTRAST_VALUES, "system");
export const textSizeChoice = localChoice<TextSizeValue>("sagax.a11y.textSize.v1", TEXT_SIZE_VALUES, "default");

/** The contrast row's value in a theme other than Dots: Medium is its Standard. */
export const standardContrast = (value: ContrastValue): (typeof CONTRAST_CHOICES)[number] => (value === "high" ? "high" : "system");
/** The text size row's value in a theme other than Dots: the smaller step is its Default. */
export const standardTextSize = (value: TextSizeValue): (typeof TEXT_SIZE_CHOICES)[number] => (value === "small" ? "default" : value);

/** Write the choices on the root element. "system" and "default"
 * leave no attribute, so the system's own setting stays in charge. */
export function applyAccessibility(root: HTMLElement = document.documentElement): void {
  const dots = dotsWorn(root);
  if (motionChoice.get() === "reduce") root.setAttribute("data-reduced-motion", "true");
  else root.removeAttribute("data-reduced-motion");
  if (arrowPointerChoice.get() === "on") root.setAttribute("data-pointer", "arrow");
  else root.removeAttribute("data-pointer");
  const contrast = contrastChoice.get();
  if (dots ? dotsContrastHigh(contrast) : contrast === "high") root.setAttribute("data-contrast", "high");
  else root.removeAttribute("data-contrast");
  const size = dots ? textSizeChoice.get() : standardTextSize(textSizeChoice.get());
  if (size === "default") root.removeAttribute("data-text-size");
  else root.setAttribute("data-text-size", size);
  // The desktop app zooms the window itself (viewport units stay true); a
  // plain browser falls back to the stylesheet's zoom.
  const native = typeof window !== "undefined" ? window.ogb?.shellPreferences?.setZoom?.(TEXT_SIZE_ZOOM[size]) === true : false;
  if (native) root.setAttribute("data-zoom-native", "1");
  else root.removeAttribute("data-zoom-native");
}

/** Apply now, then again whenever a choice changes (this window, another
 * window, a bot, the person's other device), the worn theme changes or the
 * device's contrast setting does (#8718). Returns the stop function. */
export function installAccessibility(): () => void {
  applyAccessibility();
  const apply = () => applyAccessibility();
  const stops = [motionChoice, contrastChoice, textSizeChoice, arrowPointerChoice].map((choice) => choice.subscribe(apply));
  stops.push(subscribeDotsAppearance(apply), installDotsTextSizeKeys(textSizeChoice));
  return () => stops.forEach((stop) => stop());
}
