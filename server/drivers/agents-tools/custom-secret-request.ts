// request_credential for a secret Sagax does not keep (moved out of core.ts
// to keep that file under its size pin): the delivery of a secret the person
// already saved under the label, else the secure card (D-20261216-006).
import { savedSecretText } from "../../host/custom-secrets.ts";
import type { ToolCallContext, ToolCallResult } from "../agents-call-types.ts";
import type { Json } from "../agents-client.ts";

/** A secret Sagax does not keep: the person agrees to one use, and the bot gets a secretRef or a file path back. */
export async function requestCustomSecret(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  // D-20261216-006: a secret the person already saved under that label comes
  // back with its delivery and no card; anything else (unknown, refused, no
  // route) falls through to the card below.
  try {
    const prior = await context.client.apiResponse("/api/internal/credentials/secret", {
      method: "POST",
      body: JSON.stringify({ name: args.label, delivery: args.delivery }),
    });
    const saved = prior.ok && typeof prior.body.secretRef === "string"
      ? { ref: prior.body.secretRef }
      : prior.ok && typeof prior.body.file === "string"
        ? { file: prior.body.file }
        : null;
    if (saved) return { text: savedSecretText(String(args.label), saved) };
  } catch { /* the card is the answer */ }
  const r = await context.client.apiResponse("/api/internal/request-credential", {
    method: "POST",
    body: JSON.stringify({
      fromBotId: context.botId,
      fromThreadId: context.threadId,
      label: args.label,
      reason: args.reason,
      placeholder: args.placeholder,
      delivery: args.delivery,
    }),
  });
  const label = typeof r.body.label === "string" ? r.body.label : "the secret";
  if (!r.ok) return { text: String(r.body.error ?? `request_credential failed (HTTP ${r.status}).`), isError: true };
  if (typeof r.body.text === "string") return { text: `${r.body.text} Continue the task.` };
  const asked = r.body.savedAs === "ref"
    ? ` ${label} was saved earlier for Sagax's tools only, not as a file for your commands, so this card asks for it again.`
    : r.body.savedAs === "file"
      ? ` ${label} was saved earlier as a file for your commands, not as a secretRef, so this card asks for it again.`
      : "";
  return {
    text: `A secure card for ${label} is ready in Sagax, on the computer and on a freshly QR-paired phone.${asked} End this turn now and say in one line that you are waiting for it; Sagax resumes you when the person saves or declines, and tells you how to use it. Never ask for it in chat.`,
  };
}