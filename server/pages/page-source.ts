// Paged reads of a published page's source (#3488). Pure.
import { createHash } from "node:crypto";

import { utf8Slice } from "../../shared/utf8-slice.ts";

/** The size in bytes and the SHA-256 (hex) of a stored source, the one
 * place both are computed (a proposal's answer, the version listing, a
 * read of the source). */
export interface PageSourceDigest { bytes: number; sha256: string }

export function pageSourceDigest(content: string): PageSourceDigest {
  const buffer = Buffer.from(content, "utf8");
  return { bytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") };
}

/** Default and ceiling of one paged read of a source, in bytes. */
export const PAGE_SOURCE_READ_BYTES = { default: 32_000, max: 64_000 } as const;

/** One slice of a source by UTF-8 byte offset (never cuts a character).
 * Following nextOffset gives slices that concatenate to the source exactly. */
export function pageSourceSlice(content: string, offset: number, limit: number): { text: string; offset: number; nextOffset: number | null } {
  const buffer = Buffer.from(content, "utf8");
  const slice = utf8Slice(buffer, offset, limit);
  return { text: buffer.subarray(slice.start, slice.end).toString("utf8"), offset: slice.start, nextOffset: slice.end < buffer.length ? slice.end : null };
}

/** The offset and limit of a paged source read (query text or numbers),
 * "whole" when neither is given, null when either is invalid. */
export function pageSourceRange(offset: unknown, limit: unknown): { offset?: number; limit?: number } | "whole" | null {
  const given = (value: unknown) => value !== undefined && value !== null && value !== "";
  if (!given(offset) && !given(limit)) return "whole";
  const number = (value: unknown) => typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  const at = given(offset) ? number(offset) : 0;
  const size = given(limit) ? number(limit) : PAGE_SOURCE_READ_BYTES.default;
  if (!Number.isSafeInteger(at) || at < 0 || !Number.isSafeInteger(size) || size < 1 || size > PAGE_SOURCE_READ_BYTES.max) return null;
  return { offset: at, limit: size };
}
