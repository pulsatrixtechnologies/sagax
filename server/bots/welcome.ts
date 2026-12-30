import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

// Keep each entry on one transcript line. Only the server supplies paragraph breaks.
const line = z.string().transform(value => value.replace(/[\p{Cc}\s]+/gu, " ").trim())
  .pipe(z.string().min(1).max(600));
const words = z.object({
  intro: z.array(line).min(1).max(3).optional(),
  followup: line.optional(),
}).strict();
const schema = z.object({ en: words.optional(), fr: words.optional() }).strict();
export type Welcome = z.infer<typeof schema>;

export function loadWelcome(dataDir: string, file?: string): Welcome {
  try {
    return schema.parse(JSON.parse(readFileSync(file || join(dataDir, "welcome.json"), "utf8")));
  } catch (error) {
    if (file || (error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("[welcome] Cannot read or validate the welcome file. Using the standard greeting.");
    }
    return {};
  }
}
