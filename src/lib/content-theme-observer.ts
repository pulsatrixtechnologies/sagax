// A custom tint sheet can finish loading after the skin attributes change.
// Replacing a constructable stylesheet produces no DOM mutation.
export const CUSTOM_SHEET_CHANGED = "sagax:custom-sheet-changed";

export function observeContentTheme(doc: Document, refresh: () => void): () => void {
  const observer = new MutationObserver(refresh);
  observer.observe(doc.documentElement, {
    attributeFilter: [
      "style", "data-theme", "data-skin", "data-skin-tint", "data-skin-depth",
      "data-skin-texture", "data-font", "data-contrast", "data-reduced-motion",
    ],
  });
  doc.addEventListener(CUSTOM_SHEET_CHANGED, refresh);
  return () => {
    observer.disconnect();
    doc.removeEventListener(CUSTOM_SHEET_CHANGED, refresh);
  };
}
