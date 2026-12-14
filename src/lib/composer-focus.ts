import { composerTakesFocusOnOpen } from "./composer-attachments";
import { queryOpenOverlays } from "./overlay-scrollbars";

/** The composer's text field on screen (the chat's or the group's). */
export const COMPOSER_INPUT_SELECTOR = '[data-tour="composer"] textarea';

/** Put the caret at the end of the composer's text, if one is on screen.
 * Returns whether it found one. */
export function focusComposer(scope?: ParentNode): boolean {
  if (!scope && typeof document === "undefined") return false;
  const input = (scope ?? document).querySelector<HTMLTextAreaElement>(COMPOSER_INPUT_SELECTOR);
  if (!input || input.disabled) return false;
  focusDraftEnd(input);
  return true;
}

// The Electron preload forwards its native window event. Browsers send focus
// on window directly; both enter the same composer path.
export const DESKTOP_WINDOW_FOCUS_EVENT = "sagax:window-focus";

const FOCUS_OVERLAYS = "dialog[open], [role=alertdialog], [aria-modal=true], [data-anchored-popover], .popover-surface";
const CONVERSATION_PANE = "[data-side-chat], [data-split-leaf]";

export function focusDraftEnd(input: HTMLTextAreaElement, options?: FocusOptions): void {
  input.focus(options);
  const end = input.value.length;
  input.setSelectionRange?.(end, end);
}

function isVisible(element: Element): boolean {
  return !element.closest("[hidden], [inert], [aria-hidden=true]")
    && (element.checkVisibility?.({ visibilityProperty: true }) ?? true);
}

function canTypeIn(input: HTMLTextAreaElement): boolean {
  return !input.disabled && !input.readOnly && isVisible(input);
}

/** A surface that floats over the conversation and answers cards of any
 * bot (the Inbox tray, D-20261212-052): a card in it has no message box of
 * its own, its answer in words is typed in the card, and the keyboard stays
 * in that surface once it is answered. */
const FLOATING_ANSWER_SURFACE = "[data-inbox-tray]";

/** Whether such a surface is open and reachable (a closing one is inert). */
export function floatingAnswerSurfaceOpen(doc: Document = document): boolean {
  return doc.querySelector(`${FLOATING_ANSWER_SURFACE}:not([inert])`) !== null;
}

/** A card in the main conversation must never fall through to a side chat. */
export function composerForCard(card: HTMLElement | null): HTMLTextAreaElement | undefined {
  if (!card || card.closest(FLOATING_ANSWER_SURFACE)) return;
  const pane = card.closest(CONVERSATION_PANE);
  return Array.from((pane ?? card.ownerDocument).querySelectorAll<HTMLTextAreaElement>(COMPOSER_INPUT_SELECTOR))
    .find((input) => input.closest(CONVERSATION_PANE) === pane && canTypeIn(input));
}

/** Prefer the pane the person was using, or the main conversation if focus
 * was on a shared control. Only one composer handles a window focus event. */
function windowComposer(doc: Document): HTMLTextAreaElement | undefined {
  const pane = doc.activeElement?.closest(CONVERSATION_PANE);
  const composers = Array.from((pane ?? doc).querySelectorAll<HTMLTextAreaElement>(COMPOSER_INPUT_SELECTOR));
  const visible = composers.filter(canTypeIn);
  return visible.find((input) => input === doc.activeElement)
    ?? visible.find((input) => !input.closest("[data-side-chat]"))
    ?? visible[0];
}

export function focusComposerAutomatically(input: HTMLTextAreaElement, fromWindow: boolean): void {
  const doc = input.ownerDocument;
  const win = doc.defaultView;
  if (win?.matchMedia?.("(max-width: 639px), (pointer: coarse), (any-pointer: coarse)").matches) return;
  if (!canTypeIn(input) || (fromWindow && windowComposer(doc) !== input)) return;
  if (fromWindow && doc.activeElement === input) return;
  const selection = doc.getSelection();
  if ((selection && !selection.isCollapsed) || !composerTakesFocusOnOpen(doc.activeElement, input)) return;
  if (Array.from(queryOpenOverlays(doc)).some(isVisible) || Array.from(doc.querySelectorAll(FOCUS_OVERLAYS)).some(isVisible)) return;
  if (doc.activeElement === input && input.selectionStart !== input.selectionEnd) return;
  focusDraftEnd(input, { preventScroll: true });
}
