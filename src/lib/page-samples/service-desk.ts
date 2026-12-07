// Sample page "Service desk" (#6419): a year of tickets for sixty-four made-up
// client companies, read against the response and resolution targets, with a
// timeline to scrub and to replay. Every figure is computed from the tickets
// generated in the page from one seed; nothing is stored, no account is read.
import { sampleDocument } from "./kit.ts";

const CSS = String.raw`
html[data-appearance="own"]{--bg:light-dark(#efece3,#0e1215);--panel:light-dark(#faf8f2,#151b1f);--ink:light-dark(#1a1f24,#e9e6dd);--muted:light-dark(#5d646b,#98a1a8);--quiet:light-dark(#5d646b,#98a1a8);--line:light-dark(#d6d1c2,#273037);--accent:light-dark(#0a6f6a,#56d6c9);--brand:light-dark(#0a6f6a,#56d6c9);--bad:light-dark(#b93a26,#ff8069);--warn:light-dark(#9a5a00,#f2b65a);--good:light-dark(#2c7a4b,#74d39c);--bar:light-dark(#9fb0ad,#3d5557);--cell:light-dark(#e7e3d7,#1b2328);--shade:light-dark(rgba(239,236,227,.6),rgba(14,18,21,.58));--focus:var(--brand);
--cond:"Avenir Next Condensed","Roboto Condensed","Arial Narrow","Helvetica Neue",system-ui,sans-serif;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace}
body{font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
.shell{max-width:1320px;margin:0 auto;padding:20px 20px 28px;display:grid;gap:12px}
.top{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;border-bottom:2px solid var(--ink);padding-bottom:10px}
.kicker{margin:0;font:11px/1.2 var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--quiet)}
h1{margin:4px 0 0;font:600 34px/1 var(--cond);letter-spacing:.01em;text-transform:uppercase}
.sample-mark{margin:0;font:11px/1 var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--warn);border:1px solid currentColor;padding:6px 9px}
h2{margin:0;font:600 12px/1.2 var(--cond);letter-spacing:.14em;text-transform:uppercase;color:var(--quiet)}
.panel{background:var(--panel);border:1px solid var(--line);padding:12px 14px;min-width:0}
.filters{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}
.chips,.seg{display:inline-flex;gap:0;border:1px solid var(--line)}
.chips button,.seg button,.btn{border:0;background:var(--panel);padding:6px 11px;font:600 12px/1.2 var(--cond);letter-spacing:.08em;text-transform:uppercase;color:var(--quiet)}
.chips button+button,.seg button+button{border-left:1px solid var(--line)}
.chips button[aria-pressed=true],.seg button[aria-pressed=true]{background:var(--ink);color:var(--bg)}
.btn{border:1px solid var(--line)}
.btn.go{color:var(--brand);border-color:var(--brand)}
.btn.go[aria-pressed=true]{background:var(--brand);color:var(--bg)}
.filters label{display:inline-flex;align-items:center;gap:6px;font:11px/1 var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--quiet)}
select{background:var(--panel);border:1px solid var(--line);padding:5px 6px;max-width:190px;font:12px/1.2 system-ui,sans-serif;text-transform:none;letter-spacing:0;color:var(--ink)}
.time-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-bottom:8px}
.time-head output{margin-left:auto;font:12px/1 var(--mono);color:var(--ink)}
#tl{width:100%;height:132px;touch-action:none;cursor:ew-resize}
#scrub{width:100%;margin:6px 0 0;accent-color:var(--brand)}
.legend{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px;font:11px/1.2 var(--mono);color:var(--quiet)}
.legend i{display:inline-block;width:9px;height:9px;margin-right:5px;vertical-align:-1px}
.kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}
.kpi{background:var(--panel);border:1px solid var(--line);border-top:3px solid var(--ink);padding:10px 14px 12px}
.kpi b{display:block;font:600 32px/1.05 var(--cond);margin-top:6px;white-space:nowrap}
.kpi small{display:block;margin-top:3px;font:11px/1.3 var(--mono);color:var(--quiet)}
.kpi.good{border-top-color:var(--good)}.kpi.bad{border-top-color:var(--bad)}.kpi.warn{border-top-color:var(--warn)}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.panel>h2{margin-bottom:10px}
.pr{display:grid;grid-template-columns:88px 1fr;gap:4px 12px;padding:7px 0;border-top:1px solid var(--line)}
.pr:first-of-type{border-top:0}
.pr strong{font:600 15px/1.1 var(--cond);letter-spacing:.04em}
.pr span.n{display:block;font:11px/1.3 var(--mono);color:var(--quiet)}
.meter{display:grid;grid-template-columns:74px 1fr auto;align-items:center;gap:8px;font:11px/1.2 var(--mono);color:var(--quiet)}
.meter+.meter{margin-top:4px}
.track{height:8px;background:var(--cell);position:relative;overflow:hidden}
.track i{position:absolute;inset:0 auto 0 0;background:var(--good);transition:width .28s ease-out}
.track i.low{background:var(--warn)}.track i.out{background:var(--bad)}
.meter em{font-style:normal;color:var(--ink);min-width:150px;text-align:right}
.heat{display:grid;grid-template-columns:30px repeat(24,minmax(0,1fr));gap:2px;font:10px/1 var(--mono);color:var(--quiet)}
.heat span{align-self:center}
.heat i{aspect-ratio:1/1;min-height:9px;background:var(--cell);transition:background-color .28s}
.heat .hh{text-align:center;padding-top:2px}
.note{margin:9px 0 0;font:11px/1.4 var(--mono);color:var(--quiet)}
.rows{display:grid;gap:2px}
.rowb{display:grid;grid-template-columns:minmax(84px,150px) 1fr 62px 62px;align-items:center;gap:10px;width:100%;border:0;background:none;padding:4px 6px;text-align:left;font:12px/1.2 system-ui,sans-serif}
.rowb:hover{background:var(--cell)}
.rowb[aria-pressed=true]{background:var(--ink);color:var(--bg)}
.rowb .track{height:10px}.rowb .track i{background:var(--bar)}
.rowb[aria-pressed=true] .track{background:color-mix(in oklab,var(--bg) 25%,transparent)}.rowb[aria-pressed=true] .track i{background:var(--bg)}
.rowb .nm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rowb .v{font:11px/1 var(--mono);text-align:right;white-space:nowrap}
.colh{display:grid;grid-template-columns:minmax(84px,150px) 1fr 62px 62px;gap:10px;padding:0 6px 4px;font:10px/1 var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--quiet)}
.colh span:nth-child(n+3){text-align:right}
.tickets h2 span{color:var(--ink);font-family:var(--mono);letter-spacing:0}
.th,.tk{display:grid;grid-template-columns:82px 112px minmax(110px,1.1fr) minmax(150px,1.7fr) 44px 84px 78px 78px 86px;gap:10px;align-items:center;padding:0 8px}
.th{font:10px/1 var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--quiet);padding-bottom:6px;border-bottom:1px solid var(--ink)}
#list{height:372px}
.tk{font-size:12px;border-bottom:1px solid var(--line);white-space:nowrap}
.tk>*{overflow:hidden;text-overflow:ellipsis}
.tk .id,.tk .num{font-family:var(--mono);font-size:11px}
.tk .num{text-align:right}
.p{font:600 11px/1 var(--cond);letter-spacing:.06em;padding:3px 0;text-align:center;border:1px solid var(--line)}
.p1{background:var(--bad);color:var(--panel);border-color:var(--bad)}.p2{color:var(--bad);border-color:var(--bad)}.p3{color:var(--ink)}.p4{color:var(--quiet)}
.st{font:11px/1 var(--mono)}.st.ok{color:var(--good)}.st.no{color:var(--bad)}
footer{font:11px/1.5 var(--mono);color:var(--quiet)}
@media (max-width:900px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.kpis .kpi:first-child{grid-column:1/-1}.grid{grid-template-columns:minmax(0,1fr)}}
@media (max-width:640px){.shell{padding:14px 12px 22px}h1{font-size:26px}.top{align-items:flex-start;flex-direction:column;gap:8px}.time-head output{margin-left:0;width:100%}
.th,.tk{grid-template-columns:76px minmax(0,1fr) 40px 70px}.th .x,.tk .x{display:none}.meter{grid-template-columns:62px 1fr}.meter em{grid-column:1/-1;text-align:left;min-width:0}.kpi b{font-size:26px}.rowb,.colh{grid-template-columns:minmax(70px,104px) 1fr 48px 50px;gap:8px}.filters label{width:100%;justify-content:space-between}select{max-width:none;flex:1}}
`;

const BODY = String.raw`
<div class="shell">
<header class="top">
  <div><p class="kicker">Service desk / 1 Dec 2025 to 30 Nov 2026</p><h1>One year on the board</h1></div>
  <p class="sample-mark" id="mark">Sample data</p>
</header>
<section class="filters" aria-label="Filters">
  <div class="chips" id="f-pri" role="group" aria-label="Priority"></div>
  <label>Category <select id="f-cat"><option value="-1">All categories</option></select></label>
  <label>Client <select id="f-co"><option value="-1">All clients</option></select></label>
  <label>Technician <select id="f-tech"><option value="-1">Everyone</option></select></label>
  <button class="btn" id="reset" type="button">Reset</button>
</section>
<section class="panel" aria-label="Timeline">
  <div class="time-head">
    <h2>Timeline</h2>
    <div class="seg" id="f-len" role="group" aria-label="Window length"></div>
    <button class="btn go" id="play" type="button" aria-pressed="false">Replay the year</button>
    <output id="range" aria-live="off"></output>
  </div>
  <canvas id="tl" role="img" aria-label="Tickets opened per day over the year, with the selected window"></canvas>
  <input id="scrub" type="range" min="0" max="335" step="1" value="304" aria-label="Start of the window, in days from 1 Dec 2025">
  <div class="legend"><span><i style="background:var(--bar)"></i>within both targets</span><span><i style="background:var(--bad)"></i>missed a target</span><span><i style="background:var(--warn)"></i>incident day</span></div>
</section>
<section class="kpis" aria-label="In the window" aria-live="polite">
  <div class="kpi"><h2>Tickets opened</h2><b id="k-n">0</b><small id="k-n2"></small></div>
  <div class="kpi" id="kc-resp"><h2>First response on target</h2><b id="k-resp">0</b><small id="k-resp2"></small></div>
  <div class="kpi" id="kc-reso"><h2>Resolved on target</h2><b id="k-reso">0</b><small id="k-reso2"></small></div>
  <div class="kpi"><h2>Median resolution</h2><b id="k-med">0</b><small id="k-med2"></small></div>
  <div class="kpi"><h2>Still open at the end</h2><b id="k-open">0</b><small id="k-open2"></small></div>
</section>
<div class="grid">
  <section class="panel"><h2>Against target, by priority</h2><div id="p-pri"></div></section>
  <section class="panel"><h2>When tickets arrive</h2><div class="heat" id="heat" role="img"></div><p class="note" id="heat-note"></p></section>
  <section class="panel"><h2>Technicians' load</h2><div class="colh"><span>Technician</span><span>Tickets</span><span>Hours</span><span>Missed</span></div><div class="rows" id="p-tech"></div></section>
  <section class="panel"><h2>Clients with the most tickets</h2><div class="colh"><span>Client</span><span>Tickets</span><span>Count</span><span>On target</span></div><div class="rows" id="p-co"></div></section>
</div>
<section class="panel tickets">
  <h2>Tickets in the window <span id="tcount"></span></h2>
  <div class="th" style="margin-top:10px"><span>Ticket</span><span class="x">Opened</span><span>Client</span><span class="x">Subject</span><span>Pri</span><span class="x">Technician</span><span class="x" style="text-align:right">Response</span><span class="x" style="text-align:right">Resolved</span><span>Targets</span></div>
  <div class="vhost" id="list" tabindex="0" role="table" aria-label="Tickets in the window"></div>
</section>
<footer id="foot"></footer>
</div>
`;

const JS = String.raw`
(function(){"use strict";
var SEED=6419,DAYS=365,T0=Date.UTC(2025,11,1),DAYMS=86400000,$=K.$;
var r=K.rng(SEED),CO=K.companies(r,64),TECH=K.people(r,14);
var CAT=["Access and passwords","Email","Workstation","Network","Printing","Backup","Security alert","Business application","Onboarding","Phone system"],CATW=[16,14,18,9,7,5,6,12,6,7];
var SUBJ=[["Password reset","Account locked out","Sign-in prompt keeps coming back","Shared folder access"],["Mailbox full","Cannot send to a group","Calendar not syncing","Suspicious message reported"],["Laptop slow after update","Blue screen at start","Docking station not seen","Battery swelling"],["Wi-Fi drops in the back office","Site offline","VPN refuses to connect","Switch port dead"],["Printer offline","Scans not arriving","Label printer misaligned","Toner order"],["Nightly job failed","Restore one folder","Backup size doubled","Offsite copy late"],["Malware quarantined","Sign-in from a new country","Disk encryption off","Patch refused"],["Invoice module frozen","Licence expired","Report export empty","Database slow"],["New hire next Monday","Departure today","Role change","Contractor for two weeks"],["Voicemail not delivered","Desk phone silent","Call queue change","Number transfer"]];
var PRI=["P1","P2","P3","P4"],PRIN=["Critical","High","Normal","Low"],PRIW=[3,13,47,37],RESP_T=[15,60,240,480],RESO_T=[240,480,1440,4320],WORK=[95,60,34,18];
var WD=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
var coW=[],techW=[],techSpeed=[],i;
for(i=0;i<CO.length;i++)coW.push(1/Math.pow(i+2.5,.85));
for(i=0;i<TECH.length;i++){techW.push(.55+r()*1.1);techSpeed.push(.72+r()*.62)}
var storms={};[47,131,214,302].forEach(function(d){storms[d]=3.1;storms[d+1]=1.7});
var tDay=[],tMin=[],tCo=[],tPri=[],tCat=[],tTech=[],tResp=[],tReso=[],tWork=[],tFlag=[],stormDay=new Uint8Array(DAYS);
(function make(){var d,n,k,mins,wd,season,load,p,c,t,m,after,resp,reso,w,tw,j,f;
 for(d=0;d<DAYS;d++){wd=(new Date(T0+d*DAYMS).getUTCDay()+6)%7;season=1+.16*Math.sin((d-40)/365*6.2832)+.07*Math.sin(d/9);
  n=Math.round((wd>4?34:186)*season*(storms[d]||1)*(.86+r()*.28));if(storms[d])stormDay[d]=1;load=n/150;mins=[];
  for(k=0;k<n;k++){m=r()<.14?r()*1440:((r()<.56?10.3:14.2)+K.gauss(r)*1.55)*60;mins.push(Math.max(0,Math.min(1439,Math.round(m))))}
  mins.sort(function(a,b){return a-b});
  for(k=0;k<n;k++){m=mins[k];p=K.weighted(r,storms[d]?[9,26,42,23]:PRIW);c=K.weighted(r,CATW);
   tw=[];for(j=0;j<TECH.length;j++)tw.push(techW[j]*(K.hash(j,c)%3===0?2.6:1));t=K.weighted(r,tw);
   after=wd>4||m<450||m>1080;
   resp=RESP_T[p]*.25*(.62+.5*load)*techSpeed[t]*(after&&p>0?1.9:1)*Math.exp(K.gauss(r)*.78);
   reso=resp+RESO_T[p]*.24*(.7+.36*load)*techSpeed[t]*Math.exp(K.gauss(r)*.92);
   w=Math.min(reso,6-Math.log(1-r())*WORK[p]);f=(resp>RESP_T[p]?1:0)|(reso>RESO_T[p]?2:0);
   tDay.push(d);tMin.push(m);tCo.push(K.weighted(r,coW));tPri.push(p);tCat.push(c);tTech.push(t);tResp.push(Math.max(1,Math.round(resp)));tReso.push(Math.max(2,Math.round(reso)));tWork.push(Math.max(3,Math.round(w)));tFlag.push(f)}}})();
var N=tDay.length;
var S={pri:[1,1,1,1],cat:-1,co:-1,tech:-1,start:304,len:30};
var daily=new Uint16Array(DAYS),dailyBad=new Uint16Array(DAYS),idx=new Int32Array(N),A=null,timer=0;

function compute(){var n=0,respOk=0,resoOk=0,open=0,i,d,p,f,end=S.start+S.len,endMin=end*1440,at;
 var priN=[0,0,0,0],priResp=[0,0,0,0],priReso=[0,0,0,0],vals=[[],[],[],[]],rvals=[[],[],[],[]],heat=new Uint32Array(168),techN=new Uint32Array(TECH.length),techMin=new Float64Array(TECH.length),techBad=new Uint32Array(TECH.length),coN=new Uint32Array(CO.length),coBad=new Uint32Array(CO.length);
 daily.fill(0);dailyBad.fill(0);
 for(i=0;i<N;i++){p=tPri[i];if(!S.pri[p]||(S.cat>=0&&tCat[i]!==S.cat)||(S.co>=0&&tCo[i]!==S.co)||(S.tech>=0&&tTech[i]!==S.tech))continue;
  d=tDay[i];f=tFlag[i];daily[d]++;if(f)dailyBad[d]++;at=d*1440+tMin[i];
  if(at<endMin&&at+tReso[i]>endMin)open++;
  if(d<S.start||d>=end)continue;
  idx[n++]=i;if(!(f&1)){respOk++;priResp[p]++}if(!(f&2)){resoOk++;priReso[p]++}priN[p]++;vals[p].push(tReso[i]);rvals[p].push(tResp[i]);
  heat[((new Date(T0+d*DAYMS).getUTCDay()+6)%7)*24+Math.floor(tMin[i]/60)]++;
  techN[tTech[i]]++;techMin[tTech[i]]+=tWork[i];if(f)techBad[tTech[i]]++;coN[tCo[i]]++;if(f)coBad[tCo[i]]++}
 A={n:n,respOk:respOk,resoOk:resoOk,open:open,priN:priN,priResp:priResp,priReso:priReso,vals:vals,rvals:rvals,heat:heat,techN:techN,techMin:techMin,techBad:techBad,coN:coN,coBad:coBad}}
function median(a){if(!a.length)return 0;var s=Float64Array.from(a).sort(),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}
function tone(el,share){el.className="kpi "+(share>=.9?"good":share>=.8?"warn":"bad")}
function cls(share){return share>=.9?"":share>=.8?"low":"out"}

function drawKpis(){var a=A,allv=[].concat(a.vals[0],a.vals[1],a.vals[2],a.vals[3]),med=median(allv);
 K.roll($("#k-n"),a.n,K.int);$("#k-n2").textContent=K.one(a.n/S.len)+" a day over "+S.len+" days";
 K.roll($("#k-resp"),a.n?100*a.respOk/a.n:0,function(v){return K.one(v)+"%"});$("#k-resp2").textContent=K.int(a.n-a.respOk)+" answered late";tone($("#kc-resp"),a.n?a.respOk/a.n:1);
 K.roll($("#k-reso"),a.n?100*a.resoOk/a.n:0,function(v){return K.one(v)+"%"});$("#k-reso2").textContent=K.int(a.n-a.resoOk)+" closed late";tone($("#kc-reso"),a.n?a.resoOk/a.n:1);
 $("#k-med").textContent=a.n?K.dur(med):"n/a";$("#k-med2").textContent="half of the tickets closed faster";
 K.roll($("#k-open"),a.open,K.int);$("#k-open2").textContent="opened before "+K.dayShort(T0+(S.start+S.len)*DAYMS)+", closed after"}
function meter(label,ok,n,med,target){var s=n?ok/n:0;return '<div class="meter"><span>'+label+'</span><div class="track"><i class="'+cls(s)+'" style="width:'+(100*s).toFixed(1)+'%"></i></div><em>'+K.pct(ok,n)+" within "+K.dur(target)+", median "+(n?K.dur(med):"n/a")+"</em></div>"}
function drawPri(){var h="",p;for(p=0;p<4;p++){h+='<div class="pr"><div><strong>'+PRI[p]+" "+PRIN[p]+'</strong><span class="n">'+K.int(A.priN[p])+" tickets</span></div><div>"+meter("Response",A.priResp[p],A.priN[p],median(A.rvals[p]),RESP_T[p])+meter("Resolution",A.priReso[p],A.priN[p],median(A.vals[p]),RESO_T[p])+"</div></div>"}$("#p-pri").innerHTML=h}
var heatCells=[];
function buildHeat(){var host=$("#heat"),d,h,c,s;for(d=0;d<7;d++){s=document.createElement("span");s.textContent=WD[d];host.appendChild(s);for(h=0;h<24;h++){c=document.createElement("i");host.appendChild(c);heatCells.push(c)}}
 s=document.createElement("span");host.appendChild(s);for(h=0;h<24;h++){s=document.createElement("span");s.className="hh";s.textContent=h%3===0?K.pad(h,2):"";host.appendChild(s)}}
function drawHeat(){var max=0,best=0,i,v;for(i=0;i<168;i++)if(A.heat[i]>max){max=A.heat[i];best=i}
 for(i=0;i<168;i++){v=max?A.heat[i]/max:0;heatCells[i].style.backgroundColor=v?"color-mix(in oklab,var(--brand) "+Math.round(12+88*Math.pow(v,.75))+"%,var(--cell))":"";heatCells[i].title=WD[Math.floor(i/24)]+" "+K.pad(i%24,2)+":00, "+K.int(A.heat[i])+" tickets"}
 var off=0;for(i=0;i<168;i++){if(Math.floor(i/24)>4||i%24<8||i%24>=18)off+=A.heat[i]}
 var t=max?"Busiest hour: "+WD[Math.floor(best/24)]+" "+K.pad(best%24,2)+":00 with "+K.int(max)+" tickets. "+K.pct(off,A.n)+" arrive outside 8:00 to 18:00 on weekdays.":"No ticket in this window.";
 $("#heat-note").textContent=t;$("#heat").setAttribute("aria-label","Tickets by weekday and hour. "+t)}
function drawTech(){var order=[],max=1,i,h="";for(i=0;i<TECH.length;i++){order.push(i);if(A.techN[i]>max)max=A.techN[i]}order.sort(function(a,b){return A.techN[b]-A.techN[a]});
 order.forEach(function(t){h+='<button type="button" class="rowb" data-tech="'+t+'" aria-pressed="'+(S.tech===t)+'"><span class="nm">'+K.esc(TECH[t])+'</span><span class="track"><i style="width:'+(100*A.techN[t]/max).toFixed(1)+'%"></i></span><span class="v">'+K.int(A.techMin[t]/60)+' h</span><span class="v">'+K.pct(A.techBad[t],A.techN[t])+"</span></button>"});$("#p-tech").innerHTML=h}
function drawCo(){var order=[],i,h="",max=1;for(i=0;i<CO.length;i++)if(A.coN[i])order.push(i);order.sort(function(a,b){return A.coN[b]-A.coN[a]});order=order.slice(0,10);if(order.length)max=A.coN[order[0]];
 order.forEach(function(c){h+='<button type="button" class="rowb" data-co="'+c+'" aria-pressed="'+(S.co===c)+'"><span class="nm">'+K.esc(CO[c])+'</span><span class="track"><i style="width:'+(100*A.coN[c]/max).toFixed(1)+'%"></i></span><span class="v">'+K.int(A.coN[c])+'</span><span class="v">'+K.pct(A.coN[c]-A.coBad[c],A.coN[c])+"</span></button>"});
 $("#p-co").innerHTML=h||'<p class="note">No ticket in this window.</p>'}
function stamp(i){var d=new Date(T0+tDay[i]*DAYMS);return K.MONTHS[d.getUTCMonth()]+" "+K.pad(d.getUTCDate(),2)+" "+K.pad(Math.floor(tMin[i]/60),2)+":"+K.pad(tMin[i]%60,2)}
var list=K.vlist({host:$("#list"),rowH:32,rowClass:"tk",render:function(k,row){var i=idx[k],f=tFlag[i],p=tPri[i];
 row.innerHTML='<span class="id">T-'+(100000+i)+'</span><span class="x id">'+stamp(i)+"</span><span>"+K.esc(CO[tCo[i]])+'</span><span class="x">'+SUBJ[tCat[i]][K.hash(i,SEED)%4]+'</span><span class="p p'+(p+1)+'">'+PRI[p]+'</span><span class="x">'+K.esc(TECH[tTech[i]])+'</span><span class="x num">'+K.dur(tResp[i])+'</span><span class="x num">'+K.dur(tReso[i])+'</span><span class="st '+(f?"no":"ok")+'">'+(f===0?"met":f===3?"both late":f===1?"late reply":"late close")+"</span>"}});

function drawTimeline(){var o=K.canvas($("#tl"),132),c=o.c,w=o.w,h=o.h,base=h-18,max=1,d,x,bw=w/DAYS,y,yb;
 for(d=0;d<DAYS;d++)if(daily[d]>max)max=daily[d];
 var bar=K.color("--bar"),bad=K.color("--bad"),ink=K.color("--ink"),muted=K.color("--quiet"),line=K.color("--line"),acc=K.color("--brand"),warn=K.color("--warn");
 for(d=0;d<DAYS;d++){x=d*bw;y=daily[d]/max*(base-8);yb=dailyBad[d]/max*(base-8);c.fillStyle=bar;c.fillRect(x,base-y,Math.max(1,bw-.6),y-yb);c.fillStyle=bad;c.fillRect(x,base-yb,Math.max(1,bw-.6),yb);if(stormDay[d]&&storms[d]>2){c.fillStyle=warn;c.beginPath();c.moveTo(x+bw/2-4,2);c.lineTo(x+bw/2+4,2);c.lineTo(x+bw/2,8);c.fill()}}
 c.fillStyle=K.color("--shade");c.fillRect(0,0,S.start*bw,base);c.fillRect((S.start+S.len)*bw,0,w,base);
 c.strokeStyle=acc;c.lineWidth=2;c.strokeRect(S.start*bw+1,1,Math.max(3,S.len*bw-2),base-1);
 c.fillStyle=line;c.fillRect(0,base,w,1);c.font="10px ui-monospace,Menlo,monospace";c.fillStyle=muted;c.textBaseline="top";
 for(d=0;d<DAYS;d++){var dt=new Date(T0+d*DAYMS);if(dt.getUTCDate()===1){x=d*bw;c.fillStyle=line;c.fillRect(x,base,1,5);c.fillStyle=muted;if(w>520||dt.getUTCMonth()%2===0)c.fillText(K.MONTHS[dt.getUTCMonth()],x+3,base+5)}}}

function render(full){compute();if(full!==false){drawPri();drawHeat();drawTech();drawCo()}drawKpis();drawTimeline();
 $("#range").textContent=K.day(T0+S.start*DAYMS)+" to "+K.day(T0+(S.start+S.len-1)*DAYMS);$("#tcount").textContent="/ "+K.int(A.n);list.set(A.n);
 var sc=$("#scrub");sc.max=DAYS-S.len;sc.value=S.start;sc.setAttribute("aria-valuetext",$("#range").textContent)}
function setStart(v){S.start=Math.max(0,Math.min(DAYS-S.len,Math.round(v)));render()}

function chips(){var host=$("#f-pri");PRI.forEach(function(name,p){var b=document.createElement("button");b.type="button";b.textContent=name;b.title=PRIN[p];b.setAttribute("aria-pressed","true");b.addEventListener("click",function(){S.pri[p]=S.pri[p]?0:1;if(!S.pri.some(Boolean))S.pri=[1,1,1,1];K.all("button",host).forEach(function(x,q){x.setAttribute("aria-pressed",String(!!S.pri[q]))});render()});host.appendChild(b)});
 var seg=$("#f-len");[["Week",7],["Month",30],["Quarter",91],["Year",365]].forEach(function(e){var b=document.createElement("button");b.type="button";b.textContent=e[0];b.setAttribute("aria-pressed",String(e[1]===S.len));b.addEventListener("click",function(){var mid=S.start+S.len/2;S.len=e[1];K.all("button",seg).forEach(function(x){x.setAttribute("aria-pressed",String(x===b))});setStart(mid-S.len/2)});seg.appendChild(b)})}
function fill(sel,names,sorted){var o=names.map(function(n,i){return[n,i]});if(sorted)o.sort(function(a,b){return a[0]<b[0]?-1:1});o.forEach(function(e){var x=document.createElement("option");x.value=e[1];x.textContent=e[0];sel.appendChild(x)})}
function stop(){clearInterval(timer);timer=0;$("#play").setAttribute("aria-pressed","false");$("#play").textContent="Replay the year"}
function play(){if(timer){stop();return}var still=K.reduced(),step=still?S.len:Math.max(1,Math.round(S.len/30));if(S.start>=DAYS-S.len)S.start=0;
 $("#play").setAttribute("aria-pressed","true");$("#play").textContent="Pause";render();
 timer=setInterval(function(){if(S.start>=DAYS-S.len){stop();return}S.start=Math.min(DAYS-S.len,S.start+step);render()},still?1400:80)}

chips();fill($("#f-cat"),CAT);fill($("#f-co"),CO,true);fill($("#f-tech"),TECH,true);buildHeat();
$("#f-cat").addEventListener("change",function(){S.cat=+this.value;render()});
$("#f-co").addEventListener("change",function(){S.co=+this.value;render()});
$("#f-tech").addEventListener("change",function(){S.tech=+this.value;render()});
$("#p-tech").addEventListener("click",function(e){var b=e.target.closest("[data-tech]");if(!b)return;var t=+b.getAttribute("data-tech");S.tech=S.tech===t?-1:t;$("#f-tech").value=S.tech;render();var again=$('[data-tech="'+t+'"]');if(again)again.focus()});
$("#p-co").addEventListener("click",function(e){var b=e.target.closest("[data-co]");if(!b)return;var c=+b.getAttribute("data-co");S.co=S.co===c?-1:c;$("#f-co").value=S.co;render();var again=$('[data-co="'+c+'"]');if(again)again.focus()});
$("#reset").addEventListener("click",function(){S.pri=[1,1,1,1];S.cat=S.co=S.tech=-1;$("#f-cat").value=$("#f-co").value=$("#f-tech").value="-1";K.all("#f-pri button").forEach(function(x){x.setAttribute("aria-pressed","true")});render()});
$("#scrub").addEventListener("input",function(){stop();setStart(+this.value)});
$("#play").addEventListener("click",play);
(function drag(){var cv=$("#tl"),down=false;function at(e){var b=cv.getBoundingClientRect();setStart((e.clientX-b.left)/b.width*DAYS-S.len/2)}
 cv.addEventListener("pointerdown",function(e){down=true;stop();cv.setPointerCapture(e.pointerId);at(e)});cv.addEventListener("pointermove",function(e){if(down)at(e)});
 cv.addEventListener("pointerup",function(){down=false});cv.addEventListener("pointercancel",function(){down=false})})();
$("#mark").textContent="Sample data / seed "+SEED;
$("#foot").textContent=K.int(N)+" tickets, "+CO.length+" client companies and "+TECH.length+" technicians, all made up and generated in this page from seed "+SEED+". Every figure above is computed from those rows. Nothing is stored and no account is read.";
K.watch($("#tl"),drawTimeline);render();
})();
`;

/** The whole page, as propose_page takes it. */
export const SERVICE_DESK_HTML = sampleDocument({ title: "Service desk", css: CSS, body: BODY, js: JS });
