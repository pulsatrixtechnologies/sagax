// #6173, one family: a column's narrowest width is the longest word of its cells
// (title and rows), kept within [COLUMN_MIN_CHARS, COLUMN_MAX_CHARS] characters and
// turned into px. Every property here is read from src/lib/table-fit.ts as written:
// word split /\s+/, a missing cell counts as "", only the first 100 rows are read,
// and fitsColumns is false without wrapping or while rows are drawn as they scroll.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { CELL_PADDING_PX, CHAR_PX, COLUMN_MAX_CHARS, COLUMN_MIN_CHARS, columnMinimums, fitsColumns } from "./table-fit.ts";

const SAMPLE_ROWS = 100;

// The words a generated cell is made of. Each choice is one that the source's rules
// treat alike, so a generator mistake cannot look like a defect:
// - "plain": letters only, never a separator and never empty;
// - "padded": letters with leading, trailing or repeated spaces or tabs, which the
//   source's /\s+/ split folds, so a long text of such short words stays at the floor;
// - "spaced": short words joined by a mix of spaces, tabs and line breaks, the same
//   rule from the other side: no word is longer than its parts;
// - "long" / "verylong": code point counts that differ from their character counts
//   (a surrogate pair is two characters, one word), so the source's [...word].length
//   counts code points: an emoji word of 12 code points is 14 characters and must
//   still read as the ceiling;
// - "separator": a run of spaces and line breaks only, no word at all.
const PLAIN_LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const LONG_WORD = "long-identifier-abc";
const VERY_LONG_WORD = "Extraordinarily-long-identifier-here";
const PLAIN_WORD = fc.stringMatching(new RegExp(`^[${PLAIN_LETTERS}]{1,16}$`));
const LONG_PLAIN_WORD = fc.constant(LONG_WORD);
const VERY_LONG_PLAIN_WORD = fc.constant(VERY_LONG_WORD);
const SEPARATOR = fc.constantFrom(" ", "  ", "\t", "\n", "\r\n", " \t\n", "\n\n");
const PAD = fc.oneof(fc.constant(""), SEPARATOR);
const SPACED_TEXT: fc.Arbitrary<string> = fc
  .array(PLAIN_WORD, { minLength: 1, maxLength: 6 })
  .chain<string>((words) => fc.array(SEPARATOR, { minLength: words.length - 1, maxLength: words.length - 1 })
    .map((seps) => words.flatMap((word, i) => (i === 0 ? [word] : [seps[i - 1], word])).join("")));
const PADDED_WORD = fc.tuple(PAD, PLAIN_WORD, PAD).map(([before, word, after]) => before + word + after);
const WORD_CELL: fc.Arbitrary<string> = fc.constantFrom("plain", "padded", "spaced", "long", "verylong", "separator")
  .chain<string>((kind) => {
    switch (kind) {
      case "plain": return PLAIN_WORD;
      case "padded": return PADDED_WORD;
      case "spaced": return SPACED_TEXT;
      case "long": return LONG_PLAIN_WORD;
      case "verylong": return VERY_LONG_PLAIN_WORD;
      case "separator": return SEPARATOR;
      default: return PLAIN_WORD;
    }
  });
// A cell the generator leaves out is the empty string, which is what a missing cell
// counts as. fc.option's own nil goes through a frequency arbitrary that maps the
// generated value back through the wrapped arbitrary, and that mapping turns
// `undefined` into `null` in this build; the source would throw on null.split().
const CELL = fc.option(WORD_CELL, { freq: 1 }).map((cell) => cell ?? "");
// A short row: each of the header's columns is either present (a cell) or missing
// (the empty string), so the property can tell the two apart.
const SHORT_ROW = (length: number) => fc.array(fc.option(CELL, { freq: 1 }).map((cell) => cell ?? ""), { minLength: length, maxLength: length });
const ROW = (length: number): fc.Arbitrary<string[]> => fc.array(CELL, { minLength: length, maxLength: length });
const ROWS = (minLength: number, maxLength: number): fc.Arbitrary<string[][]> =>
  fc.integer({ min: minLength, max: maxLength }).chain<string[][]>((n) => fc.array(ROW(n), { minLength: 0, maxLength: 6 }));

// The source's own reading, written out here rather than called: a cell's words are
// its /\s+/ parts, empty parts carry nothing, a missing cell is "", and a word's
// length is its code point count.
const wordsOf = (text: string) => text.split(/\s+/).filter((word) => word.length > 0);
const longestIn = (text: string) => wordsOf(text).reduce((longest, word) => Math.max(longest, [...word].length), 0);
const expectedWidth = (texts: readonly string[]) => {
  const longest = texts.reduce((longest, text) => Math.max(longest, longestIn(text)), 0);
  return Math.round(Math.min(COLUMN_MAX_CHARS, Math.max(COLUMN_MIN_CHARS, longest)) * CHAR_PX);
};

// The room a table needs: each column's narrowest width plus one cell's padding.
const roomNeeded = (minimums: readonly number[]) => {
  let needed = 0;
  for (const width of minimums) needed += width + CELL_PADDING_PX;
  return needed;
};

describe("a column's narrowest width (#6173)", () => {
  it("gives every column of the header exactly one width", () => {
    fc.assert(fc.property(fc.array(CELL, { minLength: 0, maxLength: 8 }), ROWS(0, 8), (header, rows) => {
      const widths = columnMinimums(header, rows);
      expect(widths).toHaveLength(header.length);
      for (const width of widths) expect(width).toBeTypeOf("number");
    }));
  });

  it("keeps every width between the floor and the ceiling", () => {
    fc.assert(fc.property(fc.array(CELL, { minLength: 0, maxLength: 8 }), ROWS(0, 8), (header, rows) => {
      for (const width of columnMinimums(header, rows)) {
        expect(width).toBeGreaterThanOrEqual(COLUMN_MIN_CHARS * CHAR_PX);
        expect(width).toBeLessThanOrEqual(COLUMN_MAX_CHARS * CHAR_PX);
      }
    }));
  });

  it("never lets a new row lower a width", () => {
    fc.assert(fc.property(
      fc.array(CELL, { minLength: 1, maxLength: 8 }),
      fc.array(ROW(0), { minLength: 0, maxLength: 4 }),
      ROW(0),
      (header, before, added) => {
        const width = (rows: readonly (readonly string[])[]) => columnMinimums(header, rows);
        const withRow = width([...before, added]);
        for (const [index, value] of width(before).entries()) expect(withRow[index]).toBeGreaterThanOrEqual(value);
      },
    ));
  });

  it("reads only the first 100 rows: a row past the hundredth changes nothing", () => {
    fc.assert(fc.property(
      fc.array(CELL, { minLength: 1, maxLength: 6 }),
      ROW(SAMPLE_ROWS),
      ROW(0),
      // The annotation is needed: fast-check's tuple inference reads the last two
      // arguments of this property as flat lists of cells, so the rows would not
      // type without it.
      (header: string[], firstHundred: string[], later: string[]) => {
        const width = (rows: readonly (readonly string[])[]) => columnMinimums(header, rows);
        const rowsOf = (list: string[]) => list.map((row) => row as unknown as readonly string[]);
        expect(width([...rowsOf(firstHundred), ...rowsOf(later)])).toEqual(width(rowsOf(firstHundred)));
      },
    ));
  });

  it("reads each column from its own cells only", () => {
    fc.assert(fc.property(
      fc.array(CELL, { minLength: 2, maxLength: 6 }),
      ROW(0),
      ROW(0),
      fc.array(CELL, { minLength: 2, maxLength: 6 }),
      (header, short, long, other) => {
        // `long` is padded to the header's width with `other`'s cells, so only a
        // column that reads past its own index could see them.
        const padded = long.map((cell, index) => cell || other[index % other.length]);
        const width = columnMinimums(header, [short, padded]);
        for (const [index, value] of columnMinimums(header, [short]).entries()) expect(width[index]).toBe(value);
      },
    ));
  });

  it("matches the longest word of the cells, read the same way", () => {
    fc.assert(fc.property(fc.array(CELL, { minLength: 0, maxLength: 8 }), ROWS(0, 8), (header, rows) => {
      const texts = (index: number) => [header[index], ...rows.map((row) => row[index] ?? "")];
      expect(columnMinimums(header, rows)).toEqual(header.map((_, index) => expectedWidth(texts(index))));
    }));
  });

  it("holds a column of short words at the floor and a column with one long word at the ceiling", () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 6 }),
      // A middle length, or one past the ceiling: a word of more than
      // COLUMN_MAX_CHARS code points must still read as the ceiling, not past it.
      fc.oneof(fc.integer({ min: 5, max: COLUMN_MAX_CHARS - 1 }), fc.integer({ min: COLUMN_MAX_CHARS + 1, max: 20 })),
      (columns, middle) => {
        const header = Array.from({ length: columns }, (_, index) => `col${index}`);
        const short = header.map((_, index) => `ab c d${index}`);
        const floor = columnMinimums(header, [short]);
        for (const width of floor) expect(width).toBe(COLUMN_MIN_CHARS * CHAR_PX);
        const long = header.map((_, index) => `a b${index} ${"x".repeat(middle)}`);
        const ceiling = columnMinimums(header, [long]);
        for (const width of ceiling) expect(width).toBe(Math.round(Math.min(COLUMN_MAX_CHARS, middle) * CHAR_PX));
        const ceilingWord = "abcdefghijkl";
        const capped = header.map((_, index) => `a b${index} ${ceilingWord}`);
        for (const width of columnMinimums(header, [capped])) expect(width).toBe(COLUMN_MAX_CHARS * CHAR_PX);
      },
    ));
  });

  it("splits words on spaces and line breaks: a long text of short words stays at the floor", () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 6 }),
      // Long texts of short words: many short words, joined by spaces, tabs and
      // line breaks. Each text is longer than the floor while no word can be, so
      // the column must stay at it.
      fc.array(fc.array(fc.stringMatching(new RegExp(`^[${PLAIN_LETTERS}]{1,3}$`)), { minLength: 6, maxLength: 12 }), { minLength: 1, maxLength: 4 })
        .chain<{ wordsPerCell: string[][]; seps: string[] }>((wordsPerCell) => fc.array(SEPARATOR, { minLength: 1, maxLength: 6 }).map((seps) => ({ wordsPerCell, seps }))),
      (columns, { wordsPerCell, seps }) => {
        const header = Array.from({ length: columns }, (_, index) => `col${index}`);
        const row = wordsPerCell.map((words) => words
          .flatMap((word, i) => (i === 0 ? [word] : [seps[(i - 1) % seps.length], word]))
          .join(""));
        for (const text of row) expect([...text].length).toBeGreaterThan(COLUMN_MIN_CHARS);
        for (const word of row.flatMap((text) => text.split(/\s+/))) expect([...word].length).toBeLessThanOrEqual(COLUMN_MIN_CHARS);
        for (const width of columnMinimums(header, [row])) expect(width).toBe(COLUMN_MIN_CHARS * CHAR_PX);
      },
    ));
  });

  it("counts a missing cell of a short row as empty", () => {
    fc.assert(fc.property(
      fc.array(CELL, { minLength: 1, maxLength: 6 }),
      SHORT_ROW(0),
      (header, filled) => {
        // The same row, short: the cells past its end are simply absent, and the
        // source reads them as "". Both readings must give the same widths, and a
        // column whose only cell is missing must sit at the floor.
        const short = header.map((_, index) => filled[index]);
        expect(columnMinimums(header, [short])).toEqual(columnMinimums(header, [filled]));
        for (const [index, value] of columnMinimums(header, [filled]).entries()) {
          if (filled[index] !== "") expect(value).toBeGreaterThan(COLUMN_MIN_CHARS * CHAR_PX - 1);
        }
        const onlyMissing = header.map(() => "");
        for (const width of columnMinimums(header, [onlyMissing])) expect(width).toBe(COLUMN_MIN_CHARS * CHAR_PX);
      },
    ));
  });
});

describe("whether a table's columns fit the room it has (#6173)", () => {
  it("is false whenever the table does not wrap, whatever else says", () => {
    fc.assert(fc.property(
      fc.boolean(),
      fc.option(fc.array(fc.nat({ max: 10_000 }), { minLength: 0, maxLength: 8 }), { nil: undefined as number[] | undefined }),
      fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined as number | undefined }),
      (virtual, minimums, available) => {
        // The room is left unknown (available null or left out) here: it cannot
        // change the answer while the table does not wrap.
        expect(fitsColumns({ wrap: false, virtual, ...(minimums === undefined ? {} : { minimums }), available: null })).toBe(false);
        expect(fitsColumns({ wrap: false, virtual, ...(minimums === undefined ? {} : { minimums }) })).toBe(false);
        if (available !== undefined) expect(fitsColumns({ wrap: false, virtual, minimums, available })).toBe(false);
      },
    ));
  });

  it("is false whenever the rows are drawn as they scroll, whatever else says", () => {
    fc.assert(fc.property(
      fc.boolean(),
      fc.option(fc.array(fc.nat({ max: 10_000 }), { minLength: 0, maxLength: 8 }), { nil: undefined as number[] | undefined }),
      fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined as number | undefined }),
      (wrap, minimums, available) => {
        // Same: the room is left unknown, and a known one cannot help while the
        // rows are drawn as they scroll.
        expect(fitsColumns({ wrap, virtual: true, ...(minimums === undefined ? {} : { minimums }), available: null })).toBe(false);
        expect(fitsColumns({ wrap, virtual: true, ...(minimums === undefined ? {} : { minimums }) })).toBe(false);
        if (available !== undefined) expect(fitsColumns({ wrap, virtual: true, minimums, available })).toBe(false);
      },
    ));
  });

  it("is true while the room is unknown, which is the default", () => {
    fc.assert(fc.property(
      fc.boolean(),
      fc.option(fc.array(fc.nat({ max: 10_000 }), { minLength: 0, maxLength: 8 }), { nil: undefined as number[] | undefined }),
      fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined as number | undefined }),
      (wrap, minimums, available) => {
        // Whatever the room says, an unknown room (available null or left out)
        // leaves a wrapping table fitting: the widths are not measured against it
        // yet. A scrolling table is the exception: it never fits, room or not.
        const fields = { wrap, virtual: false, ...(minimums === undefined ? {} : { minimums }) };
        if (!wrap) {
          expect(fitsColumns({ ...fields, available: null })).toBe(false);
          expect(fitsColumns(fields)).toBe(false);
        } else {
          expect(fitsColumns({ ...fields, available: null })).toBe(true);
          expect(fitsColumns(fields)).toBe(true);
        }
        if (available !== undefined) expect(fitsColumns({ ...fields, available })).toBe(wrap && available >= roomNeeded(minimums ?? []));
      },
    ));
  });

  it("is true exactly when every column's width plus its padding fits the room", () => {
    fc.assert(fc.property(
      fc.array(fc.nat({ max: 10_000 }), { minLength: 0, maxLength: 8 }),
      fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined as number | undefined }),
      (minimums, available) => {
        const needed = roomNeeded(minimums);
        const fields = { wrap: true, virtual: false, minimums };
        if (available === undefined) {
          // No room stated: the table fits, whatever the widths ask for.
          expect(fitsColumns(fields)).toBe(true);
          return;
        }
        expect(fitsColumns({ ...fields, available })).toBe(available >= needed);
        // The edge is exact in both directions: the room the widths ask for fits,
        // and one pixel less does not. With no column there is nothing to fit, so
        // even a room of zero fits it.
        expect(fitsColumns({ ...fields, available: needed })).toBe(true);
        expect(fitsColumns({ ...fields, available: Math.max(0, needed - 1) })).toBe(minimums.length === 0);
      },
    ));
  });
});