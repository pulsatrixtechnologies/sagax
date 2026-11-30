/** Isolated gallery for Playwright screenshots of bot mascots at the sizes
 * the sidebar (44, still) and the bot panel and editor (96 to 160) draw
 * them. Not shipped in the app. ?skin=<id>&still=1 draws every size still,
 * as the sidebar does.
 * ?fill=1 draws every mascot with the sidebar tile's and the panel's fill
 * rule (BotAvatar fillBox), so the one size rule can be measured as it shows
 * on a real surface (scripts/capture/mascot-one-size.mjs).
 * ?sizes=44,60,144 picks the columns, ?only=shape-circle,owl picks the rows.
 * Every avatar sits in a frame three times its box, its box centred: a
 * drawing that spills past its box (the characters draw with
 * overflow: visible) and a mascot laid out larger than its box (the fill)
 * are both measured whole, never clipped by the frame. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { MASCOT_CHARACTERS, MASCOT_SHAPES, type MascotLook } from "../../shared/mascot-look";
import { type Bot } from "../state/store";
import { BotAvatar } from "../components/Avatar";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const still = params.get("still") === "1";
const fill = params.get("fill") === "1";
const SIZES = (params.get("sizes") ?? "44,60,96,112,128,144,160").split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0);
const ONLY = (params.get("only") ?? "").split(",").filter(Boolean);

const COLORS = ["blue", "green", "orange", "purple", "pink", "teal", "red", "yellow"] as const;

/** The bot's own picture, as the app stores one (an attachment path, and the
 * gallery's stand-in answers it, vite.gallery.config.ts). */
const PICTURE = "/api/attachments/gallery-portrait.png";

const bot = (id: string, look: MascotLook | null, color: string, picture = false): Bot =>
  ({
    id,
    threadId: `t-${id}`,
    name: id,
    title: "",
    description: "",
    notifications: true,
    color,
    unread: false,
    mascotLook: look,
    ...(picture ? { avatarUrl: PICTURE, avatarCrop: "circle" } : {}),
    messages: [],
    tasks: [],
  }) as unknown as Bot;

const allRows: { id: string; look: MascotLook | null; color: string; picture?: boolean }[] = [
  ...MASCOT_SHAPES.map((shape, i) => ({ id: `shape-${shape}`, look: { character: "shape", shape } as MascotLook, color: COLORS[i % COLORS.length] })),
  ...MASCOT_CHARACTERS.filter((c) => c !== "shape").map((character, i) => ({ id: character, look: { character } as MascotLook, color: COLORS[i % COLORS.length] })),
  // the two ways a person's own picture shows: cropped to a disc, and square
  { id: "picture-circle", look: null, color: "blue", picture: true },
  { id: "picture-square", look: { character: "shape" } as MascotLook, color: "blue", picture: true },
];
const rows = ONLY.length ? allRows.filter((row) => ONLY.includes(row.id)) : allRows;

function Gallery() {
  return (
    <div className="min-h-screen bg-app p-6 text-ink">
      <table>
        <thead>
          <tr>
            <th />
            {SIZES.map((size) => (
              <th key={size} className="px-3 pb-2 text-left text-xs text-ink-secondary">
                {size}px{fill ? " filled" : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-row={row.id}>
              <td className="pr-4 text-xs text-ink-secondary">{row.id}</td>
              {SIZES.map((size) => (
                <td key={size} className="p-3 align-middle">
                  <span
                    data-mascot-frame=""
                    data-mascot-type={row.id}
                    data-mascot-size={size}
                    data-mascot-fill={fill ? "1" : undefined}
                    className="relative block"
                    style={{ width: size * 3, height: size * 3 }}
                  >
                    <span className="absolute block" style={{ left: size, top: size, width: size, height: size }}>
                      <BotAvatar bot={bot(row.id, row.look, row.color, row.picture)} size={size} animated={!still && size > 60} fillBox={fill} />
                    </span>
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
