// Marketing model + the name the person gave the phone (#5611, #5619).
// Title is the model when present; the custom name stays as subtitle when
// it differs. A single-string session label keeps both when they differ.

export type DeviceIdentity = {
  title: string;
  /** Custom name when it differs from the marketing model; else null. */
  subtitle: string | null;
};

export function deviceIdentity(model?: string | null, name?: string | null): DeviceIdentity {
  const m = (model ?? "").trim().slice(0, 80);
  const n = (name ?? "").trim().slice(0, 80);
  if (m && n && m.toLowerCase() !== n.toLowerCase()) return { title: m, subtitle: n };
  if (m) return { title: m, subtitle: null };
  return { title: n, subtitle: null };
}

/** Session / single-line label: model · custom name when both differ. */
export function deviceSessionLabel(model?: string | null, name?: string | null): string {
  const { title, subtitle } = deviceIdentity(model, name);
  if (title && subtitle) return `${title} · ${subtitle}`.slice(0, 80);
  return title.slice(0, 80);
}
