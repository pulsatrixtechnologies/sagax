// A bot's own computer order (D-20261207-056). The list is a selection.
// Follows your order is an empty list. The computer field stays the mirror.
import { CLOUD_TOKEN, COMPUTERS_TOKEN, VM_TOKEN, cleanBotOrderTokens, computerFromOrder, effectiveBotOrder } from "../../../shared/computer-order";
import { moveOrderToken } from "../remote-session/computer-order-rows";

export interface BotOrderPatch {
  computer: "cloud" | "vm" | "local" | null;
  computerOrder: string[] | null;
}

/** The rows to draw. Null: the bot follows the person's order. Off reads the same. */
export function shownBotOrder(bot: { computer?: string | null; computerOrder?: readonly string[] | null }): string[] | null {
  return effectiveBotOrder(bot);
}

/** What this server may show and save. An organization turn walks the full
 * order. A solo turn reads only the computer mirror, so a stored fallback
 * is not drawn and is not offered as if the turn would follow it. */
export function orderForServer(order: readonly string[] | null, organization: boolean): string[] | null {
  if (organization || !order) return order ? [...order] : null;
  const place = computerFromOrder(order);
  if (place === "cloud") return [CLOUD_TOKEN];
  if (place === "vm") return [VM_TOKEN];
  if (place === "local") return [COMPUTERS_TOKEN];
  return null;
}

export function botOrderTokenKey(token: string): "botOrder.computers" | "place.vm" | "botOrder.cloud" | null {
  if (token === COMPUTERS_TOKEN) return "botOrder.computers";
  if (token === VM_TOKEN) return "place.vm";
  if (token === CLOUD_TOKEN) return "botOrder.cloud";
  return null;
}

/** Included labels joined by the separator. Later labels start in lowercase. */
export function botOrderSummary(order: readonly string[], label: (token: string) => string, separator: string): string {
  return order.map(label).filter((part) => part.length > 0).map((part, index) => index === 0 ? part : part.charAt(0).toLocaleLowerCase() + part.slice(1)).join(separator);
}

export function patchForBotOrder(order: readonly string[] | null): BotOrderPatch {
  const cleaned = cleanBotOrderTokens(order ?? []);
  if (!cleaned.length) return { computer: null, computerOrder: null };
  return { computer: computerFromOrder(cleaned) ?? null, computerOrder: cleaned };
}

/** One place, the mirror a solo turn reads. Checking another place replaces it. */
function toggleSinglePlace(order: readonly string[] | null, token: string): BotOrderPatch {
  const current = orderForServer(order, false) ?? [];
  if (current.includes(token)) return patchForBotOrder(current.filter((item) => item !== token));
  return patchForBotOrder([token]);
}

/** Toggle one token. The last included token, unchecked, follows the person's order again.
 * Leaving that row: cloud starts with your computers after it when cloud is offered.
 * `single`: a solo server, one place and no fallback. */
export function toggleBotOrderToken(order: readonly string[] | null, token: string, cloudOffered: boolean, single = false): BotOrderPatch {
  if (single) return toggleSinglePlace(order, token);
  const current = cleanBotOrderTokens(order ?? []);
  if (!current.length) {
    if (token === VM_TOKEN) return patchForBotOrder([VM_TOKEN]);
    if (token === CLOUD_TOKEN) return patchForBotOrder(cloudOffered ? [CLOUD_TOKEN, COMPUTERS_TOKEN] : [COMPUTERS_TOKEN]);
    if (token === COMPUTERS_TOKEN) return patchForBotOrder(cloudOffered ? [COMPUTERS_TOKEN, CLOUD_TOKEN] : [COMPUTERS_TOKEN]);
    return patchForBotOrder([token]);
  }
  if (current.includes(token)) return patchForBotOrder(current.filter((item) => item !== token));
  return patchForBotOrder([...current, token]);
}

export function moveBotOrderToken(order: readonly string[], token: string, to: number): BotOrderPatch {
  return patchForBotOrder(moveOrderToken(order, token, to));
}
