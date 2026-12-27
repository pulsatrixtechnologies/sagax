import { Bot, Check, Scan, X } from "lucide-react";
import { t } from "@/lib/i18n";
import { BoardItems } from "./BoardItems";
import { Preview } from "./BoardArt";
import type { Shapes } from "./board-geometry";
import type { Proposal } from "./use-board";

export function BoardReview({ name, request, shapes, proposal, stale, moved, accept, reject }: {
  name: string; request: string; shapes: Shapes; proposal: Proposal; stale: boolean; moved?: string;
  accept(): void; reject(): void;
}) {
  const ids = proposal.map(op => op.shapeId);
  return <aside className="flex min-h-0 flex-col border-pane-edge bg-app max-sm:max-h-[50dvh] max-sm:border-t sm:w-[min(380px,36vw)] sm:border-l motion-safe:animate-panel-in">
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4 max-sm:flex-auto">
      {stale ? <BoardItems items={{
        error: <p role="alert" className="rounded-xl border border-pane-edge p-3 text-warning">{moved ? t("pages.board.moved",{name,person:moved}) : t("pages.board.stale",{ name })}</p>,
        again: <button className="ui-button self-center" onClick={reject}><Scan size={16}/>{t("pages.board.again")}</button>,
      }}/> : <>
        <BoardItems items={{
          review: <h2 className="flex items-center gap-2 text-base font-medium"><Bot size={26} className="rounded-lg bg-hover p-1"/>{t("pages.board.review",{ name })}</h2>,
          only: <p className="text-ink-secondary">{t(ids.length === 1 ? "pages.board.only" : "pages.board.several")}</p>,
          request: <p className="max-h-24 shrink-0 overflow-auto rounded-xl border border-pane-edge bg-raised p-2.5 break-words whitespace-pre-wrap">{request}</p>,
        }}/>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-1">
          <BoardItems items={Object.fromEntries(["before","after"].map((key,i) => [key,
            <figure><figcaption className="mb-1 text-ink-secondary">{t(i ? "pages.board.after" : "pages.board.before")}</figcaption>
              <Preview shapes={shapes} ids={ids} proposal={proposal} after={!!i}/></figure>]))}/>
        </div>
      </>}
    </div>
    {!stale && <div role="group" aria-label={t("pages.board.actions")} className="grid grid-cols-2 gap-2 border-t border-pane-edge p-4 pt-3 [&_button]:h-11">
      <BoardItems items={{
        reject: <button className="ui-button" onClick={reject}><X size={16}/>{t("pages.board.reject")}</button>,
        accept: <button className="ui-button ui-button-primary" onClick={accept}><Check size={16}/>{t("pages.board.accept")}</button>,
      }}/>
    </div>}
  </aside>;
}
