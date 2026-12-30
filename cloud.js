// 不用登录的共享数据：每 4 秒向数据库问一次变化。链接 #k= 后面是密钥，不写在代码里
{
const C=window.WH, box=(k,v)=>{try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch(e){return null}};
// 链接里任何位置的 k= 都认；地址栏一直保留密钥，所以从地址栏复制的链接也能用
const h=/k(?:=|%3D)([a-f0-9]{32})/i.exec(location.hash+' '+location.search);const key=h?h[1].toLowerCase():box('wh_k')||'';
const keepKey=()=>{if(!key)return;const t=location.hash.slice(1).split('&')[0];history.replaceState(null,'',location.pathname+'#'+(/^[a-z]+$/.test(t)?t+'&':'')+'k='+key)};
if(key){box('wh_k',key);keepKey();addEventListener('hashchange',keepKey)}
else{const el=document.createElement('div');el.id='nokey';el.setAttribute('role','alert');el.style.cssText='position:fixed;inset:0;z-index:99;background:#fff;color:#111;padding:32px 20px;font:18px/1.6 system-ui,sans-serif;overflow:auto';
  el.innerHTML='<h1 style="font-size:26px;margin:0 0 12px">链接不完整</h1><p>这个链接少了后面一段，所以读不到库存。请打开主管发的完整链接，结尾有 #k= 和一长串字母数字。</p><h1 style="font-size:26px;margin:32px 0 12px" lang="es">El enlace está incompleto</h1><p lang="es">Falta la parte final, por eso no se puede leer el inventario. Abra el enlace completo que le envió su supervisor; termina con #k= y una serie larga de letras y números.</p>';document.body.append(el)}
async function rpc(fn,body,ms=60000){
  const r=await fetch(C.url.replace(/\/$/,'')+'/rest/v1/rpc/'+fn,{method:'POST',signal:AbortSignal.timeout(ms),headers:{'Content-Type':'application/json',apikey:C.key},body:JSON.stringify({k:key,...body})});
  if(!r.ok)throw Object.assign(new Error('rpc '+r.status),{status:r.status,body:await r.text()});
  const t=await r.text();return t?JSON.parse(t):null}
const big=p=>/^(snaps|base)\//.test(p), D=new Map, L=[];let v=0,ready=false,bad=0,timer,going=false;
const snap=p=>({id:p.split('/').pop(),exists:D.has(p),data:()=>D.get(p),metadata:{}});
const apply=(p,d)=>{d==null?D.delete(p):D.set(p,d)};
const fire=ps=>{if(C.frozen)return;for(const l of L)if(!ps||ps.some(l.hit))l.send()};
async function poll(){
  clearTimeout(timer);if(going)return;going=true;
  try{const r=await rpc('wh_poll',{since:v},15000);document.body.classList.toggle('staff',r.role!=='admin');C.role=r.role;v=Math.max(v,r.v);for(const x of r.docs)if(!(x.p in Q))apply(x.p,x.d);if(!ready)for(const p in Q)apply(p,Q[p].d);
    const first=!ready||bad>=3;ready=true;bad=0;if(first)fire();else if(r.docs.length)fire(r.docs.map(x=>x.p));flush().catch(console.error)}
  catch(e){bad++;if(bad===3||e.status===400||e.status===403||e.status===401)for(const l of L)l.err?.({code:'unavailable'})}
  going=false;timer=setTimeout(poll,document.hidden?60000:bad?8000:4000)}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&key)poll()});
async function put(items){await rpc('wh_put',{items})}
// 员工点的内容先记在手机里，没网时不丢，连上后自动补发
let Q={};try{Q=JSON.parse(box('wh_q'))||{}}catch(e){}
let sending=null;const note=()=>{const n=Object.keys(Q).length;box('wh_q',JSON.stringify(Q));let el=document.getElementById('wait');
  if(!n||!waiting){if(el)el.hidden=true;return}
  if(!el){el=document.createElement('p');el.id='wait';el.setAttribute('role','status');el.style.cssText='position:fixed;left:0;right:0;bottom:0;z-index:50;margin:0;padding:12px 16px;background:#7a4b00;color:#fff;font:16px/1.4 system-ui,sans-serif;text-align:center';document.body.append(el)}
  el.hidden=false;el.textContent=document.documentElement.lang==='es'?`Sin internet: ${n} cambios guardados en este teléfono. Se envían solos al reconectar; no cierre la página.`:`没有网络：${n} 个改动已记在这台手机上，连上后自动发送，请不要关闭页面。`};
let waiting=false;
function flush(){return sending??=(async()=>{await null;try{for(let ks;(ks=Object.keys(Q).slice(0,80)).length;){const b=ks.map(p=>({p,d:Q[p].d,q:Q[p]}));
    try{await rpc('wh_put',{items:b.map(({p,d})=>({p,d}))},15000)}catch(e){if(e.status>=400&&e.status<500){for(const x of b)if(Q[x.p]===x.q)delete Q[x.p];waiting=false;note();throw e}waiting=true;note();return}
    for(const x of b)if(Q[x.p]===x.q)delete Q[x.p];waiting=false;note()}}finally{sending=null}})()}
async function write(p,d){if(!big(p)){apply(p,d);fire([p])}if(/^(ticks|diffs|marks|counts|aisles|assign)\//.test(p)){Q[p]={d};note();await flush();return}await put([{p,d}])}
const on=(hit,make)=>(next,err)=>{const l={hit,err,send:()=>next(make())};L.push(l);if(ready)l.send()};
const db={doc:p=>({set:d=>write(p,JSON.parse(JSON.stringify(d))),delete:()=>write(p,null),onSnapshot:on(q=>q===p,()=>snap(p)),
    get:async()=>{if(!big(p))return snap(p);const r=await rpc('wh_get',{paths:[p]});return{id:p,exists:p in r,data:()=>r[p],metadata:{}}}}),
  collection:c=>({onSnapshot:on(q=>q.startsWith(c+'/'),()=>({docs:[...D.keys()].filter(k=>k.startsWith(c+'/')).map(snap)}))})};
window.claude={use:async n=>{if(n!=='db'||!key||!C.url)return null;poll();return db}};
C.hasKey=!!key;
C.base=async()=>{if(!key)return[];const m=(await rpc('wh_get',{paths:['base/meta']}))['base/meta'];if(!m)return[];
  const ps=Array.from({length:m.parts},(_,i)=>'base/p'+i),r=await rpc('wh_get',{paths:ps});if(ps.some(p=>!r[p]))throw new Error('base');return ps.flatMap(p=>JSON.parse(r[p].j))};
C.saveBase=async parts=>{for(let i=0;i<parts.length;i++)await put([{p:'base/p'+i,d:{j:'['+parts[i].join(',')+']'}}]);await put([{p:'base/meta',d:{parts:parts.length}}])};
C.importAll=async items=>{for(let i=0,b=[],n=0;i<=items.length;i++){const x=items[i],s=x?JSON.stringify(x).length:0;if(b.length&&(!x||n+s>400000||b.length>=80)){await put(b);b=[];n=0}if(x){b.push(x);n+=s}}};
}
