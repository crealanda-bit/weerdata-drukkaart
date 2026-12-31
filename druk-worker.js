/* druk-worker: haalt elke 10 min metingen op, zoekt lage drukgebieden en bewaart hun spoor. KV-binding: DRUK */
const BRON='https://het-weer-in-de-polder.pages.dev/api/metar-eu';
const L0=-45,A0=34,DL=1.25,DA=1,NX=73,NY=39;
const BOEI='https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt';
/* boeien en zeestations van NOAA, alleen binnen het kaartgebied */
async function boeien(){
 try{
  const r=await fetch(BOEI,{headers:{'User-Agent':'weer-in-de-polder'}});
  if(!r.ok)return[];
  const uit=[];
  for(const regel of (await r.text()).split('\n')){
   if(!regel||regel[0]==='#')continue;
   const k=regel.trim().split(/\s+/);
   const[id,a,o,jr,mnd,dag,uur,min]=k,p=+k[15];
   if(!(+a>=34&&+a<=72&&+o>=-45&&+o<=45)||!(p>930&&p<1070))continue;
   const t=Date.UTC(+jr,mnd-1,+dag,+uur,+min);
   uit.push({id:'boei'+id,a:+a,o:+o,p,t})}
  return uit
 }catch(e){return[]}}
/* vliegvelden op de oceaan: Azoren, IJsland, Groenland, Ierland */
const WEST='https://aviationweather.gov/api/data/metar'
 +'?bbox=34,-45,72,-10&format=json';
async function west(){
 try{const r=await fetch(WEST,{headers:{'User-Agent':'weer-in-de-polder'}});
  return r.ok?await r.json():[]}catch(e){return[]}}
const SCHIP='https://www.ndbc.noaa.gov/ship_obs.php?uom=M&time=2';
/* schepen; kolommen: SHIP uur lat lon wdir wspd gst wvht dpd PRES PTDY */
async function schepen(){
 try{
  const r=await fetch(SCHIP,{headers:{'User-Agent':'weer-in-de-polder'}});
  if(!r.ok)return[];
  const tekst=(await r.text()).replace(/<[^>]*>|&nbsp;/g,' ');
  const nu=Date.now(),uit=[];
  for(const blok of tekst.split(/(?=\bSHIP\b)/)){
   const k=blok.trim().split(/\s+/);
   const uur=+k[1],a=+k[2],o=+k[3],p=+k[9];
   if(!(uur>=0&&uur<24)||!(a>=34&&a<=72)||!(o>=-45&&o<=45))continue;
   if(!(p>930&&p<1070))continue;
   let t=new Date(nu).setUTCHours(uur,0,0,0);
   if(t>nu+36e5)t-=864e5;
   const d3=isNaN(+k[10])?undefined:+k[10];
   uit.push({id:'schip'+a+','+o,a,o,p,t,d3})}
  return uit
 }catch(e){return[]}}
const km=(a,b,c,d)=>Math.hypot((a-c)*111,(b-d)*111*Math.cos((a+c)*Math.PI/360));
async function ronde(env){
 const r=await fetch(BRON);if(!r.ok)throw new Error('metingen '+r.status);
 /* de site mist soms hele blokken: per vliegveld de laatste meting tot 90 minuten bewaren */
 const laatst=(await env.DRUK.get('stations','json'))||{},tijd=Date.now();
 for(const m of [...await r.json(),...await west()]){const p=m.slp||m.altim,t=m.obsTime*1000||tijd,k=m.icaoId||m.lat+','+m.lon;
  /* hoog op het ijs zonder zeedruk (Groenland): niet te vertrouwen */
  if(!m.slp&&m.elev>500)continue;
  if(p>930&&p<1070&&!(laatst[k]&&laatst[k].t>t))laatst[k]={a:m.lat,o:m.lon,p,t,h:laatst[k]?.h}}
 for(const b of await boeien()){
  if(!(laatst[b.id]&&laatst[b.id].t>b.t))laatst[b.id]={a:b.a,o:b.o,p:b.p,t:b.t,h:laatst[b.id]?.h}}
 for(const x of await schepen()){
  if(!(laatst[x.id]&&laatst[x.id].t>x.t))
   laatst[x.id]={a:x.a,o:x.o,p:x.p,t:x.t,d3:x.d3}}
 for(const k in laatst)if(tijd-laatst[k].t>54e5)delete laatst[k];
 /* westkant: drukverloop bewaren en zoeken waar het 3 uur lang hard daalt */
 const dalers=[];
 for(const x of Object.values(laatst)){
  if(x.o>-5)continue;
  x.h=(x.h||[]).filter(q=>x.t-q[0]<144e5);
  if(!x.h.length||x.h[x.h.length-1][0]<x.t)x.h.push([x.t,x.p]);
  const was=x.h.find(q=>x.t-q[0]>=9e6&&x.t-q[0]<=126e5);
  /* schepen melden zelf de verandering over 3 uur */
  if(!was&&x.d3===undefined)continue;
  const d=x.d3??Math.round((x.p-was[1])*10)/10;
  if(d<=-3&&d>-25)dalers.push({a:x.a,o:x.o,d})}
 const daling=[];
 for(const x of dalers.sort((m,n)=>m.d-n.d)){
  if(daling.length<5&&!daling.some(y=>km(x.a,x.o,y.a,y.o)<400))daling.push(x)}
 await env.DRUK.put('stations',JSON.stringify(laatst));
 let s=Object.values(laatst);
 /* uitschieters: meer dan 6 hPa van de buren */
 s=s.filter(x=>{const b=s.filter(y=>y!==x&&Math.abs(y.a-x.a)<1.5&&Math.abs(y.o-x.o)<2.5).map(y=>y.p).sort((m,n)=>m-n);
  return b.length<3||Math.abs(x.p-b[b.length>>1])<6});
 /* op de oceaan: een andere meting in de buurt moet het ongeveer bevestigen */
 s=s.filter(x=>x.o>-10||s.some(y=>{if(y===x)return false;
  const d=km(x.a,x.o,y.a,y.o);return d<600&&Math.abs(x.p-y.p)<3+d/80}));
 const som=new Array(NX*NY).fill(0),w=new Array(NX*NY).fill(0);
 for(const x of s){const ci=Math.round((x.o-L0)/DL),cj=Math.round((x.a-A0)/DA);
  for(let j=Math.max(0,cj-4);j<=Math.min(NY-1,cj+4);j++)for(let i=Math.max(0,ci-5);i<=Math.min(NX-1,ci+5);i++){
   const d=km(x.a,x.o,A0+j*DA,L0+i*DL);if(d>450)continue;
   const g=Math.exp(-d*d/(2*130*130));som[j*NX+i]+=g*x.p;w[j*NX+i]+=g}}
 const v=som.map((t,k)=>w[k]>.02?Math.round(t/w[k]*10)/10:null);
 const nu=Date.now(),oud=(await env.DRUK.get('nu','json'))||{lows:[],nr:0};
 let nr=oud.nr;const vrij=oud.lows.filter(l=>nu-l.gezien<54e5&&!(l.onzeker&&l.o<-10)),lows=[],kern=[];
 for(let j=0;j<NY;j++)for(let i=0;i<NX;i++){const p=v[j*NX+i];if(p===null||p>1015)continue;
  let min=true,hoger=false;
  for(let y=-3;y<=3;y++)for(let x=-3;x<=3;x++){const q=(i+x>=0&&i+x<NX&&j+y>=0&&j+y<NY)?v[(j+y)*NX+i+x]:null;
   if(q===null||(!x&&!y))continue;if(q<p)min=false;if(q>=p+1)hoger=true}
  /* alleen een L als er rondom ook echt gemeten is */
  let rondom=0;
  for(const y of[-3,0,3])for(const x of[-3,0,3]){const a=i+x,b=j+y;
   if((x||y)&&a>=0&&a<NX&&b>=0&&b<NY&&v[b*NX+a]!==null)rondom++}
  if(min&&hoger&&rondom>=7)kern.push({a:A0+j*DA,o:L0+i*DL,p,rand:i<2||j<2||i>NX-3||j>NY-3})}
 kern.sort((a,b)=>a.p-b.p);
 for(const k of kern){
  if(lows.some(l=>km(l.a,l.o,k.a,k.o)<300))continue;
  let m=-1,best=350;vrij.forEach((l,n)=>{const d=km(l.a,l.o,k.a,k.o);if(d<best){best=d;m=n}});
  const v0=m<0?null:vrij.splice(m,1)[0];
  const onzeker=k.rand||!s.some(x=>km(x.a,x.o,k.a,k.o)<200);
  lows.push({id:v0?v0.id:++nr,a:k.a,o:k.o,p:k.p,onzeker,gezien:nu,
   spoor:[...(v0?v0.spoor:[]),[nu,k.a,k.o,k.p]].slice(-144)})}
 /* even niet gevonden: 90 min onthouden */
 vrij.forEach(l=>lows.push({...l,weg:true}));
 await env.DRUK.put('nu',JSON.stringify({t:nu,
  boeien:Object.keys(laatst).filter(k=>k.startsWith('boei')).length,
  schepen:Object.keys(laatst).filter(k=>k.startsWith('schip')).length,
  daling,
  nr,grid:{L0,A0,DL,DA,NX,NY,v},lows}))}
export default{
 async scheduled(e,env,ctx){ctx.waitUntil(ronde(env))},
 async fetch(q,env){return new Response((await env.DRUK.get('nu'))||'null',
  {headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'max-age=120'}})}};
