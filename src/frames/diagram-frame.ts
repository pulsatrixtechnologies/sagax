// The script of diagram-frame.html: Mermaid, with the app's own styles, so a
// label measures here what it takes in the message.
import "../styles.css";

import { DIAGRAM_READY_EVENT, type DrawDiagram } from "../lib/diagram-frame.ts";

/** The size a picture of a diagram is given while it is not loaded (Mermaid reads it to lay the shape out). */
const UNLOADED_PICTURE = 120;

// `@{ img: "..." }` shapes wait for their picture. One this page refuses must
// not fail the whole diagram: it is laid out at a set size.
const NativeImage = window.Image;
window.Image = function (width?: number, height?: number) {
  const image = new NativeImage(width, height);
  const decode = image.decode.bind(image);
  let loaded = true;
  image.decode = () => decode().catch(() => { loaded = false; });
  for (const side of ["naturalWidth", "naturalHeight"] as const) {
    const real = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, side)!.get!;
    Object.defineProperty(image, side, { get: () => (loaded ? real.call(image) : UNLOADED_PICTURE) });
  }
  return image;
} as unknown as typeof Image;

/** The SVG with the size of its smallest words on it, in its own units: a phone
 * never draws them too small to read (#10173). Read here, where it is laid out. */
function withTextSize(svg: string): string {
  const page = document.createElement("div");
  page.innerHTML = svg;
  document.body.append(page);
  const sizes = [...page.querySelectorAll("svg *")]
    .filter((element) => !["style", "title", "desc"].includes(element.localName) && [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()))
    .map((element) => Number.parseFloat(getComputedStyle(element).fontSize))
    .filter((size) => size > 0);
  page.remove();
  return sizes.length ? svg.replace("<svg", `<svg data-text-px="${Math.min(...sizes)}"`) : svg;
}

const drawOne: DrawDiagram = async (id, code, configJson) => {
  const [{ default: mermaid }] = await Promise.all([
    import("mermaid"),
    // a face not loaded yet would measure as another one
    document.fonts.load('14px "Geist Variable"').catch(() => undefined),
  ]);
  mermaid.initialize(JSON.parse(configJson));
  return withTextSize((await mermaid.render(id, code)).svg);
};

// Mermaid holds one configuration for the page and queues its drawings: set
// while another one waits, it would colour that one. A diagram that names its
// own theme differs from its neighbours, so each has its turn whole (#10173).
let turn: Promise<unknown> = Promise.resolve();
window.drawDiagram = (...diagram) => {
  const drawn = turn.then(() => drawOne(...diagram));
  turn = drawn.catch(() => undefined);
  return drawn;
};
window.frameElement?.dispatchEvent(new Event(DIAGRAM_READY_EVENT));
