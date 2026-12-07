// Sample page "Accounting" (#6419): the ledger of a made-up managed service
// provider over five years, read in plain words. Income, expenses and margins
// by service and by client, the charges that come back on a schedule (found
// in the entries, not declared), and a budget to adjust by dragging. Every
// figure is computed from the entries generated in the page from one seed.
import { sampleDocument } from "./kit.ts";

const CSS = String.raw`
html[data-appearance="own"]{--bg:light-dark(#f3eee2,#15120e);--panel:light-dark(#fbf8f0,#1c1814);--ink:light-dark(#231d15,#ece4d5);--muted:light-dark(#6e6455,#a59a87);--quiet:light-dark(#6e6455,#a59a87);--line:light-dark(#d8cebb,#3a3329);--accent:light-dark(#1d5c47,#82caab);--brand:light-dark(#1d5c47,#82caab);--red:light-dark(#a1331e,#f08c72);--gold:light-dark(#86661a,#dbb863);--cell:light-dark(#ebe4d4,#29241d);--focus:light-dark(#86661a,#dbb863);
--serif:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif}
body{font:15px/1.5 var(--serif);font-variant-numeric:lining-nums tabular-nums}
.shell{max-width:1180px;margin:0 auto;padding:28px 28px 36px}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;border-bottom:3px double var(--ink);padding-bottom:12px}
.kicker,.lab,h2,th,.filters label{font-variant-caps:all-small-caps;letter-spacing:.09em;color:var(--quiet);font-size:14px}
.kicker{margin:0}
h1{margin:2px 0 0;font:400 40px/1.05 var(--serif);letter-spacing:-.01em}
h1 em{color:var(--brand)}
.sample-mark{margin:0;font-variant-caps:all-small-caps;letter-spacing:.09em;font-size:14px;color:var(--gold);border-top:1px solid currentColor;border-bottom:1px solid currentColor;padding:3px 2px}
.filters{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;padding:14px 0}
.years{display:inline-flex;gap:2px}
.years button{border:0;border-bottom:2px solid transparent;background:none;padding:3px 9px;font:inherit;color:var(--quiet)}
.years button[aria-pressed=true]{color:var(--ink);border-bottom-color:var(--brand);font-style:italic}
.filters label{display:inline-flex;gap:8px;align-items:center}
select{font:14px/1.2 var(--serif);background:var(--panel);border:1px solid var(--line);border-radius:2px;padding:4px 6px;max-width:210px;letter-spacing:0;font-variant-caps:normal;color:var(--ink)}
.linkb{border:0;background:none;padding:0;font:italic 14px var(--serif);color:var(--brand);text-decoration:underline;text-underline-offset:3px}
#words{margin:6px 0 18px;font-size:25px;line-height:1.42;max-width:38em;text-wrap:pretty}
#words b{font-weight:400;border-bottom:1px solid var(--gold);white-space:nowrap}
#words .up{color:var(--brand)}#words .down{color:var(--red)}
section{border-top:1px solid var(--ink);padding:14px 0 20px;min-width:0}
h2{margin:0 0 10px;font-weight:400;color:var(--ink);font-size:16px}
h2 small{font-variant-caps:normal;letter-spacing:0;font-style:italic;color:var(--quiet);font-size:13px;margin-left:8px}
#chart{width:100%;height:230px}
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 36px}
table{width:100%;border-collapse:collapse;font-size:14px}
th{font-weight:400;text-align:right;padding:2px 0 4px 10px;border-bottom:1px solid var(--line);white-space:nowrap}
th:first-child,td:first-child{text-align:left;padding-left:0}
td{padding:4px 0 4px 10px;text-align:right;border-bottom:1px dotted var(--line);white-space:nowrap}
td:first-child{white-space:normal}
tr.pick{cursor:pointer}tr.pick:hover td{background:var(--cell)}
tr.on td{background:var(--cell);font-style:italic}
td .bar{display:inline-block;height:7px;background:var(--brand);vertical-align:middle;margin-right:6px;opacity:.75;transition:width .3s}
td .bar.neg{background:var(--red)}
.neg{color:var(--red)}
tfoot td{border-top:1px solid var(--ink);border-bottom:3px double var(--ink);font-weight:600}
.rec td small{display:block;color:var(--quiet);font-style:italic;font-size:12.5px}
.tag{font-variant-caps:all-small-caps;letter-spacing:.06em;font-size:12.5px;padding:0 5px;border:1px solid currentColor;border-radius:2px;margin-left:6px;white-space:nowrap}
.tag.up{color:var(--red)}.tag.end{color:var(--quiet)}
.brow{display:grid;grid-template-columns:150px minmax(0,1fr) 190px;gap:12px;align-items:center;padding:5px 0;border-bottom:1px dotted var(--line);font-size:14px}
.btrack{position:relative;height:22px}
.btrack i{position:absolute;left:0;top:7px;height:8px;background:var(--brand);opacity:.75;transition:width .25s}
.btrack i.over{background:var(--red)}
.btrack::before{content:"";position:absolute;left:0;right:0;top:10px;height:2px;background:var(--cell)}
.btrack input{position:absolute;inset:0;width:100%;margin:0;background:none;-webkit-appearance:none;appearance:none;cursor:ew-resize}
.btrack input::-webkit-slider-runnable-track{background:none;height:22px}
.btrack input::-moz-range-track{background:none;height:22px}
.btrack input::-webkit-slider-thumb{-webkit-appearance:none;width:6px;height:22px;border-radius:1px;background:var(--ink);border:0}
.btrack input::-moz-range-thumb{width:6px;height:22px;border-radius:1px;background:var(--ink);border:0}
.brow em{font-style:normal;text-align:right;white-space:nowrap}
.brow em small{display:block;font-style:italic;color:var(--quiet);font-size:12.5px}
.brow em small.neg{color:var(--red)}
#bsum{margin:10px 0 0;font-size:16px;font-style:italic;max-width:46em}
.lh,.le{display:grid;grid-template-columns:96px 170px minmax(0,1.6fr) minmax(0,1fr) 110px;gap:12px;align-items:center;white-space:nowrap;font-size:13.5px}
.lh{font-variant-caps:all-small-caps;letter-spacing:.09em;color:var(--quiet);border-bottom:1px solid var(--line);padding-bottom:3px}
.le{border-bottom:1px dotted var(--line)}
.le>*{overflow:hidden;text-overflow:ellipsis}
.le .a,.lh .a{text-align:right}
#rows{height:330px}
footer{border-top:3px double var(--ink);padding-top:10px;font-size:13px;font-style:italic;color:var(--quiet)}
@media (max-width:860px){.two{grid-template-columns:minmax(0,1fr)}#words{font-size:21px}}
@media (max-width:640px){.shell{padding:16px 14px 24px}h1{font-size:29px}.top{flex-direction:column;align-items:flex-start;gap:8px}#words{font-size:18.5px}.filters label{width:100%;justify-content:space-between}select{max-width:none;flex:1}
.brow{grid-template-columns:minmax(0,1fr) auto}.brow .btrack{grid-column:1/-1;grid-row:2}.lh,.le{grid-template-columns:70px minmax(0,1fr) 92px}.lh .x,.le .x{display:none}#chart{height:190px}td .bar{display:none}th{white-space:normal}.tag{display:inline-block;margin-left:0;white-space:normal}td{padding-left:6px}}
`;

const BODY = String.raw`
<div class="shell">
<header class="top">
  <div><p class="kicker">Accounting / January 2022 to November 2026</p><h1>The books, in <em>plain words</em></h1></div>
  <p class="sample-mark" id="mark">Sample data</p>
</header>
<div class="filters" aria-label="Filters">
  <div class="years" id="f-year" role="group" aria-label="Year"></div>
  <label>Client <select id="f-cli"><option value="-1">All clients</option></select></label>
  <label>Service <select id="f-svc"><option value="-1">All services</option></select></label>
  <button class="linkb" id="reset" type="button">Clear the filters</button>
</div>
<p id="words" aria-live="polite"></p>
<section><h2>Month by month <small>income above the line, expenses below, and what is kept so far</small></h2><canvas id="chart" role="img"></canvas></section>
<div class="two">
  <section><h2>Margin by service</h2><table id="t-svc"></table></section>
  <section><h2>Largest clients <small>income less what was bought for them</small></h2><table id="t-cli"></table></section>
</div>
<div class="two">
  <section><h2>Charges that come back <small>found in the entries by their rhythm</small></h2><table id="t-rec" class="rec"></table></section>
  <section><h2 id="b-title">Budget</h2><div id="budget"></div><p id="bsum" aria-live="polite"></p><button class="linkb" id="b-reset" type="button">Put the budget back</button></section>
</div>
<section>
  <h2>Entries <small id="count"></small></h2>
  <div class="lh"><span>Date</span><span class="x">Account</span><span>Detail</span><span class="x">Client</span><span class="a">Amount</span></div>
  <div class="vhost" id="rows" tabindex="0" role="table" aria-label="Ledger entries"></div>
</section>
<footer id="foot"></footer>
</div>
`;

const JS = String.raw`
(function(){"use strict";
var SEED=6419,D0=Date.UTC(2022,0,1),DAYMS=86400000,DAYS=1795,$=K.$,r=K.rng(SEED);
var SVC=["Managed services","Hourly support","Projects","Hardware resale","Licence resale","Backup and security"];
var ACCT=SVC.concat(["Payroll","Licences bought","Hardware bought","Subcontractors","Software and tools","Rent and utilities","Vehicles and travel","Marketing","Insurance","Professional fees","Bank and card fees"]);
var CLI=K.companies(r,46),STAFF=K.people(r,24),NONE=255,NOV=65535,PAY=60000;
var VEN=[],recur=[];
(function(){var kinds=["Cloud","Desk","Sync","Vault","Meet","Docs","Signal","Monitor","Tickets","Phone","Remote","Mail","Backup","Shield","Quotes","Billing"],A=["Brume","Calder","Fennick","Harrow","Ivel","Junip","Larkin","Marlow","Norwen","Pellam","Quillon","Sablon","Thornby","Valen","Wrenna","Zephra"],i,n,seen={};
 function name(list){do{n=K.pick(r,A)+" "+K.pick(r,list)}while(seen[n]);seen[n]=1;return n}
 for(i=0;i<22;i++){VEN.push(name(kinds));recur.push({v:i,acct:10,amt:Math.round((30+Math.pow(r(),2.4)*1500)*100)/100,dom:1+Math.floor(r()*27),start:r()<.55?0:Math.floor(r()*1200),end:r()<.14?700+Math.floor(r()*900):DAYS,rise:r()<.45?500+Math.floor(r()*1100):-1,pct:.05+r()*.17,every:r()<.2?12:1})}
 [["Harrow Properties",11,6400,1,1,.04],["Norwen Power",11,820,14,1,0],["Calder Fibre",11,465,9,1,.08],["Ivel Mutual Insurance",14,5150,3,3,.07],["Marlow and Wrenna, accountants",15,1900,20,3,.05],["Junip Fleet Leasing",12,1380,5,1,0]].forEach(function(e){VEN.push(e[0]);recur.push({v:VEN.length-1,acct:e[1],amt:e[2],dom:e[3],start:0,end:DAYS,rise:e[5]?365+Math.floor(r()*900):-1,pct:e[5],every:e[4]})})})();
var NREC=VEN.length,CARD=[[12,["Fuel","Parking","Tolls","Train fare","Hotel","Car wash"]],[13,["Trade show booth","Printed flyers","Sponsored post","Client lunch","Gift baskets"]],[10,["Domain renewal","Cables and adapters","One-off licence","Stock photos"]],[16,["Card processing","Wire fee","Account fee"]],[15,["Legal review","Translation","Recruiter"]]],cardV=[];
CARD.forEach(function(c){c[1].forEach(function(n){VEN.push(n);cardV.push([VEN.length-1,c[0]])})});
var eDay=[],eAcct=[],eCli=[],eSvc=[],eVen=[],eAmt=[],dayMonth=new Uint8Array(DAYS),dayYear=new Uint8Array(DAYS),MONTHS=59;
function add(d,acct,cli,svc,ven,amt){eDay.push(d);eAcct.push(acct);eCli.push(cli);eSvc.push(svc);eVen.push(ven);eAmt.push(Math.round(amt*100)/100)}
(function(){var cl=[],i,d,dt,dom,wd,g,n,k,c,w,h,a,mo,st=[];
 for(i=0;i<CLI.length;i++)cl.push({start:i<19?0:Math.floor(r()*1500),seats:4+Math.floor(Math.pow(r(),2)*60),rate:92+Math.floor(r()*50),backup:r()<.7,lic:r()<.85});
 for(i=0;i<STAFF.length;i++)st.push({start:i<9?0:Math.floor((i-8)/16*1650),pay:(i%5===0?4300:2600+r()*1500),svc:i%5===0?NONE:i%3===0?2:i%3===1?1:0});
 for(d=0;d<DAYS;d++){dt=new Date(D0+d*DAYMS);dom=dt.getUTCDate();wd=dt.getUTCDay();mo=(dt.getUTCFullYear()-2022)*12+dt.getUTCMonth();dayMonth[d]=mo;dayYear[d]=dt.getUTCFullYear()-2022;g=.62+.5*d/DAYS;
  if(dom===1){w=[];for(i=0;i<cl.length;i++){c=cl[i];if(c.start>d){w.push(0);continue}if(dt.getUTCMonth()%3===0)c.seats=Math.max(3,Math.round(c.seats*(.97+r()*.09)));w.push(c.seats);
    add(d,0,i,0,NOV,c.seats*c.rate*(dt.getUTCFullYear()>2024?1.06:1));if(c.backup)add(d,5,i,5,NOV,c.seats*19);if(c.lic){add(d,4,i,4,NOV,c.seats*23.5);add(d,7,i,4,NOV,-c.seats*23.5*.87)}if(c.backup)add(d,7,i,5,NOV,-c.seats*19*.38)}cl.w=w}
  recur.forEach(function(q){if(d<q.start||d>=q.end||dom!==q.dom||dt.getUTCMonth()%q.every!==0)return;add(d,q.acct,NONE,NONE,q.v,-q.amt*(q.every===12?11:q.every)*(q.rise>=0&&d>=q.rise?1+q.pct:1))});
  if(dom===1||dom===15)for(i=0;i<st.length;i++)if(st[i].start<=d)add(d,6,NONE,st[i].svc,PAY+i,-st[i].pay*(1+.03*dayYear[d]));
  if(wd===0||wd===6){if(r()<.3){k=K.pick(r,cardV);add(d,k[1],NONE,NONE,k[0],-(8+r()*90))}continue}
  n=Math.round((46+r()*26)*g);for(k=0;k<n;k++){c=K.weighted(r,cl.w);h=Math.max(.25,Math.round((.1-Math.log(1-r())*.36)*4)/4);add(d,1,c,1,NOV,h*(dayYear[d]>2?145:135))}
  n=Math.round((1+r()*2.4)*g);for(k=0;k<n;k++){c=K.weighted(r,cl.w);a=350+Math.pow(r(),2.6)*5200;add(d,2,c,2,NOV,a);if(r()<.16)add(d,9,c,2,NOV,-a*(.45+r()*.3))}
  n=Math.round((2+r()*3)*g);for(k=0;k<n;k++){c=K.weighted(r,cl.w);a=180+Math.pow(r(),2.2)*4200;add(d,3,c,3,NOV,a);add(d,8,c,3,NOV,-a*(.86+r()*.1))}
  n=Math.round(14+r()*14);for(k=0;k<n;k++){i=K.pick(r,cardV);add(d,i[1],NONE,NONE,i[0],-(i[1]===13?15+Math.pow(r(),3)*700:i[1]===15?60+r()*420:5+Math.pow(r(),2)*130))}}})();
var N=eDay.length;
var S={year:4,cli:-1,svc:-1,ven:-1},idx=new Int32Array(N),A=null,budget=[],bDefault=[],bYear=-1,anim=0,reveal=1;

function found(){var by={},i,v,out=[];for(i=0;i<N;i++){v=eVen[i];if(v===NOV||v>=PAY)continue;(by[v]=by[v]||[]).push(i)}
 Object.keys(by).forEach(function(v){var rows=by[v],gaps=[],k,med,ok=0,steps=0,last=-1,first,rise=null;if(rows.length<3)return;
  for(k=1;k<rows.length;k++)gaps.push(eDay[rows[k]]-eDay[rows[k-1]]);med=gaps.slice().sort(function(a,b){return a-b})[gaps.length>>1];
  var cad=med>=26&&med<=35?"every month":med>=85&&med<=95?"every quarter":med>=350&&med<=380?"every year":"";if(!cad)return;
  for(k=0;k<gaps.length;k++)if(Math.abs(gaps[k]-med)<=med*.2)ok++;if(ok/gaps.length<.9)return;
  for(k=1;k<rows.length;k++)if(Math.abs(eAmt[rows[k]]/eAmt[rows[k-1]]-1)>.02){steps++;last=k}if(steps>2)return;
  if(last>0)rise={day:eDay[rows[last]],pct:eAmt[rows[last]]/eAmt[rows[last-1]]-1};first=eDay[rows[0]];
  out.push({v:+v,cad:cad,amt:-eAmt[rows[rows.length-1]],since:first,ended:eDay[rows[rows.length-1]]<DAYS-med*2?eDay[rows[rows.length-1]]:-1,rise:rise,perYear:cad==="every month"?12:cad==="every quarter"?4:1})});return out}
var FOUND=found();

function compute(){var i,d,a,acct,n=0,inc=0,exp=0,prev=0,by=new Float64Array(ACCT.length),sr=new Float64Array(6),sc=new Float64Array(6),cr=new Float64Array(CLI.length),cc=new Float64Array(CLI.length),mi=new Float64Array(MONTHS),me=new Float64Array(MONTHS),vs=new Float64Array(VEN.length),lastDay=0,firstMonth=99,lastMonth=0;
 for(i=0;i<N;i++){if((S.cli>=0&&eCli[i]!==S.cli)||(S.svc>=0&&eSvc[i]!==S.svc)||(S.ven>=0&&eVen[i]!==S.ven))continue;d=eDay[i];a=eAmt[i];
  if(S.year>0&&dayYear[d]===S.year-1&&a>0&&(S.year<4||dayMonth[d]%12<11))prev+=a;
  if(S.year>=0&&dayYear[d]!==S.year)continue;
  idx[n++]=i;acct=eAcct[i];by[acct]+=a;if(a>0){inc+=a;mi[dayMonth[d]]+=a}else{exp-=a;me[dayMonth[d]]-=a}
  if(eSvc[i]!==NONE){if(a>0)sr[eSvc[i]]+=a;else sc[eSvc[i]]-=a}
  if(eCli[i]!==NONE){if(a>0)cr[eCli[i]]+=a;else cc[eCli[i]]-=a}
  if(eVen[i]<VEN.length)vs[eVen[i]]-=a;if(dayMonth[d]<firstMonth)firstMonth=dayMonth[d];if(dayMonth[d]>lastMonth)lastMonth=dayMonth[d]}
 A={n:n,inc:inc,exp:exp,prev:prev,by:by,sr:sr,sc:sc,cr:cr,cc:cc,mi:mi,me:me,vs:vs,m0:S.year<0?0:S.year*12,m1:S.year<0?MONTHS-1:Math.min(MONTHS-1,S.year*12+11)}}
function period(){return S.year<0?"the five years":S.year===4?"2026 so far":String(2022+S.year)}
function b(t,c){return'<b'+(c?' class="'+c+'"':"")+">"+t+"</b>"}
function drawWords(){var a=A,net=a.inc-a.exp,h="",k,top=-1,worst=-1,wm=9,tc=-1,five=0,order=[],recN=0,recSum=0;
 if(!a.n){$("#words").textContent="No entry matches these filters.";return}
 if(a.inc>0){h="In "+period()+", "+b(K.money(a.inc))+" came in and "+b(K.money(a.exp))+" went out. That leaves "+b(K.money(net),net<0?"down":"up")+": "+b(Math.round(100*net/a.inc)+" cents")+" kept on each dollar."
  if(a.prev>0)h+=" Income is "+b((a.inc>=a.prev?"up ":"down ")+K.one(Math.abs(100*(a.inc/a.prev-1)))+"%",a.inc>=a.prev?"up":"down")+" on the same months a year earlier.";
  for(k=0;k<6;k++){if(a.sr[k]>0&&(top<0||a.sr[k]>a.sr[top]))top=k;if(a.sr[k]>0&&(a.sr[k]-a.sc[k])/a.sr[k]<wm){wm=(a.sr[k]-a.sc[k])/a.sr[k];worst=k}}
  if(top>=0&&S.svc<0)h+=" "+SVC[top]+" brings in the most ("+b(K.pct(a.sr[top],a.inc))+" of income)"+(worst>=0&&worst!==top?", while "+SVC[worst].toLowerCase()+" keeps the least ("+b(Math.round(100*wm)+"%")+" margin).":".");
  for(k=0;k<CLI.length;k++)if(a.cr[k]>0)order.push(k);order.sort(function(x,y){return a.cr[y]-a.cr[x]});
  if(S.cli<0&&order.length>5){tc=order[0];for(k=0;k<5;k++)five+=a.cr[order[k]];h+=" The largest client, "+K.esc(CLI[tc])+", is "+b(K.pct(a.cr[tc],a.inc))+" of income; the five largest together are "+b(K.pct(five,a.inc))+"."}}
 else h="In "+period()+", "+b(K.money(a.exp))+" went out under these filters, and nothing came in.";
 FOUND.forEach(function(f){if(a.vs[f.v]>0){recN++;recSum+=a.vs[f.v]}});
 if(recN&&S.cli<0&&S.svc<0)h+=" "+b(recN+" charges")+" come back on a schedule and add up to "+b(K.money(recSum))+".";
 $("#words").innerHTML=h}
function drawChart(){var o=K.canvas($("#chart")),c=o.c,w=o.w,h=o.h,a=A,m,n=a.m1-a.m0+1,max=1,L=46,B=20,T=8,mid,bw,x,y,cum=0,pts=[],cmax=1,cmin=0;
 for(m=a.m0;m<=a.m1;m++){if(a.mi[m]>max)max=a.mi[m];if(a.me[m]>max)max=a.me[m];cum+=a.mi[m]-a.me[m];pts.push(cum);if(cum>cmax)cmax=cum;if(cum<cmin)cmin=cum}
 mid=T+(h-T-B)/2;bw=(w-L)/n;var sc=(h-T-B)/2/max,ink=K.color("--ink"),mu=K.color("--quiet"),li=K.color("--line"),ac=K.color("--brand"),rd=K.color("--red"),go=K.color("--gold");
 c.font="12px "+getComputedStyle(document.body).fontFamily;c.textBaseline="middle";c.fillStyle=mu;c.textAlign="right";c.fillText(K.short(max),L-8,T+6);c.fillText("0",L-8,mid);c.fillText(K.short(-max),L-8,h-B-6);
 c.fillStyle=li;c.fillRect(L,T,w-L,1);c.fillRect(L,h-B,w-L,1);
 var shown=Math.ceil(n*reveal);
 for(m=0;m<shown;m++){x=L+m*bw;c.globalAlpha=.8;c.fillStyle=ac;y=a.mi[a.m0+m]*sc;c.fillRect(x+bw*.16,mid-y,bw*.68,y);c.fillStyle=rd;y=a.me[a.m0+m]*sc;c.fillRect(x+bw*.16,mid,bw*.68,y);c.globalAlpha=1}
 c.fillStyle=ink;c.fillRect(L,mid,w-L,1);
 var span=Math.max(cmax,-cmin)||1;c.strokeStyle=go;c.lineWidth=2;c.beginPath();for(m=0;m<shown;m++){x=L+m*bw+bw/2;y=mid-pts[m]/span*((h-T-B)/2-6);if(m)c.lineTo(x,y);else c.moveTo(x,y)}c.stroke();
 if(shown){c.fillStyle=go;c.beginPath();c.arc(L+(shown-1)*bw+bw/2,mid-pts[shown-1]/span*((h-T-B)/2-6),3.5,0,7);c.fill()}
 c.textAlign="center";c.textBaseline="top";c.fillStyle=mu;for(m=0;m<n;m++){var mm=(a.m0+m)%12;if(n<=12?(w>520||mm%2===0):mm===0)c.fillText(n<=12?K.MONTHS[mm]:String(2022+Math.floor((a.m0+m)/12)),L+m*bw+bw/2,h-B+5)}
 $("#chart").setAttribute("aria-label","Income and expenses by month for "+period()+". Kept at the end of the period: "+K.money(pts[pts.length-1]||0)+".")}
function animate(){cancelAnimationFrame(anim);if(K.reduced()){reveal=1;drawChart();return}var t0=performance.now();(function step(now){reveal=Math.min(1,(now-t0)/700);drawChart();if(reveal<1)anim=requestAnimationFrame(step)})(t0)}
function drawSvc(){var a=A,h="<thead><tr><th>Service</th><th>Income</th><th>Direct cost</th><th>Margin</th></tr></thead><tbody>",k,tr=0,tc=0,m;
 for(k=0;k<6;k++){if(!a.sr[k]&&!a.sc[k])continue;tr+=a.sr[k];tc+=a.sc[k];m=a.sr[k]?(a.sr[k]-a.sc[k])/a.sr[k]:0;h+='<tr class="pick'+(S.svc===k?" on":"")+'" data-svc="'+k+'" tabindex="0"><td>'+SVC[k]+"</td><td>"+K.money(a.sr[k])+"</td><td>"+K.money(a.sc[k])+'</td><td class="'+(m<0?"neg":"")+'"><span class="bar'+(m<0?" neg":"")+'" style="width:'+Math.round(Math.abs(m)*60)+'px"></span>'+Math.round(100*m)+"%</td></tr>"}
 h+="</tbody><tfoot><tr><td>All services</td><td>"+K.money(tr)+"</td><td>"+K.money(tc)+"</td><td>"+(tr?Math.round(100*(tr-tc)/tr)+"%":"n/a")+"</td></tr></tfoot>";$("#t-svc").innerHTML=h}
function drawCli(){var a=A,o=[],k,h="<thead><tr><th>Client</th><th>Income</th><th>Share</th><th>Margin</th></tr></thead><tbody>",m;for(k=0;k<CLI.length;k++)if(a.cr[k]>0)o.push(k);o.sort(function(x,y){return a.cr[y]-a.cr[x]});
 o.slice(0,9).forEach(function(k){m=(a.cr[k]-a.cc[k])/a.cr[k];h+='<tr class="pick'+(S.cli===k?" on":"")+'" data-cli="'+k+'" tabindex="0"><td>'+K.esc(CLI[k])+"</td><td>"+K.money(a.cr[k])+"</td><td>"+K.pct(a.cr[k],a.inc)+"</td><td>"+Math.round(100*m)+"%</td></tr>"});
 $("#t-cli").innerHTML=h+"</tbody>"+(o.length>9?'<tfoot><tr><td colspan="4" style="text-align:left;font-weight:400;font-style:italic">and '+(o.length-9)+" more clients</td></tr></tfoot>":"")}
function monthName(d){var t=new Date(D0+d*DAYMS);return K.MONTHS[t.getUTCMonth()]+" "+t.getUTCFullYear()}
function drawRec(){var a=A,o=FOUND.filter(function(f){return a.vs[f.v]>0}).sort(function(x,y){return a.vs[y.v]-a.vs[x.v]}),sum=0,h="<thead><tr><th>Charge</th><th>Each time</th><th>In "+period()+"</th></tr></thead><tbody>";
 o.forEach(function(f){sum+=a.vs[f.v]});
 o.slice(0,10).forEach(function(f){h+='<tr class="pick'+(S.ven===f.v?" on":"")+'" data-ven="'+f.v+'" tabindex="0"><td>'+K.esc(VEN[f.v])+(f.rise&&f.rise.pct>0?'<span class="tag up">up '+Math.round(100*f.rise.pct)+"% in "+monthName(f.rise.day)+"</span>":"")+(f.ended>=0?'<span class="tag end">stopped '+monthName(f.ended)+"</span>":"")+"<small>"+f.cad+", "+ACCT[eAcctOf(f.v)].toLowerCase()+", since "+monthName(f.since)+"</small></td><td>"+K.money(f.amt)+"</td><td>"+K.money(a.vs[f.v])+"</td></tr>"});
 $("#t-rec").innerHTML=h+"</tbody><tfoot><tr><td>"+o.length+" charges on a schedule</td><td></td><td>"+K.money(sum)+"</td></tr></tfoot>"}
var venAcct={};function eAcctOf(v){if(venAcct[v]===undefined){for(var i=0;i<N;i++)if(eVen[i]===v){venAcct[v]=eAcct[i];break}}return venAcct[v]}
function actualOf(y){var out=new Float64Array(ACCT.length),i;for(i=0;i<N;i++)if(dayYear[eDay[i]]===y&&eAmt[i]<0)out[eAcct[i]]-=eAmt[i];return out}
function nice(v){var s=v>200000?5000:v>40000?1000:500;return Math.round(v/s)*s}
function setBudget(){var y=S.year<0?4:S.year,k,prev,act;if(y===bYear)return;bYear=y;act=actualOf(y);prev=y>0?actualOf(y-1):act;budget=[];bDefault=[];for(k=6;k<ACCT.length;k++){bDefault[k]=nice((y>0?prev[k]*(y===4?11/12:1)*1.06:act[k]));budget[k]=bDefault[k]}A.bAct=act;buildBudget()}
var bAct=null;
function buildBudget(){var host=$("#budget"),k,row,max;bAct=actualOf(bYear);host.innerHTML="";$("#b-title").innerHTML="Budget for "+(bYear===4?"2026, January to November":2022+bYear)+" <small>drag a mark, or use the arrow keys</small>";
 for(k=6;k<ACCT.length;k++){max=nice(Math.max(bAct[k],bDefault[k])*1.5)||1000;row=document.createElement("div");row.className="brow";
  row.innerHTML="<span>"+ACCT[k]+'</span><div class="btrack"><i></i><input type="range" min="0" max="'+max+'" step="'+(max>200000?5000:max>40000?1000:500)+'" value="'+budget[k]+'" data-k="'+k+'" aria-label="Budget for '+ACCT[k]+'"></div><em></em>';host.appendChild(row)}
 drawBudget()}
function drawBudget(){var rows=K.all("#budget .brow"),tb=0,ta=0,inc=0,i;for(i=0;i<N;i++)if(dayYear[eDay[i]]===bYear&&eAmt[i]>0)inc+=eAmt[i];
 rows.forEach(function(row){var inp=K.$("input",row),k=+inp.getAttribute("data-k"),max=+inp.max,act=bAct[k],bud=budget[k],diff=act-bud,fill=K.$("i",row);tb+=bud;ta+=act;
  fill.style.width=Math.min(100,100*act/max)+"%";fill.className=diff>0?"over":"";inp.setAttribute("aria-valuetext",K.money(bud)+" budgeted, "+K.money(act)+" spent");
  K.$("em",row).innerHTML=K.money(act)+" of "+K.money(bud)+'<small class="'+(diff>0?"neg":"")+'">'+(Math.abs(diff)<1?"on budget":K.money(Math.abs(diff))+(diff>0?" over":" left"))+"</small>"});
 var kept=inc?Math.round(100*(inc-ta)/inc):0,would=inc?Math.round(100*(inc-tb)/inc):0;
 $("#bsum").innerHTML=K.money(ta)+" spent against a budget of "+K.money(tb)+": "+(ta>tb?'<span class="neg">'+K.money(ta-tb)+" over</span>":K.money(tb-ta)+" under")+". If every line landed on its mark, the year would keep "+would+" cents on the dollar instead of "+kept+"."}
function date(d){var t=new Date(D0+d*DAYMS);return t.getUTCFullYear()+"-"+K.pad(t.getUTCMonth()+1,2)+"-"+K.pad(t.getUTCDate(),2)}
function detail(i){var v=eVen[i],a=eAcct[i];if(v>=PAY&&v!==NOV)return"Pay, "+STAFF[v-PAY];if(v!==NOV)return VEN[v];
 if(a===1)return K.one(eAmt[i]/(dayYear[eDay[i]]>2?145:135))+" h of support";if(a===0)return"Monthly agreement";if(a===2)return"Project work";if(a===3)return"Equipment sold";if(a===4)return"Licences, monthly";if(a===5)return"Backup and protection, monthly";
 if(a===7)return"Bought for resale, "+SVC[eSvc[i]].toLowerCase();if(a===8)return"Equipment bought for resale";if(a===9)return"Outside help on a project";return ACCT[a]}
var list=K.vlist({host:$("#rows"),rowH:30,rowClass:"le",render:function(k,row){var i=idx[A.n-1-k],a=eAmt[i];
 row.innerHTML="<span>"+date(eDay[i])+'</span><span class="x">'+ACCT[eAcct[i]]+"</span><span>"+K.esc(detail(i))+'</span><span class="x">'+(eCli[i]===NONE?"":K.esc(CLI[eCli[i]]))+'</span><span class="a'+(a<0?" neg":"")+'">'+(a<0?"(":"")+K.int(Math.abs(a))+"."+K.pad(Math.round(Math.abs(a)*100)%100,2)+(a<0?")":"")+"</span>"}});
function render(grow){compute();drawWords();drawSvc();drawCli();drawRec();setBudget();if(grow)animate();else drawChart();
 $("#count").textContent=K.int(A.n)+" of "+K.int(N)+", newest first"+(S.ven>=0?", only "+VEN[S.ven]:"");list.set(A.n);
 K.all("#f-year button").forEach(function(x,q){x.setAttribute("aria-pressed",String(q===(S.year<0?5:S.year)))});$("#f-cli").value=S.cli;$("#f-svc").value=S.svc}
["2022","2023","2024","2025","2026","All years"].forEach(function(n,q){var x=document.createElement("button");x.type="button";x.textContent=n;x.addEventListener("click",function(){S.year=q===5?-1:q;render(true)});$("#f-year").appendChild(x)});
function fill(sel,names,sorted){var o=names.map(function(n,i){return[n,i]});if(sorted)o.sort(function(a,b){return a[0]<b[0]?-1:1});o.forEach(function(e){var x=document.createElement("option");x.value=e[1];x.textContent=e[0];sel.appendChild(x)})}
fill($("#f-cli"),CLI,true);fill($("#f-svc"),SVC);
$("#f-cli").addEventListener("change",function(){S.cli=+this.value;render(true)});$("#f-svc").addEventListener("change",function(){S.svc=+this.value;render(true)});
$("#reset").addEventListener("click",function(){S.cli=S.svc=S.ven=-1;render(true)});
function pick(e){var t=e.target.closest("tr.pick");if(!t||(e.type==="keydown"&&e.key!=="Enter"&&e.key!==" "))return;e.preventDefault();var sel;
 if(t.hasAttribute("data-svc")){sel=+t.getAttribute("data-svc");S.svc=S.svc===sel?-1:sel;render(true);sel='[data-svc="'+sel+'"]'}
 else if(t.hasAttribute("data-cli")){sel=+t.getAttribute("data-cli");S.cli=S.cli===sel?-1:sel;render(true);sel='[data-cli="'+sel+'"]'}
 else{sel=+t.getAttribute("data-ven");S.ven=S.ven===sel?-1:sel;render(false);sel='[data-ven="'+sel+'"]'}
 var again=$(sel);if(again&&e.type==="keydown")again.focus()}
["t-svc","t-cli","t-rec"].forEach(function(id){$("#"+id).addEventListener("click",pick);$("#"+id).addEventListener("keydown",pick)});
$("#budget").addEventListener("input",function(e){var k=+e.target.getAttribute("data-k");budget[k]=+e.target.value;drawBudget()});
$("#b-reset").addEventListener("click",function(){bYear=-1;setBudget()});
$("#mark").textContent="Sample data, seed "+SEED;
$("#foot").textContent=K.int(N)+" ledger entries for "+CLI.length+" clients over five years, all made up and generated in this page from seed "+SEED+". Every sentence, total and margin here is computed from those entries; the charges that come back are found by their rhythm, not listed in advance. Nothing is stored and no account is read.";
K.watch($("#chart"),drawChart);render(true);
})();
`;

/** The whole page, as propose_page takes it. */
export const ACCOUNTING_HTML = sampleDocument({ title: "Accounting", css: CSS, body: BODY, js: JS });
