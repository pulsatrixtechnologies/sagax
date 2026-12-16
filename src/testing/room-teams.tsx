// Isolated verification page for a room's "@" list with the viewer's team
// rows (Refs #5722, mockup A): the real ComposerMentionMenu, the full list
// and a filtered one. Not shipped in the app. ?skin=<id>&lang=<en|fr>
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider } from "../state/store";
import { ComposerMentionMenu } from "../components/Composer.tsx-parts/ComposerMentionMenu";
import { setLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import type { Bot } from "../state/store";
import type { MentionChoice } from "../components/Composer.tsx-parts/types";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
setLocale(params.get("lang") === "fr" ? "fr" : "en");

const bot = (id: string, name: string, title: string, section?: string): Bot =>
  ({ id, name, title, section, threadId: `${id}:main` }) as unknown as Bot;

const choices: MentionChoice[] = [
  { id: "__everyone__", name: "everyone" },
  { id: "bot-vesta", name: "Vesta", bot: bot("bot-vesta", "Vesta", "Seller", "Ventes") },
  { id: "bot-nova", name: "Nova", bot: bot("bot-nova", "Nova", "Support agent", "Ventes") },
  { id: "team:ventes", name: "Ventes", team: { name: "Ventes", count: 2 } },
];

function List({ candidates }: { candidates: MentionChoice[] }) {
  return (
    <div className="relative">
      <ComposerMentionMenu
        className="!static"
        listRef={createRef()}
        candidates={candidates}
        highlight={0}
        roomPeopleCount={2}
        mentionEveryoneCount={2}
        onPick={() => {}}
        onHighlight={() => {}}
      />
    </div>
  );
}

function Fixture() {
  return (
    <div className="flex gap-10 bg-app p-8 text-ink">
      <List candidates={choices} />
      <List candidates={[choices[0]!, choices[1]!, choices[3]!]} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StoreProvider><Fixture /></StoreProvider>,
);