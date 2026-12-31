// RFC 5545 section 3.3.10. Normalize lists once, before stepping dates.
export const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const ranges = new Map<string, [number, number]>([
  ["BYSECOND", [0, 60]], ["BYMINUTE", [0, 59]], ["BYHOUR", [0, 23]],
  ["BYMONTHDAY", [-31, 31]], ["BYYEARDAY", [-366, 366]], ["BYWEEKNO", [-53, 53]],
  ["BYMONTH", [1, 12]], ["BYSETPOS", [-366, 366]],
]);

function listValue(key: string, value: string): string | undefined {
  const range = ranges.get(key);
  if (!range && key !== "BYDAY") return value;
  const unique = new Set<string>();
  for (const item of value.split(",")) {
    if (range) {
      const [min, max] = range;
      const number = Number(item);
      const digits = min < 0 ? item.replace(/^[+-]/, "") : item;
      if (!/^\d+$/.test(digits) || digits.length > String(max).length || number < min || number > max || (min < 0 && !number)) return;
      unique.add(String(number));
    } else {
      const day = item.slice(-2), ordinal = item.slice(0, -2);
      if (!DAYS.includes(day)) return;
      if (ordinal && (!/^[+-]?\d{1,2}$/.test(ordinal) || !Number(ordinal) || Math.abs(Number(ordinal)) > 53)) return;
      unique.add(ordinal ? Number(ordinal) + day : day);
    }
  }
  return [...unique].join(",");
}

export function recurrenceRule(text: string): Map<string, string> | undefined {
  if (text.length > 16_384) return;
  const rule = new Map<string, string>();
  for (const part of text.toUpperCase().split(";")) {
    const [key, raw, extra] = part.split("=");
    if (!key || !raw || extra !== undefined || rule.has(key)) return;
    const value = listValue(key, raw);
    if (!value) return;
    rule.set(key, value);
  }
  return rule;
}

// Count candidate dates, including skipped dates. Share the total across a
// single read, never between calendars or users.
export class RecurrenceBudget {
  private remaining = 100_000;

  forEvent() {
    let left = 5_000;
    return () => left-- > 0 && this.remaining-- > 0;
  }
}
