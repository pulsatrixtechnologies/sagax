import { quoteIdent } from "./identifiers.ts";
import type { BotDatabase, RunOptions } from "./types.ts";

export async function materialiseTableCard(database: BotDatabase, from: string, name: string, limit: number, options: RunOptions) {
  const probe = await database.materialise(`SELECT * FROM ${from} LIMIT ${limit + 1}`, name, options);
  if (probe.rowCount <= limit) return { result: probe, truncated: false };

  // Keep the evaluated prefix, even for volatile queries. Rename all source
  // columns so a user column called rowid cannot hide DuckDB's physical rowid.
  const aliases = probe.columns.map((_, index) => `field_${index}`);
  const fields = probe.columns.map((column, index) => `${aliases[index]} AS ${quoteIdent(column.name)}`);
  const result = await database.materialise(
    `SELECT ${fields.join(", ")} FROM ${probe.table} AS kept(${aliases.join(", ")}) ORDER BY kept.rowid LIMIT ${limit}`,
    name, options,
  );
  return { result, truncated: true };
}
