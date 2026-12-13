// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright 2026 Pulsatrix Technologies inc. See business/LICENSE and business/ADDITIONAL-PERMISSION.md.

/** The line waits for the greeting to end with DetectMessageEnd. An older
 * or incomplete preview is not evidence that voicemail is unavailable. */
export function voicemailUnavailable(value: unknown): boolean {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return false; }
  }
  const preview = value as {
    voicemail_available?: boolean;
    request?: { path?: string; form?: { MachineDetection?: string; From?: string; To?: string; Url?: string } };
    structuredContent?: unknown;
    content?: { text?: string }[];
  } | null;
  if (preview?.voicemail_available !== undefined) return preview.voicemail_available === false;
  const request = preview?.request;
  const form = request?.form;
  if (form?.MachineDetection) return form.MachineDetection === "Disable";
  // A complete outgoing Calls request without detection cannot distinguish
  // a greeting from a human answer. Partial previews remain unknown.
  if (typeof request?.path === "string" && request.path.endsWith("/Calls.json")
    && form?.From && form.To && form.Url && !("MachineDetection" in form)) return true;
  if (preview?.structuredContent) return voicemailUnavailable(preview.structuredContent);
  return Array.isArray(preview?.content) && preview.content.some(item => item?.text && voicemailUnavailable(item.text));
}
