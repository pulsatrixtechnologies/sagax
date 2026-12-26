// The lines a conversation gets when files come back to a computer after
// its sleep (#8850, D-20261219-019): activity rows, like the rows a restart
// leaves. Written by the server in the reader's language (French or
// English), because each names files and a computer.
import type { LidReturnReport } from "./lid-return.ts";

const SHOWN = 10;

/** One row per kind of news: what is back, what was kept beside a file that
 * was there, what the computer refused, what waits on the person's answer. */
export function lidReturnLines(report: LidReturnReport, language: string): Array<{ text: string; ok: boolean }> {
  const french = language.toLowerCase().startsWith("fr");
  const computer = clean(report.computer);
  const list = (items: readonly string[], separator: string) => {
    const shown = items.slice(0, SHOWN).join(separator);
    const more = items.length - SHOWN;
    return more > 0 ? `${shown}${separator}${french ? `et ${more} de plus` : `and ${more} more`}` : shown;
  };
  const lines: Array<{ text: string; ok: boolean }> = [];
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
  if (report.refused.length) {
    const files = list(report.refused.map((entry) => `${clean(entry.path)} (${clean(entry.reason)})`), "; ");
    lines.push({ ok: false, text: french ? `Pas revenu sur ${computer} : ${files}.` : `Not returned to ${computer}: ${files}.` });
  }
  if (report.denied) {
    const n = report.denied;
    lines.push({
      ok: false,
      text: french
        ? `${n} fichier${n > 1 ? "s" : ""} de cette conversation ${n > 1 ? "attendent" : "attend"} sur le serveur : tu n'as pas permis l'utilisation de ${computer}. Mets cet ordinateur à « Toujours permettre » dans Mes appareils, et ${n > 1 ? "ils reviennent" : "il revient"} à sa prochaine connexion.`
        : `${n} file${n > 1 ? "s" : ""} from this conversation ${n > 1 ? "wait" : "waits"} on the server: you did not allow the use of ${computer}. Set this computer to Always allow in My devices, and ${n > 1 ? "they come" : "it comes"} back at its next connection.`,
    });
  }
  return lines;
}

// oxlint-disable-next-line no-control-regex
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 400);
