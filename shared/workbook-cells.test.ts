import { expect, it } from "vitest";
import { workbookToTables } from "../src/lib/xlsx-data";
import { calculateWorkbook } from "./workbook-cells";

it("recalculates a budget when the quantity changes and after reopening", () => {
  const budget = [{ sheet: "Budget", data: [[3, 4, { formula: "=A1*B1" }]] }];
  const total = (source: typeof budget) => workbookToTables(calculateWorkbook(source))[0]!.headers[2];
  expect(total(budget)).toBe("12");
  budget[0]!.data[0]![0] = 5;
  expect(total(budget)).toBe("20");
  expect(total(JSON.parse(JSON.stringify(budget)))).toBe("20");
});

it("keeps typed inputs and formulas outside the truncated preview", () => {
  const row = [true, "007", null, { formula: "=GS1+1" }, ...Array<null>(196).fill(null), 8];
  const date = new Date("2026-01-01T00:00:00Z");
  const source = [{ sheet: "Budget", data: [row, [date]] }];
  const calculated = calculateWorkbook(source);
  expect(workbookToTables(calculated)[0].truncated).toBe(true);
  expect(calculated[0].data[0].slice(0, 4)).toEqual([true, "007", null, 9]);
  expect(source[0].data[0][3]).toEqual({ formula: "=GS1+1" });
  expect(calculated[0].data[1][0]).toEqual(date);
  expect(calculated[0].data[0][200]).toBe(8);
});

it("resolves forward and transitive references within one workbook", () => {
  const budget = (price: number) => [
    { sheet: "Budget", data: [[{ formula: "=(B1 + 2) * 3" }, { formula: "=Rates!a2/2" }]] },
    { sheet: "Rates", data: [["Price"], [price]] },
  ];
  const first = budget(4);
  const other = budget(6);
  expect(calculateWorkbook(first)[0].data[0]).toEqual([12, 2]);
  first[1].data[1][0] = 8;
  expect(calculateWorkbook(first)[0].data[0]).toEqual([18, 4]);
  expect(calculateWorkbook(other)[0].data[0]).toEqual([15, 3]);
});

it("isolates cycles and invalid expressions and recovers after an edit", () => {
  const row = ["=B1", "=A1", "=B1+1", "=Z9", "=1/0", "=Math.random()", "=2+3*4"]
    .map(formula => ({ formula }));
  const source = [{ sheet: "Budget", data: [row] }];
  expect(calculateWorkbook(source)[0].data[0]).toEqual([
    "#CYCLE!", "#CYCLE!", "#CYCLE!", "#REF!", "#DIV/0!", "#ERROR!", 14,
  ]);
  row[0] = { formula: "=-2" };
  expect(calculateWorkbook(source)[0].data[0].slice(0, 3)).toEqual([-2, -2, -1]);
});
