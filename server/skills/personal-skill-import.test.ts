import { describe, expect, it } from "vitest";
import { importPersonalSkillTexts, PERSONAL_IMPORT_MAX } from "./personal-skill-import.ts";

function skill(name: string): string {
  return `---\nname: ${name}\ndescription: Notes for ${name}.\n---\n\n# ${name}\n`;
}

describe("import several skills at once into the personal library", () => {
  it("writes each valid file and refuses a bad sibling without dropping the others", () => {
    const written: string[] = [];
    const outcome = importPersonalSkillTexts(
      [skill("field-note"), "not a skill", skill("shore-log")],
      [],
      (text, name) => {
        written.push(`${name}:${text.includes("name: " + name)}`);
        return { name };
      },
    );
    expect(written).toEqual(["field-note:true", "shore-log:true"]);
    expect(outcome.installed.map((item) => item.name)).toEqual(["field-note", "shore-log"]);
    expect(outcome.refused.map((item) => item.index)).toEqual([1]);
    expect(outcome.refused[0]?.error).toMatch(/frontmatter/i);
  });

  it("writes nothing when every file is refused", () => {
    const outcome = importPersonalSkillTexts(["", "still not"], ["field-note"], () => {
      throw new Error("wrote");
    });
    expect(outcome.installed).toEqual([]);
    expect(outcome.refused).toHaveLength(2);
  });

  it("refuses a duplicate in the batch, a name already in the library, and a batch that is too large", () => {
    const written: string[] = [];
    const dup = importPersonalSkillTexts(
      [skill("field-note"), skill("field-note"), skill("kept-note")],
      ["shore-log"],
      (_text, name) => {
        written.push(name);
        return { name };
      },
    );
    expect(written).toEqual(["field-note", "kept-note"]);
    expect(dup.refused.map((item) => item.index)).toEqual([1]);
    const exists = importPersonalSkillTexts([skill("shore-log")], ["shore-log"], () => {
      throw new Error("wrote");
    });
    expect(exists.installed).toEqual([]);
    expect(exists.refused[0]?.error).toMatch(/shore-log/);
    const tooMany = importPersonalSkillTexts(
      Array.from({ length: PERSONAL_IMPORT_MAX + 1 }, (_, index) => skill(`note-${index}`)),
      [],
      () => { throw new Error("wrote"); },
    );
    expect(tooMany.installed).toEqual([]);
    expect(tooMany.refused).toHaveLength(PERSONAL_IMPORT_MAX + 1);
  });
});
