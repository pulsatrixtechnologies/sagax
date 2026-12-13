// Generated cases for the picture rule (shared/picture-read.ts), shared by
// the tests that walk every place that decides whether a picture is read:
// the app (src), the server, and the answers the server publishes.
//
// The expected answers below are written out by hand as a table. They never
// call the code under test.
import type { PictureCatalog } from "./picture-read.ts";

/** What the engine's list says of one model. */
export type RowState = "announced-yes" | "announced-no" | "silent" | "unlisted";
/** What the catalogue says of that model. */
export type CatalogSays = "yes" | "no" | "unknown";

export const ROW_STATES: readonly RowState[] = ["announced-yes", "announced-no", "silent", "unlisted"];
export const CATALOG_SAYS: readonly CatalogSays[] = ["yes", "no", "unknown"];

/** The rule for one model's row. An announced flag wins. A silent row
 * follows the catalogue and stays when the catalogue says nothing. A model
 * the engine does not list has no row, so nothing says it cannot. */
export const ROW_ANSWER: Readonly<Record<RowState, Readonly<Record<CatalogSays, boolean>>>> = {
  "announced-yes": { yes: true, no: true, unknown: true },
  "announced-no": { yes: false, no: false, unknown: false },
  silent: { yes: true, no: false, unknown: true },
  unlisted: { yes: true, no: true, unknown: true },
};

export interface PictureCase {
  name: string;
  /** The bot's own model: its engine takes pictures or not, its row, the catalogue, Auto or pinned. */
  main: { takes: boolean; row: RowState; catalog: CatalogSays; auto: boolean };
  /** The bot's photo model, when it has one: its engine takes pictures or not, is up or not, its row, the catalogue. */
  photo: null | { takes: boolean; up: boolean; row: RowState; catalog: CatalogSays };
}

export const MAIN = { instanceId: "writer", model: "nimbus-large" } as const;
export const PHOTO = { instanceId: "lens", model: "lens-eye" } as const;
/** A row that reads pictures sits on every engine, beside the model under
 * test: a readable sibling must never unlock a model that cannot. */
export const SIBLING = "sibling-eye";

/** Every combination: 2 x 4 x 3 x 2 for the bot's own model, times no photo
 * model or one of 2 x 2 x 4 x 3. */
export function pictureCases(): PictureCase[] {
  const cases: PictureCase[] = [];
  const photos: PictureCase["photo"][] = [null];
  for (const takes of [true, false]) for (const up of [true, false]) for (const row of ROW_STATES) for (const catalog of CATALOG_SAYS) photos.push({ takes, up, row, catalog });
  for (const takes of [true, false]) for (const row of ROW_STATES) for (const catalog of CATALOG_SAYS) for (const auto of [false, true]) {
    for (const photo of photos) {
      const main = { takes, row, catalog, auto };
      const photoName = photo ? `photo ${photo.takes ? "engine takes" : "engine takes none"}, ${photo.up ? "up" : "down"}, ${photo.row}, catalogue ${photo.catalog}` : "no photo model";
      cases.push({ name: `own ${takes ? "engine takes" : "engine takes none"}, ${auto ? "Auto" : "pinned"}, ${row}, catalogue ${catalog}; ${photoName}`, main, photo });
    }
  }
  return cases;
}

/** The bot's own model reads a picture. On Auto the engine's answer is enough. */
export function expectedMain(c: PictureCase): boolean {
  return c.main.takes && (c.main.auto || ROW_ANSWER[c.main.row][c.main.catalog]);
}

/** The photo model reads a picture: its engine takes pictures, is up, lists it, and its row reads. */
export function expectedPhoto(c: PictureCase): boolean {
  return Boolean(c.photo) && c.photo!.takes && c.photo!.up && c.photo!.row !== "unlisted" && ROW_ANSWER[c.photo!.row][c.photo!.catalog];
}

/** A conversation with the bot reads a picture: its own model, or its photo model. */
export function expectedConversation(c: PictureCase): boolean {
  return expectedMain(c) || expectedPhoto(c);
}

const facts = (says: CatalogSays) => (says === "unknown" ? undefined : { vision: says === "yes" });

/** The catalogue of one case. */
export function caseCatalog(c: PictureCase): PictureCatalog {
  return (_driverKind, modelId) => {
    if (modelId === MAIN.model) return facts(c.main.catalog);
    if (modelId === PHOTO.model) return c.photo ? facts(c.photo.catalog) : undefined;
    return undefined;
  };
}

function rows(model: string, row: RowState) {
  const sibling = { id: SIBLING, label: SIBLING, images: true };
  if (row === "unlisted") return [sibling];
  return [{ id: model, label: model, ...(row === "silent" ? {} : { images: row === "announced-yes" }) }, sibling];
}

function engine(instanceId: string, takes: boolean, up: boolean, model: string, row: RowState) {
  return {
    instanceId,
    driverKind: "codex",
    displayName: instanceId,
    access: "api",
    cliDefault: instanceId,
    snapshot: { state: up ? "available" : "unavailable", authenticated: true },
    capabilities: { images: takes },
    models: { default: SIBLING, options: rows(model, row) },
  };
}

/** The engines of one case, as the server lists them before the catalogue's
 * answer is stamped on (withCatalogPictures does that for the app). */
export function caseEngines(c: PictureCase) {
  return [
    engine(MAIN.instanceId, c.main.takes, true, MAIN.model, c.main.row),
    ...(c.photo ? [engine(PHOTO.instanceId, c.photo.takes, c.photo.up, PHOTO.model, c.photo.row)] : []),
  ];
}

/** The bot of one case. */
export function caseBot(c: PictureCase) {
  return {
    modelSelection: { ...MAIN, ...(c.main.auto ? { auto: true as const } : {}) },
    ...(c.photo ? { imageModelSelection: { ...PHOTO } } : {}),
  };
}
