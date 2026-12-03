import { fluffy } from "open-bot-avatar/materials/fluffy";
import { glass } from "open-bot-avatar/materials/glass";

import type { MascotAvatarDef, MascotShape } from "../../shared/mascot-look";
import { enginePose, lookDefinition } from "../../src/components/shape-avatar";
import { materialStill } from "../../src/components/shape-material-still";

// The detached WebKit page has no display clock. A posted task provides
// the next frame for the still painter without keeping a timer alive.
Object.defineProperty(document, "hidden", { get: () => false });
const channel = new MessageChannel();
const frames = new Map<number, FrameRequestCallback>();
let frameID = 0;
channel.port1.onmessage = ({ data }: MessageEvent<number>) => {
  const callback = frames.get(data);
  frames.delete(data);
  callback?.(performance.now());
};
globalThis.requestAnimationFrame = (callback) => {
  const id = ++frameID;
  frames.set(id, callback);
  channel.port2.postMessage(id);
  return id;
};
globalThis.cancelAnimationFrame = (id) => { frames.delete(id); };

interface Request {
  shape: MascotShape;
  avatarDef?: MascotAvatarDef;
  material: "fluffy" | "glass";
  color: string;
  ink: string;
  depth?: number;
  mood?: "neutral" | "happy";
  px: number;
}

async function heavyDivisionMaterial(request: Request) {
  const finish = request.material === "fluffy" ? fluffy : glass;
  let painted = false;
  const still = await materialStill({
    // Native owns the image cache. A failed paint must get a fresh attempt.
    definition: { ...lookDefinition(request.shape, request.avatarDef) },
    material: {
      ...finish,
      render(...args) {
        const image = finish.render(...args);
        painted ||= image !== null;
        return image;
      },
    },
    color: request.color,
    ink: request.ink,
    depth: request.depth,
    pose: enginePose("idle", "idle", request.mood),
    px: request.px,
  });
  return painted ? still : null;
}

Object.assign(globalThis, { heavyDivisionMaterial });
