// What a floating mascot's window is told of its bot's work (floating-bot-window.mjs):
// the activity card, the requests that wait on the person, and the prompt field's texts.
// Short texts, counts and opaque ids, nothing else.
const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : undefined);
const flag = (value) => value === true;

/** A tray row's id: "a0".."a99" (an approval), "r0".."r99" (running work); the brain keeps what each stands for. */
export const TRAY_ID_RE = /^[ar][0-9]{1,2}$/;
export const TRAY_MAX = 8;

/** The activity tray: short texts and opaque ids, nothing else. */
export function sanitizeTray(value) {
  if (!value || typeof value !== "object") return null;
  const items = Array.isArray(value.items)
    ? value.items
        .filter((item) => item && typeof item === "object" && typeof item.id === "string" && TRAY_ID_RE.test(item.id) && (item.kind === "approval" || item.kind === "running"))
        .slice(0, TRAY_MAX)
        .map((item) => ({
          id: item.id,
          kind: item.kind,
          title: text(item.title, 80) ?? "",
          detail: text(item.detail, 140) ?? "",
          canStop: flag(item.canStop), ...(item.review === true ? { review: true } : {}),
          canOpen: flag(item.canOpen),
        }))
    : [];
  return { loading: flag(value.loading), items };
}

/** What waits on the person: how many, and the newest one in words (null: nothing waits). */
export function sanitizeWaiting(value) {
  if (!value || typeof value !== "object" || !Number.isSafeInteger(value.count) || value.count <= 0) return null;
  return {
    count: Math.min(value.count, 999),
    latest: text(value.latest, 80) ?? "",
    at: typeof value.at === "number" && Number.isFinite(value.at) && value.at > 0 ? value.at : 0,
    ...(value.hidden === true ? { hidden: true } : {}),
  };
}

/** The texts of the prompt field that comes out under the pointer (null: the person hid it). */
export function sanitizeField(value) {
  if (!value || typeof value !== "object" || typeof value.placeholder !== "string") return null;
  return { label: text(value.label, 160) ?? "", placeholder: value.placeholder.slice(0, 160), send: text(value.send, 40) ?? "" };
}
