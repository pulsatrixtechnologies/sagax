// Starter apps (#6381, #6419): made-up apps a person opens, then copies into
// their own pages and edits. A sample is a page like any other: the same one document
// a bot proposes with propose_page, the same sandbox and the same capabilities
// declaration it carries in its own HTML. Nothing here is published by the
// copy: the person publishes it from its own card, as every page.
//
// Each sample is a concept of its own (src/lib/page-samples/): it generates a
// large volume of made-up rows in the page from one seed, computes every
// figure it shows from those rows, and reads no account. Nothing is stored.
//
// Pure. The published pages page (src/components/PublishedPagesPage.tsx) reads it, and the server
// reads it to answer GET /api/pages/samples (server/routes/published-pages.ts),
// so a copy is the same page whatever drew the gallery.
import { pageCapabilitiesOf, type PageCapabilities } from "../../shared/page-capabilities.ts";
import type { PageKind } from "../../shared/published-pages.ts";
import { stateRulesOf, type StateRules } from "../../shared/page-state.ts";
import { ACCOUNTING_HTML } from "./page-samples/accounting.ts";
import { DEVICES_HTML } from "./page-samples/devices.ts";
import { LAW25_HTML } from "./page-samples/law25.ts";
import { PEOPLE_HTML } from "./page-samples/people.ts";
import { SERVICE_DESK_HTML } from "./page-samples/service-desk.ts";

/** What a copy of a sample stores on the person's page. */
export interface PageAppSample {
  /** Stable id, never a uuid on screen. */
  id: string;
  /** What the person reads in the gallery. */
  title: string;
  summary: string;
  kind: PageKind;
  /** The whole page, as propose_page takes it. */
  content: string;
}

/** What the gallery says about a sample beside its name: the declarations the
 * server reads in its own HTML, the same ones a copy carries. Pure. */
export interface PageAppSampleFacts extends PageAppSample {
  /** What the sample declares it uses (its sagax-capabilities block), or null. */
  capabilities: PageCapabilities | null;
  /** Who may write each of its shared state keys (its sagax-state block). */
  state: StateRules;
}

/** A sample as the gallery draws its card: what it declares, how heavy it
 * is and the address of its live preview (the same wrapper and sandboxed
 * frame as a version of the person's own page). The document itself stays
 * on the server until a copy is made. */
export interface PageAppSampleCard extends Omit<PageAppSampleFacts, "content"> {
  bytes: number;
  previewPath: string;
}

/** A sample as the gallery and the server read it: its declarations come from
 * its own HTML, never from a second copy of the words here. Pure. */
export function pageAppSampleFacts(sample: PageAppSample): PageAppSampleFacts {
  return { ...sample, capabilities: pageCapabilitiesOf(sample.content), state: stateRulesOf(sample.content) };
}

/** The title a copy gets: "<title> (copy)", then "(copy 2)", while a page of
 * this person already carries that name. `word` is the suffix in the person's
 * language ("copy", "copie" #10224); a suffix in either language is stripped
 * before counting, so a French copy of a French copy still numbers up. Pure. */
export function sampleCopyTitle(title: string, taken: readonly string[], word = "copy"): string {
  const base = title.replace(/\s*\((?:copy|copie)(?: \d+)?\)\s*$/i, "");
  const used = new Set(taken.map((entry) => entry.trim().toLowerCase()));
  const first = `${base} (${word})`;
  if (!used.has(first.toLowerCase())) return first;
  let n = 2;
  while (used.has(`${base} (${word} ${n})`.toLowerCase())) n += 1;
  return `${base} (${word} ${n})`;
}

/** One sample: its id is a name, never a uuid on screen. Pure. */
function sample(id: string, title: string, summary: string, content: string): PageAppSample {
  return { id: `sample-${id}`, title, summary, kind: "html", content };
}

/** The samples, in the order the gallery shows them. */
export const PAGE_APP_SAMPLES: readonly PageAppSample[] = [
  sample("service-desk", "Service desk", "A year of tickets for 64 client companies, against the response and resolution targets, with a timeline to scrub and replay.", SERVICE_DESK_HTML),
  sample("accounting", "Accounting", "Five years of a ledger read in plain words: income, expenses, margins by service and by client, the charges that come back, and a budget to drag.", ACCOUNTING_HTML),
  sample("law-25", "Privacy compliance", "Quebec's Law 25: a register of 220,000 records of personal information, the incidents log, the assessments due and a readiness score computed from the entries.", LAW25_HTML),
  sample("people", "People", "Ten years of an organization, one dot per person: headcount, the hiring pipeline, the absences calendar, certifications that expire and turnover.", PEOPLE_HTML),
  sample("devices", "Devices and patching", "240,000 endpoints through a 30-day patch cycle: one cell per endpoint, the rollout ring by ring, and a grid that stays fast.", DEVICES_HTML),
];

/** The sample with this id, if any. Pure. */
export function pageAppSample(id: string): PageAppSample | undefined {
  return PAGE_APP_SAMPLES.find((sample) => sample.id === id);
}
