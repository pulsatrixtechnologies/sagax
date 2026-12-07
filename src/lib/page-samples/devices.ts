// Sample page "Devices and patching" (#6419): a made-up fleet of 240,000
// endpoints, each one derived from a hash of its number and one seed, through
// a thirty-day patch cycle to scrub and to replay. One cell of the field is
// one endpoint; the grid below lists the same rows, virtualized. Nothing is
// stored, no account is read.
import { sampleDocument } from "./kit.ts";

const CSS = String.raw`
html[data-appearance="own"]{--bg:light-dark(#e8eef3,#06111a);--panel:light-dark(#f8fbfd,#0b1a26);--ink:light-dark(#0e2233,#d9e8f4);--muted:light-dark(#536779,#7d95a9);--quiet:light-dark(#536779,#7d95a9);--line:light-dark(#c3d0db,#1b3245);--accent:light-dark(#0a5fc0,#5fb4ff);--brand:light-dark(#0a5fc0,#5fb4ff);--ok:light-dark(#1c8757,#3fcf8f);--wait:light-dark(#c9a227,#e9bd47);--late:light-dark(#d1442f,#ff6b57);--fail:light-dark(#7a2bbf,#c58bff);--silent:light-dark(#8c99a6,#465868);--dim:light-dark(#dde5ec,#0f2130);--warn:light-dark(#8a5a00,#f3c14b);--focus:var(--brand);
--grid:light-dark(rgba(14,34,51,.05),rgba(140,190,230,.05))}
body{font:12px/1.45 ui-monospace,"SF Mono",Menlo,Consolas,monospace}
html[data-appearance="own"] body{background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);background-size:24px 24px}
.shell{max-width:1360px;margin:0 auto;padding:20px;display:grid;gap:12px}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px}
.kicker{margin:0;color:var(--brand);letter-spacing:.1em;text-transform:uppercase;font-size:11px}
h1{margin:4px 0 0;font:600 26px/1.1 ui-monospace,"SF Mono",Menlo,Consolas,monospace;letter-spacing:-.02em}
.sample-mark{margin:0;color:var(--warn);border:1px dashed currentColor;padding:6px 9px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;border-radius:2px}
h2{margin:0 0 10px;font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--quiet)}
h2::before{content:"[ ";color:var(--brand)}h2::after{content:" ]";color:var(--brand)}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:3px;padding:12px 14px;min-width:0}
.cycle{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:14px}
.cycle strong{font-size:15px;white-space:nowrap}
.cycle strong span{color:var(--brand)}
#day{width:100%;accent-color:var(--brand)}
.btn,.chips button{border:1px solid var(--line);background:var(--panel);border-radius:2px;padding:6px 10px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--quiet)}
.btn.go{border-color:var(--brand);color:var(--brand)}
.btn.go[aria-pressed=true]{background:var(--brand);color:var(--panel)}
.chips{display:inline-flex;flex-wrap:wrap;gap:4px}
.chips button[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--panel)}
.kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.kpi{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--c,var(--line));border-radius:3px;padding:9px 12px}
.kpi span{display:block;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--quiet)}
.kpi b{display:block;font-size:22px;line-height:1.2;font-weight:600;white-space:nowrap}
.kpi small{color:var(--quiet);font-size:11px}
.main{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);grid-template-rows:auto 1fr;gap:12px}.main>.side{grid-column:2}
#field{width:100%;image-rendering:pixelated;cursor:crosshair;border:1px solid var(--line);background:var(--dim);touch-action:pan-y}
.legend{display:flex;flex-wrap:wrap;gap:4px 14px;margin:8px 0;color:var(--quiet);font-size:11px}
.legend i{display:inline-block;width:9px;height:9px;margin-right:5px}
#probe{margin:0;min-height:3.1em;padding:8px 10px;background:var(--dim);border-left:3px solid var(--brand);font-size:11.5px;line-height:1.5}
.side{display:grid;gap:12px;align-content:start}
.ring{display:grid;grid-template-columns:94px 1fr 108px;gap:10px;align-items:center;padding:4px 0}
.track{height:10px;background:var(--dim);position:relative;overflow:hidden}
.track i{position:absolute;inset:0 auto 0 0;background:var(--ok);transition:width .2s linear}
.track u{position:absolute;top:0;bottom:0;width:2px;background:var(--ink)}
.ring em,.ver em{font-style:normal;text-align:right;color:var(--quiet);white-space:nowrap}
.ver{display:grid;grid-template-columns:minmax(0,1.2fr) 1fr 62px;gap:10px;align-items:center;padding:2px 0}
.ver span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ver .track i{background:var(--brand)}.ver.old .track i{background:var(--wait)}
.ver.os{margin-top:6px;color:var(--quiet);font-size:10px;letter-spacing:.1em;text-transform:uppercase;display:block}
.site{display:grid;grid-template-columns:1fr auto auto;gap:10px;padding:3px 0;border-top:1px solid var(--line)}
.site:first-child{border-top:0}
.site span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.site b{color:var(--late);font-weight:600}.site em{font-style:normal;color:var(--quiet)}
.filters{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-bottom:10px}
.filters label{display:inline-flex;gap:6px;align-items:center;color:var(--quiet);font-size:10px;letter-spacing:.1em;text-transform:uppercase}
select,input[type=search]{background:var(--panel);border:1px solid var(--line);border-radius:2px;padding:5px 7px;font-size:12px;color:var(--ink);max-width:200px}
.count{margin-left:auto;color:var(--ink)}
.th,.dv{display:grid;grid-template-columns:120px minmax(120px,1.3fr) 60px 110px 128px 70px 84px 62px 84px 54px minmax(90px,1fr);gap:10px;align-items:center;padding:0 8px;white-space:nowrap}
.th{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:var(--quiet);padding-bottom:6px;border-bottom:1px solid var(--ink)}
.dv{border-bottom:1px solid var(--line);font-size:11.5px}
.dv>*{overflow:hidden;text-overflow:ellipsis}
.dv .r{text-align:right}
.scroller{overflow-x:auto}
.scroller>div{min-width:1080px}
#rows{height:392px}
.s{display:inline-flex;align-items:center;gap:6px}.s::before{content:"";width:8px;height:8px;background:var(--c)}
.s0{--c:var(--ok)}.s1{--c:var(--wait)}.s2{--c:var(--late)}.s3{--c:var(--fail)}.s4{--c:var(--silent)}
footer{color:var(--quiet);font-size:11px;line-height:1.5}
@media (max-width:980px){.main{grid-template-columns:minmax(0,1fr)}.main>*{grid-column:1!important;grid-row:auto!important}.kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:640px){.shell{padding:14px 12px}h1{font-size:20px}.top{flex-direction:column;align-items:flex-start;gap:8px}.cycle{grid-template-columns:1fr auto}.cycle #day{grid-column:1/-1;grid-row:2}.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi b{font-size:19px}.ring{grid-template-columns:70px 1fr}.ring em{grid-column:1/-1;text-align:left}.filters label{width:100%;justify-content:space-between}select,input[type=search]{max-width:none;flex:1}.count{margin-left:0}}
`;

const BODY = String.raw`
<div class="shell">
<header class="top">
  <div><p class="kicker">Devices and patching / one monthly cycle</p><h1 id="title">Endpoints through a patch cycle</h1></div>
  <p class="sample-mark" id="mark">Sample data</p>
</header>
<section class="panel cycle" aria-label="Patch cycle">
  <strong>Day <span id="day-n">12</span> of 30</strong>
  <input id="day" type="range" min="0" max="30" step="1" value="12" aria-label="Day of the patch cycle">
  <button class="btn go" id="play" type="button" aria-pressed="false">Run the rollout</button>
</section>
<section class="kpis" aria-label="Fleet state on this day">
  <div class="kpi" style="--c:var(--ok)"><span>Patched</span><b id="k0">0</b><small id="k0s"></small></div>
  <div class="kpi" style="--c:var(--wait)"><span>Waiting, on time</span><b id="k1">0</b><small id="k1s"></small></div>
  <div class="kpi" style="--c:var(--late)"><span>Overdue</span><b id="k2">0</b><small id="k2s"></small></div>
  <div class="kpi" style="--c:var(--fail)"><span>Install failed</span><b id="k3">0</b><small id="k3s"></small></div>
  <div class="kpi" style="--c:var(--silent)"><span>Silent 14 days+</span><b id="k4">0</b><small id="k4s"></small></div>
  <div class="kpi" style="--c:var(--brand)"><span>Open alerts</span><b id="k5">0</b><small id="k5s"></small></div>
</section>
<div class="main">
  <section class="panel">
    <h2>The fleet, one cell per endpoint</h2>
    <canvas id="field" tabindex="0" role="application" aria-label="Field of endpoints. Arrow keys move the cursor, Shift moves faster. The endpoint under the cursor is described below." aria-describedby="probe"></canvas>
    <div class="legend"><span><i style="background:var(--ok)"></i>patched</span><span><i style="background:var(--wait)"></i>waiting</span><span><i style="background:var(--late)"></i>overdue</span><span><i style="background:var(--fail)"></i>failed</span><span><i style="background:var(--silent)"></i>silent</span><span>one band per ring; in a band, endpoints stand in the order they take the patch</span></div>
    <p id="probe" aria-live="polite">Point at the field, or focus it and use the arrow keys, to read one endpoint.</p>
  </section>
  <section class="panel" style="grid-column:1;grid-row:2"><h2>Sites needing attention</h2><div id="sites"></div></section>
  <div class="side" style="grid-row:1/3">
    <section class="panel"><h2>Rollout by ring</h2><div id="rings"></div></section>
    <section class="panel"><h2>Versions in the fleet</h2><div id="vers"></div></section>
  </div>
</div>
<section class="panel">
  <h2>Endpoints</h2>
  <div class="filters">
    <div class="chips" id="f-os" role="group" aria-label="Operating system"></div>
    <div class="chips" id="f-ring" role="group" aria-label="Ring"></div>
    <label>State <select id="f-state"><option value="-1">Any state</option></select></label>
    <label>Client <select id="f-co"><option value="-1">All clients</option></select></label>
    <label>Sort <select id="f-sort"><option value="0">Fleet order</option><option value="1">Most missing patches</option><option value="2">Longest silent</option><option value="3">Fullest disk</option></select></label>
    <label>Host <input id="f-q" type="search" placeholder="lt-, sv-, a site code" autocomplete="off"></label>
    <span class="count" id="count" aria-live="polite"></span>
  </div>
  <div class="scroller"><div>
    <div class="th"><span>Host</span><span>Client</span><span>Site</span><span>System</span><span>Build</span><span>Ring</span><span>State</span><span class="r">Missing</span><span class="r">Last seen</span><span class="r">Disk</span><span>Alerts</span></div>
    <div class="vhost" id="rows" tabindex="0" role="table" aria-label="Endpoints"></div>
  </div></div>
</section>
<footer id="foot"></footer>
</div>
`;

const JS = String.raw`
(function(){"use strict";
var SEED=6419,FW=600,N=240000,FH=0,$=K.$,r=K.rng(SEED);
var CO=K.companies(r,40),NS=320;
var OS=["Windows 11","Windows 10","macOS","Windows Server","Linux","ChromeOS"],OSW=[58,9,17,7,5,4],OSK=["lt","ws","mb","sv","lx","cb"];
var BUILD=[["24H2, December","24H2, November","23H2, October"],["22H2, December","22H2, November"],["15.2","15.1","14.7"],["2022, December","2022, November"],["kernel 6.8-51","kernel 6.8-49","kernel 5.15-127"],["131","130"]];
var RING=["Pilot","Early","Broad","Held back"],RINGW=[5,20,60,15],RSTART=[0,3,8,15],RSPREAD=[1.1,2.1,3.4,3.8],RDUE=[5,10,18,26];
var STATE=["Patched","Waiting","Overdue","Failed","Silent"],ALERT=["disk nearly full","encryption off","protection out of date","restart pending"];
var siteCo=new Uint8Array(NS),siteCode=[],siteNo=new Uint8Array(NS),siteEnd=new Int32Array(NS);
(function(){var w=[],sum=0,i,acc=0,per={},a;for(i=0;i<NS;i++){a=Math.exp(K.gauss(r)*.9);w.push(a);sum+=a;siteCo[i]=Math.floor(Math.pow(r(),1.6)*CO.length);per[siteCo[i]]=(per[siteCo[i]]||0)+1;siteNo[i]=per[siteCo[i]];
  siteCode.push(String.fromCharCode(97+K.hash(i,1)%26,97+K.hash(i,2)%26,97+K.hash(i,3)%26))}
 for(i=0;i<NS;i++){acc+=w[i]/sum*N;siteEnd[i]=Math.round(acc)}siteEnd[NS-1]=N})();
var dSite=new Uint16Array(N),dOs=new Uint8Array(N),dRing=new Uint8Array(N),dDelay=new Uint8Array(N),dFail=new Uint8Array(N),dSeen=new Uint8Array(N),dDisk=new Uint8Array(N),dAl=new Uint8Array(N),dMiss=new Uint8Array(N);
(function(){var i,s=0,h,h2,u,cum=[],t=0,k,x,server;for(k=0;k<OSW.length;k++){t+=OSW[k];cum.push(t)}
 for(i=0;i<N;i++){while(i>=siteEnd[s])s++;dSite[i]=s;h=K.hash(i,SEED);h2=K.hash(h,i+7);
  x=h%100;for(k=0;x>=cum[k];k++);dOs[i]=k;server=k===3;
  x=(h>>>8)%100;dRing[i]=server?(x<70?3:2):x<5?0:x<25?1:x<88?2:3;
  u=((h2&0xffff)+1)/65537;dDelay[i]=(h2>>>16)%100<4?255:Math.min(30,RSTART[dRing[i]]+Math.floor(-Math.log(u)*RSPREAD[dRing[i]]));
  dFail[i]=(h2>>>24)%64===0?1:0;
  x=(h>>>16)%1000;dSeen[i]=x<38?15+(h2>>>4)%60:x<110?1+(h2>>>4)%13:0;
  dDisk[i]=18+Math.floor(Math.pow(((h>>>20)&1023)/1023,.8)*80);
  dAl[i]=(dDisk[i]>92?1:0)|((h2>>>9)%83===0?2:0)|((h2>>>12)%67===0?4:0);
  dMiss[i]=1+(h2>>>20)%6}})();
var dPos=new Int32Array(N),posDev=null,bandY=[0,0,0,0],bandH=[0,0,0,0];
(function(){var cnt=[0,0,0,0],i,k,key=new Float64Array(N),at=[0,0,0,0];for(i=0;i<N;i++){cnt[dRing[i]]++;key[i]=(dRing[i]*256+dDelay[i])*N+i}
 for(k=0;k<4;k++){bandY[k]=FH;bandH[k]=Math.ceil(cnt[k]/FW);FH+=bandH[k]+(k<3?2:0)}
 posDev=new Int32Array(FW*FH).fill(-1);key.sort();
 for(k=0;k<N;k++){i=key[k]%N;var g=dRing[i],j=at[g]++,p=(bandY[g]+j%bandH[g])*FW+Math.floor(j/bandH[g]);dPos[i]=p;posDev[p]=i}})();
function host(i){var s=dSite[i];return OSK[dOs[i]]+"-"+siteCode[s]+"-"+K.pad(i-(s?siteEnd[s-1]:0)+1,4)}
function stateOf(i,D){if(dSeen[i]>14)return 4;if(dDelay[i]<=D)return dFail[i]?3:0;return D>RDUE[dRing[i]]?2:1}

var S={day:12,os:[1,1,1,1,1,1],ring:[1,1,1,1],state:-1,co:-1,sort:0,q:"",cur:-1};
var idx=new Int32Array(N),shown=0,A=null,timer=0;
var off=document.createElement("canvas");off.width=FW;off.height=FH;var octx=off.getContext("2d"),img=octx.createImageData(FW,FH),px=new Uint32Array(img.data.buffer),pal=[0,0,0,0,0,0,0];
function rgb(name){var m=K.color(name).match(/[\d.]+/g)||[0,0,0];return(255<<24|(+m[2]&255)<<16|(+m[1]&255)<<8|(+m[0]&255))>>>0}
function palette(){pal=[rgb("--ok"),rgb("--wait"),rgb("--late"),rgb("--fail"),rgb("--silent"),rgb("--dim"),rgb("--panel")];px.fill(pal[6])}

function compute(){var D=S.day,i,st,n=0,q=S.q,al,cnt=[0,0,0,0,0],ringN=[0,0,0,0],ringOk=[0,0,0,0],alerts=0,alDev=0,ver=[],siteBad=new Uint32Array(NS),siteN=new Uint32Array(NS),k,b;
 for(k=0;k<OS.length;k++)ver.push(new Uint32Array(BUILD[k].length));
 for(i=0;i<N;i++){st=stateOf(i,D);
  if(!S.os[dOs[i]]||!S.ring[dRing[i]]||(S.state>=0&&st!==S.state)||(S.co>=0&&siteCo[dSite[i]]!==S.co)||(q&&host(i).indexOf(q)<0)){px[dPos[i]]=pal[5];continue}
  px[dPos[i]]=pal[st];idx[n++]=i;cnt[st]++;ringN[dRing[i]]++;if(st===0||st===3)ringOk[dRing[i]]++;
  b=BUILD[dOs[i]].length;ver[dOs[i]][st===0?0:1+(dMiss[i]+i)%(b-1)]++;
  al=dAl[i]|(st===0&&D-dDelay[i]<2?8:0);if(al){alDev++;alerts+=(al&1)+(al>>1&1)+(al>>2&1)+(al>>3&1)}
  siteN[dSite[i]]++;if(st===2||st===3)siteBad[dSite[i]]++}
 shown=n;A={cnt:cnt,ringN:ringN,ringOk:ringOk,alerts:alerts,alDev:alDev,ver:ver,siteBad:siteBad,siteN:siteN};
 if(S.sort){var key=new Float64Array(n),v;for(k=0;k<n;k++){i=idx[k];v=S.sort===1?(stateOf(i,D)===0?0:dMiss[i]+(dSeen[i]>14?3:0)):S.sort===2?dSeen[i]:dDisk[i];key[k]=(255-v)*N+i}key.sort();for(k=0;k<n;k++)idx[k]=key[k]%N}}
function alertText(i,D){var st=stateOf(i,D),al=dAl[i]|(st===0&&D-dDelay[i]<2?8:0),out=[],k;for(k=0;k<4;k++)if(al>>k&1)out.push(ALERT[k]);return out.join(", ")}
function seen(i){return dSeen[i]===0?"today":dSeen[i]===1?"1 day ago":dSeen[i]+" days ago"}
function buildOf(i,st){var b=BUILD[dOs[i]];return b[st===0?0:1+(dMiss[i]+i)%(b.length-1)]}

function drawField(){var cv=$("#field"),b=cv.getBoundingClientRect(),o=K.canvas(cv,Math.round(b.width*FH/FW)),c=o.c;octx.putImageData(img,0,0);c.imageSmoothingEnabled=o.w<FW;c.drawImage(off,0,0,o.w,o.h);
 var s=o.w/FW,k,tw;c.font="600 10px ui-monospace,Menlo,monospace";c.textBaseline="top";for(k=0;k<4;k++){tw=c.measureText(RING[k].toUpperCase()).width;c.fillStyle=K.color("--panel");c.fillRect(o.w-tw-14,bandY[k]*s+4,tw+10,16);c.fillStyle=K.color("--ink");c.fillText(RING[k].toUpperCase(),o.w-tw-9,bandY[k]*s+7)}
 if(S.cur>=0){var p=dPos[S.cur],x=(p%FW)*s,y=Math.floor(p/FW)*s,z=Math.max(9,s*5);c.strokeStyle=K.color("--ink");c.lineWidth=2;c.strokeRect(x-z/2+s/2,y-z/2+s/2,z,z)}}
function drawKpis(){var c=A.cnt,t=shown,i;for(i=0;i<5;i++){K.roll($("#k"+i),c[i],K.int);$("#k"+i+"s").textContent=K.pct(c[i],t)+" of "+K.short(t)}
 K.roll($("#k5"),A.alerts,K.int);$("#k5s").textContent="on "+K.int(A.alDev)+" endpoints"}
function drawRings(){var h="",k;for(k=0;k<4;k++){h+='<div class="ring"><span>'+RING[k]+'</span><div class="track" title="deadline: day '+RDUE[k]+'"><i style="width:'+(A.ringN[k]?100*A.ringOk[k]/A.ringN[k]:0).toFixed(1)+'%"></i><u style="left:'+(100*RDUE[k]/30).toFixed(1)+'%"></u></div><em>'+K.pct(A.ringOk[k],A.ringN[k])+" of "+K.short(A.ringN[k])+"</em></div>"}
 $("#rings").innerHTML=h+'<p style="margin:8px 0 0;color:var(--quiet);font-size:11px">Share of each ring that has taken the patch. The mark is the ring deadline on the 30-day scale: day '+RDUE.join(", ")+".</p>"}
function drawVers(){var h="",k,b,tot;for(k=0;k<OS.length;k++){tot=0;for(b=0;b<A.ver[k].length;b++)tot+=A.ver[k][b];if(!tot)continue;h+='<span class="ver os">'+OS[k]+" / "+K.int(tot)+"</span>";
  for(b=0;b<A.ver[k].length;b++)h+='<div class="ver'+(b?" old":"")+'"><span>'+BUILD[k][b]+'</span><div class="track"><i style="width:'+(100*A.ver[k][b]/tot).toFixed(1)+'%"></i></div><em>'+K.pct(A.ver[k][b],tot)+"</em></div>"}
 $("#vers").innerHTML=h||"No endpoint matches."}
function drawSites(){var o=[],i,h="";for(i=0;i<NS;i++)if(A.siteBad[i])o.push(i);o.sort(function(a,b){return A.siteBad[b]-A.siteBad[a]});
 o.slice(0,7).forEach(function(s){h+='<div class="site"><span>'+K.esc(CO[siteCo[s]])+", site "+siteNo[s]+" ("+siteCode[s]+')</span><b>'+K.int(A.siteBad[s])+'</b><em>of '+K.int(A.siteN[s])+"</em></div>"});
 $("#sites").innerHTML=h||'<span style="color:var(--quiet)">No endpoint is overdue or failed on this day.</span>'}
var list=K.vlist({host:$("#rows"),rowH:28,rowClass:"dv",render:function(k,row){var i=idx[k],st=stateOf(i,S.day),s=dSite[i];
 row.innerHTML="<span>"+host(i)+"</span><span>"+K.esc(CO[siteCo[s]])+"</span><span>"+siteCode[s]+"</span><span>"+OS[dOs[i]]+"</span><span>"+buildOf(i,st)+"</span><span>"+RING[dRing[i]]+'</span><span class="s s'+st+'">'+STATE[st]+'</span><span class="r">'+(st===0?0:dMiss[i]+(st===4?3:0))+'</span><span class="r">'+seen(i)+'</span><span class="r">'+dDisk[i]+"%</span><span>"+(alertText(i,S.day)||"none")+"</span>"}});
function probe(){var i=S.cur;if(i<0)return;var st=stateOf(i,S.day),s=dSite[i],al=alertText(i,S.day);
 $("#probe").textContent=host(i)+" / "+CO[siteCo[s]]+", site "+siteNo[s]+" / "+OS[dOs[i]]+" "+buildOf(i,st)+" / ring "+RING[dRing[i]]+" / "+STATE[st]+(st===0?" since day "+dDelay[i]:st===2?", deadline was day "+RDUE[dRing[i]]:"")+" / seen "+seen(i)+" / disk "+dDisk[i]+"%"+(al?" / "+al:"")}
function render(keep){compute();drawField();drawKpis();drawRings();drawVers();drawSites();probe();$("#day-n").textContent=S.day;$("#day").value=S.day;$("#day").setAttribute("aria-valuetext","day "+S.day+" of 30");
 $("#count").textContent=K.int(shown)+" of "+K.int(N)+" endpoints";list.set(shown,keep)}

function chips(host,names,arr){names.forEach(function(name,k){var b=document.createElement("button");b.type="button";b.textContent=name;b.setAttribute("aria-pressed","true");b.addEventListener("click",function(){arr[k]=arr[k]?0:1;if(!arr.some(Boolean))for(var j=0;j<arr.length;j++)arr[j]=1;K.all("button",host).forEach(function(x,q){x.setAttribute("aria-pressed",String(!!arr[q]))});render()});host.appendChild(b)})}
function stop(){clearInterval(timer);timer=0;$("#play").setAttribute("aria-pressed","false");$("#play").textContent="Run the rollout"}
function play(){if(timer){stop();return}if(S.day>=30)S.day=0;$("#play").setAttribute("aria-pressed","true");$("#play").textContent="Pause";render(true);
 timer=setInterval(function(){if(S.day>=30){stop();return}S.day++;render(true)},K.reduced()?1300:420)}
chips($("#f-os"),OS,S.os);chips($("#f-ring"),RING,S.ring);
STATE.forEach(function(n,k){var o=document.createElement("option");o.value=k;o.textContent=n;$("#f-state").appendChild(o)});
CO.map(function(n,k){return[n,k]}).sort(function(a,b){return a[0]<b[0]?-1:1}).forEach(function(e){var o=document.createElement("option");o.value=e[1];o.textContent=e[0];$("#f-co").appendChild(o)});
$("#f-state").addEventListener("change",function(){S.state=+this.value;render()});
$("#f-co").addEventListener("change",function(){S.co=+this.value;render()});
$("#f-sort").addEventListener("change",function(){S.sort=+this.value;render()});
var qt=0;$("#f-q").addEventListener("input",function(){var v=this.value.trim().toLowerCase();clearTimeout(qt);qt=setTimeout(function(){S.q=v;render()},160)});
$("#day").addEventListener("input",function(){stop();S.day=+this.value;render(true)});
$("#play").addEventListener("click",play);
(function(){var cv=$("#field");function at(e){var b=cv.getBoundingClientRect(),x=Math.floor((e.clientX-b.left)/b.width*FW),y=Math.floor((e.clientY-b.top)/b.height*FH);if(x<0||y<0||x>=FW||y>=FH||posDev[y*FW+x]<0)return;S.cur=posDev[y*FW+x];probe();drawField()}
 cv.addEventListener("pointermove",at);cv.addEventListener("pointerdown",at);
 cv.addEventListener("focus",function(){if(S.cur<0){S.cur=posDev[(bandY[2]+8)*FW+FW/2];probe();drawField()}});
 cv.addEventListener("keydown",function(e){var step=e.shiftKey?10:1,d={ArrowLeft:-step,ArrowRight:step,ArrowUp:-FW*step,ArrowDown:FW*step}[e.key];if(!d)return;e.preventDefault();var p=dPos[S.cur]+d,n=0;while(p>=0&&p<FW*FH&&posDev[p]<0&&n++<4)p+=d>0?(Math.abs(d)>=FW?FW:1):(Math.abs(d)>=FW?-FW:-1);if(p>=0&&p<FW*FH&&posDev[p]>=0){S.cur=posDev[p];probe();drawField()}})})();
$("#mark").textContent="Sample data / seed "+SEED;$("#title").textContent=K.int(N)+" endpoints through a patch cycle";
$("#foot").textContent=K.int(N)+" endpoints on "+NS+" sites of "+CO.length+" client companies, all made up. Each endpoint is derived from a hash of its number and seed "+SEED+"; every count on this page is recomputed from those rows on each change. Nothing is stored and no account is read.";
palette();K.watch($("#field"),function(){palette();compute();drawField()});render();
})();
`;

/** The whole page, as propose_page takes it. */
export const DEVICES_HTML = sampleDocument({ title: "Devices and patching", css: CSS, body: BODY, js: JS });
