// @vitest-environment happy-dom
// A live shape used to replace its body markup on every frame. The slice key
// does not change while it breathes, so the nodes stay and only the transform
// is written. Replacing them restyles the page (#7154).
import { avatarFrame, type FrameShape } from "open-bot-avatar";
import { describe, expect, it } from "vitest";
import { paintShapes, shapeDefinition, shapesMarkup } from "./shape-avatar";

const ink = "#112233";
const prefix = "p-";

function slice(key: string, path: string, e: number): FrameShape {
  return { kind: "slice", key, path, matrix: [1, 0, 0, 1, e, 0] };
}

function eye(height: number): FrameShape {
  return { kind: "eye", key: "eye-0", matrix: [1, 0, 0, 1, 4, 5], mark: { shape: "pill", x: 1, y: 2, width: 3, height, radius: 1 } };
}

function ribbon(e: number, d: string): FrameShape {
  return {
    kind: "ribbon",
    key: "rib",
    d,
    box: { x: 0, y: 0, w: 1, h: 1 },
    matrix: [1, 0, 0, 1, e, 0],
    front: true,
    fill: "#abcdef",
    gradient: { x1: 0, y1: 0, x2: 10, y2: 0, stops: ["#111111", "#222222"] },
  };
}

function host(): SVGGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
  svg.appendChild(g);
  document.body.appendChild(svg);
  return g;
}

describe("paintShapes", () => {
  // #7463. A subpixel hold and separate CSS eyes both changed edge pixels.
  // Keep the DOM savings at both sizes, checking every frame against the
  // complete SVG, including a glance, its blink and the slice transforms.
  it.each([32, 96])("reuses idle nodes without freezing the view at %i px", (size) => {
    const g = host();
    g.ownerSVGElement?.setAttribute("width", String(size));
    const reference = host();
    const def = shapeDefinition("cup");
    let previous: Element | null = null;
    let reused = 0;
    for (let i = 0; i <= 90; i++) {
      const { shapes } = avatarFrame(def, { motion: "idle", time: i / 30, reducedMotion: false });
      paintShapes(g, shapes, ink, prefix);
      reference.innerHTML = shapesMarkup(shapes, ink, prefix);
      expect(g.innerHTML).toBe(reference.innerHTML);
      if (previous === g.firstElementChild) reused++;
      previous = g.firstElementChild;
    }
    expect(reused).toBeGreaterThan(70);
  });

  // React can restore the still between identical live frames, even at the same child count.
  it("reclaims the live slices when a redraw replaces the cached nodes", () => {
    const g = host();
    const shapes = [slice("body", "outline", 0)];
    paintShapes(g, shapes, ink, prefix);
    g.innerHTML = "<g><rect/></g>";
    paintShapes(g, shapes, ink, prefix);
    expect(g.firstElementChild?.getAttribute("href")).toBe("#p-outline");
    g.innerHTML += "<g><rect/></g>";
    paintShapes(g, shapes, ink, prefix);
    expect(g.childElementCount).toBe(1);
  });

  it("keeps the slice and eye nodes when only the pose changes", () => {
    const g = host();
    const first = [slice("body", "outline", 0), eye(4)];
    paintShapes(g, first, ink, prefix);
    const sliceNode = g.children[0];
    const eyeNode = g.children[1];
    paintShapes(g, [slice("body", "outline", 2), eye(4)], ink, prefix);
    expect(g.children[0]).toBe(sliceNode);
    expect(g.children[1]).toBe(eyeNode);
    expect(sliceNode?.getAttribute("transform")).toBe("matrix(1 0 0 1 2 0)");
    paintShapes(g, [slice("body", "outline", 2), eye(1)], ink, prefix);
    expect(g.children[1]).toBe(eyeNode);
    expect(eyeNode?.innerHTML).toContain('height="1"');
  });

  it("moves an eye on the eye node and leaves the slice node where it was", () => {
    const g = host();
    paintShapes(g, [slice("body", "outline", 0), eye(4)], ink, prefix);
    const sliceNode = g.children[0];
    const eyeNode = g.children[1];
    const looked = { ...eye(1), matrix: [1, 0, 0, 1, 8, 5] as FrameShape["matrix"] };
    paintShapes(g, [slice("body", "outline", 0), looked], ink, prefix);
    expect(g.children[0]).toBe(sliceNode);
    expect(g.children[1]).toBe(eyeNode);
    expect(sliceNode?.getAttribute("transform")).toBe("matrix(1 0 0 1 0 0)");
    expect(eyeNode?.getAttribute("transform")).toBe("matrix(1 0 0 1 8 5)");
    expect(eyeNode?.innerHTML).toContain('height="1"');
  });

  // #7154. Replacing the path on each glance restyles the page even when
  // the wrapper survives. Keep the path and match the full SVG each time.
  it.each(["path", "arc"] as const)("updates a %s eye in place as its outline changes", (shape) => {
    const g = host();
    const reference = host();
    const frame = (width: number): FrameShape[] => {
      const d = `M0 0 L${width} 2`;
      const mark = shape === "arc" ? { shape, d, strokeWidth: width } : { shape, d };
      return [{ kind: "eye", key: "eye-0", matrix: [1, 0, 0, 1, 4, 5], mark }];
    };
    paintShapes(g, frame(1), ink, prefix);
    const path = g.querySelector("path");
    expect(path).toBeTruthy();
    paintShapes(g, frame(2), ink, prefix);
    reference.innerHTML = shapesMarkup(frame(2), ink, prefix);
    expect(g.innerHTML).toBe(reference.innerHTML);
    expect(g.querySelector("path")).toBe(path);
  });

  it("builds new nodes when the set of slices changes", () => {
    const g = host();
    paintShapes(g, [slice("body", "outline", 0)], ink, prefix);
    const sliceNode = g.children[0];
    paintShapes(g, [slice("mark", "mark-a", 0)], ink, prefix);
    expect(g.children[0]).not.toBe(sliceNode);
    expect(g.innerHTML).toContain('href="#p-mark-a"');
  });

  it("keeps a ribbon's gradient and path when the ribbon moves", () => {
    const g = host();
    paintShapes(g, [ribbon(0, "M0 0 L1 1")], ink, prefix);
    const gradient = g.children[0];
    const path = g.children[1];
    paintShapes(g, [ribbon(3, "M0 0 L2 2")], ink, prefix);
    expect(g.children[0]).toBe(gradient);
    expect(g.children[1]).toBe(path);
    expect(path?.getAttribute("transform")).toBe("matrix(1 0 0 1 3 0)");
    expect(path?.getAttribute("d")).toBe("M0 0 L2 2");
  });
});
