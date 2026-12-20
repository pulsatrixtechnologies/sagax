// The choices an installed app's entry icon takes (#6603): the plate comes
// from the app id (the same after a rename), the letter from the name.
import { describe, expect, it } from "vitest";
import { APP_LETTER_ICON_PLATES, appLetterIconArtwork, appLetterIconLetter, appLetterIconPlate } from "./app-letter-icon";

describe("an installed app's letter icon choices", () => {
  it("picks the plate from the app id, the same after any rename", () => {
    const plate = appLetterIconPlate("Rk3_x-9QpZ");
    expect(APP_LETTER_ICON_PLATES).toContainEqual(plate);
    expect(appLetterIconPlate("Rk3_x-9QpZ")).toBe(plate);
  });

  it("takes the first code point of the name, upper case, and ? for none", () => {
    expect(appLetterIconLetter("Sales report")).toBe("S");
    expect(appLetterIconLetter("  öresund ")).toBe("Ö");
    expect(appLetterIconLetter("🦉 night")).toBe("🦉");
    expect(appLetterIconLetter("   ")).toBe("?");
    expect(appLetterIconLetter("")).toBe("?");
  });

  it("draws nothing where there is no canvas (a Node run keeps the application icon)", () => {
    expect(appLetterIconArtwork("S", { platform: "macos", canvas: 1024, inset: 100, body: 824, radius: 185.4, shadow: null, sizes: [1024] })).toBeNull();
  });
});