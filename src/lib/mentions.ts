import { t } from "./i18n";
import { MAUS_COLORS, type MausColor } from "./mascot";
import { isMentionBoundary, isMentionNameContinuation, everyoneTagAt } from "../../shared/mention-boundary";

/** `person`: a person of the room, not a bot (#1130): the tag is drawn as a
 * chip. `me`: that person is the viewer, so the chip stands out. */
export type MentionPeer = { name: string; hidden?: boolean; color?: MausColor; person?: boolean; me?: boolean };
export type MentionRange = { start: number; end: number; color?: string; person?: boolean; me?: boolean };

/** Compare the roster by the fields that change how mentions render. */
export function samePeers(previous: readonly MentionPeer[], next: readonly MentionPeer[]): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  return previous.every((peer, index) => {
    const other = next[index]!;
    return peer.name === other.name && peer.hidden === other.hidden && peer.color === other.color && peer.person === other.person && peer.me === other.me;
  });
}

/** The class list of one decorated mention. */
export function mentionClassName(range: Pick<MentionRange, "person" | "me">): string {
  return range.person ? `mention-highlight mention-person${range.me ? " mention-me" : ""}` : "mention-highlight";
}

/** Filter the composer's mention roster without silently truncating it.
 * Large rooms stay fully reachable; the picker itself owns scrolling. */
export function mentionChoicesForQuery<T extends { name: string }>(pool: readonly T[], query: string): T[] {
  const normalized = query.trim().toLowerCase();
  // "@Scout " is a completed tag, not a new search. Closing here lets Enter
  // send instead of selecting the same bot again.
  if (query.endsWith(" ") && pool.some((choice) => choice.name.toLowerCase() === normalized)) return [];
  return pool.filter((choice) => !normalized || choice.name.toLowerCase().includes(normalized));
}

/** Second line of a mention row. A bot shows its title. @everyone shows how
 * many bots that tag reaches. Filtering stays on the name alone. */
export type MentionRowDetail =
  | { kind: "bot"; title: string }
  | { kind: "everyone"; count: number }
  /** A person in the room: tagging them notifies them. */
  | { kind: "person" }
  /** @all, in a room that lets it notify every person in it. */
  | { kind: "all"; count: number }
  /** The viewer's team in this room (Refs #5722): how many of its bots are here. */
  | { kind: "team"; count: number }
  /** A connected app this bot may already use. */
  | { kind: "app" };

export function mentionRowDescription(detail: MentionRowDetail): string {
  switch (detail.kind) {
    case "bot":
      return detail.title.trim();
    case "everyone":
      return detail.count === 1
        ? t("composer.mention.everyoneOne")
        : t("composer.mention.everyoneMany", { count: detail.count });
    case "person":
      return t("composer.mention.personDetail");
    case "app":
      return t("composer.mention.appDetail");
    case "all":
      return detail.count === 1
        ? t("composer.mention.allOne")
        : t("composer.mention.allMany", { count: detail.count });
    case "team":
      return detail.count === 1
        ? t("composer.mention.teamOne")
        : t("composer.mention.teamMany", { count: detail.count });
    default: {
      const unreachable: never = detail;
      return unreachable;
    }
  }
}

/** Display word-start, longest-name matches without coloring Unicode prefixes.
 * Keep offsets in the original string so casing and Unicode remain intact. */
export function mentionRanges(text: string, peers: readonly MentionPeer[], everyone = false): MentionRange[] {
  const candidates = peers.filter((p) => !p.hidden && p.name.trim())
    .sort((a, b) => b.name.length - a.name.length);
  const ranges: MentionRange[] = [];
  let at = -1;
  while ((at = text.indexOf("@", at + 1)) !== -1) {
    const rest = text.slice(at + 1);
    // @everyone (or its equivalent @all) is one tag, never a bot's color or
    // identity (Refs #5722).
    const everyoneEnd = everyone ? everyoneTagAt(text, at) : undefined;
    if (everyoneEnd !== undefined) {
      ranges.push({ start: at, end: everyoneEnd });
      at = everyoneEnd;
      continue;
    }
    if (!isMentionBoundary(text, at)) continue;
    const peer = candidates.find(({ name }) => rest.slice(0, name.length).toLowerCase() === name.toLowerCase()
      && !isMentionNameContinuation(rest.slice(name.length)));
    const length = peer?.name.length;
    if (length === undefined) continue;
    // Only palette values enter CSS. @everyone has no individual bot identity.
    const color = peer?.color && Object.hasOwn(MAUS_COLORS, peer.color) ? MAUS_COLORS[peer.color] : undefined;
    ranges.push({
      start: at,
      end: at + length + 1,
      ...(color ? { color } : {}),
      ...(peer?.person ? { person: true } : {}),
      ...(peer?.person && peer.me ? { me: true } : {}),
    });
    at += length;
  }
  return ranges;
}

type MarkdownNode = {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: { hName: string; hProperties: { className: string; style?: string } };
};

/** Transform text nodes only: links, code and image metadata stay untouched. */
export function remarkMentions({ peers, everyone = false }: { peers: readonly MentionPeer[]; everyone?: boolean }) {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode) => {
      if (!node.children || ["link", "linkReference", "code", "inlineCode"].includes(node.type)) return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || !child.value) { visit(child); return [child]; }
        const text = child.value;
        const ranges = mentionRanges(text, peers, everyone);
        if (!ranges.length) return [child];
        const result: MarkdownNode[] = [];
        let end = 0;
        for (const range of ranges) {
          if (range.start > end) result.push({ type: "text", value: text.slice(end, range.start) });
          result.push({ type: "mention", data: { hName: "span", hProperties: {
            className: mentionClassName(range),
            ...(range.color ? { style: `--mention-color:${range.color}` } : {}),
          } },
            children: [{ type: "text", value: text.slice(range.start, range.end) }] });
          end = range.end;
        }
        if (end < text.length) result.push({ type: "text", value: text.slice(end) });
        return result;
      });
    };
    visit(tree);
  };
}
