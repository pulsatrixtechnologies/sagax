/** Gallery of a fenced code block in a reply: file name or language, copy
 * and wrap on the header, save in the menu, line numbers, marked lines, and
 * a fold after 16 lines. Not shipped in the app.
 * ?skin=<id>&lang=<code> */
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ChatMarkdown, CODE_BUBBLE_COLLAPSE_LINES } from "../components/ChatMarkdown";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
const skin: SkinId = skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin();
applySkin(skin);
await loadLocale(params.get("lang") ?? "en");

const titled = [
  "The refresh reads the open tickets, then flags the ones still waiting.",
  "",
  "```ts title=\"refresh-tickets.ts\" {9-12}",
  "import { board } from \"./board\";",
  "import { notify } from \"./notify\";",
  "",
  "export async function refreshTickets(owner: string) {",
  "  const open = await board.list({ status: \"open\", owner });",
  "  const waiting = await board.list({ status: \"waiting\", owner });",
  "  const rows = [...open, ...waiting];",
  "",
  "  for (const ticket of rows) {",
  "    const age = Date.now() - ticket.updatedAt;",
  "    if (age < 60 * 60 * 1000) continue;",
  "    await notify(ticket.id, \"still open\");",
  "  }",
  "",
  "  return rows.length;",
  "}",
  "",
  "export const DEFAULT_OWNER = \"desk\";",
  "export const MAX_AGE_MS = 60 * 60 * 1000;",
  "export const BOARD = \"service\";",
  "```",
].join("\n");

const bare = [
  "```ts",
  "const summary = tickets.map((ticket) => `${ticket.id} ${ticket.subject} ${ticket.owner} ${ticket.status}`).join(\" | \");",
  "```",
].join("\n");

const narrowTitled = [
  "```ts title=\"refresh-tickets.ts\"",
  "const summary = tickets.map((ticket) => `${ticket.id} ${ticket.subject} ${ticket.owner} ${ticket.status}`).join(\" | \");",
  "```",
].join("\n");

const diagram = [
  "The lamps along the harbor.",
  "",
  "```mermaid",
  "flowchart LR",
  "  Lamp-->Harbor",
  "```",
].join("\n");

function Bubble({ width, label, children }: { width: string; label: string; children: ReactNode }) {
  return (
    <section data-capture={label} className="bg-app p-4 text-ink" style={{ width }}>
      <div className="w-fit max-w-full rounded-[18px] bg-bubble-bot px-3 py-[7px] text-[13px] leading-5 text-ink" data-chat-bubble>
        {children}
      </div>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div data-gallery data-skin={skin} className="flex w-fit flex-col gap-6 bg-app">
      <Bubble width="720px" label="desktop">
        <ChatMarkdown text={titled} collapseCodeAfter={CODE_BUBBLE_COLLAPSE_LINES} />
      </Bubble>
      <Bubble width="300px" label="narrow-language">
        <ChatMarkdown text={bare} collapseCodeAfter={CODE_BUBBLE_COLLAPSE_LINES} />
      </Bubble>
      <Bubble width="300px" label="narrow-file">
        <ChatMarkdown text={narrowTitled} collapseCodeAfter={CODE_BUBBLE_COLLAPSE_LINES} />
      </Bubble>
      <Bubble width="720px" label="diagram">
        <ChatMarkdown text={diagram} />
      </Bubble>
    </div>
  </StrictMode>,
);
