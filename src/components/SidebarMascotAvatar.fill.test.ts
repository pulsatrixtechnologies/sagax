// The reference design's sidebar portrait fills its box (36px in a row, 60px on a
// pinned tile). A shape mascot's body only uses about 63% of its frame, the rest
// is room for its moves, so it is drawn 1.6 times larger to fill the box, about
// the point that puts the body's centre in the box's centre; the box, its layout
// and the Primary Bot star do not change.
//
// The one size rule (M-20261129-041, shared/mascot-ink.ts) keeps that fill for a
// shape and lays every other type so its silhouette is the shape's silhouette in
// the same box, on the same point. A person's own picture has no canvas around
// it, so its crop is sized to the same silhouette.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { avatarFitScale, BotAvatar, mascotFitBox, SHAPE_FILL_SCALE } from "./Avatar";
import { mascotInkAt, mascotInkSpan, mascotSilhouetteCentre, SHAPE_FILLED_INK, SHAPE_INK, shapeInkFor } from "../../shared/mascot-ink";

const bot = { name: "Iris", color: "orange" as const };
const wear = (character: string) => ({ ...bot, mascotLook: { character } }) as never;
/** A bot wearing its own picture, which is what the rule sizes as `picture`. */
const wearsPicture = { ...bot, mascotLook: { character: "shape" }, avatarUrl: "/api/attachments/p.png", avatarCrop: "circle" } as never;
/** The bot the rule reads for a type: the character, or the picture. */
const subject = (character: string) => (character === "picture" ? wearsPicture : wear(character)) as never;

describe("sidebar avatar fit", () => {
  it("keeps the shape's fill and lays every other type to match it", () => {
    expect(avatarFitScale(wear("shape"), 60, true)).toBe(SHAPE_FILL_SCALE);
    expect(avatarFitScale(wear("shape"), 60, false)).toBe(1);
    // a picture has no canvas around it: its crop is its silhouette, so the rule
    // sizes the crop itself. In a box that fills (the tile) it is the box's
    // length it has always shown; anywhere else it is drawn down to the body of
    // the shape next to it
    expect(avatarFitScale(wearsPicture, 60, true)).toBeCloseTo(SHAPE_FILL_SCALE * SHAPE_FILLED_INK.w, 3);
    expect(avatarFitScale(wearsPicture, 60, false)).toBeCloseTo(SHAPE_INK.w, 3);
    // every character is moved by the rule, and each by its own amount: the art
    // of one is not the art of another, and one number per type is the point
    const scales = ["owl", "crab", "trombi", "bunbu", "shiba", "grump", "ogre", "frog"].map((character) => avatarFitScale(wear(character), 60, true));
    for (const scale of scales) {
      expect(scale).toBeGreaterThan(0.4);
      expect(scale).toBeLessThan(SHAPE_FILL_SCALE);
    }
    expect(new Set(scales.map((scale) => Math.round(scale * 100))).size).toBeGreaterThanOrEqual(4);
  });

  it("gives every type the shape's silhouette and its centre, filled and plain", () => {
    for (const size of [16, 24, 42, 60, 96, 160]) {
      for (const fillBox of [false, true]) {
        const reference = mascotInkSpan(shapeInkFor(fillBox ? SHAPE_FILL_SCALE : 1)) * (fillBox ? SHAPE_FILL_SCALE : 1) * size;
        const centre = mascotSilhouetteCentre(size, fillBox ? SHAPE_FILL_SCALE : 1);
        for (const character of ["owl", "crab", "trombi", "bunbu", "shiba", "grump", "ogre", "frog", "picture"] as const) {
          const fit = mascotFitBox(subject(character), size, fillBox);
          const ink = mascotInkAt(character, fit.size);
          // the widest the silhouette ever is, laid out at the size it shows
          const drawn = fit.size * mascotInkSpan(ink);
          expect(Math.abs(drawn - reference), `${character} at ${size}${fillBox ? " filled" : ""}: ${drawn} over ${reference}`).toBeLessThanOrEqual(0.5);
          // and its centre lands where the shape's body centre lands
          expect(Math.abs(fit.left + fit.size * ink.cx - centre.x), `${character} at ${size} across`).toBeLessThanOrEqual(0.5);
          expect(Math.abs(fit.top + fit.size * ink.cy - centre.y), `${character} at ${size} down`).toBeLessThanOrEqual(0.5);
        }
      }
    }
  });

  it("keeps the box and the Primary Bot star at the portrait size", () => {
    const html = renderToStaticMarkup(createElement(BotAvatar, { bot: wear("shape"), size: 36, primary: true, fillBox: true }));
    expect(html).toContain("width:36px;height:36px");
    expect(html).toContain("data-mascot-fit");
    expect(html).toContain('data-testid="primary-bot-badge"');
    const plain = renderToStaticMarkup(createElement(BotAvatar, { bot: wear("shape"), size: 36 }));
    expect(plain).not.toContain("data-mascot-fit");
  });

  it("moves a character into the box the rule asks, at its own laid-out size", () => {
    const html = renderToStaticMarkup(createElement(BotAvatar, { bot: wear("owl"), size: 60, fillBox: true, animated: false }));
    const fit = mascotFitBox(wear("owl"), 60, true);
    // the drawing is laid out that large and placed there by its own box: the
    // fit span holds no transform of its own (the art's parts still move inside it)
    expect(html).toContain(`<span data-mascot-fit="" data-mascot-fit-scale="${fit.scale}" class="absolute inline-flex" style="left:${fit.left}px;top:${fit.top}px;width:${fit.size}px;height:${fit.size}px">`);
    expect(html).toContain(`width:${fit.size}px;height:${fit.size}px`);
    expect(html).toContain(`left:${fit.left}px;top:${fit.top}px`);
    // the box around it stays the portrait's size
    expect(html).toContain("width:60px;height:60px");
  });

  // #5404: the fill was a CSS transform, scale(1.6). A body in a material is a
  // canvas the engine paints at its laid-out size times the device pixel
  // ratio, so the transform stretched a 104-pixel bitmap over 166 pixels of a
  // Retina screen. The mascot is laid out at the size it is shown at instead.
  it("lays the mascot out at the size it is shown at, with no transform to enlarge it", () => {
    for (const size of [28, 36, 60, 64]) {
      const html = renderToStaticMarkup(createElement(BotAvatar, { bot: { ...bot, mascotLook: { character: "shape", material: "fluffy" } } as never, size, fillBox: true }));
      expect(html, String(size)).not.toContain("transform");
      expect(html, String(size)).not.toContain("scale(");
      const drawn = size * SHAPE_FILL_SCALE;
      // the mascot itself is that large: what the engine measures to size its canvas
      expect(html, String(size)).toMatch(new RegExp(`class="shape-mascot[^"]*" style="width:${drawn}px;height:${drawn}px"`));
      // the box around it keeps the portrait's size
      expect(html, String(size)).toContain(`style="width:${size}px;height:${size}px"`);
    }
  });

  it("grows about the same point as before: the bodies' centre stays in the box's centre", () => {
    // the transform grew the mascot about 50% 38% of its box
    const tile = mascotFitBox(wear("shape"), 60, true);
    expect(tile.size).toBeCloseTo(96, 9);
    expect(tile.left).toBeCloseTo(60 * 0.5 * (1 - 1.6), 9);
    expect(tile.top).toBeCloseTo(60 * 0.38 * (1 - 1.6), 9);
    const box = mascotFitBox(wear("shape"), 36, true);
    // the point at 50% 38% of the portrait is the point at 50% 38% of the mascot
    expect(box.left + 0.5 * box.size).toBeCloseTo(18, 6);
    expect(box.top + 0.38 * box.size).toBeCloseTo(0.38 * 36, 6);
    expect(mascotFitBox(wear("shape"), 36, false)).toEqual({ size: 36, left: 0, top: 0, scale: 1 });
  });
});
