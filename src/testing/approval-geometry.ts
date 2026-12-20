import { vi } from "vitest";

const transcript = '[data-inline-approval]:not([data-approval-fallback] [data-inline-approval])';

/** happy-dom has no layout engine. Give each transcript card and its
 * buttons a rectangle and implement the browser hit-test boundary. */
export function mockApprovalGeometry({ visible, width, cover, overlayHeight }: {
  visible: () => boolean;
  width?: () => number;
  cover?: () => Element | null;
  /** Height of the floating waiting card, when the test reads it. */
  overlayHeight?: () => number;
}) {
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (width && this.matches("[data-approval-column]")) return new DOMRect(0, 0, width(), 800);
    if (overlayHeight && this.matches("[data-composer-waiting-overlay]")) return new DOMRect(0, 0, 400, overlayHeight());
    if (this.matches("textarea") && cover) return new DOMRect(0, 650, 200, 30);
    const card = this.closest(transcript);
    if (!card) return original.call(this);
    const offset = visible() ? 100 + Array.from(document.querySelectorAll(transcript)).indexOf(card) * 100 : -500;
    const buttons = Array.from(card.querySelectorAll("[data-approval-buttons] button"));
    const index = buttons.indexOf(this);
    return index === -1 ? new DOMRect(0, offset, 200, 80) : new DOMRect(index * 20, offset + 48, 20, 20);
  });
  Object.defineProperties(document, {
    elementsFromPoint: { configurable: true, value: (x: number, y: number) => {
      const atPoint = y < 0 ? [] : Array.from(document.querySelectorAll(`${transcript} [data-approval-buttons] button, ${transcript}`))
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
        }).sort((a, b) => Number(a.contains(b)) - Number(b.contains(a)));
      // The covering element sits on top of the real stack, as a browser does.
      const covering = cover?.();
      return covering && x >= 0 && y >= 0 ? [covering, ...atPoint] : atPoint;
    } },
  });
  return () => {
    Reflect.deleteProperty(document, "elementsFromPoint");
    vi.restoreAllMocks();
  };
}
