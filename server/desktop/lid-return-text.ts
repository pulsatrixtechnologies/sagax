// The lines a conversation gets when files come back to a computer after
// its sleep (#8850, D-20261219-019): activity rows, like the rows a restart
// leaves. Written by the server in the reader's language, because each names files and a computer.
import { returnLabels } from "./lid-return-locales.ts";
import type { LidReturnReport } from "./lid-return.ts";

const SHOWN = 10;
const RULE_WORDS = 120;

type Ruled = NonNullable<LidReturnReport["ruled"]>[number];

/** Why a rule keeps a file on the server: it refuses the write, or the
 * person answered no to its card. */
function ruleReason(entry: Pick<Ruled, "rule" | "org" | "asked">, french: boolean): string {
  const words = clean(entry.rule).slice(0, RULE_WORDS);
  if (french) {
    const rule = entry.org ? `la règle de ton organisation « ${words} »` : `ta règle « ${words} »`;
    return entry.asked ? `tu as répondu non à la carte de ${rule}` : `${rule} le refuse`;
  }
  const rule = entry.org ? `your organization's rule "${words}"` : `your rule "${words}"`;
  return entry.asked ? `you answered no to the card of ${rule}` : `${rule} refuses it`;
}

/** What the Ask first card says: the write, the computer, and the rule that asks. */
export function lidReturnAskSummary(input: { count?: number; path: string; computer: string; rule: string; org?: boolean }, language: string): string {
  const labels = returnLabels(language);
  const french = language.toLowerCase().startsWith("fr");
  const words = clean(input.rule).slice(0, RULE_WORDS);
  if (labels) {
    const files = input.count && input.count > 1 ? input.count : clean(input.path).slice(0, 200);
    return `${labels.ask} ${clean(input.computer)} (${files})? ${input.org ? labels.org : labels.rule}: ${words}`;
  }
  if (input.count && input.count > 1) {
    return french
      ? `Remettre ${input.count} fichiers sur ${clean(input.computer)} après sa mise en veille. ${input.org ? "La règle de ton organisation" : "Ta règle"} « ${words} » demande d'abord.`
      : `Return ${input.count} files to ${clean(input.computer)} after sleep. ${input.org ? "Your organization's rule" : "Your rule"} "${words}" asks first.`;
  }
  const path = clean(input.path).slice(0, 200);
  return french
    ? `Écrire ${path} sur ${clean(input.computer)}, un fichier qui revient après sa mise en veille. ${input.org ? "La règle de ton organisation" : "Ta règle"} « ${words} » demande d'abord.`
    : `Write ${path} on ${clean(input.computer)}, a file that returns after its sleep. ${input.org ? "Your organization's rule" : "Your rule"} "${words}" asks first.`;
}

export function lidRoomUpdate(language: string): string {
  return returnLabels(language)?.roomUpdate ?? (language.toLowerCase().startsWith("fr")
    ? "Mets à jour l’application pour récupérer les fichiers sur le serveur."
    : "Update the app to retrieve the files from the server.");
}

/** One row per kind of news: what is back, what was kept beside a file that
 * was there, what stays on the server (the computer refused it, or a rule
 * keeps it there), what waits on the person's answer. */
export function lidReturnLines(report: LidReturnReport, language: string): Array<{ text: string; ok: boolean }> {
  const labels = returnLabels(language);
  const french = language.toLowerCase().startsWith("fr");
  const computer = clean(report.computer);
  const list = (items: readonly string[], separator: string, total = items.length) => {
    const shown = items.slice(0, SHOWN).join(separator);
    const more = total - SHOWN;
    return more > 0 ? `${shown}${separator}${labels ? `${more} ${labels.more}` : french ? `et ${more} de plus` : `and ${more} more`}` : shown;
  };
  const ruled = report.ruled ?? [];
  const total = report.refused.length + ruled.length;
  const keptFiles = () => {
    // Count files before grouping so the activity row still names at most ten.
    const kept = report.refused.slice(0, SHOWN).map(entry => `${clean(entry.path)} (${clean(entry.reason)})`);
    const groups = new Map<string, string[]>();
    for (const entry of ruled.slice(0, SHOWN - kept.length)) {
      const reason = labels
        ? `${entry.asked ? labels.no : labels.refused}, ${entry.org ? labels.org : labels.rule}: ${clean(entry.rule).slice(0, RULE_WORDS)}`
        : ruleReason(entry, french);
      const paths = groups.get(reason) ?? [];
      paths.push(clean(entry.path));
      groups.set(reason, paths);
    }
    for (const [reason, paths] of groups) {
      kept.push(paths.length === 1 ? `${paths[0]} (${reason})` : `${reason}${french ? " :" : ":"} ${paths.join(", ")}`);
    }
    return list(kept, "; ", total);
  };

  const lines: Array<{ text: string; ok: boolean }> = [];
  if (labels) {
    const add = (label: string, ok: boolean, items: string[]) => {
      lines.push({ ok, text: `${label} ${computer}${items.length ? ": " + list(items, "; ") : ""}` });
    };
    if (report.updateRequired) add(labels.update, false, []);
    if (report.returned.length) add(labels.back, true, report.returned.map(clean));
    if (report.keptBoth.length) add(labels.both, true, report.keptBoth.map(pair => `${clean(pair.existing)} → ${clean(pair.returned)}`));
    if (total) lines.push({ ok: false, text: `${labels.kept} ${computer}: ${keptFiles()}` });
    if (report.denied) add(labels.denied, false, [String(report.denied)]);
    return lines;
  }
  if (report.updateRequired) {
    lines.push({ ok: false, text: french
      ? `Mets à jour l’application sur ${computer} pour récupérer tes fichiers. Ils attendent sur le serveur.`
      : `Update the app on ${computer} to get your files back. They are waiting on the server.` });
  }
  if (report.returned.length) {
    const files = list(report.returned.map(clean), ", ");
    lines.push({ ok: true, text: french ? `De retour sur ${computer} après sa mise en veille : ${files}.` : `Back on ${computer} after its sleep: ${files}.` });
  }
  if (report.keptBoth.length) {
    const pairs = list(report.keptBoth.map((pair) => (french
      ? `${clean(pair.existing)} existait déjà et reste intact, le fichier revenu est ${clean(pair.returned)}`
      : `${clean(pair.existing)} was already there and is untouched, the returned file is ${clean(pair.returned)}`)), "; ");
    lines.push({ ok: true, text: french ? `De retour sur ${computer}, sans rien remplacer : ${pairs}.` : `Back on ${computer}, replacing nothing: ${pairs}.` });
  }
  if (total) {
    const files = keptFiles();
    lines.push({ ok: false, text: french ? `Pas revenu sur ${computer}, gardé sur le serveur : ${files}.` : `Not returned to ${computer}, kept on the server: ${files}.` });
  }
  if (report.denied) {
    const n = report.denied;
    lines.push({
      ok: false,
      text: french
        ? `${n} fichier${n > 1 ? "s" : ""} de cette conversation ${n > 1 ? "attendent" : "attend"} sur le serveur : tu n'as pas permis l'utilisation de ${computer}. Tu pourras choisir de nouveau au prochain réveil ou après une déconnexion prolongée.`
        : `${n} file${n > 1 ? "s" : ""} from this conversation ${n > 1 ? "wait" : "waits"} on the server: you did not allow the use of ${computer}. You can decide again the next time it wakes up or reconnects after going offline.`,
    });
  }
  return lines;
}

// oxlint-disable-next-line no-control-regex
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 400);
