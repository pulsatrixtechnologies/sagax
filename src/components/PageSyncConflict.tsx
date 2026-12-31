import { GitCompare } from "lucide-react";
import { useMemo } from "react";
import { lineEdits } from "../../shared/line-diff";
import { t } from "@/lib/i18n";
import { tokenEdits } from "@/lib/word-diff";
import { PAGE_ACTION_BUTTON } from "./content-page";
import type { Conflict, Sync } from "./usePageSync";

const words = new Intl.Segmenter(undefined, { granularity: "word" });

function comparison(left: string, right: string) {
  // Trim only at line boundaries so a shared prefix cannot split a word or emoji.
  let start = 0;
  let end = 0;
  const limit = Math.min(left.length, right.length);
  for (let i = 0; i < limit && left[i] === right[i]; i++) {
    if (left[i] === "\n") start = i + 1;
  }
  for (let i = 1; i <= limit - start && left.at(-i) === right.at(-i); i++) {
    if (left.at(-i) === "\n") end = i - 1;
  }
  // Bound segmentation and the number of DOM nodes. A large rewrite is one
  // highlight, with neither version truncated.
  const middle = (text: string) => text.slice(start, text.length - end);
  const tokens = (text: string) => Array.from(words.segment(middle(text)), ({ segment }) => segment);
  const edits = (Math.max(middle(left).length, middle(right).length) <= 200_000 ? tokenEdits(tokens(left), tokens(right), 400) : null)
    ?? lineEdits([middle(left)], [middle(right)]);
  const drawn: typeof edits = [];
  for (const { tag, line } of edits) {
    const last = drawn.at(-1);
    if (tag === " " && last?.tag === " ") last.line += line;
    else drawn.push({ tag, line });
  }
  return (local: boolean) => {
    const text = local ? left : right;
    const tone = local ? "bg-accent/20 text-ink" : "bg-success/20 text-ink";
    return <>{text.slice(0, start)}{drawn.map(({ tag, line }, i) =>
      tag === " " ? line : tag === (local ? "-" : "+") ? <mark key={i} className={tone}>{line}</mark> : null
    )}{text.slice(text.length - end)}</>;
  };
}

function clearsRecords(remote: string | null) {
  if (remote === null) return true;
  try {
    return Object.values(JSON.parse(remote)).every(group =>
      group && typeof group === "object" && !Array.isArray(group) && !Object.keys(group).length);
  } catch { return false; }
}

function kindOf(meta: string | null): unknown {
  try { return JSON.parse(meta ?? "null")?.kind; } catch { return undefined; }
}

function consequence({ path, local, remote }: Conflict) {
  if (path === "records.json") return t(clearsRecords(remote) ? "pageSync.clearEffect" : "pageSync.replaceEffect");
  if (path === "meta.json") {
    const [ours, theirs] = [kindOf(local), kindOf(remote)];
    const html = (kind: unknown) => kind === "html" || kind === "design";
    return t(ours === theirs ? "pageSync.metaTitle" : html(ours) === html(theirs) ? "pageSync.metaEffect" : "pageSync.metaDocument");
  }
  return t(remote === null ? "pageSync.deleteEffect" : "pageSync.remoteEffect");
}

export function PageSyncConflict({ conflict, sync }: { conflict: Conflict; sync: Sync }) {
  const { local, remote, path, folder, blocked } = conflict;
  const missingMeta = path === "meta.json" && remote === null;
  const canImport = local !== null && !missingMeta && !blocked;
  const draw = useMemo(() => comparison(local ?? "", remote ?? ""), [local, remote]);
  function version(side: "local" | "remote", name: string) {
    const value = conflict[side];
    const label = value === null ? t(side === "local" ? "pageSync.deleteRemote" : "pageSync.delete") : side === "local" && remote === null
      ? t("pageSync.recreate") : t("pageSync.keep", { name });
    return <div className="flex min-w-0 flex-col gap-3 rounded-xl bg-app p-4">
      <h4 className="font-semibold">{name}</h4>
      <pre tabIndex={0} aria-label={name} className="max-h-72 flex-1 overflow-auto whitespace-pre-wrap font-mono text-[13px] leading-6">{value ? draw(side === "local") : t(value === null ? "pageSync.absent" : "pageSync.empty")}</pre>
      {(side === "local" || canImport) && <button className={PAGE_ACTION_BUTTON + " h-auto min-h-10 justify-center"} disabled={sync.busy}
        onClick={() => void sync.resolve(conflict, side)}>{label}</button>}
    </div>;
  }
  return <section className="@container/conflict space-y-3 border-t border-hairline pt-2">
    <p className="flex items-center gap-2 text-[13px] font-medium text-accent"><GitCompare size={16} />{t("pageSync.file", { path: remote === null || path === "records.json" ? folder + "/" + path : path })}</p>
    <h3 className="text-[18px] font-semibold">{canImport ? t("pageSync.question") : t(blocked ? `pageSync.${blocked}` : missingMeta ? "pageSync.missing_metadata" : path === "records.json" ? "pageSync.excluded" : "pageSync.inactive_file")}</h3>
    <div className="grid gap-3 @min-[420px]/conflict:grid-cols-2">{version("local", "Sagax")}{version("remote", "GitHub")}</div>
    <p className="text-ink-secondary">{t(local === null ? "pageSync.removeEffect" : remote === null ? "pageSync.restoreEffect" : "pageSync.localEffect")} {canImport && consequence(conflict)}</p>
  </section>;
}
