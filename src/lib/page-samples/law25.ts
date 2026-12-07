// Sample page "Privacy compliance" (#6419): where a made-up organization
// stands with Quebec's Law 25. A register of the personal information it
// holds (220,000 records), the incidents log, the assessments due and the
// requests from people, read into a readiness score that is computed from
// the entries, month by month, with the actions that would move it most.
// Everything is generated in the page from one seed. Not legal advice.
import { sampleDocument } from "./kit.ts";

const CSS = String.raw`
html[data-appearance="own"]{--bg:light-dark(#f3f5fb,#0c111e);--panel:light-dark(#ffffff,#141b2d);--ink:light-dark(#14213d,#e6ebf7);--muted:light-dark(#56637f,#94a1c0);--quiet:light-dark(#56637f,#94a1c0);--line:light-dark(#dde3f0,#253049);--accent:light-dark(#1d4ed8,#86a8ff);--brand:light-dark(#1d4ed8,#86a8ff);--good:light-dark(#18795a,#58d3a5);--warn:light-dark(#a86400,#f2ba62);--bad:light-dark(#bf3a2b,#ff8a7c);--soft:light-dark(#e9effc,#1a2440);--shadow:light-dark(rgba(20,33,61,.07),rgba(0,0,0,.35));--focus:var(--brand)}
body{font:14px/1.5 "Avenir Next","Segoe UI",Seravek,"Gill Sans",system-ui,sans-serif}
.band{height:6px;background:linear-gradient(90deg,var(--brand) 0 62%,var(--good) 62% 80%,var(--warn) 80% 92%,var(--bad) 92%)}
.shell{max-width:1240px;margin:0 auto;padding:24px 24px 34px;display:grid;gap:16px}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
.kicker{margin:0;color:var(--brand);font-weight:600;font-size:13px}
h1{margin:2px 0 4px;font-size:30px;line-height:1.15;font-weight:700;letter-spacing:-.015em}
.lead{margin:0;color:var(--quiet);max-width:52em}
.sample-mark{margin:0;background:var(--soft);color:var(--brand);font-weight:600;font-size:12.5px;padding:7px 12px;border-radius:999px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px 18px;box-shadow:0 1px 2px var(--shadow),0 8px 24px -16px var(--shadow);min-width:0}
h2{margin:0 0 10px;font-size:15px;font-weight:700}
h2 small{font-weight:400;color:var(--quiet);margin-left:6px;font-size:13px}
.asof{display:grid;grid-template-columns:auto 1fr auto;gap:14px;align-items:center}
.asof strong{font-size:15px;white-space:nowrap}
#asof{width:100%;accent-color:var(--brand)}
.pill,.chips button{border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:6px 13px;font-size:13px;color:var(--ink)}
.pill.go{background:var(--brand);border-color:var(--brand);color:var(--panel);font-weight:600}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chips button[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--panel)}
.hero{display:grid;grid-template-columns:300px minmax(0,1fr) minmax(0,1.15fr);gap:16px}
.dial{display:grid;justify-items:center;gap:6px;text-align:center}
.dial svg{width:210px;height:210px}
.dial circle{fill:none;stroke-width:16;stroke-linecap:round}
.dial .bg{stroke:var(--soft)}
.dial .fg{stroke:var(--brand);transform:rotate(-90deg);transform-origin:50% 50%;transition:stroke-dashoffset .6s cubic-bezier(.2,.8,.2,1),stroke .3s}
.dial text{fill:var(--ink);font-weight:700;font-size:54px;text-anchor:middle}
.dial .of{font-size:13px;font-weight:400;fill:var(--quiet)}
.dial p{margin:0;color:var(--quiet);font-size:13px}
.dial p b{color:var(--ink)}
#trend{width:100%;height:64px}
.comp{display:grid;grid-template-columns:minmax(0,1fr) 54px;gap:2px 10px;padding:7px 0;border-top:1px solid var(--line)}
.comp:first-of-type{border-top:0}
.comp span{font-weight:600}.comp em{font-style:normal;text-align:right;font-weight:700}
.comp small{grid-column:1/-1;color:var(--quiet)}
.track{grid-column:1/-1;height:8px;border-radius:999px;background:var(--soft);overflow:hidden}
.track i{display:block;height:100%;border-radius:999px;background:var(--good);transition:width .5s cubic-bezier(.2,.8,.2,1)}
.track i.mid{background:var(--warn)}.track i.low{background:var(--bad)}
.act{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;padding:8px 10px;border-radius:12px;cursor:pointer}
.act:hover{background:var(--soft)}
.act input{width:17px;height:17px;accent-color:var(--brand);margin:0}
.act b{color:var(--good);white-space:nowrap}
.act:has(input:checked){background:var(--soft)}
.note{margin:8px 0 0;color:var(--quiet);font-size:13px}
.two{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:16px}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th{font-weight:600;color:var(--quiet);text-align:right;padding:4px 0 6px 10px;font-size:12.5px;white-space:nowrap}
td{padding:6px 0 6px 10px;text-align:right;border-top:1px solid var(--line);white-space:nowrap}
th:first-child,td:first-child{text-align:left;padding-left:0;white-space:normal}
.wrapx{overflow-x:auto}
.sens{font-size:11.5px;font-weight:600;color:var(--bad);border:1px solid currentColor;border-radius:999px;padding:0 7px;margin-left:6px;white-space:nowrap}
.bad{color:var(--bad);font-weight:600}.ok{color:var(--good);font-weight:600}.warn{color:var(--warn);font-weight:600}
.sys{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;width:100%;text-align:left;border:0;background:none;padding:7px 8px;border-radius:10px;font:inherit;color:inherit}
.sys:hover{background:var(--soft)}.sys[aria-pressed=true]{background:var(--soft);outline:1.5px solid var(--brand)}
.sys small{color:var(--quiet)}.sys .track{margin-top:2px}.sys .track i{background:var(--brand)}
.log{max-height:300px;overflow:auto;display:grid;gap:0}
.item{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 10px;padding:8px 0;border-top:1px solid var(--line);font-size:13.5px}
.item:first-child{border-top:0}
.item time{color:var(--quiet);font-size:12.5px;white-space:nowrap}
.item small{grid-column:2;color:var(--quiet)}
.big{font-size:34px;font-weight:700;line-height:1.1}
.hist{display:flex;align-items:flex-end;gap:2px;height:70px;margin-top:10px}
.hist i{flex:1;background:var(--brand);border-radius:3px 3px 0 0;min-height:1px;transition:height .4s}
.hist i.late{background:var(--bad)}
.filters{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-bottom:12px}
.filters label{display:inline-flex;gap:8px;align-items:center;color:var(--quiet);font-size:13px}
select{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:6px 8px;color:var(--ink);max-width:230px;font-size:13.5px}
.count{margin-left:auto;font-weight:600}
.rh,.rr{display:grid;grid-template-columns:86px 86px minmax(130px,1.2fr) minmax(110px,1fr) 104px 96px 96px 130px minmax(120px,1fr);gap:12px;align-items:center;padding:0 6px;white-space:nowrap;font-size:13px}
.rh{color:var(--quiet);font-weight:600;font-size:12.5px;padding-bottom:6px}
.rr{border-top:1px solid var(--line)}
.rr>*{overflow:hidden;text-overflow:ellipsis}
.scroller>div{min-width:1080px}
#rows{height:352px}
footer{color:var(--quiet);font-size:12.5px}
@media (max-width:1040px){.hero{grid-template-columns:260px minmax(0,1fr)}.hero>.card:last-child{grid-column:1/-1}.three{grid-template-columns:minmax(0,1fr)}.two{grid-template-columns:minmax(0,1fr)}}
@media (max-width:640px){.shell{padding:16px 12px 24px;gap:12px}h1{font-size:23px}.top{flex-direction:column;gap:10px}.hero{grid-template-columns:minmax(0,1fr)}.asof{grid-template-columns:1fr auto}.asof #asof{grid-column:1/-1;grid-row:2}.card{padding:14px;border-radius:14px}.filters label{width:100%;justify-content:space-between}select{max-width:none;flex:1}.count{margin-left:0}.act{grid-template-columns:auto minmax(0,1fr)}.act b{grid-column:2}}
`;

const BODY = String.raw`
<div class="band"></div>
<div class="shell">
<header class="top">
  <div><p class="kicker">Privacy compliance / Quebec's Law 25</p><h1>Where we stand with personal information</h1><p class="lead">A made-up organization's register of the personal information it holds, read into one readiness score. An illustration of what a page can do, not legal advice.</p></div>
  <p class="sample-mark" id="mark">Sample data</p>
</header>
<section class="card asof" aria-label="As of">
  <strong>As of <span id="asof-t"></span></strong>
  <input id="asof" type="range" min="0" max="35" step="1" value="35" aria-label="Month the register is read at">
  <button class="pill go" id="play" type="button" aria-pressed="false">Replay three years</button>
</section>
<div class="hero">
  <section class="card dial" aria-label="Readiness score">
    <svg viewBox="0 0 200 200" role="img" id="dial"><circle class="bg" cx="100" cy="100" r="84"/><circle class="fg" id="arc" cx="100" cy="100" r="84" stroke-dasharray="527.8" stroke-dashoffset="527.8"/><text x="100" y="112" id="score">0</text><text class="of" x="100" y="138">out of 100</text></svg>
    <p id="score-note" aria-live="polite"></p>
    <canvas id="trend" role="img" aria-label="The score month by month over three years"></canvas>
  </section>
  <section class="card"><h2>What the score is made of</h2><div id="comps"></div></section>
  <section class="card"><h2>What would move it most <small>tick one to try it</small></h2><div id="acts"></div><p class="note" id="acts-note"></p></section>
</div>
<div class="two">
  <section class="card"><h2>The register, by category</h2><div class="wrapx"><table id="t-cat"></table></div></section>
  <section class="card"><h2>Where it is held <small>choose a system to read only it</small></h2><div id="systems"></div></section>
</div>
<div class="three">
  <section class="card"><h2>Incidents log <small id="inc-n"></small></h2><div class="log" id="incidents" tabindex="0"></div></section>
  <section class="card"><h2>Assessments <small id="as-n"></small></h2><div class="log" id="assess" tabindex="0"></div></section>
  <section class="card"><h2>Requests from people</h2><div class="big" id="rq-big"></div><p class="note" id="rq-note"></p><div class="hist" id="rq-hist" role="img"></div><p class="note">Days taken to answer, 0 to 60. The law gives 30.</p></section>
</div>
<section class="card">
  <h2>Records held</h2>
  <div class="filters">
    <label>Category <select id="f-cat"><option value="-1">All categories</option></select></label>
    <label>Show <select id="f-st"><option value="0">Every record</option><option value="1">Past its keep-until date</option><option value="2">No consent on record</option><option value="3">Consent withdrawn</option><option value="4">Purpose not documented</option><option value="5">Held outside Quebec</option></select></label>
    <button class="pill" id="reset" type="button">Clear filters and trials</button>
    <span class="count" id="count" aria-live="polite"></span>
  </div>
  <div class="scroller wrapx"><div>
    <div class="rh"><span>Record</span><span>Person</span><span>Category</span><span>System</span><span>Consent</span><span>Collected</span><span>Keep until</span><span>Held in</span><span>Purpose</span></div>
    <div class="vhost" id="rows" tabindex="0" role="table" aria-label="Records held"></div>
  </div></div>
</section>
<footer id="foot"></footer>
</div>
`;

const JS = String.raw`
(function(){"use strict";
var SEED=6419,N=220000,M=36,T0=Date.UTC(2023,11,1),DAYMS=86400000,$=K.$,r=K.rng(SEED),NEVER=32767;
var CAT=["Identity and contact","Employment file","Payroll and banking","Health and benefits","Customer account","Support conversations","Building access logs","Job applicants","Marketing contacts"];
var KEEP=[7,7,7,3,3,2,1,2,2],SENS=[0,0,1,1,0,0,1,0,0],CATW=[20,7,6,4,24,17,9,5,8];
var PURPOSE=["Knowing who we deal with","Managing employment","Paying people","Running the benefits plan","Serving the customer","Answering requests for help","Securing the premises","Hiring","Sending news and offers"];
var SYS=["People system","Payroll provider","Customer database","Help desk","Shared drive","Mail archive","Backups","Door system"];
var WHERE=["Quebec","Quebec","Canada, outside Quebec","Outside Canada","Quebec","Outside Canada","Canada, outside Quebec","Quebec"],OUT=[0,0,1,1,0,1,1,0],PURGE=[.4,.5,.3,.85,.05,.04,.5,.9],KNOWN=[.99,.99,.97,.96,.58,.5,.9,.99];
var CSYS=[[4,0,4,1,3,3,2,0],[8,1,0,0,3,2,2,0],[2,8,0,0,1,1,2,0],[5,2,0,0,2,1,1,0],[0,0,9,2,1,2,2,0],[0,0,1,9,0,3,1,0],[0,0,0,0,0,0,1,9],[5,0,0,0,3,3,1,0],[0,0,7,0,1,3,1,0]];
var CONS=["Explicit","Implied","None on record","Withdrawn"];
var rCat=new Uint8Array(N),rSys=new Uint8Array(N),rCons=new Uint8Array(N),rKnown=new Uint8Array(N),rCol=new Int16Array(N),rKeep=new Int16Array(N),rGone=new Int16Array(N);
(function(){var i,c,s,age,keep,old,x;for(i=0;i<N;i++){c=K.weighted(r,CATW);s=K.weighted(r,CSYS[c]);rCat[i]=c;rSys[i]=s;
  age=Math.floor(Math.pow(r(),1.9)*4300);rCol[i]=1094-age;old=age>1800;
  keep=rCol[i]+Math.floor(r()*r()*(c===1||c===2?2200:700))+Math.round(KEEP[c]*365);rKeep[i]=Math.min(NEVER-1,keep);
  rGone[i]=r()<PURGE[s]?Math.min(NEVER-1,keep+Math.floor(r()*40)):NEVER;
  x=r()+(s===4||s===5?.16:0)+(old?.1:0)+(c===8?.14:0);rCons[i]=x<.5?0:x<.86?1:x<1.19?2:3;if(SENS[c]&&rCons[i]===1&&r()<.6)rCons[i]=0;
  rKnown[i]=r()<KNOWN[s]-(old?.12:0)?1:0}})();
var INC=[],ITYPE=["Message sent to the wrong person","Laptop lost","Access by someone not allowed","Password given to a fake page","Folder open to everyone","Paper file left out"];
(function(){var i,n,t,sens,serious;for(i=0;i<148;i++){n=Math.max(1,Math.round(Math.exp(K.gauss(r)*1.9+1.6)));t=Math.floor(r()*ITYPE.length);sens=r()<.3;serious=(sens&&n>8)||n>400;
  INC.push({day:Math.floor(r()*1095),type:t,sys:Math.floor(r()*SYS.length),n:n,sens:sens,serious:serious,logged:r()<.82?Math.floor(r()*3):3+Math.floor(r()*25),told:serious?(r()<.74?1+Math.floor(r()*9):-1):0})}INC.sort(function(a,b){return a.day-b.day})})();
var ASM=[],TRIG=["New system","Information sent outside Quebec","New use of an existing file","Tool that makes automated decisions","Camera or badge reader added","Supplier changed"];
(function(){var i,due,x;for(i=0;i<44;i++){due=-200+Math.floor(r()*1250);x=r();ASM.push({sys:i<8?i:Math.floor(r()*SYS.length),trig:i<8&&OUT[i]?1:Math.floor(r()*TRIG.length),due:due,done:x<.5?due-Math.floor(r()*40):x<.78?due+10+Math.floor(r()*260):NEVER})}ASM.sort(function(a,b){return a.due-b.due})})();
var RQ=[],RTYPE=["Access","Correction","Deletion","Portability"];
(function(){var i,days;for(i=0;i<1180;i++){days=Math.max(1,Math.round(Math.exp(K.gauss(r)*.62+2.55)));RQ.push({day:Math.floor(r()*1095),type:K.weighted(r,[55,20,15,10]),days:days})}})();
var W=[22,22,12,16,14,14],CN=["Consent on record","Kept no longer than needed","Purpose documented","Assessments done","Incidents handled by the book","Requests answered in 30 days"];
var S={m:35,sys:-1,cat:-1,st:0,trial:{}},idx=new Int32Array(N),A=null,trend=new Float32Array(M),trendJob=0,timer=0;
function endDay(m){var d=new Date(T0);d.setUTCMonth(d.getUTCMonth()+m+1);return Math.round((d.getTime()-T0)/DAYMS)-1}
function monthLabel(m){var d=new Date(T0);d.setUTCMonth(d.getUTCMonth()+m);return K.MONTHS[d.getUTCMonth()]+" "+d.getUTCFullYear()}
function dayLabel(x){return K.day(T0+x*DAYMS)}
function validConsent(i){var c=rCons[i];return c===0||(c===1&&!SENS[rCat[i]]&&rCat[i]!==8)}

function read(m,trial,list){var D=endDay(m),i,c,s,n=0,valid=0,over=0,known=0,shown=0,T=trial||{},cat=[],sys=[],k,st;
 for(k=0;k<CAT.length;k++)cat.push({n:0,valid:0,over:0,out:0,none:0});for(k=0;k<SYS.length;k++)sys.push({n:0,over:0,unknown:0});var withdrawn=0;
 for(i=0;i<N;i++){if(rCol[i]>D||rGone[i]<=D)continue;s=rSys[i];c=rCat[i];if((S.sys>=0&&s!==S.sys)||(S.cat>=0&&c!==S.cat))continue;
  var isOver=rKeep[i]<D,cons=rCons[i],ok=validConsent(i),kn=rKnown[i];
  if(isOver&&T["d"+s])continue;if(cons===3&&T.w)continue;if(!ok&&cons!==3&&T["c"+c])ok=true;if(!kn&&T["p"+s])kn=1;
  n++;if(ok)valid++;else if(cons!==3)cat[c].none++;if(isOver)over++;if(kn)known++;else sys[s].unknown++;if(cons===3)withdrawn++;
  cat[c].n++;if(ok)cat[c].valid++;if(isOver)cat[c].over++;if(OUT[s])cat[c].out++;sys[s].n++;if(isOver)sys[s].over++;
  if(list){st=S.st;if(st===0||(st===1&&isOver)||(st===2&&!ok&&cons!==3)||(st===3&&cons===3)||(st===4&&!kn)||(st===5&&OUT[s]))idx[shown++]=i}}
 var aDue=0,aDone=0,aLate=0;ASM.forEach(function(a){if(a.due>D||(S.sys>=0&&a.sys!==S.sys))return;aDue++;if(a.done<=D||T.a)aDone++;else aLate++});
 var iN=0,iOk=0;INC.forEach(function(x){if(x.day>D||(S.sys>=0&&x.sys!==S.sys))return;iN++;if(x.logged<=2&&(!x.serious||x.told>0))iOk++});
 var qN=0,qOk=0,hist=new Uint16Array(20),qOpen=0;RQ.forEach(function(q){if(q.day>D)return;if(q.day+q.days>D){qOpen++;if(D-q.day<=30)return}qN++;if(q.days<=30)qOk++;hist[Math.min(19,Math.floor(q.days/3))]++});
 var comp=[n?valid/n:1,n?1-over/n:1,n?known/n:1,aDue?aDone/aDue:1,iN?iOk/iN:1,qN?qOk/qN:1],score=0;for(k=0;k<6;k++)score+=W[k]*comp[k];
 return{D:D,n:n,valid:valid,over:over,known:known,withdrawn:withdrawn,cat:cat,sys:sys,comp:comp,score:score,aDue:aDue,aLate:aLate,iN:iN,iOk:iOk,qN:qN,qOk:qOk,qOpen:qOpen,hist:hist,shown:shown}}

function tone(v){return v>=.9?"":v>=.75?"mid":"low"}
function drawDial(base){var s=A.score,arc=$("#arc"),any=Object.keys(S.trial).length>0;arc.style.strokeDashoffset=String(527.8*(1-s/100));arc.style.stroke="var("+(s>=85?"--good":s>=70?"--brand":s>=55?"--warn":"--bad")+")";
 K.roll($("#score"),s,function(v){return String(Math.round(v))});$("#dial").setAttribute("aria-label","Readiness score: "+Math.round(s)+" out of 100");
 $("#score-note").innerHTML=any?"With what you ticked: <b>"+K.one(s)+"</b>. Today it is <b>"+K.one(base)+"</b>.":"Computed from <b>"+K.int(A.n)+"</b> records, "+A.iN+" incidents, "+A.aDue+" assessments and "+K.int(A.qN)+" requests."}
function drawComps(){var h="",k,d=[K.int(A.n-A.valid)+" records lack a valid consent",K.int(A.over)+" records are past their keep-until date",K.int(A.n-A.known)+" records have no documented purpose",A.aLate+" of "+A.aDue+" assessments are overdue",(A.iN-A.iOk)+" of "+A.iN+" incidents were logged late or not notified",K.int(A.qN-A.qOk)+" of "+K.int(A.qN)+" requests took more than 30 days"];
 for(k=0;k<6;k++)h+='<div class="comp"><span>'+CN[k]+"</span><em>"+Math.round(100*A.comp[k])+'%</em><div class="track"><i class="'+tone(A.comp[k])+'" style="width:'+(100*A.comp[k]).toFixed(1)+'%"></i></div><small>'+d[k]+", worth "+W[k]+" points</small></div>";$("#comps").innerHTML=h}
function drawActs(base){var c=[],k,a=base,n=a.n||1;
 a.sys.forEach(function(s,k){if(s.over>0)c.push({id:"d"+k,text:"Destroy the "+K.int(s.over)+" records past their date in "+SYS[k],gain:W[1]*((1-(a.over-s.over)/Math.max(1,n-s.over))-(1-a.over/n))});if(s.unknown>0)c.push({id:"p"+k,text:"Document a purpose for "+K.int(s.unknown)+" records in "+SYS[k],gain:W[2]*s.unknown/n})});
 a.cat.forEach(function(x,k){if(x.none>0)c.push({id:"c"+k,text:"Record a valid consent for "+K.int(x.none)+" records of "+CAT[k].toLowerCase(),gain:W[0]*x.none/n})});
 if(a.withdrawn>0)c.push({id:"w",text:"Stop holding the "+K.int(a.withdrawn)+" records whose consent was withdrawn",gain:W[0]*((a.valid/Math.max(1,n-a.withdrawn))-a.valid/n)});
 if(a.aLate>0)c.push({id:"a",text:"Complete the "+a.aLate+" overdue assessments",gain:W[3]*a.aLate/a.aDue});
 c.sort(function(x,y){return y.gain-x.gain});var keep=c.filter(function(x){return S.trial[x.id]}),rest=c.filter(function(x){return!S.trial[x.id]}).slice(0,Math.max(0,7-keep.length)),h="";
 keep.concat(rest).forEach(function(x){h+='<label class="act"><input type="checkbox" data-id="'+x.id+'"'+(S.trial[x.id]?" checked":"")+"><span>"+x.text+"</span><b>+"+K.one(x.gain)+" pts</b></label>"});
 $("#acts").innerHTML=h||'<p class="note">Nothing left to do under these filters.</p>';$("#acts-note").textContent="Points are computed from the rows each action would touch. Ticking one changes nothing but this reading."}
function drawCats(){var h="<thead><tr><th>Category</th><th>Records</th><th>Valid consent</th><th>Past date</th><th>Outside Quebec</th><th>Kept</th></tr></thead><tbody>";
 A.cat.forEach(function(x,k){if(!x.n)return;var v=x.valid/x.n;h+="<tr><td>"+CAT[k]+(SENS[k]?'<span class="sens">sensitive</span>':"")+"</td><td>"+K.int(x.n)+'</td><td class="'+(v>=.9?"ok":v>=.75?"warn":"bad")+'">'+K.pct(x.valid,x.n)+'</td><td class="'+(x.over/x.n>.1?"bad":"")+'">'+K.int(x.over)+"</td><td>"+K.pct(x.out,x.n)+"</td><td>"+KEEP[k]+(KEEP[k]>1?" years":" year")+"</td></tr>"});
 $("#t-cat").innerHTML=h+"</tbody>"}
function drawSys(){var max=1,h="";A.sys.forEach(function(s){if(s.n>max)max=s.n});
 A.sys.forEach(function(s,k){h+='<button type="button" class="sys" data-sys="'+k+'" aria-pressed="'+(S.sys===k)+'"><span><b>'+SYS[k]+"</b> <small>"+WHERE[k]+"</small></span><span>"+K.int(s.n)+'</span><span class="track"><i style="width:'+(100*s.n/max).toFixed(1)+'%"></i></span><small>'+K.int(s.over)+" past date, "+K.int(s.unknown)+" without a purpose"+(OUT[k]?", needs an assessment":"")+"</small></button>"});$("#systems").innerHTML=h}
function drawLogs(){var D=A.D,h="",n=0,k,x;for(k=INC.length-1;k>=0;k--){x=INC[k];if(x.day>D||(S.sys>=0&&x.sys!==S.sys))continue;n++;if(n>60)continue;
  h+='<div class="item"><time>'+dayLabel(x.day)+"</time><span>"+ITYPE[x.type]+(x.serious?'<span class="sens">risk of serious harm</span>':"")+"</span><small>"+K.int(x.n)+(x.n>1?" people":" person")+", "+SYS[x.sys]+". "+(x.logged<=2?"Logged within "+(x.logged+1)+(x.logged?" days":" day"):'<span class="bad">Logged after '+x.logged+" days</span>")+(x.serious?(x.told>0?", regulator and people told in "+x.told+" days":', <span class="bad">nobody told</span>'):"")+".</small></div>"}
 $("#incidents").innerHTML=h||'<p class="note">No incident up to this date.</p>';$("#inc-n").textContent=n+" up to this date";
 h="";n=0;var late=0;for(k=ASM.length-1;k>=0;k--){x=ASM[k];if(x.due>D||(S.sys>=0&&x.sys!==S.sys))continue;n++;var done=x.done<=D||S.trial.a;if(!done)late++;
  h+='<div class="item"><time>due '+dayLabel(x.due)+"</time><span>"+SYS[x.sys]+": "+TRIG[x.trig]+"</span><small>"+(done?(x.done<=D?(x.done<=x.due?'<span class="ok">Done on time</span>':'<span class="warn">Done '+(x.done-x.due)+" days late</span>"):'<span class="ok">Done, in this trial</span>'):'<span class="bad">Overdue by '+(D-x.due)+" days</span>")+"</small></div>"}
 $("#assess").innerHTML=h||'<p class="note">No assessment due yet.</p>';$("#as-n").textContent=late+" overdue of "+n;
 $("#rq-big").textContent=K.pct(A.qOk,A.qN);$("#rq-note").textContent=K.int(A.qOk)+" of "+K.int(A.qN)+" answered within 30 days, "+A.qOpen+" still open.";
 var mx=1;for(k=0;k<20;k++)if(A.hist[k]>mx)mx=A.hist[k];h="";for(k=0;k<20;k++)h+='<i class="'+(k>=10?"late":"")+'" style="height:'+(100*A.hist[k]/mx).toFixed(1)+'%" title="'+k*3+" to "+(k*3+2)+" days: "+A.hist[k]+'"></i>';$("#rq-hist").innerHTML=h;$("#rq-hist").setAttribute("aria-label","Days taken to answer requests. "+$("#rq-note").textContent)}
var list=K.vlist({host:$("#rows"),rowH:32,rowClass:"rr",render:function(k,row){var i=idx[k],c=rCat[i],s=rSys[i],over=rKeep[i]<A.D,cons=rCons[i],ok=validConsent(i);
 row.innerHTML="<span>R-"+K.pad(i+1,6)+"</span><span>P-"+(10000+K.hash(i,SEED)%90000)+"</span><span>"+CAT[c]+"</span><span>"+SYS[s]+'</span><span class="'+(ok?"":cons===3?"bad":"warn")+'">'+CONS[cons]+"</span><span>"+dayLabel(rCol[i]).replace(/,/,"")+'</span><span class="'+(over?"bad":"")+'">'+dayLabel(rKeep[i]).replace(/,/,"")+"</span><span>"+WHERE[s]+"</span><span>"+(rKnown[i]?PURPOSE[c]:'<span class="warn">Not documented</span>')+"</span>"}});
function drawTrend(){var o=K.canvas($("#trend"),64),c=o.c,w=o.w,h=o.h,m,x,y,lo=100,hi=0,n=0;for(m=0;m<M;m++)if(trend[m]>0){n++;if(trend[m]<lo)lo=trend[m];if(trend[m]>hi)hi=trend[m]}if(!n)return;lo=Math.floor(lo-3);hi=Math.ceil(hi+3);
 c.strokeStyle=K.color("--brand");c.lineWidth=2;c.beginPath();var first=true;for(m=0;m<M;m++){if(!(trend[m]>0))continue;x=6+m*(w-12)/(M-1);y=h-14-(trend[m]-lo)/(hi-lo)*(h-22);if(first){c.moveTo(x,y);first=false}else c.lineTo(x,y)}c.stroke();
 if(trend[S.m]>0){x=6+S.m*(w-12)/(M-1);y=h-14-(trend[S.m]-lo)/(hi-lo)*(h-22);c.fillStyle=K.color("--ink");c.beginPath();c.arc(x,y,4.5,0,7);c.fill()}
 c.fillStyle=K.color("--quiet");c.font="11px system-ui,sans-serif";c.textBaseline="bottom";c.textAlign="left";c.fillText(monthLabel(0),4,h);c.textAlign="right";c.fillText(monthLabel(M-1),w-4,h)}
function fillTrend(){cancelAnimationFrame(trendJob);trend.fill(0);var m=0;(function step(){var k;for(k=0;k<3&&m<M;k++,m++)trend[m]=read(m,null,false).score;drawTrend();if(m<M)trendJob=requestAnimationFrame(step)})()}
function render(history){var any=Object.keys(S.trial).length>0,base=read(S.m,null,!any);A=any?read(S.m,S.trial,true):base;
 drawDial(base.score);drawComps();drawActs(base);drawCats();drawSys();drawLogs();$("#asof-t").textContent=monthLabel(S.m);$("#asof").value=S.m;$("#asof").setAttribute("aria-valuetext",monthLabel(S.m));
 $("#count").textContent=K.int(A.shown)+" of "+K.int(A.n)+" records held";list.set(A.shown,true);if(history)fillTrend();else drawTrend()}
function stop(){clearInterval(timer);timer=0;$("#play").setAttribute("aria-pressed","false");$("#play").textContent="Replay three years"}
$("#play").addEventListener("click",function(){if(timer){stop();return}S.m=0;this.setAttribute("aria-pressed","true");this.textContent="Pause";render(false);timer=setInterval(function(){if(S.m>=M-1){stop();return}S.m+=K.reduced()?6:1;if(S.m>M-1)S.m=M-1;render(false)},K.reduced()?1400:320)});
$("#asof").addEventListener("input",function(){stop();S.m=+this.value;render(false)});
$("#acts").addEventListener("change",function(e){var id=e.target.getAttribute("data-id");if(e.target.checked)S.trial[id]=1;else delete S.trial[id];render(false);var again=$('[data-id="'+id+'"]');if(again)again.focus()});
$("#systems").addEventListener("click",function(e){var b=e.target.closest("[data-sys]");if(!b)return;var k=+b.getAttribute("data-sys");S.sys=S.sys===k?-1:k;S.trial={};render(true);var again=$('[data-sys="'+k+'"]');if(again)again.focus()});
CAT.forEach(function(n,k){var o=document.createElement("option");o.value=k;o.textContent=n;$("#f-cat").appendChild(o)});
$("#f-cat").addEventListener("change",function(){S.cat=+this.value;S.trial={};render(true)});
$("#f-st").addEventListener("change",function(){S.st=+this.value;render(false)});
$("#reset").addEventListener("click",function(){S.sys=S.cat=-1;S.st=0;S.trial={};$("#f-cat").value="-1";$("#f-st").value="0";render(true)});
$("#mark").textContent="Sample data, seed "+SEED;
$("#foot").textContent=K.int(N)+" records, "+INC.length+" incidents, "+ASM.length+" assessments and "+K.int(RQ.length)+" requests, all made up and generated in this page from seed "+SEED+". The score and every count are recomputed from those entries on each change. The weights and the retention periods are choices of this sample, not the law's; this page is an illustration, not legal advice. Nothing is stored and no account is read.";
K.watch($("#trend"),drawTrend);render(true);
})();
`;

/** The whole page, as propose_page takes it. */
export const LAW25_HTML = sampleDocument({ title: "Privacy compliance", css: CSS, body: BODY, js: JS });
