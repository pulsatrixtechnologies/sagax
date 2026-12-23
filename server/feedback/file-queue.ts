// The queue behind the /feedback flow, split out of createFeedbackService
// (#9602): what Send starts, where the report goes from there, the retry when
// no token exists yet or GitHub did not answer, and the status read back from
// the filed issue. The bodies are the ones the flow always had; each reads
// the list of records, the store and the preview through `wiring`.
import type { FeedbackKind, FeedbackStatus } from "../../shared/feedback.ts";
import { anonymize } from "./anonymize.ts";
import type { FeedbackConfig } from "./config.ts";
import type { FeedbackLanguage, FeedbackMarker, FlowCard } from "./flow.ts";
import { fileIssue, issueStatus, type GithubFiler, type RepoVisibility } from "./github.ts";
import { reportAsKept, type FiledReport, type KeptReport, type ReportContext } from "./report.ts";
import { feedbackText } from "./words.ts";

/** Where a report goes and who can read it there. */
export interface Destination {
  repo: string;
  visibility: RepoVisibility;
}

type RecordStatus = "draft" | "cancelled" | FeedbackStatus;

export interface FeedbackRecord {
  id: string;
  owner: string | null;
  botId: string;
  threadId: string;
  lang: FeedbackLanguage;
  createdAt: number;
  updatedAt: number;
  status: RecordStatus;
  /** The words typed after /feedback. */
  said: string;
  context: ReportContext;
  /** A report older versions offered on their own after a frustrated
   * message: retired at the first sweep (#3299). */
  offer?: boolean;
  kind?: FeedbackKind;
  /** The text the person was last shown on the preview: exactly what is
   * filed on Send (#3299). */
  report?: KeptReport;
  /** The destination that preview named (#9577). Absent: the person was
   * never shown one, so the report is shown again before it leaves. */
  shownTo?: Destination;
  issueNumber?: number;
  issueUrl?: string;
  duplicate?: boolean;
  attempts?: number;
  nextTryAt?: number;
  lastError?: string;
  /** The queued notice was posted once already. */
  queuedNoticed?: boolean;
}

const RETRY_MS = 5 * 60_000;
const POLL_WINDOW_MS = 60 * 24 * 60 * 60_000;
/** #3018: an unfinished report nobody touched for this long is dropped and its card retired. */
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60_000;

const WORDS = {
  fr: {
    cancelled: "Annulé : rien n'a été envoyé.",
    queuedNoToken: (where: string, manual: string) => `En file d'attente : rien n'est encore parti, le signalement est gardé sur ce serveur, qui n'a pas de jeton GitHub pour l'envoyer. Un administrateur du serveur doit définir la variable SAGAX_FEEDBACK_GITHUB_TOKEN (ou l'enregistrer par PUT /api/admin/feedback-config); le signalement part alors vers ${where}. En attendant, tu peux ${manual}.`,
    where: {
      public: (repo: string) => `le dépôt public ${repo}`,
      private: (repo: string) => `le dépôt privé ${repo}`,
      unknown: (repo: string) => `le dépôt ${repo} (à considérer comme public)`,
    },
    manualLink: (url: string) => `[ouvrir le signalement sur GitHub](${url}) toi-même : ouvrir le lien donne à GitHub le texte montré plus haut, avant même que tu le publies là-bas`,
    queuedError: "L'envoi n'a pas passé pour l'instant; le signalement est gardé ici et je réessaie automatiquement.",
    sent: (link: string) => `Envoyé à l'équipe : ${link}. Je te tiens au courant ici.`,
    duplicate: (link: string) => `Un signalement semblable est déjà ouvert (${link}) : j'y ai ajouté le tien.`,
    received: (link: string) => `Reçu par l'équipe (${link}).`,
    in_progress: (link: string) => `L'équipe y travaille (${link}).`,
    resolved: (link: string) => `Résolu (${link}). Merci pour le signalement!`,
  },
  en: {
    cancelled: "Cancelled: nothing was sent.",
    queuedNoToken: (where: string, manual: string) => `Queued: nothing has left yet, the report is kept on this server, which has no GitHub token to send it. A server admin must set the SAGAX_FEEDBACK_GITHUB_TOKEN environment variable (or save it with PUT /api/admin/feedback-config); the report then goes to ${where}. Meanwhile you can ${manual}.`,
    where: {
      public: (repo: string) => `the public repository ${repo}`,
      private: (repo: string) => `the private repository ${repo}`,
      unknown: (repo: string) => `the repository ${repo} (treat it as public)`,
    },
    manualLink: (url: string) => `[open the report on GitHub](${url}) yourself: opening the link gives GitHub the text shown above, even before you publish it there`,
    queuedError: "Sending did not go through for now; the report is kept here and I retry on my own.",
    sent: (link: string) => `Sent to the team: ${link}. I'll keep you posted here.`,
    duplicate: (link: string) => `A similar report is already open (${link}): I added yours to it.`,
    received: (link: string) => `Received by the team (${link}).`,
    in_progress: (link: string) => `The team is working on it (${link}).`,
    resolved: (link: string) => `Resolved (${link}). Thanks for the report!`,
  },
} as const;

/** A pre-filled "new issue" page: the fallback that needs no server token. */
export function manualIssueUrl(repo: string, report: { title: string; body: string; labels?: readonly string[] }): string {
  const body = report.body.length > 5000 ? `${report.body.slice(0, 4999)}…` : report.body;
  const query = new URLSearchParams({ title: report.title, body });
  if (report.labels?.length) query.set("labels", report.labels.join(","));
  return `https://github.com/${repo}/issues/new?${query.toString()}`;
}

/** Everything the queue reads from the flow around it: the live record list,
 * the store it posts through and the preview it shows again (#9577). */
export interface FeedbackQueueWiring {
  config: () => FeedbackConfig;
  now: () => number;
  /** The bot of a report: whether its conversation still exists. */
  store: { bot(id: string): unknown };
  records: FeedbackRecord[];
  save: () => void;
  track: <T>(promise: Promise<T>) => Promise<T>;
  post: (threadId: string, marker: FeedbackMarker | undefined, message: { kind: "text"; text: string } | { kind: "options"; card: FlowCard }) => unknown;
  retireStaleCards: (threadId: string) => void;
  showPreview: (record: FeedbackRecord, built: FiledReport, notice?: string) => void;
  reportOf: (record: FeedbackRecord) => FiledReport;
  filer: (config?: FeedbackConfig) => GithubFiler | null;
  checkDestination: (config?: FeedbackConfig) => Promise<void>;
  destination: (config?: FeedbackConfig) => Destination;
}

export function createFeedbackQueue(wiring: FeedbackQueueWiring) {
  const { now, store, records, save, track, post, retireStaleCards, showPreview, reportOf, filer, checkDestination, destination } = wiring;

  function link(record: FeedbackRecord): string {
    return record.issueUrl ? `[#${record.issueNumber}](${record.issueUrl})` : `#${record.issueNumber}`;
  }

  function postStatus(record: FeedbackRecord, line: string): void {
    // a report of the retired Feedback bot keeps its status, in no chat
    if (!store.bot(record.botId)) return;
    post(record.threadId, { step: "status", reportId: record.id }, { kind: "text", text: line });
  }

  /** The report would not go where the person was shown it goes, or she was
   * never shown it: the same text comes back with its destination, and only
   * a new Send files it. It stays in the queue while its bot is gone or
   * another report is open in that chat (one open card at a time). */
  function askAgain(record: FeedbackRecord): void {
    if (!store.bot(record.botId)) return;
    if (records.some((other) => other !== record && other.threadId === record.threadId && other.status === "draft")) return;
    record.status = "draft";
    record.updatedAt = now();
    delete record.nextTryAt;
    delete record.queuedNoticed;
    showPreview(record, record.report!, feedbackText(record.lang, "feedback.server.checkAgain"));
  }

  async function fileRecord(record: FeedbackRecord): Promise<void> {
    const config = wiring.config();
    const target = filer(config);
    const words = WORDS[record.lang];
    const shown = record.shownTo;
    // shown as private: GitHub says it again right before the report leaves
    if (target && shown?.repo === config.repo && shown.visibility === "private") await checkDestination(config);
    const current = destination(config);
    if (!shown || shown.repo !== config.repo || (target && shown.visibility === "private" && current.visibility === "public")) {
      askAgain(record);
      return;
    }
    if (!target) {
      // #3218: nothing to retry without a token: no timer, the report goes out once one is set
      record.status = "queued";
      delete record.nextTryAt;
      if (!record.queuedNoticed) postStatus(record, words.queuedNoToken(words.where[current.visibility](config.repo), words.manualLink(manualIssueUrl(config.repo, record.report!))));
      record.queuedNoticed = true;
      save();
      return;
    }
    try {
      if (shown.visibility === "private" && current.visibility !== "private") throw new Error("GitHub did not say who can read the repository");
      const issue = await fileIssue(target, record.report!);
      record.status = "sent";
      record.issueNumber = issue.number;
      record.issueUrl = issue.url;
      record.duplicate = issue.duplicate;
      delete record.nextTryAt;
      delete record.lastError;
      record.updatedAt = now();
      postStatus(record, issue.duplicate ? words.duplicate(link(record)) : words.sent(link(record)));
    } catch (error) {
      record.status = "queued";
      record.attempts = (record.attempts ?? 0) + 1;
      record.nextTryAt = now() + Math.min(RETRY_MS * record.attempts, 6 * 60 * 60_000);
      // never the token: the filer's errors carry only method, path and status
      record.lastError = anonymize(error instanceof Error ? error.message : String(error), {}).slice(0, 300);
      if (!record.queuedNoticed) postStatus(record, words.queuedError);
      record.queuedNoticed = true;
    }
    save();
  }

  function submit(record: FeedbackRecord): void {
    // the text on the preview card, as the person saw it
    record.report ??= reportAsKept(reportOf(record));
    record.kind = kindOf(record.report);
    record.status = "queued";
    record.updatedAt = now();
    save();
    retireStaleCards(record.threadId);
    track(fileRecord(record));
  }

  function cancel(record: FeedbackRecord): void {
    record.status = "cancelled";
    record.updatedAt = now();
    save();
    retireStaleCards(record.threadId);
    post(record.threadId, { step: "status", reportId: record.id }, { kind: "text", text: WORDS[record.lang].cancelled });
  }

  function kindOf(report: FiledReport): FeedbackKind {
    return report.labels.includes("feature") || report.labels.includes("enhancement") ? "idea" : report.labels.includes("question") ? "question" : "bug";
  }

  /** Retry the queue and read filed issues' status back (every 5 minutes). */
  let swept = false;
  async function tick(): Promise<void> {
    // #3018: drafts left unfinished expire; cards left behind by earlier
    // versions (one per reopened flow) are retired once after a start.
    const stale = new Set<string>();
    for (const record of records) {
      // #3299: a card older versions offered on their own files nothing now
      const retired = record.offer && record.status === "draft";
      if (retired || record.status === "draft" && now() - (record.updatedAt ?? record.createdAt) > DRAFT_TTL_MS) {
        record.status = "cancelled";
        record.updatedAt = now();
        stale.add(record.threadId);
      }
      if (!swept) stale.add(record.threadId);
    }
    swept = true;
    if (stale.size) {
      save();
      for (const threadId of stale) {
        try { retireStaleCards(threadId); } catch { /* the next sweep */ }
      }
    }
    const target = filer();
    await checkDestination();
    for (const record of records) {
      if (record.status === "queued" && record.report && (record.nextTryAt ?? 0) <= now() && target) {
        await fileRecord(record);
        continue;
      }
      if (!target || !record.issueNumber || record.duplicate) continue;
      if (record.status !== "sent" && record.status !== "received" && record.status !== "in_progress") continue;
      if (now() - record.createdAt > POLL_WINDOW_MS) continue;
      try {
        const status = await issueStatus(target, record.issueNumber);
        if (status === record.status || status === "sent" && record.status === "sent") continue;
        if (status === "sent") continue;
        record.status = status;
        record.updatedAt = now();
        const words = WORDS[record.lang];
        postStatus(record, status === "received" ? words.received(link(record)) : status === "in_progress" ? words.in_progress(link(record)) : words.resolved(link(record)));
        save();
      } catch {
        // read again on the next tick
      }
    }
  }

  return { submit, cancel, tick };
}