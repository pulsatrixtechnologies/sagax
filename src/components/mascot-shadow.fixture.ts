import { vi } from "vitest";

/** Custom properties as a browser inherits them (happy-dom reads an element's own only), for the tests of the shadow. */
export function inheritCustomProperties() {
  const real = window.getComputedStyle.bind(window);
  vi.stubGlobal("getComputedStyle", (element: HTMLElement) => {
    const style = real(element);
    return {
      opacity: "1",
      overflow: element.style?.overflow || "visible",
      getPropertyValue(name: string) {
        for (let at: HTMLElement | null = element; at && name.startsWith("--"); at = at.parentElement) if (at.style?.getPropertyValue(name)) return at.style.getPropertyValue(name);
        return style.getPropertyValue(name);
      },
    };
  });
}

/** Pictures that decode at once and canvases that draw nothing; returns the documents the pictures were given. */
export function stubPictures(): string[] {
  const drawn: string[] = [];
  vi.stubGlobal("Image", class {
    src = "";
    decode() { drawn.push(decodeURIComponent(this.src)); return Promise.resolve(); }
  });
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,shadow");
  return drawn;
}
