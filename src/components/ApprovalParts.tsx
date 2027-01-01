// Pieces shared by the in-chat approval card and the composer's pending
// approval panel, so both read the same way: an icon, a human title, the
// read or write mark, and the raw tool id + JSON only behind "Details".
import { copyText } from "@/lib/copy-text";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy, Eye, PencilLine, Play, ShieldCheck, Trash2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { isSenderFact } from "./approval-fact-name";
import { RISK_LABEL, type ApprovalRisk } from "@/lib/approval-describe";
import { CardRecordRefs, CardRecordText } from "./CardRecordText";

// #3414: the read or write mark is a quiet word with its icon, in the
// risk's ink, never a filled pill (the reference: color only for a real state)
const RISK_STYLE: Record<ApprovalRisk, string> = {
  read: "text-success",
  write: "text-warning",
  execute: "text-warning",
  destructive: "text-danger",
};

// The risk's icon is looked up when the chip draws, never when this module
// loads. In the release bundle (its shared chunks, since 0.8.205) this module
// can run before the one that defines an icon: a table built here kept
// undefined for "write", and a card for an action that makes changes blanked
// the whole page (React error #130).
function riskIcon(risk: ApprovalRisk): LucideIcon {
  return { read: Eye, write: PencilLine, execute: Play, destructive: Trash2 }[risk];
}

export function RiskChip({ risk }: { risk: ApprovalRisk }) {
  const Icon = riskIcon(risk);
  return (
    <span
      data-risk={risk}
      className={cn("inline-flex shrink-0 items-center gap-1 text-[12px] font-medium", RISK_STYLE[risk])}
    >
      <Icon size={12} aria-hidden="true" />
      {t(RISK_LABEL[risk])}
    </span>
  );
}

/** The compact card's head (#3414), the shape of every ask of the chat
 * (AskCard): an icon, the ask in one line, then one line under it with the
 * read or write mark and what it does. The bot is named in the title only,
 * never again by an avatar. */
export function ApprovalHeading({
  title,
  summary,
  summaryContent,
  risk,
  context,
  aside,
  icon,
}: {
  title: ReactNode;
  summary?: string;
  summaryContent?: ReactNode;
  risk?: ApprovalRisk;
  /** a quiet line on where it comes from (another bot, a parallel task) */
  context?: ReactNode;
  /** right side of the title row (the stepper, the pinned card's controls) */
  aside?: ReactNode;
  /** #3457: the leading mark (a choice card's bell); the shield by default */
  icon?: ReactNode;
}) {
  const line = summary?.trim();
  const summaryRef = useRef<HTMLDivElement>(null);
  // #10168: the dot between the risk and the line is a delimiter, not a mark.
  // When the line folds onto a second row the dot would end the first row
  // alone ("Exécution ·"); it is then left out, and the two rows read clean.
  const [folded, setFolded] = useState(false);
  useLayoutEffect(() => {
    const row = summaryRef.current;
    if (!row) return;
    const measure = () => {
      const chip = row.querySelector<HTMLElement>("[data-risk]");
      const text = row.querySelector<HTMLElement>("[data-approval-line]");
      // the two are centred on their row: only a line that starts under the
      // chip has folded, a shorter chip sitting a few pixels lower has not
      setFolded(Boolean(chip && text && text.offsetTop >= chip.offsetTop + chip.offsetHeight));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [risk, line]);
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span aria-hidden="true" className="flex h-5 shrink-0 items-center text-accent-text">
        {icon ?? <ShieldCheck size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <span dir="auto" className="block break-words text-[14px] font-semibold leading-5 text-ink" data-approval-title="">{typeof title === "string" ? <CardRecordText text={title} /> : title}</span>
        {(risk || line) && (
          <div ref={summaryRef} className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-[13px] leading-5 text-ink-secondary" data-approval-summary="">
            {risk && <RiskChip risk={risk} />}
            {risk && line && !folded && <span aria-hidden="true">·</span>}
            {/* M-20261210-001: the line may quote what runs: its words whole, a record beside them */}
            {line && <div data-approval-line="" className="min-w-0 break-words">
              {summaryContent ?? line}
              <CardRecordRefs text={line} />
            </div>}
          </div>
        )}
        {context}
      </div>
      {aside && <div className="-my-0.5 flex shrink-0 items-center gap-0.5">{aside}</div>}
    </div>
  );
}

/** A value this long, or written on several lines, gets lines of its own. */
const LINE_VALUE_MAX = 80;

/** The one-line head of a floating approval (Grok Bot, #9889): who asks, what
 * and on what, so it can be answered from the line. A long content is bounded
 * and scrolls, its line breaks kept; the chevron opens it whole in the card.
 * Pressing the title brings the transcript's own card back on screen. */
export function ApprovalLineHead({ title, who, summary, risk, command, tool, facts, sender, notes, aside, onJump }: {
  title: ReactNode;
  who?: string;
  summary?: string;
  risk?: ApprovalRisk;
  /** what runs, whole */
  command?: string;
  /** the tool's own name, as the card names it */
  tool?: string;
  /** the arguments, each with its name */
  facts?: ReadonlyArray<readonly [{ text: string; known: boolean }, string]>;
  /** the menu that stands in place of the address of the sender */
  sender?: ReactNode;
  /** why it waits (a held note, the person's rule), the proposal, the details */
  notes?: ReactNode;
  aside?: ReactNode;
  onJump: () => void;
}) {
  const line = summary?.trim();
  // overlay scrollbars hide at rest: the last line fades while more waits below
  const contentRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const node = contentRef.current;
    if (!node) return;
    const read = () => setMore(node.scrollTop + node.clientHeight < node.scrollHeight - 1);
    read();
    node.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    observer?.observe(node);
    return () => {
      node.removeEventListener("scroll", read);
      observer?.disconnect();
    };
  });
  return (
    <div className="flex min-w-0 items-start gap-2" data-approval-line-head="">
      <span aria-hidden="true" className="flex h-5 shrink-0 items-center text-accent-text">
        <ShieldCheck size={15} />
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-5 text-ink-secondary">
        {/* the button lies under the words, so a record named in the title
            stays a chip of its own (CardRecordBoundary) */}
        <div className="relative min-w-0">
          <button type="button" data-approval-reminder="" onClick={onJump} aria-label={t("approval.card.reviewPending")} title={t("approval.card.reviewPending")}
            className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" />
          <span className="pointer-events-none relative block min-w-0 break-words">
            {risk && <><RiskChip risk={risk} /> </>}
            {who && <span>{who} · </span>}
            <span dir="auto" className="font-semibold text-ink" data-approval-title="">{title}</span>
          </span>
        </div>
        {Boolean(line || command || tool || facts?.length) && (
          <div ref={contentRef} data-more={more ? "below" : undefined} className="menu-scroll max-h-[min(7.5rem,18dvh)] min-w-0 overflow-y-auto overscroll-contain break-words" data-approval-line-content="">
            {line && <div data-approval-summary="">{line}<CardRecordRefs text={line} /></div>}
            {command && <code className="block min-w-0 whitespace-pre-wrap break-all font-mono text-[12px]" data-approval-command="">{command}</code>}
            {command && <CardRecordRefs text={command} className="flex flex-wrap items-center gap-1" />}
            {tool && (
              <span data-approval-line-tool="" className="me-2.5">
                <span className="text-ink-tertiary">{t("approval.line.factName", { name: t("approval.details.tool") })}</span> <span className="break-all font-mono text-[12px]">{tool}</span>{" "}
              </span>
            )}
            {facts?.map(([name, value]) => (
              <span key={name.text} data-approval-fact="" className={value.includes("\n") || value.length > LINE_VALUE_MAX ? "block whitespace-pre-wrap" : "me-2.5"}>
                <span className="text-ink-tertiary">{t("approval.line.factName", { name: name.known ? name.text : name.text.charAt(0).toLocaleUpperCase() + name.text.slice(1) })}</span> {sender && isSenderFact(name) ? sender : <>{value}<CardRecordRefs text={value} /></>}{" "}
              </span>
            ))}
          </div>
        )}
        {notes}
      </div>
      {aside && <div className="-my-0.5 flex shrink-0 items-center gap-0.5">{aside}</div>}
    </div>
  );
}

const JSON_TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

/** Pretty JSON with keys, strings, numbers and literals colored. Plain
 * text (a command) passes through uncolored. */
export function JsonText({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(JSON_TOKEN)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const [whole, str, colon, literal, number] = match;
    if (str !== undefined) {
      out.push(<span key={index++} className={colon ? "text-accent" : "text-success"}>{str}</span>);
      if (colon) out.push(colon);
    } else if (literal !== undefined) {
      out.push(<span key={index++} className="text-danger">{literal}</span>);
    } else if (number !== undefined) {
      out.push(<span key={index++} className="text-warning">{number}</span>);
    } else {
      out.push(whole);
    }
    last = at + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(text).then((result) => { if (result === "copied") setCopied(true); });
      }}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-ink-secondary hover:bg-control hover:text-ink"
    >
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      {copied ? t("approval.details.copied") : t("approval.details.copy")}
    </button>
  );
}

/** "See technical details": collapsed by default, it holds the tool id,
 * its server and the arguments as colored, scrollable JSON. */
export function TechnicalDetails({
  tool,
  server,
  args,
  text,
  defaultOpen = false,
  argsLabel,
}: {
  tool?: string;
  server?: string;
  args?: string;
  /** #4438: plain raw words behind a card (a tool's own error), shown as
   * they are under the same fold; the card's text says it in plain words. */
  text?: string;
  defaultOpen?: boolean;
  /** aria-label of the arguments block */
  argsLabel?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!tool && !args && !text) return null;
  const request = Boolean(tool || args);
  return (
    <div className="mt-2" data-technical-details={open ? "open" : "closed"}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-1 rounded-md py-0.5 text-[12.5px] text-ink-secondary hover:text-ink"
      >
        <ChevronDown size={13} aria-hidden="true" className={cn("transition-transform", open ? "rotate-0" : "-rotate-90")} />
        {request
          ? (open ? t("approval.details.hideFull") : t("approval.details.viewFull"))
          : (open ? t("approval.details.hide") : t("approval.details.show"))}
      </button>
      {open && (
        <div className="mt-1.5 rounded-xl border border-hairline/40 bg-inset px-3 py-2">
          {text && <p className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-ink">{text}</p>}
          {request && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px]">
            {tool && (
              <>
                <dt className="text-ink-secondary">{t("approval.details.tool")}</dt>
                <dd className="min-w-0 break-all font-mono text-ink">{tool}</dd>
              </>
            )}
            {server && (
              <>
                <dt className="text-ink-secondary">{t("approval.details.server")}</dt>
                <dd className="min-w-0 break-all font-mono text-ink">{server}</dd>
              </>
            )}
          </dl>}
          {args && (
            <>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[12px] text-ink-secondary">{t("approval.details.arguments")}</span>
                <CopyButton text={args} />
              </div>
              <pre
                tabIndex={0}
                aria-label={argsLabel ?? t("approval.aria.details")}
                className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-ink"
              >
                <JsonText text={args} />
              </pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}
