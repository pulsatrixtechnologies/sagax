// Reads a steered image into the base64 block `session/prompt` expects. Lives outside helpers.ts and types.ts so
// steer.ts can import it without closing helpers.ts -> types.ts -> steer.ts.
import type { TurnImageInput } from "../../contracts.ts";
import { readAtRest } from "../../encryption/content-at-rest.ts";

export async function readAcpImageBlocks(images: readonly TurnImageInput[]) {
  return Promise.all(images.map(async (image) => ({
    type: "image" as const,
    data: (await readAtRest(image.path)).toString("base64"),
    mimeType: image.mime,
  })));
}