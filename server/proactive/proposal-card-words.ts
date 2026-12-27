// The words of a proposal card (server/proactive/proactive-wake.ts).
import type { ProactiveEvent } from "./proactive-event.ts";

/** The proposal card's words, in the person's language (fr or en). */
export function proposalCardWords(botName: string, events: readonly ProactiveEvent[], more: number, language?: string): {
  title: string;
  subtitle: string;
  accept: string;
  decline: string;
} {
  const fr = (language ?? "").toLowerCase().startsWith("fr");
  const lines = [...new Set(events.map((event) => (event.summary ?? event.label).replace(/\s+/g, " ").trim().slice(0, 160)))];
  const rest = Math.max(0, lines.length - 5) + more;
  const labels = [...lines.slice(0, 5), ...(rest > 0 ? [fr ? `et ${rest} autres` : `and ${rest} more`] : [])].join("; ");
  return fr
    ? {
      title: `${botName} propose de s'en occuper`,
      subtitle: `${labels}. Je m'en occupe ?`,
      accept: "Oui, occupe-t'en",
      decline: "Non merci",
    }
    : {
      title: `${botName} offers to handle this`,
      subtitle: `${labels}. Shall I handle it?`,
      accept: "Yes, handle it",
      decline: "No thanks",
    };
}
