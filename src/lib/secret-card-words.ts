// The key request card's fixed words in the person's language. The server
// stores them in English (server/routes/internal-integrations.ts), with the
// bot's own reason in the middle; only the sentences Sagax wrote are worded
// here, never what a bot wrote. Cards already stored read the same way.
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { CREDENTIAL_TARGETS, CUSTOM_SECRET_TARGET, isCredentialTargetId } from "../../shared/credential-request";

const CAN_USE = " can use it but never read it back.";
/** The placeholder the server gives a custom secret the bot named none for. */
const PASTE_SECRET = "Paste the secret";

export function secretCardWords(secret: { target: string; label: string; description: string; placeholder: string; reason?: string }, botName?: string) {
  const words = { label: secret.label, description: secret.description, placeholder: secret.placeholder };
  if (secret.target === CUSTOM_SECRET_TARGET) {
    // the stored description adds the server's delivery note, in English, to
    // the bot's reason; the card words its own note under the field
    if (secret.reason) words.description = secret.reason;
    if (secret.placeholder === PASTE_SECRET) words.placeholder = t("secretCard.pasteSecret");
  }
  if (!isCredentialTargetId(secret.target)) return words;
  const known: { label: string; description: string; placeholder: string } = CREDENTIAL_TARGETS[secret.target];
  const id = secret.target;
  if (secret.label === known.label) words.label = t(`secretCard.targetLabel.${id}` as LocaleKey);
  // "sk-…" shows the shape of a key: nothing to translate
  if (secret.placeholder === known.placeholder && known.placeholder.startsWith("Paste ")) words.placeholder = t(`secretCard.targetPlaceholder.${id}` as LocaleKey);
  if (secret.description.startsWith(known.description) && secret.description.endsWith(CAN_USE)) {
    // "<what Sagax uses it for> [<the bot's reason>] <bot> can use it but never read it back."
    const middle = secret.description.slice(known.description.length, -CAN_USE.length);
    // the bot's name may hold spaces; a bot renamed since is read as its last word
    const name = botName && middle.endsWith(` ${botName}`) ? botName : middle.slice(middle.lastIndexOf(" ") + 1);
    const reason = middle.slice(0, -name.length).trim();
    words.description = [t(`secretCard.targetDescription.${id}` as LocaleKey), reason, t("secretCard.canUse", { bot: name })].filter(Boolean).join(" ");
  }
  return words;
}
