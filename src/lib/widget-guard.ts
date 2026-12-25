// What the widget policy (WIDGET_CSP in rich-blocks.ts) cannot refuse. A
// browser applies no Content Security Policy to a connection opened ahead of
// time (<link rel="preconnect" | "dns-prefetch">: the host name alone carries
// words out) nor to WebRTC (its STUN requests), and a frame in the widget
// would hand its scripts a fresh copy of everything taken away here. None of
// the three is of any use to a widget: the policy already refuses every
// stylesheet, frame and request. So the guard leaves them out of the source,
// and a script of ours, first in the document, keeps the widget's own scripts
// from making one.
//
// Every way a script turns text into elements goes through Trusted Types
// (WIDGET_TRUSTED_TYPES), whose default policy is the same rule; a browser
// without them has each of those functions wrapped instead. The other ways to
// make an element are wrapped in both. The functions the guard uses are taken
// before the widget runs, so the widget cannot swap them.
//
// The page around the widget (public/widget-frame.html) is the other half: it
// keeps the widget's frame from going to a page without this guard, and its
// `Connection-Allowlist` header covers, in Chromium, what no script can (the
// connection opened for a navigation that is then refused).

const ELEMENTS = "link|iframe|frame|frameset|object|embed|portal|fencedframe";
// an XML prefix may be any letter of any alphabet (`<é:link xmlns:é=...>`)
const TAG = new RegExp(`<(/?)((?:[\\w.\\u0080-\\uffff-]+:)?(?:${ELEMENTS}))(?=[\\s/>])`, "gi");

export const WIDGET_TRUSTED_TYPES = "require-trusted-types-for 'script'; trusted-types default";

/** A widget's source without the elements above: each becomes an unknown one. */
export function quietWidgetSource(source: string): string {
  return source.replace(TAG, "<$1x-$2");
}

export const WIDGET_GUARD = `(function(){
var W=window,apply=Reflect.apply,exec=RegExp.prototype.exec,test=RegExp.prototype.test,swap=RegExp.prototype[Symbol.replace],define=Object.defineProperty;
function own(re,flags){define(re,"exec",{value:exec});define(re,"flags",{value:flags});define(re,"global",{value:flags.indexOf("g")>=0});define(re,"unicode",{value:false});return re}
var TAG=own(new RegExp(${JSON.stringify(TAG.source)},"gi"),"gi"),NAME=own(/^(?:[^]*:)?(?:${ELEMENTS})$/i,"i"),CUT=own(/<(?:\\/?[a-z][^\\s\\/>]*)?$/i,"i"),ENTITY=own(/<!ENTITY/gi,"gi");
function clean(s){s=""+s;s=apply(swap,TAG,[s,"<$1x-$2"]);s=apply(swap,ENTITY,[s,"<!x"]);return apply(swap,CUT,[s,""])}
function name(n){n=""+n;return apply(test,NAME,[n])?"x-none":n}
function lock(o,k,v){try{define(o,k,{value:v,writable:false,configurable:false})}catch(e){}}
function wrap(o,k,make){if(o&&typeof o[k]==="function")lock(o,k,make(o[k]))}
function named(at){return function(f){return function(){var a=[],i;for(i=0;i<arguments.length;i++)define(a,i,{value:i===at?name(arguments[i]):arguments[i],enumerable:true,configurable:true,writable:true});return apply(f,this,a)}}}
["RTCPeerConnection","webkitRTCPeerConnection","mozRTCPeerConnection","RTCIceTransport","WebTransport","XSLTProcessor"].forEach(function(k){if(k in W)lock(W,k,undefined)});
wrap(Document.prototype,"createElement",named(0));
wrap(Document.prototype,"createElementNS",named(1));
wrap(DOMImplementation.prototype,"createDocument",named(1));
wrap(Document.prototype,"execCommand",function(f){return function(c,u,v){return apply(f,this,[c,u,v==null?v:clean(v)])}});
if(W.CustomElementRegistry)wrap(CustomElementRegistry.prototype,"define",function(f){return function(n,c){return apply(f,this,[n,c])}});
[Node.prototype,Element.prototype,CharacterData.prototype,DocumentFragment.prototype,W.ShadowRoot&&ShadowRoot.prototype,Document.prototype,Document].forEach(function(o){if(o)Object.getOwnPropertyNames(o).forEach(function(k){if(/HTML/.test(k)&&!/^(?:inner|outer|insertAdjacent|get)HTML$/.test(k))lock(o,k,undefined)})});
if(W.trustedTypes&&trustedTypes.createPolicy){var same=function(s){return s},P=trustedTypes.createPolicy("default",{createHTML:clean,createScript:same,createScriptURL:same}),html=P.createHTML,script=P.createScript,address=P.createScriptURL;
wrap(TrustedTypePolicyFactory.prototype,"createPolicy",function(){return function(n,r){function via(f,k){return function(){return apply(f,P,[apply(r[k],r,arguments)])}}return{name:n,createHTML:via(html,"createHTML"),createScript:via(script,"createScript"),createScriptURL:via(address,"createScriptURL")}}})}
else{var text=function(at){return function(f){return function(){var a=[],i;for(i=0;i<arguments.length;i++)define(a,i,{value:i===at?clean(arguments[i]):arguments[i],enumerable:true,configurable:true,writable:true});return apply(f,this,a)}}},
all=function(f){return function(){var s="",i;for(i=0;i<arguments.length;i++)s+=arguments[i];return apply(f,this,[clean(s)])}},
markup=function(o,k){var d=o&&Object.getOwnPropertyDescriptor(o,k),set=d&&d.set;if(set)define(o,k,{get:d.get,set:function(v){apply(set,this,[v===null?"":clean(v)])},enumerable:true,configurable:false})};
markup(Element.prototype,"innerHTML");markup(Element.prototype,"outerHTML");markup(W.ShadowRoot&&ShadowRoot.prototype,"innerHTML");
wrap(Element.prototype,"insertAdjacentHTML",text(1));wrap(Range.prototype,"createContextualFragment",text(0));wrap(DOMParser.prototype,"parseFromString",text(0));
wrap(Document.prototype,"write",all);wrap(Document.prototype,"writeln",all)}
})();`;
