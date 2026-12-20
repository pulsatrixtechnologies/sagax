import { utf8Bytes } from "../../shared/send-body-limit.ts";

const byteLimit = 8 * 1024 * 1024;
const entries = new Map<string, { svg: string; bytes: number }>();
let total = 0;

export const mermaidCache = {
  get(key: string) {
    return entries.get(key)?.svg;
  },
  set(key: string, svg: string) {
    const bytes = utf8Bytes(svg);
    if (bytes > byteLimit) return;
    total -= entries.get(key)?.bytes ?? 0;
    entries.delete(key);
    for (const [oldest, entry] of entries) {
      if (entries.size < 50 && total + bytes <= byteLimit) break;
      entries.delete(oldest);
      total -= entry.bytes;
    }
    entries.set(key, { svg, bytes });
    total += bytes;
  },
};
