// A long reply arrives as many chunks. Appending each one to a single string and
// searching all of it for a line end costs time quadratic in the line's length,
// because V8 flattens the appended string for every search: a 32 MB tool result
// froze the server. The reader searches only the new chunk.
import { describe, expect, it } from "vitest";
import { LineReader } from "./line-reader.ts";

const CHUNK = 64 * 1024;

function chunks(text: string): string[] {
  const parts: string[] = [];
  for (let at = 0; at < text.length; at += CHUNK) parts.push(text.slice(at, at + CHUNK));
  return parts;
}

function read(reader: LineReader, chunk: string, seen: string[]): void {
  for (const line of reader.lines(chunk)) seen.push(line);
}

describe("the driver line reader", () => {
  it("reads a 32 MB line delivered in 64 KB chunks in under a second", () => {
    const reader = new LineReader();
    const seen: string[] = [];
    const started = process.hrtime.bigint();
    for (const chunk of chunks(`{"text":"${"x".repeat(32 * 1024 * 1024)}"}\n`)) read(reader, chunk, seen);
    const milliseconds = Number(process.hrtime.bigint() - started) / 1e6;
    expect(seen).toHaveLength(1);
    expect(seen[0]?.length).toBe(32 * 1024 * 1024 + 11);
    expect(milliseconds).toBeLessThan(1_000);
  }, 30_000);

  it("keeps a line that spans chunks, and the lines that follow it", () => {
    const reader = new LineReader();
    const seen: string[] = [];
    for (const chunk of chunks('{"a":1}\n{"b":')) read(reader, chunk, seen);
    expect(seen).toEqual(['{"a":1}']);
    read(reader, '2}\n{"c":3}\n', seen);
    expect(seen).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  it("keeps the lines after one whose handler threw", () => {
    const reader = new LineReader();
    const seen: string[] = [];
    expect(() => {
      for (const line of reader.lines('{"a":1}\n{"b":2}\n{"c":')) {
        seen.push(line);
        if (line === '{"b":2}') throw new Error("handler failed");
      }
    }).toThrow("handler failed");
    expect(seen).toEqual(['{"a":1}', '{"b":2}']);
    read(reader, '3}\n', seen);
    expect(seen).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  it("hands an unfinished line to a process that takes over", () => {
    const reader = new LineReader();
    read(reader, '{"kept":', []);
    const next = new LineReader();
    next.adopt(reader.partial());
    const seen: string[] = [];
    read(next, '1}\n', seen);
    expect(seen).toEqual(['{"kept":1}']);
  });
});