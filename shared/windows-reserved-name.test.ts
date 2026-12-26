import { expect, it } from "vitest";

import { isWindowsReservedName } from "./windows-reserved-name.ts";

it("reads a name up to its first dot, whatever the case, as Windows does", () => {
  for (const name of ["CON", "con", "NUL.txt", "nul.tar.gz", "Prn", "AUX.h", "COM1", "com9.log", "LPT1", "lpt9.txt", "NUL .txt"]) {
    expect(isWindowsReservedName(name), name).toBe(true);
  }
  for (const name of ["console.log", "null.txt", "auxiliary", "COM10", "COM0", "LPT", "a.CON", "report.md", "", ".NUL"]) {
    expect(isWindowsReservedName(name), name).toBe(false);
  }
});
