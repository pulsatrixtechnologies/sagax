/** An input method is composing, so this key (Enter, an arrow, Tab, Escape)
 * is its own: isComposing, or keyCode 229 for the confirming Enter WebKit
 * delivers after compositionend. A box's pickers and send leave it alone. */
export function imeComposing(event: Pick<KeyboardEvent, "isComposing" | "keyCode">): boolean {
  return event.isComposing || event.keyCode === 229;
}

/** Keep a candidate confirmation from implicitly submitting a single-line field's form. */
export function preventImeSubmit(event: React.KeyboardEvent<HTMLInputElement>): void {
  if (event.key === "Enter" && imeComposing(event.nativeEvent)) event.preventDefault();
}
