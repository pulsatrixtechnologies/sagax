import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { locales } from "./source-hashes.json";
import en from "./en.json";

it.each(Object.keys(locales))("keeps the timeout beside translated MCP server fields in %s", code => {
  const catalog = JSON.parse(readFileSync(new URL(`./${code}.json`, import.meta.url), "utf8"));
  if (!catalog["mcp.field.name"]) return;
  for (const key of ["mcp.field.callTimeout", "mcp.field.defaultWait"] as const) {
    expect(catalog[key]).toBeTruthy();
    expect(catalog[key]).not.toBe(en[key]);
  }
});
