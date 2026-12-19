// When the organization server answers again, what was written offline goes
// back to it as a proposal the person accepts once (#6581, lot 4 of the
// #5951 plan). The offline conversation returns to the bot as its own marked
// segment, never merged line by line. Notes go through a three-way merge
// from the starting snapshot: a side the other side did not touch applies on
// acceptance, and a note changed on both sides becomes a named conflict,
// listed in the report, with nothing applied until the person chooses. The
// bot's settings are never merged: the server stays the source for them, so
// no setting passes through here (the accept and decline routes, which add
// the marked segment and drop the proposal, are their own lot, #8605). Pure;
// nothing here talks to the network.

/** One note as a snapshot holds it: a stable key, a name the report shows,
 * and its text. */
export interface OfflineNote {
  key: string;
  name: string;
  text: string;
}

/** One side's notes at one moment, keyed by note key. A key the snapshot
 * does not hold means the note was removed on that side. */
export type OfflineNoteSnapshot = Record<string, OfflineNote>;

/** One line of an offline conversation. */
export interface OfflineMessage {
  sender: "person" | "bot";
  text: string;
  /** When it was said, epoch milliseconds when the device had one. */
  at?: number;
}

/** The conversation held while the server did not answer. */
export interface OfflineConversation {
  botId: string;
  messages: OfflineMessage[];
}

/** One note through the three-way merge. `resolved` is what acceptance
 * writes when the change is clean (a side the other did not touch, or both
 * sides made the same change); `removed` says the clean change removes the
 * note. A note changed on both sides to different text has `conflict` true,
 * `resolved` null, and waits in the report for the person's choice. */
export interface NoteMergeEntry {
  key: string;
  name: string;
  base: OfflineNote | null;
  local: OfflineNote | null;
  server: OfflineNote | null;
  resolved: OfflineNote | null;
  removed: boolean;
  conflict: boolean;
}

/** The proposal built when the server answers: the offline conversation as
 * one marked segment, the notes that apply on acceptance, the named conflicts
 * that wait, and the report listing them. Building it changes nothing: the
 * snapshots and the conversation stay as they were until the person accepts
 * (#8605 owns what acceptance writes). */
export interface OfflineProposal {
  botId: string;
  /** The offline conversation, whole, in order, as its own marked segment.
   * Null when nothing was said offline. */
  conversation: { marked: true; messages: OfflineMessage[] } | null;
  /** Notes the acceptance applies: clean changes, removals included. */
  notes: NoteMergeEntry[];
  /** Notes changed on both sides, each with its name, never applied here. */
  conflicts: NoteMergeEntry[];
  /** Report for the person: what applies, and which conflicts wait. */
  report: string[];
}

/** True when two snapshots hold the same note, the same way or both missing. */
function sameNote(a: OfflineNote | undefined, b: OfflineNote | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return a.text === b.text && a.name === b.name;
}

/** The three-way merge of one side's notes against the other side's, from the
 * starting snapshot both left from. A note one side alone changed (or removed)
 * resolves to that side; a note both sides changed to the same text resolves
 * once; a note both sides changed to different text is a named conflict with
 * nothing resolved. Pure. */
export function mergeOfflineNotes(base: OfflineNoteSnapshot, local: OfflineNoteSnapshot, server: OfflineNoteSnapshot): NoteMergeEntry[] {
  const entries: NoteMergeEntry[] = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(server)])) {
    const baseNote = base[key];
    const localNote = local[key];
    const serverNote = server[key];
    const localChanged = !sameNote(baseNote, localNote);
    const serverChanged = !sameNote(baseNote, serverNote);
    let resolved: OfflineNote | null = null;
    let conflict = false;
    if (localChanged && serverChanged) {
      // Both sides touched it: it applies only when both landed on the same text.
      if (localNote !== undefined && serverNote !== undefined && localNote.text === serverNote.text && localNote.name === serverNote.name) resolved = { ...localNote };
      else conflict = true;
    } else if (localChanged) resolved = localNote === undefined ? null : { ...localNote };
    else if (serverChanged) resolved = serverNote === undefined ? null : { ...serverNote };
    else continue; // Neither side touched it: not part of what comes back.
    entries.push({
      key,
      name: (localNote ?? serverNote ?? baseNote)?.name ?? key,
      base: baseNote === undefined ? null : { ...baseNote },
      local: localNote === undefined ? null : { ...localNote },
      server: serverNote === undefined ? null : { ...serverNote },
      resolved,
      removed: resolved === null && !conflict,
      conflict,
    });
  }
  return entries;
}

/** Build the proposal for the server's return: the offline conversation as one
 * marked segment (whole, never merged line by line), the notes through the
 * three-way merge, and the report. Pure; applies nothing. */
export function buildOfflineProposal(input: {
  botId: string;
  conversation?: OfflineConversation | null;
  /** The starting snapshot: the notes as they stood when the conversation went offline. */
  base: OfflineNoteSnapshot;
  /** What the person wrote or noted offline. */
  localNotes: OfflineNoteSnapshot;
  /** What the notes became on the server while it was down. */
  serverNotes: OfflineNoteSnapshot;
}): OfflineProposal {
  const entries = mergeOfflineNotes(input.base, input.localNotes, input.serverNotes);
  const conflicts = entries.filter((entry) => entry.conflict);
  const notes = entries.filter((entry) => !entry.conflict);
  const applying = notes.filter((entry) => !entry.removed);
  const report: string[] = [];
  if (input.conversation && input.conversation.messages.length > 0) report.push("the offline conversation returns as one marked segment");
  report.push(`${applying.length} note${applying.length === 1 ? "" : "s"} ${applying.length === 1 ? "applies" : "apply"} on acceptance`);
  const removals = notes.filter((entry) => entry.removed);
  if (removals.length > 0) report.push(`${removals.length} note${removals.length === 1 ? "" : "s"} removed offline ${removals.length === 1 ? "applies" : "apply"} on acceptance`);
  for (const entry of conflicts) report.push(`conflict: ${entry.name} changed on both sides, waiting for the person's choice`);
  return {
    botId: input.botId,
    conversation: input.conversation && input.conversation.messages.length > 0
      ? { marked: true, messages: [...input.conversation.messages] }
      : null,
    notes,
    conflicts,
    report,
  };
}