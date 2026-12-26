// Lays a Mermaid diagram out in a page of its own (src/frames/diagram-frame.html),
// where nothing from outside can load, and gives back the SVG as text. The
// SVG may still name outside addresses: quiet-svg.ts takes them out before it
// is drawn in the app.
import { FRAMED_PAGES } from "../../shared/page-policy.ts";

/** The function that page gives: Mermaid's own render, the configuration as JSON. */
export type DrawDiagram = (id: string, code: string, configJson: string) => Promise<string>;
declare global {
  interface Window { drawDiagram?: DrawDiagram }
}

/** What that page's script sends to its own frame element once it can draw. */
export const DIAGRAM_READY_EVENT = "sagax-diagram-ready";
/** How long a page that opened may take to say so before it counts as broken. */
const READY_WAIT_MS = 30_000;

let opening: Promise<HTMLIFrameElement> | null = null;

function openFrame(): Promise<HTMLIFrameElement> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.src = FRAMED_PAGES.diagram;
    frame.title = "";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    // laid out, so its text can be measured, but never seen or reached
    frame.style.cssText = "position:fixed;top:0;left:-200vw;border:0;visibility:hidden;pointer-events:none";
    let wait: ReturnType<typeof setTimeout> | undefined;
    const fail = () => {
      clearTimeout(wait);
      frame.remove();
      reject(new Error("the diagram page did not open"));
    };
    // The page says when it can draw. Its load event says nothing of it: the
    // built script still waits for the language pack then (#10909).
    frame.addEventListener(DIAGRAM_READY_EVENT, () => {
      clearTimeout(wait);
      frame.onload = null;
      resolve(frame);
    }, { once: true });
    frame.onload = () => {
      let opened = false;
      try {
        opened = frame.contentWindow?.location.pathname === FRAMED_PAGES.diagram;
      } catch {
        // refused: another origin's error page
      }
      if (!opened) return fail();
      wait = setTimeout(fail, READY_WAIT_MS);
    };
    document.body.append(frame);
  });
}

/** Open the drawing page ahead of the first diagram: Mermaid loads with it,
 * so a reply's diagram draws as soon as its source is whole (#10178). */
export function warmDiagramRenderer(): void {
  opening ??= openFrame();
  opening.catch(() => {
    opening = null; // the next diagram tries again
  });
}

export async function renderDiagram(id: string, code: string, config: object): Promise<string> {
  opening ??= openFrame();
  const frame = await opening.catch((error: unknown) => {
    opening = null; // the next diagram tries again
    throw error;
  });
  // the window's size and the skin, as when a diagram was laid out in the page itself
  frame.style.width = `${window.innerWidth}px`;
  frame.style.height = `${window.innerHeight}px`;
  const root = frame.contentDocument!.documentElement;
  for (const { name, value } of document.documentElement.attributes) root.setAttribute(name, value);
  return frame.contentWindow!.drawDiagram!(id, code, JSON.stringify(config));
}
