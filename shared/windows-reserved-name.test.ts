import { expect, it } from "vitest";

import { isWindowsReservedName } from "./windows-reserved-name.ts";

it("reads a name up to its first dot, whatever the case, as Windows does", () => {
  for (const name of ["CON", "con", "NUL.txt", "nul.tar.gz", "Prn", "AUX.h", "COM1", "com9.log", "LPT1", "lpt9.txt", "NUL .txt"]) {
    expect(isWindowsReservedName(name), name).toBe(true);
  }
  for (const name of ["console.log", "null.txt", "auxiliary", "COM10", "LPT00", "console:", "LPT", "a.CON", "report.md", "", ".NUL"]) {
    expect(isWindowsReservedName(name), name).toBe(false);
  }
});

it("knows the console's own names and the ports numbered with a superscript digit", () => {
  for (const name of ["CONIN$", "conin$", "CONOUT$", "ConOut$.txt", "COM\u00b9", "com\u00b2.log", "COM\u00b3", "LPT\u00b9", "lpt\u00b2", "LPT\u00b3.txt"]) {
    expect(isWindowsReservedName(name), name).toBe(true);
  }
  for (const name of ["CONIN", "CONOUT", "CON$", "CONIN$x", "COM\u2074", "LPT\u2070", "COM\u00b9\u00b2", "$CONIN"]) {
    expect(isWindowsReservedName(name), name).toBe(false);
  }
});

it.each(["COM0", "LPT0", "NUL:", "CON:", "com0.log", "lpt0.txt", "nul:stream"])("recognizes %s as a device", (name) => {
  expect(isWindowsReservedName(name)).toBe(true);
});
