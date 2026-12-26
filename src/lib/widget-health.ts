// What a widget says about itself to the app around it (#10172): that its
// script threw, and which sides of it hold more than its frame shows. The
// frame is sandboxed, so the app can read neither from outside. A plain
// script of ours, first in the document (buildWidgetDocument's `bridge`).

export const WIDGET_HEALTH_MESSAGE = "sagax-widget-health";

export interface WidgetEdges { left: boolean; right: boolean }
export type WidgetHealth = { crashed: boolean } | { edges: WidgetEdges };

/** One message of the frame, or null when it is another kind or a broken one. */
export function readWidgetHealth(data: unknown): WidgetHealth | null {
  if (!data || typeof data !== "object") return null;
  const record = data as { type?: unknown; crashed?: unknown; left?: unknown; right?: unknown };
  if (record.type !== WIDGET_HEALTH_MESSAGE) return null;
  if (typeof record.crashed === "boolean") return { crashed: record.crashed };
  return typeof record.left === "boolean" && typeof record.right === "boolean" ? { edges: { left: record.left, right: record.right } } : null;
}

/** The fade that says more is there on a side, or nothing when all is shown. A
 * mask and not a tint: the bubble under a widget has a tone per skin. */
export function widgetEdgeMask({ left, right }: WidgetEdges): string | undefined {
  if (!left && !right) return undefined;
  return `linear-gradient(to right,${left ? "transparent,#000 36px" : "#000"},${right ? "#000 calc(100% - 36px),transparent" : "#000"})`;
}

// "ResizeObserver loop" is a browser notice sent as an error, never a crash.
// A kit table scrolls in its own box: it fades there, by widgetEdgeMask's
// rule, written again because a minified function cannot be quoted here.
export const WIDGET_HEALTH = `(function(){var up=parent,crashed=false,last="";
function say(m){m.type=${JSON.stringify(WIDGET_HEALTH_MESSAGE)};up.postMessage(m,"*")}
function empty(){var b=document.body;if(!b)return true;if(b.innerText.trim())return false;
return !Array.prototype.some.call(b.querySelectorAll("*"),function(n){var r=n.getBoundingClientRect();return r.width>0&&r.height>0})}
function crash(e){if(crashed||/ResizeObserver loop/.test(e&&e.message||""))return;crashed=e.type==="error"&&(document.readyState==="loading"||empty());say({crashed:crashed})}
addEventListener("error",crash);addEventListener("unhandledrejection",crash);
function sides(s){var room=s.scrollWidth-s.clientWidth,x=s.scrollLeft;if(getComputedStyle(s).direction==="rtl")x+=room;return{left:room>1&&x>1,right:room>1&&x<room-1}}
function mask(e){return e.left||e.right?"linear-gradient(to right,"+(e.left?"transparent,#000 36px":"#000")+","+(e.right?"#000 calc(100% - 36px),transparent":"#000")+")":""}
function look(){var s=document.scrollingElement;if(!s)return;var e=sides(s),k=e.left+"|"+e.right;if(k!==last){last=k;say(e)}
document.querySelectorAll(".table-wrap").forEach(function(t){var m=mask(sides(t));if(t.dataset.fade!==m){t.dataset.fade=m;t.style.maskImage=m}})}
addEventListener("scroll",look,{passive:true,capture:true});addEventListener("load",look);
addEventListener("DOMContentLoaded",function(){look();if(typeof ResizeObserver!=="undefined"&&document.body){var o=new ResizeObserver(look);o.observe(document.documentElement);o.observe(document.body)}});setTimeout(look,500)})();`;
