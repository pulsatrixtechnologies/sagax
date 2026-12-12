// A bot's photo model (WireBot.imageModelSelection; upstream #8668): the
// model its owner chose to read the pictures a message carries, while the
// bot's own model keeps writing everything else. The turn's side is
// pickPhotoModel (server/models/model-auto.ts). This file checks what a
// person saves (PATCH /api/bots/:id `imageModelSelection`, null clears it).
import type { ModelSelection } from "../../shared/model-selection.ts";

export type PhotoModel = Pick<ModelSelection, "instanceId" | "model">;

export interface PhotoModelDeps {
  /** The same check as the bot's own model: the organization's providers and
   * switches, the person's own accounts (checkedModelSelection). */
  checked(raw: unknown): { ok: true; selection: ModelSelection } | { ok: false; status: number; error: string };
  /** What the engine announces, or undefined when this server has no such engine. */
  engine(instanceId: string): { images: boolean } | undefined;
  /** The model the bot writes with after this change. */
  main?: ModelSelection;
}

export type PhotoModelCheck = { ok: true; value: PhotoModel | undefined } | { ok: false; status: number; error: string };

/** What to keep for a saved photo model: the engine and the model only
 * (its effort and mode are the turn's). Null, or the very model the bot
 * already writes with, keeps none. Refused: a shape that is no model, a
 * model the person may not pick, an engine this server does not have, and an
 * engine that takes no pictures (a bot told it has a picture it cannot read
 * burns the turn). */
export function checkedPhotoModel(raw: unknown, deps: PhotoModelDeps): PhotoModelCheck {
  if (raw === null) return { ok: true, value: undefined };
  const checked = deps.checked(raw);
  if (!checked.ok) return { ok: false, status: checked.status, error: checked.error.replaceAll("modelSelection", "imageModelSelection") };
  const { instanceId, model } = checked.selection;
  const engine = deps.engine(instanceId);
  if (!engine) return { ok: false, status: 400, error: `photo model engine "${instanceId}" is not available` };
  if (!engine.images) return { ok: false, status: 400, error: "This engine takes no pictures. Choose a model that reads images." };
  const { main } = deps;
  if (main && main.auto !== true && main.instanceId === instanceId && main.model === model) return { ok: true, value: undefined };
  return { ok: true, value: { instanceId, model } };
}
