import { GitCompare } from "lucide-react";
import { useMemo } from "react";
import { lineDiff } from "../../shared/line-diff";
import { t } from "@/lib/i18n";
import { PAGE_ACTION_BUTTON } from "./content-page";
import type { Conflict, Sync } from "./usePageSync";

// Keep long common stretches in single text nodes. The shared diff bounds
// the work on the remaining lines, even for a complete rewrite.
function comparison(left: string, right: string) {
  let start = 0;
  let end = 0;
  const limit = Math.min(left.length, right.length);
  while (start < limit && left[start] === right[start]) start++;
  while (end < limit - start && left[left.length - end - 1] === right[right.length - end - 1]) end++;
  const middle = (text: string) => text.slice(start, text.length - end);
  const lines = lineDiff(middle(left), middle(right));
  return (local: boolean) => {
    const text = local ? left : right;
    const shown = lines.filter(line => !line.startsWith(local ? "+" : "-"));
    const tone = local ? "bg-accent/20 text-ink" : "bg-success/20 text-ink";
    return <>{text.slice(0, start)}{shown.map((line, i) => {
      const content = (i ? "\n" : "") + line.slice(1);
      return line.startsWith(" ") ? content : <mark key={i} className={tone}>{content}</mark>;
    })}{text.slice(text.length - end)}</>;
  };
}

function clearsRecords(remote: string | null) {
  if (remote === null) return true;
  try {
    return Object.values(JSON.parse(remote)).every(group =>
      group && typeof group === "object" && !Array.isArray(group) && !Object.keys(group).length);
  } catch { return false; }
}

function consequence({ path, remote }: Conflict) {
  if (path === "records.json") return t(clearsRecords(remote) ? "pageSync.clearEffect" : "pageSync.replaceEffect");
  if (path === "meta.json") return t("pageSync.metaEffect");
  return t(remote === null ? "pageSync.deleteEffect" : "pageSync.remoteEffect");
}

export function PageSyncConflict({ conflict, sync }: { conflict: Conflict; sync: Sync }) {
  const { local, remote, path, folder } = conflict;
  const draw = useMemo(() => comparison(local ?? "", remote ?? ""), [local, remote]);
  function version(side: "local" | "remote", name: string) {
    const value = conflict[side];
    const label = value === null ? t("pageSync.delete") : side === "local" && remote === null
      ? t("pageSync.recreate") : t("pageSync.keep", { name });
    return <div className="flex min-w-0 flex-col gap-3 rounded-xl bg-app p-4">
      <h4 className="font-semibold">{name}</h4>
      <pre tabIndex={0} aria-label={name} className="max-h-72 flex-1 overflow-auto whitespace-pre-wrap font-mono text-[13px] leading-6">{value ? draw(side === "local") : t(value === null ? "pageSync.absent" : "pageSync.empty")}</pre>
      <button className={PAGE_ACTION_BUTTON + " h-auto min-h-10 justify-center"} disabled={sync.busy}
        onClick={() => void sync.resolve(conflict, side)}>{label}</button>
    </div>;
  }
  return <section className="@container/conflict space-y-3 border-t border-hairline pt-2">
    <p className="flex items-center gap-2 text-[13px] font-medium text-accent"><GitCompare size={16} />{t("pageSync.file", { path: remote === null || path === "records.json" ? folder + "/" + path : path })}</p>
    <h3 className="text-[18px] font-semibold">{t("pageSync.question")}</h3>
    <div className="grid gap-3 @min-[420px]/conflict:grid-cols-2">{version("local", "Sagax")}{version("remote", "GitHub")}</div>
    <p className="text-ink-secondary">{t(local === null ? "pageSync.removeEffect" : remote === null ? "pageSync.restoreEffect" : "pageSync.localEffect")} {consequence(conflict)}</p>
  </section>;
}
