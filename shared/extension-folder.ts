// The browser and upload route must agree on what constitutes one folder.
export const EXTENSION_MAX_SKILLS = 200;
export const EXTENSION_MAX_DEPTH = 16;
export const EXTENSION_MAX_PATH = 512;

export function safeExtensionLabel(value: unknown, max = 120): value is string {
  return typeof value === "string" && value.length <= max && !!value.trim() &&
    !/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(value);
}

export function safeExtensionSegment(value: string) {
  return safeExtensionLabel(value, EXTENSION_MAX_PATH) && value !== "." && value !== ".." &&
    !/[/\\]|^[a-z]:/i.test(value);
}

export function safeExtensionDocument(path: string) {
  const parts = path.split("/");
  return path.length <= EXTENSION_MAX_PATH && parts.length <= EXTENSION_MAX_DEPTH + 1 &&
    parts.every(safeExtensionSegment) && /^SKILL\.md$/i.test(parts.at(-1)!);
}
