// The project a folder can carry (M-20261216-012). The summary travels on
// the folder record so every device refreshes with the bot event; the
// instructions and the files stay in the bot's folder under projects/<id>/.
// A folder without this sub-object is the plain label it always was.

/** A lightweight organizational label within one bot. */
export interface BotProject {
  id: string;
  name: string;
  emoji?: string;
  /** Present only on a folder the person turned into a project. */
  project?: BotProjectContent;
}

/** The project summary on a folder record. */
export interface BotProjectContent {
  description?: string;
  place?: BotProjectPlace;
  /** Summary of projects/<id>/INSTRUCTIONS.md; the text stays in the file. */
  instructions?: { bytes: number; updatedAt: number };
  /** How many files sit in projects/<id>/files/. */
  files?: number;
  updatedAt: number;
}

/** Where the project lives; no place or "auto": Auto, the bot chooses (a
 * project made with Auto keeps `{ where: "auto" }`, so it stays a project).
 * `device` is a computer key, never shown: the person's label for it is. */
export interface BotProjectPlace {
  where: "auto" | "cloud" | "this_computer" | "local_vm";
  device?: string;
  folder?: string;
}