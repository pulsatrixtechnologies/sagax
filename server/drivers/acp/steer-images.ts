// Image steering shared by sendTurn and the instance surface: whether a steer may carry images, reading them into the
// base64 blocks `session/prompt` expects, and the instance's steer that refuses images when steering cannot take them.
// Lives outside helpers.ts and types.ts so steer.ts can import readAcpImageBlocks without closing
// helpers.ts -> types.ts -> steer.ts, and out of createAcpInstance so its body stays under the size guard.
import type { SteerOutcome, TurnImageInput } from "../../contracts.ts";
import { readAtRest } from "../../encryption/content-at-rest.ts";

export async function readAcpImageBlocks(images: readonly TurnImageInput[]) {
  return Promise.all(images.map(async (image) => ({
    type: "image" as const,
    data: (await readAtRest(image.path)).toString("base64"),
    mimeType: image.mime,
  })));
}

/** True when the agent steers by a second `session/prompt` and takes images. */
export function steerSupportsImages(support: { images?: unknown; steer?: unknown }): boolean {
  return support.images === true && !!support.steer && "kind" in (support.steer as object)
    && (support.steer as { kind?: string }).kind === "prompt";
}

export type AcpSteerOptions = { images?: readonly TurnImageInput[] };

/** The instance's steer: images are refused when steering cannot take them, otherwise the session's steering gets
 * the text and the images. */
export function createAcpSteer(
  steerImages: boolean,
  steeringFor: (threadId: string) => { steer(text: string, images?: readonly TurnImageInput[]): Promise<SteerOutcome> } | undefined,
) {
  return async (threadId: string, text: string, options?: AcpSteerOptions): Promise<SteerOutcome> =>
    options?.images?.length && !steerImages ? "refused"
      : await steeringFor(threadId)?.steer(text, options?.images) ?? "refused";
}