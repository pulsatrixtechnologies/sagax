// The inventory writer of LICENSES/Apache-2.0-SCOPE.md (#7955): how a blame
// output is counted, and how the list is printed and replaced.
import { describe, expect, it } from "vitest";
import { countBlame, INVENTORY_END, INVENTORY_START, listedPaths, printedEntries, renderInventory, withInventory } from "./license-scope.mjs";

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);

describe("the license scope inventory", () => {
  it("counts the lines git blame leaves on a boundary commit", () => {
    const porcelain = [
      `${OLD} 1 1 2`,
      "author Someone",
      "boundary",
      "filename a.ts",
      "\tfirst line",
      `${OLD} 2 2`,
      "\tsecond line",
      `${NEW} 3 3 1`,
      "author Someone Else",
      "filename a.ts",
      "\tboundary",
      `${OLD} 9 4 1`,
      "\tfourth line",
      "",
    ].join("\n");
    // a line of the file that reads "boundary" is content (it starts with a tab), not the marker
    expect(countBlame(porcelain)).toEqual({ total: 4, original: 3 });
    expect(countBlame("")).toEqual({ total: 0, original: 0 });
  });

  it("counts a file whose path may not be printed under its closest directory", () => {
    const printable = (path) => !path.includes("secret");
    const entries = [
      { path: "app/secret/a.kt", original: 3, total: 4 },
      { path: "app/secret/deep/b.kt", original: 5, total: 5 },
      { path: "app/c.kt", original: 1, total: 9 },
      { path: "secret.txt", original: 2, total: 2 },
    ];
    expect(printedEntries(entries, printable)).toEqual([
      { path: "./", original: 2, total: 2, files: 1 },
      { path: "app/", original: 8, total: 9, files: 2 },
      { path: "app/c.kt", original: 1, total: 9, files: 0 },
    ]);
  });

  it("prints the list by directory, with totals, and reads its paths back", () => {
    const result = {
      date: "2026-12-14",
      text: [
        { path: "server/b.ts", original: 1200, total: 3400 },
        { path: "NOTICE", original: 2, total: 9 },
        { path: "server/hidden/a.ts", original: 10, total: 10 },
      ],
      binary: ["public/icon.png"],
    };
    const inventory = renderInventory(result, (path) => !path.includes("hidden"));
    expect(inventory.startsWith(INVENTORY_START)).toBe(true);
    expect(inventory.endsWith(INVENTORY_END)).toBe(true);
    expect(inventory).toContain("Scan of 2026-12-14. Text files that carry lines from the original project: 3 (1,212 lines, counted at that date).");
    expect(inventory).toContain("Binary files that are, byte for byte, files of the original project: 1.");
    expect(inventory).toContain("| `server/` | 2 | 1,210 | 3,410 |");
    expect(inventory).toContain("- `server/` (1 file below, 10 of 10 lines)");
    expect(inventory).toContain("- `server/b.ts` (1,200 of 3,400 lines)");
    expect(inventory.indexOf("## (root files)")).toBeLessThan(inventory.indexOf("## server/"));
    expect(listedPaths(inventory)).toEqual(["NOTICE", "server/", "server/b.ts", "public/icon.png"]);
  });

  it("replaces only the inventory section of the scope file", () => {
    const scope = `# Title\n\nWords.\n\n${INVENTORY_START}\nold\n${INVENTORY_END}\n`;
    expect(withInventory(scope, `${INVENTORY_START}\nnew\n${INVENTORY_END}`)).toBe(`# Title\n\nWords.\n\n${INVENTORY_START}\nnew\n${INVENTORY_END}\n`);
    expect(() => withInventory("# Title\n", "x")).toThrow(/no inventory section/);
  });
});
