// 不用登录的共享数据：每 4 秒向数据库问一次变化。链接 #k= 后面是密钥，不写在代码里
{
const C=window.WH, box=(k,v)=>{try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch(e){return null}};
const h=/^#k=([a-f0-9]{32})$/.exec(location.hash);let key=h?h[1]:box('wh_k')||'';
if(h){box('wh_k',key);history.replaceState(null,'',location.pathname+location.search)}
async function rpc(fn,body){
  const r=await fetch(C.url.replace(/\/$/,'')+'/rest/v1/rpc/'+fn,{method:'POST',headers:{'Content-Type':'application/json',apikey:C.key},body:JSON.stringify({k:key,...body})});
  if(!r.ok)throw Object.assign(new Error('rpc '+r.status),{status:r.status,body:await r.text()});
  const t=await r.text();return t?JSON.parse(t):null}
const big=p=>/^(snaps|base)\//.test(p), D=new Map, L=[];let v=0,ready=false,bad=0,timer,going=false;
const snap=p=>({id:p.split('/').pop(),exists:D.has(p),data:()=>D.get(p),metadata:{}});
const apply=(p,d)=>{d==null?D.delete(p):D.set(p,d)};
const fire=ps=>{for(const l of L)if(!ps||ps.some(l.hit))l.send()};
async function poll(){
  clearTimeout(timer);if(going)return;going=true;
  try{const r=await rpc('wh_poll',{since:v});document.body.classList.toggle('staff',r.role!=='admin');C.role=r.role;v=Math.max(v,r.v);for(const x of r.docs)apply(x.p,x.d);
    const first=!ready||bad>=3;ready=true;bad=0;if(first)fire();else if(r.docs.length)fire(r.docs.map(x=>x.p))}
  catch(e){bad++;if(bad===3||e.status===400||e.status===403||e.status===401)for(const l of L)l.err?.({code:'unavailable'})}
  going=false;timer=setTimeout(poll,document.hidden?60000:bad?8000:4000)}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&key)poll()});
async function put(items){await rpc('wh_put',{items})}
async function write(p,d){if(!big(p)){apply(p,d);fire([p])}await put([{p,d}])}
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
