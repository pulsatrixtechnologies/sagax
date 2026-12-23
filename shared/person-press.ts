// Whether a message from a frame comes from a real click or key of the person
// in that frame. A bot wrote the page in it: a script there can post "open this
// link" by itself, and the address would carry words out (perspicax#3012). The
// browser vouches for the click, never the message's own words.

/** Chromium says it on the message itself, when the frame asked it to
 * (`includeUserActivation`): that is the frame's own click, not one elsewhere
 * in the app. The others have only this window's, which a click in a frame
 * inside it sets too. */
export function personPressed(event: object): boolean {
  const own = (event as { userActivation?: { isActive?: boolean } | null }).userActivation;
  if (own || (typeof MessageEvent !== "undefined" && "userActivation" in MessageEvent.prototype)) return own?.isActive === true;
  return typeof navigator !== "undefined" && (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation?.isActive === true;
}

/** The same rule in a page's inline script, on its message event `e`. */
export const PERSON_PRESSED_SOURCE = `("userActivation" in MessageEvent.prototype?!!e.userActivation&&e.userActivation.isActive===true:!!navigator.userActivation&&navigator.userActivation.isActive===true)`;
