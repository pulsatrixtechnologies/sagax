/**
 * The claude.ai artifacts a person's bots published with that person's own
 * account (#2018), and the person's "Commentaires des artefacts" routine.
 * One small JSON file under the data dir.
 *
 * [D-20261210-015] A page published (seenAt) and last commented
 * (commentedAt) more than 14 days ago is forgotten: its comments are no
 * longer read. Publishing it again tracks it again.
 */
import type { ConfinedBy } from "../../shared/confined-by.ts";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeFileAtomic } from "../atomic.ts";

export interface TrackedArtifact {
  principalId: string;
  botId: string;
  url: string;
  title: string;
  seenAt: string;
  /** the newest comment or reply the routine read on it */
  commentedAt?: string;
  /** a confined turn published it last: so is the run its comments wake (server/index-leaves/botmailConfined.ts) */
  confined?: ConfinedBy;
}

interface TrackedFile {
  artifacts: TrackedArtifact[];
  /** principal -> routine id */
  routines: Record<string, string>;
}

const MAX_PER_PERSON = 200;
/** [D-20261210-015] idle this long, a page is forgotten */
export const CLAUDE_ARTIFACT_FORGET_MS = 14 * 24 * 60 * 60_000;

/** When the page was last published or commented; NaN when neither is readable. */
function lastActivity(row: TrackedArtifact): number {
  const seen = Date.parse(row.seenAt);
  const commented = row.commentedAt ? Date.parse(row.commentedAt) : Number.NaN;
  return Number.isNaN(commented) ? seen : Number.isNaN(seen) ? commented : Math.max(seen, commented);
}

export class TrackedArtifactStore {
  private data: TrackedFile;

  private readonly path: string;
  private readonly now: () => Date;
  constructor(path: string, now: () => Date = () => new Date()) {
    this.path = path;
    this.now = now;
    this.data = this.load();
  }

  private load(): TrackedFile {
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as Partial<TrackedFile>;
      const artifacts = Array.isArray(parsed.artifacts) ? parsed.artifacts.filter((row): row is TrackedArtifact =>
        Boolean(row) && typeof row.principalId === "string" && typeof row.botId === "string" && typeof row.url === "string") : [];
      const routines = parsed.routines && typeof parsed.routines === "object" && !Array.isArray(parsed.routines) ? parsed.routines : {};
      return { artifacts, routines: Object.fromEntries(Object.entries(routines).filter(([, id]) => typeof id === "string")) };
    } catch {
      return { artifacts: [], routines: {} };
    }
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.path, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
  }

  /** Records (or refreshes) one artifact. True when it is new for that person. */
  track(row: Omit<TrackedArtifact, "seenAt">): boolean {
    const principalId = row.principalId.trim().toLowerCase();
    const existing = this.data.artifacts.find((item) => item.principalId === principalId && item.url === row.url);
    const seenAt = this.now().toISOString();
    if (existing) {
      existing.botId = row.botId;
      if (row.title) existing.title = row.title;
      existing.seenAt = seenAt;
      if (row.confined) existing.confined = row.confined; else delete existing.confined;
      this.save();
      return false;
    }
    this.data.artifacts.push({ principalId, botId: row.botId, url: row.url, title: row.title || "Page", seenAt, ...(row.confined ? { confined: row.confined } : {}) });
    const mine = this.data.artifacts.filter((item) => item.principalId === principalId);
    if (mine.length > MAX_PER_PERSON) {
      const drop = new Set(mine.sort((a, b) => a.seenAt.localeCompare(b.seenAt)).slice(0, mine.length - MAX_PER_PERSON));
      this.data.artifacts = this.data.artifacts.filter((item) => !drop.has(item));
    }
    this.save();
    return true;
  }

  forPrincipal(principalId: string): TrackedArtifact[] {
    const key = principalId.trim().toLowerCase();
    return this.data.artifacts.filter((item) => item.principalId === key);
  }

  /** The person's pages the routine still reads; the ones idle for 14 days are forgotten here. */
  watched(principalId: string): TrackedArtifact[] {
    const key = principalId.trim().toLowerCase();
    const cutoff = this.now().getTime() - CLAUDE_ARTIFACT_FORGET_MS;
    const stale = new Set(this.data.artifacts.filter((item) => item.principalId === key && !(lastActivity(item) >= cutoff)));
    if (stale.size) {
      this.data.artifacts = this.data.artifacts.filter((item) => !stale.has(item));
      this.save();
    }
    return this.forPrincipal(key);
  }

  /** This bot's pages for this person the routine still sees; idle ones are forgotten here. */
  forBot(principalId: string, botId: string): TrackedArtifact[] {
    return this.watched(principalId).filter((row) => row.botId === botId);
  }

  /** The newest comment read on a page; an older one changes nothing. */
  noteCommented(principalId: string, url: string, at: string): void {
    const key = principalId.trim().toLowerCase();
    const row = this.data.artifacts.find((item) => item.principalId === key && item.url === url);
    const time = Date.parse(at);
    if (!row || Number.isNaN(time)) return;
    const when = new Date(Math.min(time, this.now().getTime())).toISOString();
    if (row.commentedAt && Date.parse(row.commentedAt) >= Date.parse(when)) return;
    row.commentedAt = when;
    this.save();
  }

  /** Account deletion: the pages tracked for this person. */
  forgetPerson(principalId: string): void {
    const key = principalId.trim().toLowerCase();
    const artifacts = this.data.artifacts.filter((row) => row.principalId.trim().toLowerCase() !== key);
    if (artifacts.length === this.data.artifacts.length && !(key in this.data.routines)) return;
    this.data.artifacts = artifacts;
    delete this.data.routines[key];
    this.save();
  }

  routineFor(principalId: string): string | undefined {
    return this.data.routines[principalId.trim().toLowerCase()];
  }

  setRoutine(principalId: string, routineId: string | undefined): void {
    const key = principalId.trim().toLowerCase();
    if (routineId) this.data.routines[key] = routineId;
    else delete this.data.routines[key];
    this.save();
  }
}
