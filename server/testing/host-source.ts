import { readdirSync, readFileSync } from "node:fs";

const host = new URL("../host/", import.meta.url);

export function hostSource(file: string): string {
  return readFileSync(new URL(file, host), "utf8");
}

// Negative checks and exact counts must also cover every extracted factory.
export function serverSource(): string {
  return [hostSource("../index.ts"), ...readdirSync(host)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .sort().map(hostSource)].join("\n");
}
