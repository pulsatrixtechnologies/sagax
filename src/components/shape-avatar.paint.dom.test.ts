// @vitest-environment happy-dom
// A live shape used to replace its body markup on every frame. The slice key
// does not change while it breathes, so the nodes stay and only the transform
// is written. Replacing them restyles the page (#7154).
import { avatarFrame, type FrameShape } from "open-bot-avatar";
import { describe, expect, it } from "vitest";
import { liveCssMatrix, livePictureOf, paintEyeLayer, paintShapes, sameLivePicture, shapeDefinition } from "./shape-avatar";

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

function paintsAt(size: number): number {
  const def = shapeDefinition("cup");
  let prev = livePictureOf(avatarFrame(def, { motion: "idle", time: 0, reducedMotion: false }));
  let paints = 1;
  for (let i = 1; i <= 90; i++) {
    const next = livePictureOf(avatarFrame(def, { motion: "idle", time: i / 30, reducedMotion: false }));
    if (!sameLivePicture(prev, next, size, false)) {
      paints += 1;
      prev = next;
    }
  }
  return paints;
}

describe("sameLivePicture", () => {
  it("holds the slices through an idle sway at sidebar size", () => {
    // three seconds at 30 fps used to rebuild every frame. On a sidebar icon the
    // whole sway is under the hold, so the slices stay on the first frame.
    expect(paintsAt(32)).toBe(1);
  });

  it("repaints a large mascot when the sway passes half a pixel", () => {
    const paints = paintsAt(96);
    expect(paints).toBeGreaterThan(1);
    expect(paints).toBeLessThan(20);
  });
});

describe("paintShapes", () => {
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

  it("moves an eye on its own layer and leaves the slice svg alone", () => {
    const layer = document.createElement("span");
    document.body.appendChild(layer);
    paintEyeLayer(layer, [slice("body", "outline", 0), eye(4)], ink, 36);
    const span = layer.children[0] as HTMLElement;
    const svg = span.firstElementChild;
    const first = span.style.transform;
    expect(layer.childElementCount).toBe(1);
    expect(first).toContain("matrix(");
    // a blink scales the open eye; it does not rebuild the svg
    paintEyeLayer(layer, [slice("body", "outline", 9), { ...eye(1), matrix: [1, 0, 0, 1, 8, 5] }], ink, 36);
    expect(layer.children[0]).toBe(span);
    expect(svg).toBe(span.firstElementChild);
    expect(span.style.transform).not.toBe(first);
    expect(svg?.innerHTML).toContain('height="4"');
  });

  it("keeps a glance out of the pill and on the transform", () => {
    const layer = document.createElement("span");
    document.body.appendChild(layer);
    paintEyeLayer(layer, [eye(4)], ink, 36, [{ dx: 5, dy: 1 }]);
    const svg = layer.children[0]?.firstElementChild;
    // the rect stays where the eye sits at rest; the look is the CSS translation
    expect(svg?.innerHTML).toContain('x="-4"');
    expect(svg?.innerHTML).toContain('y="1"');
    expect((layer.children[0] as HTMLElement).style.transform).toContain("matrix(");
  });

  it("moves an eye on the eye node and leaves the slice node where it was", () => {
    // the live loop drops the eyes out of paintShapes (they sit on the HTML
    // layer), but paintShapes still keeps a node per shape when only the pose
    // changes: moving an eye writes only its own node's transform (#7154).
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

  it("scales a CSS translation with the laid-out size, not a fixed one", () => {
    // the eye and root moves are CSS translations in a box that is 84% of the
    // drawing's laid-out size (#7154). A holder that draws a mascot larger than
    // its box (drawSize > size) must move it by the pixels it really takes.
    const root: [number, number, number, number, number, number] = [1, 0, 0, 1, 10, 6];
    expect(liveCssMatrix(root, 32)).toBe("matrix(1,0,0,1,2.69,1.61)");
    expect(liveCssMatrix(root, 96)).toBe("matrix(1,0,0,1,8.06,4.84)");
    // the eye box scales by the size paintEyeLayer is given, the same 84% of it
    const layer = document.createElement("span");
    document.body.appendChild(layer);
    const eyeShape: FrameShape = { kind: "eye", key: "eye-0", matrix: [1, 0, 0, 1, 0, 0], mark: { shape: "pill", x: 0, y: 0, width: 3, height: 4, radius: 1.5 } };
    paintEyeLayer(layer, [eyeShape], ink, 32, [{ dx: 0, dy: 0 }]);
    const at32 = (layer.children[0] as HTMLElement).style.transform;
    paintEyeLayer(layer, [eyeShape], ink, 96, [{ dx: 0, dy: 0 }]);
    const at96 = (layer.children[0] as HTMLElement).style.transform;
    expect(at32).toBe("matrix(1,0,0,1,0,0)");
    expect(at96).toBe("matrix(1,0,0,1,0,0)");
    // shift the eye and the CSS translation scales with the drawn size: at 96 it
    // is three times the one at 32 (the two boxes are 84% of 32 and 84% of 96)
    paintEyeLayer(layer, [{ ...eyeShape, matrix: [1, 0, 0, 1, 10, 6] }], ink, 32, [{ dx: 0, dy: 0 }]);
    const shift32 = (layer.children[0] as HTMLElement).style.transform;
    paintEyeLayer(layer, [{ ...eyeShape, matrix: [1, 0, 0, 1, 10, 6] }], ink, 96, [{ dx: 0, dy: 0 }]);
    const shift96 = (layer.children[0] as HTMLElement).style.transform;
    const tx = (value: string) => Number(value.slice("matrix(1,0,0,1,".length).split(",")[0]);
    expect(Math.round((tx(shift96) / tx(shift32)) * 100) / 100).toBeCloseTo(3, 2);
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
