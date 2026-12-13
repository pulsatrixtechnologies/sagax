// Several SKILL.md files into the personal library at once. A file that
// cannot be imported is refused on its own. The others still land.
import { parseSkillMd } from "../../shared/skill-md.ts";

export const PERSONAL_IMPORT_MAX = 10;

export interface PersonalImportInstalled {
  index: number;
  name: string;
}

export interface PersonalImportRefused {
  index: number;
  error: string;
}

/** Plans the import, then writes only the files that parsed. `install` is
 * never called for a refused file. When every file is refused, nothing is written. */
export function importPersonalSkillTexts(
  texts: readonly unknown[],
  existingNames: readonly string[],
  install: (text: string, name: string) => { name: string } | { error: string },
): { installed: PersonalImportInstalled[]; refused: PersonalImportRefused[] } {
  const refused: PersonalImportRefused[] = [];
  if (texts.length > PERSONAL_IMPORT_MAX) {
    return {
      installed: [],
      refused: texts.map((_, index) => ({ index, error: `at most ${PERSONAL_IMPORT_MAX} skills at once` })),
    };
  }
  const seen = new Set(existingNames.map((name) => name.toLowerCase()));
  const accepted: Array<{ index: number; name: string; text: string }> = [];
  texts.forEach((text, index) => {
    if (typeof text !== "string" || !text.trim()) {
      refused.push({ index, error: "empty skill file" });
      return;
    }
    const parsed = parseSkillMd(text);
    if ("error" in parsed) {
      refused.push({ index, error: parsed.error });
      return;
    }
    if (seen.has(parsed.name.toLowerCase())) {
      refused.push({ index, error: `a skill named "${parsed.name}" is already in this import or the library` });
      return;
    }
    seen.add(parsed.name.toLowerCase());
    accepted.push({ index, name: parsed.name, text });
  });
  const installed: PersonalImportInstalled[] = [];
  for (const item of accepted) {
    const result = install(item.text, item.name);
    if ("error" in result) refused.push({ index: item.index, error: result.error });
    else installed.push({ index: item.index, name: result.name });
  }
  refused.sort((a, b) => a.index - b.index);
  return { installed, refused };
}
