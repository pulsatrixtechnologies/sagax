import type { WidgetNode } from "./widget-node.ts";

export type StockWords = Record<"widget.product.inStock" | "widget.product.outOfStock", string>;

export function productsIn(node: WidgetNode): WidgetNode[] {
  return node.type === "Product" ? [node] : node.children?.flatMap(productsIn) ?? [];
}

// Node ids restart on each card. A link distinguishes variants with the same
// name, and different stores or currencies can offer the same item.
export function offerKey(node: WidgetNode): string {
  return JSON.stringify([node.url, node.store, node.currency, node.title, node.price]);
}

/** A tool call echoed in assistant prose is never an audio transcript. */
export function rawProductWidget(text: string): boolean {
  return /"type"\s*:\s*"(?:Card|Carousel|Product)"|\bshow_widget\s*[({]/.test(text);
}

export function spokenProducts(products: WidgetNode[], words: StockWords): string {
  const lines = new Map<string, string>();
  for (const product of products) {
    const { title, price, currency, inStock } = product;
    if (typeof title !== "string" || !title.trim()) continue;
    const amount = typeof price === "string" ? [price.replace(/\.00$/, ""), currency].filter(Boolean).join(" ") : "";
    const stock = typeof inStock === "boolean" ? words[inStock ? "widget.product.inStock" : "widget.product.outOfStock"] : "";
    lines.set(offerKey(product), [title, amount, stock].filter(Boolean).join(", ") + ".");
  }
  return [...lines.values()].join(" ");
}
