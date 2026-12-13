import { offerKey, productsIn } from "../../shared/spoken-products.ts";
import { widgetToText, type WidgetNode } from "../../shared/widget.ts";
import type { AgentCardStore } from "./chat-card-types.ts";

/** Only the normal widget writer publishes cards. Look up previous offers
 * in the originating thread so replay also works after a reconnect. */
export function callProducts(store: AgentCardStore, threadId: string, root: WidgetNode, owner?: string) {
  if (!productsIn(root).length) return;
  const rows = store.messagesFor(threadId);
  const turn = rows.findLast(row => row.role === "user" && (owner === undefined || row.id === owner));
  if (!turn || !(turn.voiceCall || turn.via === "call")) return;
  const seen = new Map<string, string>();
  for (const row of rows) {
    if (row.requestMessageId !== turn.id || !row.widget || row.from) continue;
    for (const product of productsIn(row.widget.root)) seen.set(offerKey(product), row.id);
  }
  let replay: string | undefined;
  let removed = false;
  function keep(node: WidgetNode): boolean {
    if (node.type === "Product") {
      const key = offerKey(node);
      if (!seen.has(key)) {
        seen.set(key, "");
        return true;
      }
      replay ||= seen.get(key);
      removed = true;
      return false;
    }
    if (node.children) node.children = node.children.filter(keep);
    return node.type !== "Carousel" || Boolean(node.children?.length);
  }
  keep(root);
  if (replay && !productsIn(root).length) return { replay };
  return { requestMessageId: turn.id, text: removed ? widgetToText(root) : undefined };
}
