/* druk-worker: haalt elke 10 min metingen op, zoekt lage drukgebieden en bewaart hun spoor. KV-binding: DRUK */
const BRON='https://het-weer-in-de-polder.pages.dev/api/metar-eu';
const L0=-25,A0=34,DL=1.25,DA=1,NX=57,NY=39;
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
   if(!(+a>=34&&+a<=72&&+o>=-25&&+o<=45)||!(p>930&&p<1070))continue;
   const t=Date.UTC(+jr,mnd-1,+dag,+uur,+min);
   uit.push({id:'boei'+id,a:+a,o:+o,p,t})}
  return uit
 }catch(e){return[]}}
const km=(a,b,c,d)=>Math.hypot((a-c)*111,(b-d)*111*Math.cos((a+c)*Math.PI/360));
async function ronde(env){
 const r=await fetch(BRON);if(!r.ok)throw new Error('metingen '+r.status);
 /* de site mist soms hele blokken: per vliegveld de laatste meting tot 90 minuten bewaren */
 const laatst=(await env.DRUK.get('stations','json'))||{},tijd=Date.now();
 for(const m of await r.json()){const p=m.slp||m.altim,t=m.obsTime*1000||tijd,k=m.icaoId||m.lat+','+m.lon;
  if(p>930&&p<1070&&!(laatst[k]&&laatst[k].t>t))laatst[k]={a:m.lat,o:m.lon,p,t}}
 for(const b of await boeien()){
  if(!(laatst[b.id]&&laatst[b.id].t>b.t))laatst[b.id]={a:b.a,o:b.o,p:b.p,t:b.t}}
 for(const k in laatst)if(tijd-laatst[k].t>54e5)delete laatst[k];
 await env.DRUK.put('stations',JSON.stringify(laatst));
 let s=Object.values(laatst);
 /* uitschieters: meer dan 6 hPa van de buren */
 s=s.filter(x=>{const b=s.filter(y=>y!==x&&Math.abs(y.a-x.a)<1.5&&Math.abs(y.o-x.o)<2.5).map(y=>y.p).sort((m,n)=>m-n);
  return b.length<3||Math.abs(x.p-b[b.length>>1])<6});
 const som=new Array(NX*NY).fill(0),w=new Array(NX*NY).fill(0);
 for(const x of s){const ci=Math.round((x.o-L0)/DL),cj=Math.round((x.a-A0)/DA);
  for(let j=Math.max(0,cj-4);j<=Math.min(NY-1,cj+4);j++)for(let i=Math.max(0,ci-5);i<=Math.min(NX-1,ci+5);i++){
   const d=km(x.a,x.o,A0+j*DA,L0+i*DL);if(d>450)continue;
   const g=Math.exp(-d*d/(2*130*130));som[j*NX+i]+=g*x.p;w[j*NX+i]+=g}}
 const v=som.map((t,k)=>w[k]>.02?Math.round(t/w[k]*10)/10:null);
 const nu=Date.now(),oud=(await env.DRUK.get('nu','json'))||{lows:[],nr:0};
 let nr=oud.nr;const vrij=oud.lows.filter(l=>nu-l.gezien<54e5),lows=[],kern=[];
 for(let j=0;j<NY;j++)for(let i=0;i<NX;i++){const p=v[j*NX+i];if(p===null||p>1015)continue;
  let min=true,hoger=false;
  for(let y=-3;y<=3;y++)for(let x=-3;x<=3;x++){const q=(i+x>=0&&i+x<NX&&j+y>=0&&j+y<NY)?v[(j+y)*NX+i+x]:null;
   if(q===null||(!x&&!y))continue;if(q<p)min=false;if(q>=p+1)hoger=true}
  if(min&&hoger)kern.push({a:A0+j*DA,o:L0+i*DL,p,rand:i<2||j<2||i>NX-3||j>NY-3})}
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
  nr,grid:{L0,A0,DL,DA,NX,NY,v},lows}))}
export default{
 async scheduled(e,env,ctx){ctx.waitUntil(ronde(env))},
 async fetch(q,env){return new Response((await env.DRUK.get('nu'))||'null',
  {headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'max-age=120'}})}};
