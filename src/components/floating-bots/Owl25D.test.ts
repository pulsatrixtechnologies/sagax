import { describe, expect, it } from "vitest";
import { lidTransform, rigTransform } from "@/lib/owl/owl-art";
import { createFrameSmoother, mascotMotion } from "./behavior";
import { REST as REST_FRAME } from "./clips";
import { FLAT_MIN_WIDTH, flatTurn, owl25dTransforms } from "./Owl25D";

const at = (activity: Parameters<typeof mascotMotion>[0]["activity"], elapsed: number) =>
  owl25dTransforms(mascotMotion({ activity, since: 0, facing: 1 }, { now: elapsed, pose: "idle", reduced: false, gaze: null }));

describe("the desktop owl in 2.5D: owl-art's own rig, driven by the mascot", () => {
  it("rests exactly as the avatar's art: no turn, folded wings, open eyes", () => {
    const rest = owl25dTransforms(REST_FRAME);
    expect(rest.rig).toBe(rigTransform({ x: 0, y: 0, tilt: 0, sx: 1, sy: 1 }));
    expect(rest.farWingOpacity).toBe(0);
    expect(rest.lids).toBe(lidTransform(0));
    expect(rest.turn).toBe("translateY(0.00px) scale(1.0000, 1.0000)");
  });

  it("opens its wings while dragged", () => {
    expect(at("drag", 100).farWingOpacity).toBe(1);
  });

  it("never turns in depth: no spin, flip or roll, never thinner than a squashed owl", () => {
    for (const clip of ["spin", "backflip", "headSpin", "lookBack", "fly", "celebrate"] as const) {
      for (let ms = 0; ms < 2000; ms += 50) {
        const t = at(clip, ms);
        expect(t.turn).not.toMatch(/rotate[XYZ]?\(/);
        expect(t.rig).not.toMatch(/rotate\((-?1[6-9]|-?[2-9]\d|-?\d{3})/);
      }
    }
    for (let face = -1; face <= 1; face += 0.05) expect(Math.abs(flatTurn(face).sx)).toBeGreaterThanOrEqual(FLAT_MIN_WIDTH);
  });

  it("faces the other way only through a quick squash, mirrored, not edge-on", () => {
    expect(flatTurn(1)).toEqual({ sx: 1, sy: 1, lift: 0 });
    expect(flatTurn(-1).sx).toBe(-1);
    expect(flatTurn(0.05).sy).toBeLessThan(0.9);
  });

  // where the pupil and the head land on the screen: their own shift, through the turn's mirror
  const across = (frame: ReturnType<typeof mascotMotion>) => {
    const { turn, pupil, rig } = owl25dTransforms(frame);
    const mirror = Number(/scale\((-?[\d.]+)/.exec(turn)![1]);
    const shift = (transform: string) => Number(/translate\((-?[\d.]+)px/.exec(transform)![1]) * mirror;
    return { pupil: shift(pupil), head: shift(rig) };
  };

  it("looks at the pointer whichever way it faces (#11701)", () => {
    for (const facing of [1, -1] as const) {
      for (const x of [-1, -0.4, 0.4, 1]) {
        const looking = across(mascotMotion({ activity: "idle", since: 0, facing }, { now: 5000, pose: "idle", reduced: false, gaze: { x, y: 0.2 } }));
        expect(Math.sign(looking.pupil), `facing ${facing}, pointer ${x}`).toBe(Math.sign(x));
        expect(Math.sign(looking.head), `facing ${facing}, pointer ${x}`).toBe(Math.sign(x));
      }
    }
  });

  it("never looks away from the pointer while it turns round (#11701)", () => {
    const smooth = createFrameSmoother();
    const context = { pose: "idle" as const, reduced: false, gaze: { x: 1, y: 0 } };
    smooth(mascotMotion({ activity: "idle", since: 0, facing: 1 }, { ...context, now: 5000 }), 5000);
    for (let now = 5016; now < 6000; now += 16) {
      const state = { activity: "idle" as const, since: 5000, facing: -1 as const, prev: { activity: "idle" as const, since: 0, facing: 1 as const, variant: 0, moveMs: 0 } };
      expect(across(smooth(mascotMotion(state, { ...context, now }), now)).pupil, `${now}`).toBeGreaterThanOrEqual(0);
    }
  });

  it("shuts its eyes asleep", () => {
    expect(at("sleep", 400).lids).toBe(lidTransform(1));
  });
});

describe("the desktop owl wears its skin's own effect layers", () => {
  it("draws the same live effect layers as the in-app avatar, for every skin", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: Owl25D } = await import("./Owl25D");
    const { skinFinish } = await import("@/lib/owl/owl-skins");
    for (const skin of ["lightning", "gold", "neon", "inferno", "frost", "carbon"]) {
      const html = renderToStaticMarkup(createElement(Owl25D, { color: "blue", skin, size: 120, frame: () => REST_FRAME, fps: () => 30, onHitTest: () => undefined }));
      expect(html).toContain(`data-owl-skin="${skin}"`);
      expect(html).toContain('data-owl-fx="live"');
      expect(html).toMatch(/owl-fx/);
      // and the skin has a material finish of its own
      expect(skinFinish(skin)).not.toEqual(skinFinish("none"));
    }
    const plain = renderToStaticMarkup(createElement(Owl25D, { color: "blue", skin: "none", size: 120, frame: () => REST_FRAME, fps: () => 30, onHitTest: () => undefined }));
    expect(plain).not.toContain("data-owl-fx");
  });
});
