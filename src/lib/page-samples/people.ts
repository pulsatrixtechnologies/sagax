// Sample page "People" (#6419): ten years of a made-up organization, one dot
// per person. Headcount over time, the hiring pipeline, the absences
// calendar, the certifications that expire and turnover, all read at the
// month the slider is on. About 6,000 people, 100,000 candidates and 200,000
// absences are generated in the page from one seed; nothing is stored.
import { sampleDocument } from "./kit.ts";

const CSS = String.raw`
html[data-appearance="own"]{--bg:light-dark(#faf1e6,#191411);--panel:light-dark(#fffaf3,#231c17);--ink:light-dark(#3a2a1f,#f3e6d7);--muted:light-dark(#876f60,#b8a392);--quiet:light-dark(#876f60,#b8a392);--line:light-dark(#ecdac8,#3b2f27);--accent:light-dark(#c4513a,#f29072);--brand:light-dark(#c4513a,#f29072);--sun:light-dark(#d2922a,#f0c267);--sage:light-dark(#57876a,#8ecaa1);--plum:light-dark(#74466a,#c9a0bd);--soft:light-dark(#f4e6d6,#2d241e);--focus:light-dark(#74466a,#c9a0bd)}
body{font:14px/1.5 ui-rounded,"SF Pro Rounded","Hiragino Maru Gothic ProN",Quicksand,Nunito,"Trebuchet MS",system-ui,sans-serif}
.shell{max-width:1260px;margin:0 auto;padding:26px 24px 34px;display:grid;gap:16px}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px}
.kicker{margin:0;color:var(--brand);font-weight:700;font-size:13px;letter-spacing:.02em}
h1{margin:0;font-size:38px;line-height:1.08;font-weight:800;letter-spacing:-.02em}
h1 span{color:var(--brand)}
.sample-mark{margin:0;background:var(--sun);color:var(--ink);font-weight:700;font-size:12.5px;padding:7px 13px;border-radius:999px;transform:rotate(-2deg)}
html[data-appearance="own"] .sample-mark{color:light-dark(#3a2a1f,#231c17)}
.card{background:var(--panel);border-radius:22px;padding:18px 20px;min-width:0;box-shadow:0 0 0 1px var(--line)}
h2{margin:0 0 10px;font-size:16px;font-weight:800}
h2 small{font-weight:500;color:var(--quiet);font-size:13px;margin-left:6px}
.when{display:grid;grid-template-columns:auto 1fr auto;gap:14px;align-items:center}
.when strong{font-size:17px;font-weight:800;white-space:nowrap}
#when{width:100%;accent-color:var(--brand)}
.pill,.chips button{border:0;background:var(--soft);border-radius:999px;padding:7px 14px;font-size:13px;font-weight:700;color:var(--ink)}
.pill.go{background:var(--brand);color:var(--panel)}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chips button[aria-pressed=true]{background:var(--ink);color:var(--panel)}
.kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
.kpi{background:var(--panel);border-radius:20px;padding:14px 16px;box-shadow:0 0 0 1px var(--line)}
.kpi span{display:block;color:var(--quiet);font-weight:700;font-size:12.5px}
.kpi b{display:block;font-size:30px;font-weight:800;line-height:1.15;white-space:nowrap}
.kpi small{color:var(--quiet)}
.kpi:nth-child(1) b{color:var(--brand)}
#dots{width:100%;height:320px}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;color:var(--quiet);font-size:13px;margin-top:6px}
.legend i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px}
#line{width:100%;height:190px;cursor:pointer;touch-action:pan-y}
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.funnel{display:grid;gap:6px}
.stage{display:grid;grid-template-columns:96px minmax(0,1fr) 140px;gap:10px;align-items:center}
.stage i{display:block;height:26px;border-radius:999px;background:var(--sage);min-width:6px;transition:width .45s cubic-bezier(.2,.8,.2,1)}
.stage:nth-child(n+4) i{background:var(--sun)}.stage:nth-child(n+6) i{background:var(--brand)}
.stage em{font-style:normal;text-align:right;white-space:nowrap}.stage em small{color:var(--quiet)}
.note{margin:10px 0 0;color:var(--quiet);font-size:13px}
.cal{display:flex;gap:2px}.cal div{flex:1;min-width:0;display:grid;gap:2px;align-content:start}
.cal i{aspect-ratio:1/1.7;border-radius:3px;background:var(--soft);transition:background-color .3s}
.cal i.none{background:none}.cal i.later{background:none;box-shadow:inset 0 0 0 1px var(--line)}
.months{display:grid;grid-template-columns:repeat(12,1fr);color:var(--quiet);font-size:12px;margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th{font-weight:700;color:var(--quiet);text-align:right;padding:4px 0 6px 10px;font-size:12.5px;white-space:nowrap}
td{padding:6px 0 6px 10px;text-align:right;border-top:1px solid var(--line);white-space:nowrap}
th:first-child,td:first-child{text-align:left;padding-left:0}
td .bar{display:inline-block;height:9px;border-radius:999px;background:var(--brand);vertical-align:middle;margin-right:6px;transition:width .4s}
.hot{color:var(--brand);font-weight:800}.soon{color:var(--sun);font-weight:800}
tr.pick{cursor:pointer}tr.pick:hover td{background:var(--soft)}tr.on td{background:var(--soft);font-weight:800}
.filters{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-bottom:12px}
.filters label{display:inline-flex;gap:8px;align-items:center;color:var(--quiet);font-weight:700;font-size:13px}
select{background:var(--soft);border:0;border-radius:12px;padding:7px 9px;color:var(--ink);max-width:220px;font-size:13.5px}
.count{margin-left:auto;font-weight:800}
.ph,.pr{display:grid;grid-template-columns:150px minmax(110px,1fr) 96px 110px 104px 90px 120px 96px;gap:12px;align-items:center;padding:0 6px;white-space:nowrap;font-size:13px}
.ph{color:var(--quiet);font-weight:700;font-size:12.5px;padding-bottom:6px}
.pr{border-top:1px solid var(--line)}
.pr>*{overflow:hidden;text-overflow:ellipsis}
.ph .n,.pr .n{text-align:right}
.scroller{overflow-x:auto}.scroller>div{min-width:980px}.scroller>table{min-width:430px}
#rows{height:340px}
footer{color:var(--quiet);font-size:12.5px}
@media (max-width:1000px){.kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.two{grid-template-columns:minmax(0,1fr)}}
@media (max-width:640px){.shell{padding:16px 12px 24px;gap:12px}h1{font-size:27px}.top{flex-direction:column;align-items:flex-start;gap:10px}.kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.kpi b{font-size:24px}.when{grid-template-columns:1fr auto}.when #when{grid-column:1/-1;grid-row:2}.card{padding:14px;border-radius:18px}.stage{grid-template-columns:84px minmax(0,1fr)}.stage em{grid-column:1/-1;text-align:left}.cal,.cal div{gap:1px}.cal i{border-radius:1px}.filters label{width:100%;justify-content:space-between}select{max-width:none;flex:1}.count{margin-left:0}#dots{height:380px}}
`;

const BODY = String.raw`
<div class="shell">
<header class="top">
  <div><p class="kicker">People / December 2016 to November 2026</p><h1>Everyone, <span>one dot each</span></h1></div>
  <p class="sample-mark" id="mark">Sample data</p>
</header>
<section class="card when" aria-label="Month">
  <strong id="when-t"></strong>
  <input id="when" type="range" min="0" max="119" step="1" value="119" aria-label="Month the organization is read at">
  <button class="pill go" id="play" type="button" aria-pressed="false">Replay ten years</button>
</section>
<section class="kpis" aria-label="At this month">
  <div class="kpi"><span>People</span><b id="k-n">0</b><small id="k-n2"></small></div>
  <div class="kpi"><span>Joined, 12 months</span><b id="k-in">0</b><small id="k-in2"></small></div>
  <div class="kpi"><span>Left, 12 months</span><b id="k-out">0</b><small id="k-out2"></small></div>
  <div class="kpi"><span>Turnover</span><b id="k-turn">0</b><small>leavers over average headcount</small></div>
  <div class="kpi"><span>Median tenure</span><b id="k-ten">0</b><small id="k-ten2"></small></div>
  <div class="kpi"><span>Certifications to renew</span><b id="k-cert">0</b><small id="k-cert2"></small></div>
</section>
<section class="card">
  <h2>The organization <small>each dot is one person, grouped by department, coloured by time here</small></h2>
  <div class="chips" id="f-dept" role="group" aria-label="Department" style="margin-bottom:10px"></div>
  <canvas id="dots" role="img"></canvas>
  <div class="legend"><span><i style="background:var(--brand)"></i>under 1 year</span><span><i style="background:var(--sun)"></i>1 to 3 years</span><span><i style="background:var(--sage)"></i>3 to 6 years</span><span><i style="background:var(--plum)"></i>6 years and more</span></div>
</section>
<section class="card"><h2>Headcount, and who came and went <small>click a month to read it</small></h2><canvas id="line" role="img"></canvas></section>
<div class="two">
  <section class="card"><h2>Hiring pipeline <small>candidates of the last 12 months</small></h2><div class="funnel" id="funnel"></div><p class="note" id="funnel-note"></p></section>
  <section class="card"><h2>Turnover by department <small>choose one to read only it</small></h2><table id="t-turn"></table><p class="note" id="turn-note"></p></section>
</div>
<div class="two">
  <section class="card"><h2 id="cal-title">Absences</h2><div class="chips" id="f-abs" role="group" aria-label="Kind of absence" style="margin-bottom:10px"></div><div class="cal" id="cal" role="img"></div><div class="months" id="cal-months" aria-hidden="true"></div><p class="note" id="cal-note"></p></section>
  <section class="card"><h2>Training and certifications <small>held by people here now</small></h2><div class="scroller"><table id="t-cert"></table></div></section>
</div>
<section class="card">
  <h2>People here at this month</h2>
  <div class="filters">
    <label>Site <select id="f-site"><option value="-1">All sites</option></select></label>
    <label>Show <select id="f-show"><option value="0">Everyone</option><option value="1">Joined in the last 12 months</option><option value="2">With an expired certification</option><option value="3">More than 15 days away this year</option></select></label>
    <button class="pill" id="reset" type="button">Clear filters</button>
    <span class="count" id="count" aria-live="polite"></span>
  </div>
  <div class="scroller"><div>
    <div class="ph"><span>Person</span><span>Department</span><span>Level</span><span>Site</span><span>Joined</span><span class="n">Tenure</span><span class="n">Certifications</span><span class="n">Days away</span></div>
    <div class="vhost" id="rows" tabindex="0" role="table" aria-label="People here at this month"></div>
  </div></div>
</section>
<footer id="foot"></footer>
</div>
`;

const JS = String.raw`
(function(){"use strict";
var SEED=6419,M=120,T0=Date.UTC(2016,11,1),DAYMS=86400000,$=K.$,r=K.rng(SEED),NEVER=65535;
var DEPT=["Operations","Field service","Customer care","Sales","Engineering","Finance","People team","Facilities"],DW=[30,22,16,9,11,4,3,5],QUIT=[1,1.25,1.5,1.3,.8,.6,.7,.9];
var SITE=["Riverside","North yard","Old mill","Remote"],LEVEL=["Entry","Skilled","Senior","Lead","Head"],FIRST=["Ada","Basil","Cleo","Dara","Elio","Fern","Gus","Hana","Ivo","Juno","Kai","Lena","Milo","Nora","Otis","Pia","Quin","Rhea","Sol","Tess","Ugo","Vera","Wim","Xan","Yara","Zia"];
var WHY=["Resigned","End of contract","Retired","Position cut"],ABS=["Vacation","Sick","Parental","Training"],STAGE=["Applied","Screened","Interviewed","Offered","Accepted","Started"];
var CERT=["First aid","Lift truck","Privacy training","Security awareness","Working at heights","Fire warden","Safe driving"],CVAL=[3,3,1,1,3,2,5],CDEPT=[[.35,.6,.1,.05,.1,.05,.3,.7],[.55,.25,0,0,.05,0,0,.5],[.9,.9,.95,.9,.9,.95,.98,.9],[.85,.8,.9,.85,.95,.9,.9,.7],[.1,.6,0,0,.1,0,0,.45],[.12,.08,.08,.05,.05,.08,.15,.4],[.1,.75,0,.4,.05,0,0,.2]];
var mStart=new Uint16Array(M+1);(function(){var m,d;for(m=0;m<=M;m++){d=new Date(T0);d.setUTCMonth(d.getUTCMonth()+m);mStart[m]=Math.round((d.getTime()-T0)/DAYMS)}})();
var DAYS=mStart[M];
var pS=[],pE=[],pDept=[],pLvl=[],pSite=[],pWhy=[],cDay=[],cDept=[],cStage=[],cTook=[];
function hire(day,dept){var p=pS.length;pS.push(day);pE.push(NEVER);pDept.push(dept);pLvl.push(Math.min(4,Math.floor(Math.pow(r(),2.3)*5)));pSite.push(K.weighted(r,dept===1?[2,5,2,1]:dept===4?[2,1,1,6]:[5,2,2,1]));pWhy.push(0);
 var took=12+Math.floor(-Math.log(1-r())*22),n=8+Math.floor(r()*13),k,x;cDay.push(Math.max(0,day-took));cDept.push(dept);cStage.push(5);cTook.push(took);
 for(k=0;k<n;k++){x=r();cDay.push(Math.max(0,day-took+Math.floor(r()*24)-12));cDept.push(dept);cStage.push(x<.52?0:x<.8?1:x<.93?2:x<.975?3:4);cTook.push(0)}return p}
(function(){var act=[],m,i,p,want,ten,hz,next,d;
 for(i=0;i<940;i++){p=hire(0,K.weighted(r,DW));pS[p]=0;act.push(p)}
 for(m=0;m<M;m++){want=Math.round(940+2960*Math.pow(m/119,1.25)+60*Math.sin(m/6)-(m>52&&m<70?170*(1-(m-52)/18):0));next=[];
  for(i=0;i<act.length;i++){p=act[i];ten=(mStart[m]-pS[p])/365;hz=(ten<1?.024:ten<3?.011:.0065)*QUIT[pDept[p]];if(m===52&&r()<.065){pE[p]=mStart[m]+Math.floor(r()*20);pWhy[p]=3;continue}
   if(r()<hz){pE[p]=mStart[m]+Math.floor(r()*(mStart[m+1]-mStart[m]));pWhy[p]=pLvl[p]>1&&r()<.16?2:r()<.14?1:0;continue}next.push(p)}
  act=next;for(i=act.length;i<want;i++){d=mStart[m]+Math.floor(r()*(mStart[m+1]-mStart[m]));act.push(hire(d,K.weighted(r,DW)))}}})();
var P=pS.length,C=cDay.length;
var aP=[],aDay=[],aLen=[],aType=[];
(function(){var p,y,y0,y1,from,to,k,n,d,len,doy;for(p=0;p<P;p++){from=pS[p];to=Math.min(DAYS,pE[p]);
  for(y0=from-(from%365);y0<to;y0+=365){y1=y0+365;
   n=2+Math.floor(r()*2);for(k=0;k<n;k++){doy=r()<.55?212+Math.floor(r()*75):r()<.5?5+Math.floor(r()*30):Math.floor(r()*365);d=y0+doy;len=k===0?5+Math.floor(r()*8):1+Math.floor(r()*5);if(d>=from&&d+len<to){aP.push(p);aDay.push(d);aLen.push(len);aType.push(0)}}
   n=Math.floor(-Math.log(1-r())*3.2);for(k=0;k<n;k++){doy=r()<.6?Math.floor(r()*120):Math.floor(r()*365);d=y0+doy;len=r()<.8?1:2+Math.floor(r()*6);if(d>=from&&d+len<to){aP.push(p);aDay.push(d);aLen.push(len);aType.push(1)}}
   if(r()<.03){d=y0+Math.floor(r()*365);len=90+Math.floor(r()*170);if(d>=from&&d+len<to){aP.push(p);aDay.push(d);aLen.push(len);aType.push(2)}}
   n=1+Math.floor(r()*2);for(k=0;k<n;k++){d=y0+Math.floor(r()*365);if(d>=from&&d+2<to){aP.push(p);aDay.push(d);aLen.push(1+Math.floor(r()*2));aType.push(3)}}}}})();
var NA=aP.length,tP=[],tType=[],tFrom=[],tTo=[],tNext=[];
(function(){var p,t,d,end,exp,row;for(p=0;p<P;p++)for(t=0;t<CERT.length;t++){if(r()>=CDEPT[t][pDept[p]])continue;d=pS[p]+5+Math.floor(r()*200);end=Math.min(DAYS,pE[p]);row=-1;
  while(d<end){exp=d+CVAL[t]*365;if(row>=0)tNext[row]=d;row=tP.length;tP.push(p);tType.push(t);tFrom.push(d);tTo.push(exp);tNext.push(NEVER*2);if(r()<.04)break;d=exp+(r()<.86?-Math.floor(r()*40):Math.floor(r()*70))}}})();
var NT=tP.length;
var S={m:119,dept:-1,site:-1,show:0,abs:-1},idx=new Int32Array(P),A=null,timer=0,head=new Uint16Array(M),joins=new Uint16Array(M),leaves=new Uint16Array(M),pAway=new Uint16Array(P),pOk=new Uint8Array(P),pBad=new Uint8Array(P);
function monthOf(day){var lo=0,hi=M-1,mid;while(lo<hi){mid=(lo+hi+1)>>1;if(mStart[mid]<=day)lo=mid;else hi=mid-1}return lo}
function mLabel(m){var d=new Date(T0);d.setUTCMonth(d.getUTCMonth()+m);return K.MONTHS[d.getUTCMonth()]+" "+d.getUTCFullYear()}
function pass(p){return(S.dept<0||pDept[p]===S.dept)&&(S.site<0||pSite[p]===S.site)}
function nameOf(p){return FIRST[K.hash(p,3)%26]+" "+String.fromCharCode(65+K.hash(p,5)%26)+". / E-"+K.pad(p+1,5)}

function compute(){var D=mStart[S.m+1]-1,D12=D-365,p,i,k,n=0,nIn=0,nOut=0,was=0,ten=[],dn=[],dOut=[],dWas=[],why=[0,0,0,0],bands=[];
 for(k=0;k<DEPT.length;k++){dn.push(0);dOut.push(0);dWas.push(0);bands.push([0,0,0,0])}
 head.fill(0);joins.fill(0);leaves.fill(0);pAway.fill(0);pOk.fill(0);pBad.fill(0);
 var siteOnly=function(p){return S.site<0||pSite[p]===S.site};
 for(p=0;p<P;p++){if(!siteOnly(p))continue;var here=pS[p]<=D&&pE[p]>D,before=pS[p]<=D12&&pE[p]>D12,left=pE[p]>D12&&pE[p]<=D,d=pDept[p];
  if(here)dn[d]++;if(before)dWas[d]++;if(left)dOut[d]++;
  if(S.dept>=0&&d!==S.dept)continue;joins[monthOf(pS[p])]+=pS[p]>0?1:0;if(pE[p]<DAYS)leaves[monthOf(pE[p])]++;
  if(before)was++;if(left){nOut++;why[pWhy[p]]++}if(!here)continue;n++;if(pS[p]>D12)nIn++;var t=(D-pS[p])/365;ten.push(t);bands[d][t<1?0:t<3?1:t<6?2:3]++}
 var h=0;for(p=0;p<P;p++)if(pass(p)&&pS[p]===0)h++;for(k=0;k<M;k++){h+=joins[k]-leaves[k];head[k]=h}
 var y0=new Date(T0+D*DAYMS).getUTCFullYear(),ys=Math.round((Date.UTC(y0,0,1)-T0)/DAYMS),ye=Math.round((Date.UTC(y0+1,0,1)-T0)/DAYMS),cal=new Uint16Array(ye-ys),a,b,e,x;
 for(i=0;i<NA;i++){p=aP[i];a=aDay[i];if(a>=ye||a+aLen[i]<=ys||a>D||!pass(p)||!(pS[p]<=D&&pE[p]>D))continue;b=Math.max(a,ys);e=Math.min(a+aLen[i],ye,D+1);pAway[p]+=Math.max(0,e-b);if(S.abs>=0&&aType[i]!==S.abs)continue;for(x=b;x<e;x++)cal[x-ys]++}
 var ct=[],soon=0,bad=0;for(k=0;k<CERT.length;k++)ct.push([0,0,0]);
 for(i=0;i<NT;i++){p=tP[i];if(tFrom[i]>D||tNext[i]<=D||!pass(p)||!(pS[p]<=D&&pE[p]>D))continue;if(tTo[i]<=D){ct[tType[i]][2]++;bad++;pBad[p]++}else{if(tTo[i]<=D+90){ct[tType[i]][1]++;soon++}else ct[tType[i]][0]++;pOk[p]++}}
 var fun=[0,0,0,0,0,0],took=[];for(i=0;i<C;i++){if(cDay[i]<=D12||cDay[i]>D||(S.dept>=0&&cDept[i]!==S.dept))continue;for(k=0;k<=cStage[i];k++)fun[k]++;if(cStage[i]===5)took.push(cTook[i])}
 var shown=0;for(p=0;p<P;p++){if(!pass(p)||!(pS[p]<=D&&pE[p]>D))continue;if((S.show===1&&pS[p]<=D12)||(S.show===2&&!pBad[p])||(S.show===3&&pAway[p]<=15))continue;idx[shown++]=p}
 ten.sort(function(x,y){return x-y});took.sort(function(x,y){return x-y});
 A={D:D,D12:D12,n:n,nIn:nIn,nOut:nOut,was:was,ten:ten,dn:dn,dOut:dOut,dWas:dWas,why:why,bands:bands,cal:cal,ys:ys,year:y0,ct:ct,soon:soon,bad:bad,fun:fun,took:took,shown:shown}}

function drawKpis(){var a=A,avg=(a.n+a.was)/2||1,med=a.ten.length?a.ten[a.ten.length>>1]:0;K.roll($("#k-n"),a.n,K.int);$("#k-n2").textContent=(a.n>=a.was?"+":"")+K.int(a.n-a.was)+" in 12 months";
 K.roll($("#k-in"),a.nIn,K.int);$("#k-in2").textContent=K.pct(a.nIn,a.n)+" of people here";K.roll($("#k-out"),a.nOut,K.int);$("#k-out2").textContent=K.int(a.why[0])+" resigned, "+K.int(a.why[2])+" retired";
 K.roll($("#k-turn"),100*a.nOut/avg,function(v){return K.one(v)+"%"});$("#k-ten").textContent=K.one(med)+" y";$("#k-ten2").textContent="half have been here longer";
 K.roll($("#k-cert"),a.soon+a.bad,K.int);$("#k-cert2").textContent=K.int(a.bad)+" expired, "+K.int(a.soon)+" within 90 days"}
function drawDots(){var cv=$("#dots"),o=K.canvas(cv),c=o.c,w=o.w,h=o.h,a=A,cols=[K.color("--brand"),K.color("--sun"),K.color("--sage"),K.color("--plum")],ink=K.color("--ink"),mu=K.color("--quiet"),k,b,p,rows,need,list=[],narrow=w<560,top=34;
 for(k=0;k<DEPT.length;k++)if(S.dept<0||S.dept===k)list.push(k);
 var per=narrow?Math.ceil(list.length/2):list.length,bandH=narrow?(h/2):h;
 for(p=16;p>=3;p-=.5){rows=Math.max(1,Math.floor((bandH-top-4)/p));need=0;var line=0,worst=0;list.forEach(function(k,q){var n=a.bands[k][0]+a.bands[k][1]+a.bands[k][2]+a.bands[k][3];c.font="700 12px ui-rounded,system-ui,sans-serif";line+=Math.max(Math.ceil(n/rows),Math.ceil((c.measureText(DEPT[k]).width+8)/p))+2;if((q+1)%per===0||q===list.length-1){if(line>worst)worst=line;line=0}});if(worst*p<=w)break}
 var x=0,y0=0;c.font="700 12px ui-rounded,system-ui,sans-serif";c.textBaseline="top";
 list.forEach(function(k,q){if(q&&q%per===0){x=0;y0+=bandH}var n=0,i=0,bcount=a.bands[k],wd;for(b=0;b<4;b++)n+=bcount[b];wd=Math.max(Math.ceil(n/rows),Math.ceil((c.measureText(DEPT[k]).width+8)/p));
  c.fillStyle=ink;c.fillText(DEPT[k],x,y0);c.fillStyle=mu;c.fillText(K.int(n),x,y0+14);
  for(b=3;b>=0;b--){c.fillStyle=cols[b];c.beginPath();for(var j=0;j<bcount[b];j++,i++){var cx=x+Math.floor(i/rows)*p+p/2,cy=y0+bandH-4-(i%rows)*p-p/2;c.moveTo(cx+p*.36,cy);c.arc(cx,cy,p*.36,0,6.2832)}c.fill()}
  x+=(wd+2)*p});
 cv.setAttribute("aria-label",K.int(a.n)+" people in "+mLabel(S.m)+". "+list.map(function(k){return DEPT[k]+" "+(a.bands[k][0]+a.bands[k][1]+a.bands[k][2]+a.bands[k][3])}).join(", ")+".")}
function drawLine(){var o=K.canvas($("#line")),c=o.c,w=o.w,h=o.h,L=44,B=22,T=10,mid=h-B-46,max=1,jm=1,m,x,y,bw=(w-L)/M;for(m=0;m<M;m++){if(head[m]>max)max=head[m];if(joins[m]>jm)jm=joins[m];if(leaves[m]>jm)jm=leaves[m]}
 var acc=K.color("--brand"),sage=K.color("--sage"),ink=K.color("--ink"),mu=K.color("--quiet"),li=K.color("--line");
 c.font="11px system-ui,sans-serif";c.fillStyle=mu;c.textAlign="right";c.textBaseline="middle";c.fillText(K.int(max),L-6,T+4);c.fillText("0",L-6,mid);
 c.fillStyle=li;c.fillRect(L,mid,w-L,1);
 for(m=0;m<M;m++){x=L+m*bw;c.fillStyle=sage;y=joins[m]/jm*20;c.fillRect(x+.5,h-B-22-y,Math.max(1,bw-1),y);c.fillStyle=acc;y=leaves[m]/jm*20;c.fillRect(x+.5,h-B-22,Math.max(1,bw-1),y)}
 c.strokeStyle=ink;c.lineWidth=2.5;c.lineJoin="round";c.beginPath();for(m=0;m<M;m++){x=L+m*bw+bw/2;y=mid-head[m]/max*(mid-T);if(m)c.lineTo(x,y);else c.moveTo(x,y)}c.stroke();
 x=L+S.m*bw+bw/2;y=mid-head[S.m]/max*(mid-T);c.fillStyle=li;c.fillRect(x,T,1,h-B-T);c.fillStyle=acc;c.beginPath();c.arc(x,y,6,0,7);c.fill();
 c.textAlign="center";c.textBaseline="top";c.fillStyle=mu;for(m=1;m<M;m+=12)if(w>520||((m-1)/12)%2===0)c.fillText(String(2017+(m-1)/12),L+m*bw,h-B+6);
 c.textAlign="left";c.fillStyle=sage;c.fillText("joined",L+4,h-B-44);c.fillStyle=acc;c.fillText("left",L+4,h-B-14);
 $("#line").setAttribute("aria-label","Headcount by month over ten years. "+K.int(head[S.m])+" people in "+mLabel(S.m)+", "+joins[S.m]+" joined and "+leaves[S.m]+" left that month.")}
function drawFunnel(){var f=A.fun,h="",k,t=A.took;for(k=0;k<6;k++)h+='<div class="stage"><span>'+STAGE[k]+'</span><i style="width:'+(f[0]?Math.max(1,100*Math.sqrt(f[k]/f[0])):0).toFixed(1)+'%"></i><em>'+K.int(f[k])+(k?" <small>"+K.pct(f[k],f[k-1])+" go on</small>":"")+"</em></div>";
 $("#funnel").innerHTML=h;$("#funnel-note").textContent=f[0]?"One person starts for every "+K.one(f[0]/Math.max(1,f[5]))+" who apply. Half of the hires took less than "+(t.length?t[t.length>>1]:0)+" days from application to first day. Bar lengths follow the square root of the count, so the last steps stay visible.":"No candidate in these 12 months."}
function drawTurn(){var a=A,h="<thead><tr><th>Department</th><th>People</th><th>Left</th><th>Turnover</th></tr></thead><tbody>",k,t,max=.01,rate=[];for(k=0;k<DEPT.length;k++){t=a.dOut[k]/(((a.dn[k]+a.dWas[k])/2)||1);rate.push(t);if(t>max)max=t}
 for(k=0;k<DEPT.length;k++)h+='<tr class="pick'+(S.dept===k?" on":"")+'" data-dept="'+k+'" tabindex="0"><td>'+DEPT[k]+"</td><td>"+K.int(a.dn[k])+"</td><td>"+K.int(a.dOut[k])+'</td><td><span class="bar" style="width:'+Math.round(70*rate[k]/max)+'px"></span>'+K.one(100*rate[k])+"%</td></tr>";
 $("#t-turn").innerHTML=h+"</tbody>";$("#turn-note").textContent="Of the "+K.int(a.nOut)+" who left: "+K.int(a.why[0])+" resigned, "+K.int(a.why[1])+" reached the end of a contract, "+K.int(a.why[2])+" retired, "+K.int(a.why[3])+" had their position cut."}
function drawCal(){var a=A,host=$("#cal"),n=a.cal.length,first=(new Date(Date.UTC(a.year,0,1)).getUTCDay()+6)%7,max=1,i,h="",best=0,sum=0,days=0;for(i=0;i<n;i++){if(a.cal[i]>max){max=a.cal[i];best=i}if(a.ys+i<=a.D){sum+=a.cal[i];days++}}
 h="<div>";for(i=0;i<first;i++)h+='<i class="none"></i>';
 for(i=0;i<n;i++)h+=(a.ys+i>a.D?'<i class="later"></i>':'<i style="background-color:color-mix(in oklab,var(--brand) '+Math.round(6+94*Math.pow(a.cal[i]/max,.8))+'%,var(--soft))" title="'+K.dayShort(T0+(a.ys+i)*DAYMS)+": "+K.int(a.cal[i])+' away"></i>')+((i+first)%7===6&&i<n-1?"</div><div>":"");
 host.innerHTML=h+"</div>";$("#cal-title").innerHTML="Absences in "+a.year+" <small>one square per day, weeks run left to right</small>";
 var t=days?"On an average day "+K.one(sum/days)+" people are away ("+K.pct(sum/days,a.n)+"). The fullest day is "+K.dayShort(T0+(a.ys+best)*DAYMS)+" with "+K.int(max)+".":"";$("#cal-note").textContent=t;host.setAttribute("aria-label","Absences per day in "+a.year+". "+t)}
function drawCert(){var a=A,h="<thead><tr><th>Certification</th><th>Valid</th><th>Within 90 days</th><th>Expired</th><th>Renewed every</th></tr></thead><tbody>",k;
 for(k=0;k<CERT.length;k++)h+="<tr><td>"+CERT[k]+"</td><td>"+K.int(a.ct[k][0])+'</td><td class="'+(a.ct[k][1]?"soon":"")+'">'+K.int(a.ct[k][1])+'</td><td class="'+(a.ct[k][2]?"hot":"")+'">'+K.int(a.ct[k][2])+"</td><td>"+CVAL[k]+(CVAL[k]>1?" years":" year")+"</td></tr>";$("#t-cert").innerHTML=h+"</tbody>"}
var list=K.vlist({host:$("#rows"),rowH:32,rowClass:"pr",render:function(k,row){var p=idx[k],t=(A.D-pS[p])/365;
 row.innerHTML="<span>"+nameOf(p)+"</span><span>"+DEPT[pDept[p]]+"</span><span>"+LEVEL[pLvl[p]]+"</span><span>"+SITE[pSite[p]]+"</span><span>"+(pS[p]===0?"before 2017":K.day(T0+pS[p]*DAYMS).replace(/,/,""))+'</span><span class="n">'+K.one(t)+' y</span><span class="n">'+pOk[p]+" valid"+(pBad[p]?', <span class="hot">'+pBad[p]+" expired</span>":"")+'</span><span class="n">'+pAway[p]+"</span>"}});
function render(){compute();drawKpis();drawDots();drawLine();drawFunnel();drawTurn();drawCal();drawCert();$("#when-t").textContent=mLabel(S.m);$("#when").value=S.m;$("#when").setAttribute("aria-valuetext",mLabel(S.m));
 $("#count").textContent=K.int(A.shown)+" of "+K.int(A.n)+" people";list.set(A.shown,true);K.all("#f-dept button").forEach(function(x,q){x.setAttribute("aria-pressed",String(q-1===S.dept))});K.all("#f-abs button").forEach(function(x,q){x.setAttribute("aria-pressed",String(q-1===S.abs))})}
function chips(host,names,key){["All"].concat(names).forEach(function(n,q){var x=document.createElement("button");x.type="button";x.textContent=n;x.addEventListener("click",function(){S[key]=q-1;render()});host.appendChild(x)})}
K.MONTHS.forEach(function(n){var x=document.createElement("span");x.textContent=n;$("#cal-months").appendChild(x)});chips($("#f-dept"),DEPT,"dept");chips($("#f-abs"),ABS,"abs");
SITE.forEach(function(n,k){var o=document.createElement("option");o.value=k;o.textContent=n;$("#f-site").appendChild(o)});
$("#f-site").addEventListener("change",function(){S.site=+this.value;render()});$("#f-show").addEventListener("change",function(){S.show=+this.value;render()});
$("#reset").addEventListener("click",function(){S.dept=S.site=S.abs=-1;S.show=0;$("#f-site").value="-1";$("#f-show").value="0";render()});
function pick(e){var t=e.target.closest("tr.pick");if(!t||(e.type==="keydown"&&e.key!=="Enter"&&e.key!==" "))return;e.preventDefault();var k=+t.getAttribute("data-dept");S.dept=S.dept===k?-1:k;render();var again=$('[data-dept="'+k+'"]');if(again&&e.type==="keydown")again.focus()}
$("#t-turn").addEventListener("click",pick);$("#t-turn").addEventListener("keydown",pick);
function stop(){clearInterval(timer);timer=0;$("#play").setAttribute("aria-pressed","false");$("#play").textContent="Replay ten years"}
$("#play").addEventListener("click",function(){if(timer){stop();return}S.m=0;this.setAttribute("aria-pressed","true");this.textContent="Pause";render();timer=setInterval(function(){if(S.m>=M-1){stop();return}S.m=Math.min(M-1,S.m+(K.reduced()?12:1));render()},K.reduced()?1400:150)});
$("#when").addEventListener("input",function(){stop();S.m=+this.value;render()});
$("#line").addEventListener("click",function(e){var b=this.getBoundingClientRect();stop();S.m=Math.max(0,Math.min(M-1,Math.floor((e.clientX-b.left-44)/((b.width-44)/M))));render()});
$("#mark").textContent="Sample data, seed "+SEED;
$("#foot").textContent=K.int(P)+" people over ten years, "+K.int(C)+" candidates, "+K.int(NA)+" absences and "+K.int(NT)+" certifications, all made up and generated in this page from seed "+SEED+". Every count is recomputed from those rows at the month the slider is on. Nothing is stored and no account is read.";
K.watch($("#dots"),function(){drawDots();drawLine()});render();
})();
`;

/** The whole page, as propose_page takes it. */
export const PEOPLE_HTML = sampleDocument({ title: "People", css: CSS, body: BODY, js: JS });
