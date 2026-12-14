/** Restoring selection after a scripted edit does not scroll like native typing. */
export function revealCaret(input: HTMLTextAreaElement): void {
  const max = input.scrollHeight - input.clientHeight;
  if (max <= 0) return;
  if (input.selectionEnd === input.value.length) {
    input.scrollTop = max;
    return;
  }

  // A split list item can have wrapped rows on either side of the caret.
  const doc = input.ownerDocument;
  const style = getComputedStyle(input);
  const probe = doc.createElement("div");
  for (const key of ["font", "line-height", "letter-spacing", "word-spacing", "tab-size", "padding",
    "white-space", "overflow-wrap", "word-break", "direction"]) {
    probe.style.setProperty(key, style.getPropertyValue(key));
  }
  Object.assign(probe.style, { position: "fixed", visibility: "hidden", boxSizing: "border-box",
    width: `${input.clientWidth}px`, top: "0", left: "0" });
  probe.textContent = input.value.slice(0, input.selectionEnd);
  const marker = probe.appendChild(doc.createElement("span"));
  marker.textContent = "\u200b";
  doc.body.appendChild(probe);
  const top = marker.offsetTop;
  const bottom = top + (Number.parseFloat(style.lineHeight) || marker.offsetHeight);
  probe.remove();
  const lower = bottom + (Number.parseFloat(style.paddingBottom) || 0) - input.clientHeight;
  const upper = top - (Number.parseFloat(style.paddingTop) || 0);
  input.scrollTop = Math.max(lower, Math.min(input.scrollTop, upper));
}
