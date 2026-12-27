import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { keepLidFiles, LID_BUNDLE_FILE, lidParts, readLidHeader } from "../lid-handoff.ts";
import { bundlesOf, loadJournal, removeBundle, saveJournal, type LidReturnHost } from "./lid-return.ts";
import type { KeptFile } from "../../shared/kept-file.ts";

export function keptEntries(root: string | undefined, host: LidReturnHost | undefined, person: string, threadId: string,
  running: Set<string>, device: (id: string) => { name: string; online: boolean; legacy?: boolean; blocked?: boolean } | undefined) {
  const entries = [];
  if (!root || !person || !threadId) return [];
  for (const directory of bundlesOf(root, person)) {
    if (basename(join(directory, "../..")) !== threadId) continue;
    try {
      const bundle = readLidHeader(directory, host?.atRest?.read)?.bundle;
      if (!bundle?.returns || !bundle.botId || bundle.threadId !== threadId || bundle.person !== person ||
        bundle.computerId !== basename(join(directory, "..")) || !host?.threadOpen({ person, threadId, botId: bundle.botId })) continue;
      const computer = device(bundle.computerId);
      const journal = loadJournal(directory, host.atRest);
      const busy = running.has(directory);
      for (const file of bundle.returns) {
        const state = journal.files[file.path] ?? {};
        if (state.at || !(state.declined || state.saved || state.queued || state.refused || state.rule || journal.denied || computer?.legacy || computer?.blocked)) continue;
        const meta = bundle.workspaceFiles.find(item => item.path === file.path)!;
        const refused = state.refused ?? "";
        const reason = computer?.legacy || /1 MiB|older app/i.test(refused) ? "legacy"
          : /protected|credentials|reserved device|shared folder/i.test(refused) ? "protected"
          : state.rule ? "rule" : /ENOSPC|disk full/i.test(refused) ? "disk" : refused ? "other" : "access";
        const split = Math.max(file.to.lastIndexOf("/"), file.to.lastIndexOf("\\"));
        const view: KeptFile = {
          id: createHash("sha256").update(JSON.stringify([person, threadId, bundle.computerId, bundle.turnId, bundle.writtenAt, file.path])).digest("hex"),
          computerId: bundle.computerId, computer: computer?.name ?? "", botId: bundle.botId,
          name: file.to.slice(split + 1), folder: file.to.slice(0, split), bytes: file.encoding ? Math.floor(meta.bytes * 3 / 4) : meta.bytes,
          reason, detail: state.rule?.words ?? refused, saved: !!state.saved, again: !!state.again,
          queued: !!state.queued, asleep: !computer?.online, busy,
        };
        function* content() {
          for (const part of lidParts(directory, meta, host?.atRest?.read)) yield Buffer.from(part, file.encoding ?? "utf8");
        }
        entries.push({ view, directory, file, bundle, journal, content });
      }
    } catch { /* A damaged bundle cannot hide a different conversation's files. */ }
  }
  return entries;
}

export function changeEntries(entries: ReturnType<typeof keptEntries>, ids: string[], action: "saved" | "remove" | "retry",
  host: LidReturnHost | undefined, retry: (directory: string, computerId: string, paths: Set<string>) => void) {
  const selected = entries.filter(entry => ids.includes(entry.view.id));
  if (!selected.length || selected.length !== ids.length || selected.some(({view}) => view.busy ||
    (action === "remove" && !view.saved) || (action === "retry" && ["protected","legacy"].includes(view.reason)))) return false;
  for (const directory of new Set(selected.map(entry => entry.directory))) {
    const group = selected.filter(entry => entry.directory === directory);
    const { bundle, journal } = group[0]!;
    const paths = new Set(group.map(entry => entry.file.path));
    if (action === "remove") {
      const keep = new Set(bundle.workspaceFiles.map(f => f.path).filter(path => !paths.has(path)));
      if (!keep.size) { removeBundle(directory); continue; }
      keepLidFiles(directory, bundle, keep);
      host?.atRest?.note(join(directory, LID_BUNDLE_FILE), bundle.threadId);
      for (const path of paths) delete journal.files[path];
    } else {
      for (const path of paths) {
        const state = journal.files[path] ??= {};
        state.saved = action === "saved";
        state.queued = action === "retry";
      }
      // The other files keep their answer for the current wake.
      // An explicit retry passes selected paths to returnBundle.
    }
    saveJournal(directory, journal, bundle.threadId, host?.atRest);
    if (action === "retry") retry(directory, bundle.computerId, paths);
  }
  return true;
}
