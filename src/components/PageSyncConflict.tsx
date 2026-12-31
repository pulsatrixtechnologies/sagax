import { GitCompare } from "lucide-react";
import { Fragment, useLayoutEffect, useMemo, useRef } from "react";
import { PAGE_KINDS } from "../../shared/published-pages";
import { lineEdits } from "../../shared/line-diff";
import { t } from "@/lib/i18n";
import { tokenEdits } from "@/lib/word-diff";
import { PAGE_ACTION_BUTTON } from "./content-page";
import type { Conflict, Sync } from "./usePageSync";

const words = new Intl.Segmenter(undefined, { granularity: "word" });

const tone = (local: boolean) => local ? "bg-accent/20 text-ink" : "bg-success/20 text-ink";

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
  const first = drawn.findIndex(({ tag }) => tag !== " ");
  return (local: boolean) => {
    const text = local ? left : right;
    return <>{text.slice(0, start)}{drawn.map(({ tag, line }, i) => <Fragment key={i}>
      {i === first && <span data-sync-change="" />}
      {tag === " " ? line : tag === (local ? "-" : "+") ? <mark className={tone(local)}>{line}</mark> : null}
    </Fragment>)}{text.slice(text.length - end)}</>;
  };
}

function clearsRecords(remote: string | null) {
  if (remote === null) return true;
  try {
    return Object.values(JSON.parse(remote)).every(group =>
      group && typeof group === "object" && !Array.isArray(group) && !Object.keys(group).length);
  } catch { return false; }
}

type Meta = Record<string, unknown>;

function metaOf(text: string | null): Meta | null {
  try {
    const value: unknown = JSON.parse(text ?? "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Meta : null;
  } catch { return null; }
}

/** meta.json in words: its title, its format, then any other entry that
 * differs. The date Sagax writes at each change says nothing here. Null when
 * a side cannot be read this way, or when no entry tells them apart. */
function metaRows(local: string | null, remote: string | null) {
  const [ours, theirs] = [metaOf(local), metaOf(remote)];
  if ((local !== null && !ours) || (remote !== null && !theirs)) return null;
  const words = (key: string, meta: Meta | null) => {
    const value = meta?.[key];
    if (value === undefined) return "";
    const kind = key === "kind" ? PAGE_KINDS.find(item => item === value) : undefined;
    return kind ? t(`pages.kind.${kind}`) : typeof value === "string" ? value : JSON.stringify(value);
  };
  const other = Object.keys({ ...ours, ...theirs }).filter(key => !["title", "kind", "updatedAt"].includes(key));
  const rows = ["title", "kind", ...other].map(key => ({ key, local: words(key, ours), remote: words(key, theirs) }));
  return rows.some(row => row.local !== row.remote) ? rows.filter((row, i) => i < 2 || row.local !== row.remote) : null;
}

function MetaFields({ rows, side, name }: { rows: NonNullable<ReturnType<typeof metaRows>>; side: "local" | "remote"; name: string }) {
  return <dl tabIndex={0} aria-label={name} className="max-h-72 flex-1 space-y-3 overflow-auto">{rows.map(row => <div key={row.key}>
    <dt className="text-[13px] text-ink-secondary">{row.key === "title" ? t("pageSync.fieldTitle") : row.key === "kind" ? t("pageSync.fieldFormat") : row.key}</dt>
    <dd>{!row[side] ? <span className="text-ink-secondary">{t("pageSync.fieldEmpty")}</span> : row.key === "title" ? comparison(row.local, row.remote)(side === "local")
      : row.local === row.remote ? row[side] : <mark className={tone(side === "local")}>{row[side]}</mark>}</dd>
  </div>)}</dl>;
}

/** What keeping GitHub does, as the key of its sentence. */
function consequence({ path, local, remote }: Conflict) {
  if (path === "records.json") return clearsRecords(remote) ? "pageSync.clearEffect" : "pageSync.replaceEffect";
  if (path === "meta.json") {
    const [ours, theirs] = [metaOf(local)?.kind, metaOf(remote)?.kind];
    const html = (kind: unknown) => kind === "html" || kind === "design";
    return ours === theirs ? "pageSync.metaTitle" : html(ours) === html(theirs) ? "pageSync.metaEffect" : "pageSync.metaDocument";
  }
  return remote === null ? "pageSync.deleteEffect" : "pageSync.remoteEffect";
}

/** The choices that leave a version waiting in the page. */
const PROPOSALS = ["pageSync.remoteEffect", "pageSync.metaEffect", "pageSync.metaDocument"];

export function PageSyncConflict({ conflict, sync, proposed }: { conflict: Conflict; sync: Sync; proposed(): void }) {
  const { local, remote, path, folder, blocked } = conflict;
  const missingMeta = path === "meta.json" && remote === null;
  const canImport = local !== null && !missingMeta && !blocked;
  const draw = useMemo(() => comparison(local ?? "", remote ?? ""), [local, remote]);
  const meta = useMemo(() => path === "meta.json" ? metaRows(local, remote) : null, [path, local, remote]);
  const effect = consequence(conflict);
  // Each version opens on the first change, even one far down the file. The
  // side without the added words opens on the same place.
  const versions = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const box of versions.current?.querySelectorAll<HTMLElement>("pre, dl") ?? []) {
      const change = box.querySelector("[data-sync-change], mark");
      if (change) box.scrollTop += change.getBoundingClientRect().top - box.getBoundingClientRect().top - 48;
    }
  }, [local, remote]);
  async function keep(side: "local" | "remote") {
    if (await sync.resolve(conflict, side) && side === "remote" && PROPOSALS.includes(effect)) proposed();
  }
  function version(side: "local" | "remote", name: string) {
    const value = conflict[side];
    const label = value === null ? t(side === "local" ? "pageSync.deleteRemote" : "pageSync.delete") : side === "local" && remote === null
      ? t("pageSync.recreate") : t("pageSync.keep", { name });
    return <div className="flex min-w-0 flex-col gap-3 rounded-xl bg-app p-4">
      <h4 className="font-semibold">{name}</h4>
      {meta && value !== null ? <MetaFields rows={meta} side={side} name={name} /> : <pre tabIndex={0} aria-label={name} className="max-h-72 flex-1 overflow-auto whitespace-pre-wrap font-mono text-[13px] leading-6">{value ? draw(side === "local") : t(value === null ? "pageSync.absent" : "pageSync.empty")}</pre>}
      {(side === "local" || canImport) && <button className={PAGE_ACTION_BUTTON + " h-auto min-h-10 justify-center"} disabled={sync.busy}
        onClick={() => void keep(side)}>{label}</button>}
    </div>;
  }
  return <section className="@container/conflict space-y-3 border-t border-hairline pt-2">
    <p className="flex items-center gap-2 text-[13px] font-medium text-accent"><GitCompare size={16} />{t("pageSync.file", { path: remote === null || path === "records.json" ? folder + "/" + path : path })}</p>
    <h3 className="text-[18px] font-semibold">{canImport ? t("pageSync.question") : t(blocked ? `pageSync.${blocked}` : missingMeta ? "pageSync.missing_metadata" : path === "records.json" ? "pageSync.excluded" : "pageSync.inactive_file")}</h3>
    <div ref={versions} className="grid gap-3 @min-[420px]/conflict:grid-cols-2">{version("local", "Sagax")}{version("remote", "GitHub")}</div>
    <p className="text-ink-secondary">{t(local === null ? "pageSync.removeEffect" : remote === null ? "pageSync.restoreEffect" : "pageSync.localEffect")} {canImport && t(effect)}</p>
  </section>;
}
