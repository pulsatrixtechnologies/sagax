import { createHash } from "node:crypto";
import { utf8Slice } from "../../shared/utf8-slice.ts";
import type { PageKind } from "../../shared/published-pages.ts";

/** #3488: the size in bytes and the SHA-256 (hex) of a stored source, the
 * one place both are computed (a proposal's answer, the version listing,
 * a read of the source). Pure. */
export interface PageSourceDigest { bytes: number; sha256: string }

/** #3488: why a stored source differs from what the bot gave (its file or
 * its text): secret-shaped text masked, a design system applied. */
export type PageSourceChange = "secret_masked" | "design_system_applied";

export function pageSourceDigest(content: string): PageSourceDigest {
  const buffer = Buffer.from(content, "utf8");
  return { bytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") };
}

/** Default and ceiling of one paged read of a source, in bytes. */
export const PAGE_SOURCE_READ_BYTES = { default: 32_000, max: 64_000 } as const;

/** #3488: one slice of a source by UTF-8 byte offset (utf8Slice: never
 * cuts a character). Following nextOffset gives slices that concatenate to
 * the source exactly. Pure. */
export function pageSourceSlice(content: string, offset: number, limit: number): { text: string; offset: number; nextOffset: number | null } {
  const buffer = Buffer.from(content, "utf8");
  const slice = utf8Slice(buffer, offset, limit);
  return { text: buffer.subarray(slice.start, slice.end).toString("utf8"), offset: slice.start, nextOffset: slice.end < buffer.length ? slice.end : null };
}

/** #3488: the offset and limit of a paged source read (query text or
 * numbers), "whole" when neither is given, null when either is invalid. */
export function pageSourceRange(offset: unknown, limit: unknown): { offset?: number; limit?: number } | "whole" | null {
  const given = (value: unknown) => value !== undefined && value !== null && value !== "";
  if (!given(offset) && !given(limit)) return "whole";
  const number = (value: unknown) => typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  const at = given(offset) ? number(offset) : 0;
  const size = given(limit) ? number(limit) : PAGE_SOURCE_READ_BYTES.default;
  if (!Number.isSafeInteger(at) || at < 0 || !Number.isSafeInteger(size) || size < 1 || size > PAGE_SOURCE_READ_BYTES.max) return null;
  return { offset: at, limit: size };
}

/** What a read of one version's source answers (the person's editor route
 * and the bot's page_comments action source). */
export interface PageSourceRead {
  version: { n: number; kind: PageKind; title: string; bytes: number; sha256: string };
  content: string;
  offset: number;
  nextOffset: number | null;
}
