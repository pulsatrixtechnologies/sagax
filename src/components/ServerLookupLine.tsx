// The one visible line under the address field of the connect form (mockup A,
// D-20261215-025): what the desktop's lookup of the typed address says right
// now, in the app's own tokens (success for the found server, danger for a
// refused address or nobody answering). Nothing else of the card changes
// with it: the fields, the help text and Connecter stay as they were.
import { Check, Loader2 } from "lucide-react";

import { t } from "@/lib/i18n";
import type { ServerAddressLookup } from "@/lib/server-address-lookup";

const lineClass = "flex w-fit items-center gap-1.5 text-[12px] leading-relaxed";

/** The refusal code of the desktop's address read and its locale key, as
 * literal keys only: a code the packs do not carry shows the desktop's own
 * English sentence, as before, rather than a key built from a template. */
const PROBLEM_LOCALE_KEYS = {
  empty: "settings.servers.lookup.problem.empty",
  whitespace: "settings.servers.lookup.problem.whitespace",
  codeOnly: "settings.servers.lookup.problem.codeOnly",
  notAnAddress: "settings.servers.lookup.problem.notAnAddress",
} as const;

function problemText(key: string, fallback: string) {
  const localeKey = Object.hasOwn(PROBLEM_LOCALE_KEYS, key)
    ? PROBLEM_LOCALE_KEYS[key as keyof typeof PROBLEM_LOCALE_KEYS]
    : undefined;
  return localeKey ? t(localeKey) : fallback;
}

/** The found sentence with the server's name in medium ink: the name is the
 * part a person compares with the server in front of them. The name travels
 * as a placeholder so every language keeps its own order around it. */
function foundSentence(name: string, version: string) {
  const [before, after = ""] = t("settings.servers.lookup.found", { name: "\u0000", version }).split("\u0000");
  return (
    <>
      {before}
      <b className="font-medium text-ink">{name}</b>
      {after}
    </>
  );
}

/** The lookup line of one state: nothing while empty, a turning wheel while
 * the desktop answers, a check with the server's name and release when it
 * answers, a danger line when nobody answers or the address is refused: the
 * refusal shows in the app's language for the codes the locale packs carry,
 * and the desktop's own English sentence for any other code. */
export function ServerLookupLine({ state }: { state: ServerAddressLookup }) {
  if (state.state === "empty") return null;
  if (state.state === "searching") {
    return (
      <p aria-live="polite" className={`${lineClass} text-ink-secondary`}>
        <Loader2 size={13} className="shrink-0 animate-spin" />{t("settings.servers.lookup.searching")}
      </p>
    );
  }
  if (state.state === "found") {
    return (
      <p aria-live="polite" className={`${lineClass} text-ink-secondary`}>
        <Check size={13} className="shrink-0 text-success" />{foundSentence(state.name, state.version)}
      </p>
    );
  }
  const text = state.state === "invalid" ? problemText(state.key, state.problem) : t("settings.servers.lookup.notFound");
  return (
    <p aria-live="polite" className={`${lineClass} text-danger`}>
      {text}
    </p>
  );
}