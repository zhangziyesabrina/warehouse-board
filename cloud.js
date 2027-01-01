// 不用登录的共享数据：每 4 秒向数据库问一次变化。链接 #k= 后面是密钥，不写在代码里
{
const C=window.WH, box=(k,v)=>{try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch(e){return null}};
// 链接里任何位置的 k= 都认；地址栏一直保留密钥，所以从地址栏复制的链接也能用
const hk=/(?:^|[^a-z])k(?:=|%3D)([a-f0-9]{32})(?![a-f0-9])/i.exec(location.hash+' '+location.search),su=/setup=([a-f0-9]{32})/i.exec(location.hash);
let tok=box('wh_t')||'',key=tok||(hk?hk[1].toLowerCase():box('wh_k')||'');const link=()=>!tok&&!!key;
// 用账户登录以后，地址栏里不留密钥；还在用旧链接的，地址栏保留密钥
const tidy=()=>{const t=location.hash.slice(1).split('&')[0],p=/^[a-z]+$/.test(t)?t:'';history.replaceState(null,'',location.pathname+(link()?'#'+(p?p+'&':'')+'k='+key:p?'#'+p:''))};
if(!su){if(link())box('wh_k',key);if(key)tidy();addEventListener('hashchange',()=>{if(key)tidy()})}
async function rpc(fn,body,ms=60000){
  const r=await fetch(C.url.replace(/\/$/,'')+'/rest/v1/rpc/'+fn,{method:'POST',signal:AbortSignal.timeout(ms),headers:{'Content-Type':'application/json',apikey:C.key},body:JSON.stringify({...(body.nokey?{}:{k:key}),...body,nokey:undefined})});
  if(!r.ok)throw Object.assign(new Error('rpc '+r.status),{status:r.status,body:await r.text()});
  const t=await r.text();return t?JSON.parse(t):null}
const L2=(z,e)=>`<span class="g1">${z}</span><span class="g2" lang="es">${e}</span>`;
function gate(kind){ // login：登录；setup：第一次设主管密码；old：旧链接不完整
  let el=document.getElementById('gate');if(el){if(el.dataset.k===kind)return;el.remove()}el=document.createElement('div');el.id='gate';el.dataset.k=kind;el.setAttribute('data-no','');
  el.innerHTML=`<style>#gate{position:fixed;inset:0;z-index:99;background:light-dark(#fff,#0a0d18);color:light-dark(#10142a,#e9edff);overflow:auto;display:grid;place-items:start center;padding:max(40px,9vh) 20px 40px}#gate form,#gate .bx{width:100%;max-width:380px}#gate h1{font-size:28px;margin:0 0 4px}#gate label{display:block;margin-top:18px;font-weight:600}#gate input{display:block;width:100%;min-height:52px;font-size:18px;margin-top:6px}#gate .go{width:100%;min-height:54px;font-size:19px;margin-top:24px}#gate p{margin:0}.g2{color:light-dark(#555c78,#a3abc9);font-weight:400;font-size:.86em;margin-left:8px}#gate .err{color:light-dark(#c8331b,#ff8d78);font-weight:600;margin-top:16px;min-height:1.5em}#gate .sh{background:none;border:0;color:var(--blue);padding:0;margin-top:6px;min-height:44px}</style>`+(kind==='old'?`<div class="bx"><h1>链接不完整</h1><p>这个链接少了后面一段，所以读不到库存。请打开主管发的完整链接。</p><h1 style="margin-top:32px" lang="es">El enlace está incompleto</h1><p lang="es">Abra el enlace completo que le envió su supervisor.</p></div>`
    :`<form><h1>仓库库位看板</h1><p>${kind==='setup'?'设置你的主管账户和密码。':L2('请登录','Inicie sesión')}</p><label>${L2('账户','Usuario')}<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${kind==='setup'?'Sabrina':(box('wh_n')||'').replace(/[^\w]/g,'')}"></label><label>${L2('密码','Contraseña')}<input name="password" type="password" autocomplete="${kind==='setup'?'new-password':'current-password'}" required></label>${kind==='setup'?'<label>再输入一次密码<input name="again" type="password" autocomplete="new-password" required></label>':''}<button type="button" class="sh">${L2('显示密码','Mostrar')}</button><p class="err" role="alert"></p><button class="go">${kind==='setup'?'保存并登录':L2('登录','Entrar').replace('class="g2"','class="g2" style="color:inherit"')}</button>${kind==='setup'?'':`<p style="margin-top:20px">${L2('忘了密码，请找 Sabrina。','Si olvidó la contraseña, pregunte a Sabrina.')}</p>`}</form>`);
  document.body.append(el);const f=el.querySelector('form');if(!f)return;const er=m=>f.querySelector('.err').innerHTML=m;
  f.querySelector('.sh').onclick=()=>{for(const i of f.querySelectorAll('[name=password],[name=again]'))i.type=i.type==='password'?'text':'password'};
  f.onsubmit=async e=>{e.preventDefault();const n=f.username.value.trim(),p=f.password.value,b=f.querySelector('.go');er('');
    if(kind==='setup'){if(!/^[A-Za-z][A-Za-z0-9_]{1,19}$/.test(n))return er('账户名只能用英文字母和数字，2 到 20 位，字母开头。');if(p.length<6)return er('主管密码至少 6 位。');if(p!==f.again.value)return er('两次输入的密码不一样。')}
    b.disabled=true;try{const r=await rpc(kind==='setup'?'wh_setup':'wh_login',kind==='setup'?{nokey:1,c:su[1],n,p}:{nokey:1,n,p},20000);
      if(r.ok){box('wh_t',r.t);box('wh_n',r.n);try{localStorage.removeItem('wh_k')}catch(e){}location.replace(location.pathname+(kind==='setup'?'#users':''));location.reload();return}
      er(kind==='setup'?'这个设置链接已经用过了。请在 Supabase 再运行一次，拿一个新的。':r.wait?L2(`错的次数太多，请等 ${+r.wait} 分钟再试。`,`Demasiados intentos. Espere ${+r.wait} min.`):r.off?L2('这个账户停用了，请找 Sabrina。','Cuenta desactivada. Pregunte a Sabrina.'):L2('账户或密码不对。','Usuario o contraseña incorrectos.'))}
    catch(x){er(L2('连不上网络，请再试一次。','Sin conexión. Intente de nuevo.'))}b.disabled=false};
  (f.username.value?f.password:f.username).focus()}
C.login=()=>{if(link()||!tok)gate('login')};
C.logout=async()=>{try{await rpc('wh_logout',{},8000)}catch(e){}try{localStorage.removeItem('wh_t');localStorage.removeItem('wh_q');localStorage.removeItem('wh_pos')}catch(e){}location.replace(location.pathname);location.reload()};
C.rpc=(f,b)=>rpc(f,b,20000);
const dead=()=>{clearTimeout(timer);if(tok){tok='';key='';try{localStorage.removeItem('wh_t')}catch(e){}}else try{localStorage.removeItem('wh_k')}catch(e){}going=true;gate('login')};
const big=p=>/^(snaps|base)\//.test(p), D=new Map, L=[];let v=0,ready=false,bad=0,timer,going=false,mk=null;
const snap=p=>({id:p.split('/').pop(),exists:D.has(p),data:()=>D.get(p),metadata:{}});
const apply=(p,d)=>{d==null?D.delete(p):D.set(p,d)};
const fire=ps=>{for(const l of L)if(!ps||ps.some(l.hit))l.send()};
async function poll(){
  clearTimeout(timer);if(going)return;going=true;
  try{const r=await rpc('wh_poll',{since:v},15000);{const m=r.me?JSON.stringify([r.me.role,r.me.perm,r.me.up]):'';if(ready&&mk!==null&&m!==mk){location.reload();return}mk=m}const chg=ready&&(C.acc!==!!r.acc||C.role!==r.role);C.me=r.me||null;C.acc=!!r.acc;C.role=r.role;C.up=r.me?!!r.me.up:r.role==='admin';document.body.classList.toggle('staff',!C.up);if(r.team)C.team=r.team;v=Math.max(v,r.v);for(const x of r.docs)if(!(x.p in Q))apply(x.p,x.d);if(!ready)for(const p in Q)apply(p,Q[p].d);
    const first=!ready||bad>=3;ready=true;bad=0;if(first||chg)fire();else if(r.docs.length)fire(r.docs.map(x=>x.p));flush().catch(console.error)}
  catch(e){if(/bad key/.test(e.body||'')){dead();return}bad++;if(bad===3||e.status===400||e.status===403||e.status===401)for(const l of L)l.err?.({code:'unavailable'})}
  going=false;timer=setTimeout(poll,document.hidden?60000:bad?8000:4000)}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&key)poll()});
async function put(items){await rpc('wh_put',{items})}
// 员工点的内容先记在手机里，没网时不丢，连上后自动补发
let Q={};try{Q=JSON.parse(box('wh_q'))||{}}catch(e){}
let sending=null;const note=()=>{const n=Object.keys(Q).length;box('wh_q',JSON.stringify(Q));let el=document.getElementById('wait');
  if(!n||!waiting||document.getElementById('gate')){if(el)el.hidden=true;return}
  if(!el){el=document.createElement('p');el.id='wait';el.setAttribute('role','status');el.style.cssText='position:fixed;left:0;right:0;bottom:0;z-index:50;margin:0;padding:12px 16px;background:#7a4b00;color:#fff;font:16px/1.4 system-ui,sans-serif;text-align:center';document.body.append(el)}
  el.hidden=false;el.textContent=document.documentElement.lang==='es'?`Sin internet: ${n} cambios guardados en este teléfono. Se envían solos al reconectar; no cierre la página.`:`没有网络：${n} 个改动已记在这台手机上，连上后自动发送，请不要关闭页面。`};
let waiting=false;
function flush(){return sending??=(async()=>{await null;try{for(let ks;(ks=Object.keys(Q).slice(0,80)).length;){const b=ks.map(p=>({p,d:Q[p].d,q:Q[p]}));
    try{await rpc('wh_put',{items:b.map(({p,d})=>({p,d}))},15000)}catch(e){if(e.status>=400&&e.status<500){for(const x of b)if(Q[x.p]===x.q)delete Q[x.p];waiting=false;note();v=0;D.clear();ready=false;poll();throw e}waiting=true;note();return}
    for(const x of b)if(Q[x.p]===x.q)delete Q[x.p];waiting=false;note()}}finally{sending=null}})()}
async function write(p,d){if(!big(p)){apply(p,d);fire([p])}if(/^(ticks|diffs|marks|counts|aisles|assign|found|urgent|zero)\//.test(p)){Q[p]={d};note();await flush();return}await put([{p,d}])}
const on=(hit,make)=>(next,err)=>{const l={hit,err,send:()=>next(make())};L.push(l);if(ready)l.send()};
const db={doc:p=>({set:d=>write(p,JSON.parse(JSON.stringify(d))),delete:()=>write(p,null),onSnapshot:on(q=>q===p,()=>snap(p)),
    get:async()=>{if(!big(p))return snap(p);const r=await rpc('wh_get',{paths:[p]});return{id:p,exists:p in r,data:()=>r[p],metadata:{}}}}),
  collection:c=>({onSnapshot:on(q=>q.startsWith(c+'/'),()=>({docs:[...D.keys()].filter(k=>k.startsWith(c+'/')).map(snap)}))})};
window.claude={use:async n=>{if(n!=='db'||!key||!C.url||su)return null;poll();return db}};
C.can=p=>{const m=C.me;return!m?0:m.role==='admin'?p==='mine'?0:2:p==='users'?0:+(m.perm?.[p]||0)};
if(su)gate('setup');else if(!key)rpc('wh_info',{nokey:1},15000).then(r=>gate(r?.acc?'login':'old')).catch(()=>gate('old'));
C.base=async()=>{if(!key||su)return[];try{const m=(await rpc('wh_get',{paths:['base/meta']}))['base/meta'];if(!m)return[];
  const ps=Array.from({length:m.parts},(_,i)=>'base/p'+i),r=await rpc('wh_get',{paths:ps});if(ps.some(p=>!r[p]))throw new Error('base');return ps.flatMap(p=>JSON.parse(r[p].j))}catch(e){if(/bad key/.test(e.body||'')){dead();return[]}throw e}};
C.saveBase=async parts=>{for(let i=0;i<parts.length;i++)await put([{p:'base/p'+i,d:{j:'['+parts[i].join(',')+']'}}]);await put([{p:'base/meta',d:{parts:parts.length}}])};
C.importAll=async items=>{for(let i=0,b=[],n=0;i<=items.length;i++){const x=items[i],s=x?JSON.stringify(x).length:0;if(b.length&&(!x||n+s>400000||b.length>=80)){await put(b);b=[];n=0}if(x){b.push(x);n+=s}}};
}
