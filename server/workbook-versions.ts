import { existsSync } from "node:fs";
import { calculateWorkbook, type WorkbookCell, type WorkbookSheet } from "../shared/workbook-cells.ts";
import { writeFileAtomic } from "./atomic.ts";
import { noteAtRestWrite, readAtRestTextSync, type ContentScope } from "./encryption/content-at-rest.ts";

type Author = { kind: "human" | "bot"; id: string };
type Address = { sheet: string; row: number; column: number };
type Change = Address & { value: WorkbookCell };
type History = {
  source: { sheet: string; data: WorkbookCell[][] }[];
  author: Author;
  edits: { author: Author; changes: readonly Change[] }[];
};

function checkVersion(history: History, version: number) {
  if (!Number.isInteger(version) || version < 1 || version > history.edits.length + 1) {
    throw new RangeError("Unknown workbook version");
  }
}

function cellRow(history: History, { sheet, row, column }: Address) {
  const data = history.source.find(item => item.sheet === sheet)?.data;
  if (!Number.isInteger(row) || !Number.isInteger(column) || data?.[row]?.[column] === undefined) {
    throw new RangeError("Unknown workbook cell");
  }
  return data[row];
}

// The server supplies a scoped file per workbook. Synchronous read/modify/write
// keeps editors on the same server serialized, including across store instances.
export function workbookVersions(file: string, scope: ContentScope) {
  function load(): History {
    return JSON.parse(readAtRestTextSync(file), (_, value) =>
      value && typeof value === "object" && "$date" in value ? new Date(value.$date) : value);
  }

  function save(history: History) {
    // JSON calls Date.toJSON before the replacer. Inspect the original cell
    // so an ISO-looking text input stays text.
    const json = JSON.stringify(history, function (key, value) {
      return this[key] instanceof Date ? { $date: value } : value;
    });
    writeFileAtomic(file, json, { mode: 0o600 });
    noteAtRestWrite(file, scope);
  }

  return {
    create(sheets: readonly WorkbookSheet[], author: Author) {
      if (existsSync(file)) throw new Error("Workbook already exists");
      const source = sheets.map(({ sheet, data }) => ({ sheet, data: data.map(row => [...row]) }));
      save({ source, author, edits: [] });
    },

    read(requested?: number) {
      const history = load();
      const version = requested ?? history.edits.length + 1;
      checkVersion(history, version);
      for (const edit of history.edits.slice(0, version - 1)) {
        for (const change of edit.changes) cellRow(history, change)[change.column] = change.value;
      }
      const author = history.edits[version - 2]?.author ?? history.author;
      return { version, author, source: history.source, values: calculateWorkbook(history.source) };
    },

    edit(base: number, author: Author, changes: readonly Change[]) {
      const history = load();
      checkVersion(history, base);
      const address = ({ sheet, row, column }: Address) => JSON.stringify([sheet, row, column]);
      const touched = new Set(history.edits.slice(base - 1).flatMap(edit => edit.changes.map(address)));
      const conflicts = changes.filter(cell => touched.has(address(cell)))
        .map(({ sheet, row, column }) => ({ sheet, row, column }));
      const version = history.edits.length + 1;
      if (conflicts.length) return { ok: false, version, conflicts } as const;
      if (!changes.length) return { ok: true, version } as const;
      for (const change of changes) cellRow(history, change);
      history.edits.push({ author, changes });
      save(history);
      return { ok: true, version: version + 1 } as const;
    },
  };
}
