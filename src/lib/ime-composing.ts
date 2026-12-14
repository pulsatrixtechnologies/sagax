/** An input method is composing, so this key (Enter, an arrow, Tab, Escape)
 * is its own: isComposing, or keyCode 229 for the confirming Enter WebKit
 * delivers after compositionend. A box's pickers and send leave it alone. */
export function imeComposing(event: Pick<KeyboardEvent, "isComposing" | "keyCode">): boolean {
  return event.isComposing || event.keyCode === 229;
}
