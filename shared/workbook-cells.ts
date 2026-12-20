export type CellValue = number | string | boolean | Date | null;
export type WorkbookCell = CellValue | { formula: string };
export interface WorkbookSheet {
  sheet: string;
  data: readonly (readonly WorkbookCell[])[];
}

class CellError extends Error {}

/** Arithmetic only. A reference is resolved against the current workbook. */
function evaluate(formula: string, read: (sheet: string | undefined, row: number, column: number) => number) {
  let rest = formula.trim();
  function take(token: string) {
    if (!rest.startsWith(token)) return false;
    rest = rest.slice(token.length).trimStart();
    return true;
  }

  function factor(): number {
    if (take("-")) return -factor();
    if (take("+")) return factor();
    if (take("(")) {
      const value = expression();
      if (!take(")")) throw new CellError("#ERROR!");
      return value;
    }
    const reference = /^(?:(?:'((?:[^']|'')+)'|([\w.]+))!)?\$?([a-z]+)\$?([1-9]\d*)/i.exec(rest);
    if (reference) {
      const [token, quoted, name, letters, digits] = reference;
      take(token);
      let column = 0;
      for (const letter of letters.toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
      return read(quoted?.replaceAll("''", "'") ?? name, Number(digits) - 1, column - 1);
    }
    const literal = /^(?:\d+\.?\d*|\.\d+)/.exec(rest);
    if (!literal) throw new CellError("#ERROR!");
    take(literal[0]);
    return Number(literal[0]);
  }

  function product() {
    let value = factor();
    while (true) {
      if (take("*")) value *= factor();
      else if (take("/")) {
        const divisor = factor();
        if (divisor === 0) throw new CellError("#DIV/0!");
        value /= divisor;
      } else return value;
    }
  }

  function expression() {
    let value = product();
    while (true) {
      if (take("+")) value += product();
      else if (take("-")) value -= product();
      else return value;
    }
  }

  if (!take("=")) throw new CellError("#ERROR!");
  const result = expression();
  if (rest) throw new CellError("#ERROR!");
  if (!Number.isFinite(result)) throw new CellError("#NUM!");
  return result;
}

/** Keep the source for edits and reopening. Only the derived values go to the preview.
 * A fresh cache per calculation isolates workbooks and invalidates all stale results. */
export function calculateWorkbook(sheets: readonly WorkbookSheet[]) {
  const byName = new Map(sheets.map(sheet => [sheet.sheet, sheet]));
  const cycle = new CellError("#CYCLE!");
  const cache = new Map<string, number | CellError>();

  function resolve(sheet: WorkbookSheet, row: number, column: number): CellValue | CellError {
    const cell = sheet.data[row]?.[column];
    if (cell === undefined) return new CellError("#REF!");
    if (cell === null || typeof cell !== "object" || cell instanceof Date) return cell;

    const key = `${sheet.sheet}:${row}:${column}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    // A second visit before the result replaces this marker closes a cycle.
    cache.set(key, cycle);
    try {
      const result = evaluate(cell.formula, (name, r, c) => {
        const target = name === undefined ? sheet : byName.get(name);
        if (!target) throw new CellError("#REF!");
        const value = resolve(target, r, c);
        if (value instanceof CellError) throw value;
        if (typeof value !== "number") throw new CellError("#VALUE!");
        return value;
      });
      cache.set(key, result);
      return result;
    } catch (error) {
      if (!(error instanceof CellError)) throw error;
      cache.set(key, error);
      return error;
    }
  }

  return sheets.map(sheet => ({
    sheet: sheet.sheet,
    data: sheet.data.map((row, r) => row.map((_, c) => {
      const value = resolve(sheet, r, c);
      return value instanceof CellError ? value.message : value;
    })),
  }));
}
