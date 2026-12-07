// What every sample page of the gallery shares (#6419): one seeded generator,
// the formatters, a virtual list, a canvas helper and the base CSS. A sample
// is one self-contained document, so this is inlined in each of them; a copy
// carries it and the person edits it like the rest of the page.
//
// The pages run in the published-page sandbox: no network, no font to fetch,
// inline scripts only. Colours are tokens written with light-dark(), which
// follows the colour scheme the frame is given (the app's theme in a preview,
// the reader's system on a link), so a page never reads the theme itself.
//
// The scripts are plain strings (String.raw): no backtick and no dollar-brace
// inside them.

/** The base rules every sample starts from. By default the names a sample
 * paints with (--bg, --panel, --ink, --quiet, --line, --brand) point at the
 * application's tokens. `html[data-appearance="own"]` in the sample puts its
 * own palette back. */
export const KIT_CSS = String.raw`
:root{--bg:var(--background);--panel:var(--card);--ink:var(--foreground);--quiet:var(--muted-foreground);--line:var(--border);--brand:var(--primary);--on-brand:var(--primary-foreground);--bad:var(--destructive);--red:var(--destructive);--late:var(--destructive);--warn:var(--warning);--gold:var(--warning);--sun:var(--warning);--wait:var(--warning);--good:var(--success);--ok:var(--success);--sage:var(--success);--bar:var(--chart-1);--cell:var(--secondary);--soft:var(--secondary);--shade:color-mix(in srgb,var(--background) 60%,transparent);--focus:var(--ring);--cond:var(--font-sans);--mono:var(--font-mono);--serif:var(--font-sans);--plum:var(--chart-4);--fail:var(--chart-4);--silent:var(--muted-foreground);--dim:var(--muted);--grid:color-mix(in srgb,var(--foreground) 8%,transparent);--shadow:color-mix(in srgb,var(--foreground) 12%,transparent)}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;padding:0;max-width:none;background:var(--bg);color:var(--ink);font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
button,input,select{font:inherit;color:inherit}
button{cursor:pointer}
:focus{outline:none}
:focus-visible{outline:2px solid var(--focus,var(--brand));outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.sample-mark{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.sample-mark::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
canvas{display:block;max-width:100%}
.vhost{overflow:auto;position:relative;overscroll-behavior:contain}
.vrow{position:absolute;left:0;top:0;width:100%;contain:strict}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}}
`;

/** The helpers, as window.K. Deterministic: the same seed gives the same
 * rows on every load, on every machine. */
export const KIT_JS = String.raw`
var K=(function(){"use strict";
function rng(seed){var a=seed>>>0;return function(){a=(a+0x6D2B79F5)>>>0;var t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296}}
function hash(a,b){var h=(Math.imul((a^0x9E3779B9)>>>0,0x85EBCA6B)^Math.imul((b+0x7F4A7C15)>>>0,0xC2B2AE35))>>>0;h^=h>>>16;h=Math.imul(h,0x45D9F3B);h^=h>>>13;h=Math.imul(h,0x45D9F3B);h^=h>>>16;return h>>>0}
function pick(r,list){return list[Math.floor(r()*list.length)]}
function weighted(r,w){var s=0,i;for(i=0;i<w.length;i++)s+=w[i];var x=r()*s;for(i=0;i<w.length;i++){x-=w[i];if(x<0)return i}return w.length-1}
function gauss(r){return Math.sqrt(-2*Math.log(1-r()))*Math.cos(6.283185307179586*r())}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
var nf0=new Intl.NumberFormat("en-CA"),nf1=new Intl.NumberFormat("en-CA",{minimumFractionDigits:1,maximumFractionDigits:1});
var cur=new Intl.NumberFormat("en-CA",{style:"currency",currency:"CAD",maximumFractionDigits:0});
function int(n){return nf0.format(Math.round(n))}
function one(n){return nf1.format(n)}
function pct(a,b){return b?nf1.format(100*a/b)+"%":"n/a"}
function money(n){return cur.format(Math.round(n))}
function short(n){var a=Math.abs(n);return a>=1e6?nf1.format(n/1e6)+" M":a>=1e4?nf0.format(Math.round(n/1e3))+" k":nf0.format(Math.round(n))}
function dur(min){if(min<60)return Math.round(min)+" min";if(min<1440)return nf1.format(min/60)+" h";return nf1.format(min/1440)+" d"}
var MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function day(ms){var d=new Date(ms);return MONTHS[d.getUTCMonth()]+" "+d.getUTCDate()+", "+d.getUTCFullYear()}
function dayShort(ms){var d=new Date(ms);return MONTHS[d.getUTCMonth()]+" "+d.getUTCDate()}
function pad(n,w){var s=String(n);while(s.length<w)s="0"+s;return s}
var probe=null;
function color(name){if(!probe){probe=document.createElement("span");probe.style.display="none";document.body.appendChild(probe)}probe.style.color="var("+name+")";return getComputedStyle(probe).color}
function reduced(){return window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches}
function canvas(cv,h){var r=cv.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2),w=Math.max(1,Math.round(r.width));h=h||Math.max(1,Math.round(r.height));if(cv.width!==w*d||cv.height!==h*d){cv.width=w*d;cv.height=h*d}var c=cv.getContext("2d");c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h);return{c:c,w:w,h:h}}
function watch(el,fn){var t=0;function go(){cancelAnimationFrame(t);t=requestAnimationFrame(fn)}if(window.ResizeObserver)new ResizeObserver(go).observe(el);else window.addEventListener("resize",go);if(window.matchMedia){var m=matchMedia("(prefers-color-scheme: dark)");if(m.addEventListener)m.addEventListener("change",go)}}
function vlist(o){var host=o.host,sizer=document.createElement("div"),pool=[],count=0,queued=0;sizer.style.position="relative";host.appendChild(sizer);
 function draw(){queued=0;var first=Math.max(0,Math.floor(host.scrollTop/o.rowH)-3),n=Math.max(0,Math.min(count-first,Math.ceil(host.clientHeight/o.rowH)+6)),k,row;
  for(k=0;k<Math.max(n,pool.length);k++){row=pool[k];if(k<n){if(!row){row=document.createElement("div");row.className="vrow "+(o.rowClass||"");row.style.height=o.rowH+"px";row.setAttribute("role","row");sizer.appendChild(row);pool[k]=row}row.style.display="";row.style.transform="translateY("+((first+k)*o.rowH)+"px)";o.render(first+k,row)}else if(row){row.style.display="none"}}}
 function ask(){if(!queued)queued=requestAnimationFrame(draw)}
 host.addEventListener("scroll",ask,{passive:true});watch(host,draw);
 return{set:function(n,keep){count=n;sizer.style.height=(n*o.rowH)+"px";if(!keep)host.scrollTop=0;draw()},draw:draw}}
function roll(el,to,fmt){var from=el._v===undefined?to:el._v;el._v=to;if(reduced()||from===to){el.textContent=fmt(to);return}cancelAnimationFrame(el._r||0);var t0=performance.now();(function step(now){var p=Math.min(1,(now-t0)/260),e=1-Math.pow(1-p,3);el.textContent=fmt(from+(to-from)*e);if(p<1)el._r=requestAnimationFrame(step)})(t0)}
function $(s,root){return(root||document).querySelector(s)}
function all(s,root){return Array.prototype.slice.call((root||document).querySelectorAll(s))}
var CO_A=["Brume","Calder","Fennick","Harrow","Ivel","Junip","Kestrel","Larkin","Marlow","Norwen","Oakum","Pellam","Quillon","Rookery","Sablon","Thornby","Umbra","Valen","Wrenna","Yarrow","Zephra","Aldera","Birchal","Corvin","Dunmar","Elmora"];
var CO_B=["Dental","Logistics","Architects","Foods","Legal","Clinic","Studio","Supply","Motors","Accounting","Gardens","Robotics","Optics","Bakery","Surveyors","Outfitters","Press","Marine","Textiles","Veterinary"];
var FIRST=["Ada","Basil","Cleo","Dara","Elio","Fern","Gus","Hana","Ivo","Juno","Kai","Lena","Milo","Nora","Otis","Pia","Quin","Rhea","Sol","Tess","Ugo","Vera","Wim","Xan","Yara","Zia"];
function companies(r,n){var out=[],seen={},name;while(out.length<n){name=pick(r,CO_A)+" "+pick(r,CO_B);if(!seen[name]){seen[name]=1;out.push(name)}}return out}
function people(r,n){var out=[],seen={},name;while(out.length<n){name=pick(r,FIRST)+" "+String.fromCharCode(65+Math.floor(r()*26))+".";if(!seen[name]){seen[name]=1;out.push(name)}}return out}
return{rng:rng,hash:hash,pick:pick,weighted:weighted,gauss:gauss,esc:esc,int:int,one:one,pct:pct,money:money,short:short,dur:dur,day:day,dayShort:dayShort,pad:pad,color:color,reduced:reduced,canvas:canvas,watch:watch,vlist:vlist,roll:roll,$:$,all:all,companies:companies,people:people,MONTHS:MONTHS}})();
`;

/** One sample's whole document, as propose_page takes it. Pure. */
export function sampleDocument(input: { title: string; css: string; body: string; js: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${input.title}</title>
<style>${KIT_CSS}${input.css}
html:not([data-appearance="own"]) :is(.panel,.kpi,.card){border-radius:var(--radius)}
</style>
</head>
<body>
${input.body}
<script>${KIT_JS}</script>
<script>${input.js}</script>
</body>
</html>
`;
}
