{
const $=i=>document.getElementById(i), esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'), F=n=>Number(n).toLocaleString('en-US');
const SMALL=['WA','WB'], ZONES=['S','T','U','Z','P','A','WA','WB'], NAMES={A:'A 区',S:'S 区',T:'T 区',U:'U 区',Z:'Z 区',P:'P 区',WA:'WA 区',WB:'WB 区'};
const parse=b=>{const m=/^([A-Z]+)(\d+)-(\d+)-(\d+)$/.exec(b)||/^(A)(\d+)-(\d+)()$/.exec(b);return m&&(m[1]==='A')===!m[4]&&ZONES.includes(m[1])?{z:m[1],a:+m[2],b:+m[3],l:+m[4]||1}:null}, p2=n=>String(n).padStart(2,'0'), code=(z,a,b,l)=>z+p2(a)+'-'+p2(b)+(z==='A'?'':'-'+p2(l)); // A 区的编号没有层
// rows: [库位, 货品编码, 总库存, 占用, 批次, 失效日期, 良品1/0]; names: 编码 -> [名称, 其他条码]
let base=null, snap={id:'base',label:'—',at:null,rows:[],names:{}}, db=null, live=false, marks={}, moves={}, ticks={}, diffs={}, bins=null, dims={}, cfg={z:false}, M=null, pending=null;
const ui={zone:'WA',aisle:0,pick:'',limit:20};

// ticks：谁点了“完成”，大家实时看到，换新库存后清掉；n 是实际件数，和系统一样时不写
// diffs：实际和系统对不上的库位，盘点调整好之前不再推送。两者都不改库存、空位和已完成数量
const tid=m=>m.sku+'_'+m.from, ticked=m=>ticks[tid(m)]?.snap===snap.id, real=m=>ticked(m)?ticks[tid(m)].n??m.q:m.q;
const fin=j=>j.left.length>0&&j.left.every(ticked), held=r=>{const d=diffs[r[1]+'_'+r[0]];return d&&d.snap!==snap.id};
// 分配任务：assign/job_编码_目标 或 assign/aisle_WA01，大家用同一个链接，每台手机选一次名字，选 Sabrina 的才显示分配任务和更新库存
const CREW=['Bryan','Gynna','Samantha','Yanqi','Kevin'], SPARE='Sabrina2', crewLink=()=>window.WH?.role==='staff', acct=()=>!!window.WH?.me, can=p=>acct()?WH.can(p):boss()?p==='mine'?0:p==='users'?0:2:STAFF.includes(p)?2:0, boss=()=>acct()?WH.can('assign')===2:who==='Sabrina'&&!crewLink(), wk=()=>acct()?WH.can('mine')>0:!boss(), canUp=()=>acct()?!!WH.up:boss(), RO=()=>{const v=VIEWS.find(k=>!$('v-'+k).hidden);return can(v==='overview'?'inbound':v)<2};let assign={},logs={},counts={},aisles={},lost={l:[]},found={},pics={},hist={p:{}},past={p:{}},urgent={},who='';try{who=localStorage.getItem('who')||''}catch(e){}if(![...CREW,SPARE,'Sabrina'].includes(who))who='';
const jkey=j=>'job_'+j.sku+'_'+j.to;const my=()=>who, jobOf=j=>assign['job_'+j.sku+'_'+j.to]?.w||'', notMine=j=>{const w=jobOf(j);return!!w&&!boss()&&w!==my()};
let mine=[];try{mine=JSON.parse(localStorage.getItem('mine'))||[]}catch(e){}
const isMine=m=>mine.includes(tid(m)+'@'+ticks[tid(m)]?.at), busy=j=>j.left.some(ticked)&&!fin(j)&&!(my()&&jobOf(j)===my())&&!j.left.some(m=>ticked(m)&&isMine(m));

/* ---------- 计算 ---------- */
function grid(){ // 库位骨架：初始导出和当前导出里出现过的库位合并推算
  const A={};
  for(const r of [...base.rows,...snap.rows]){const p=parse(r[0]);if(!p)continue;const k=p.z+'|'+p.a,o=A[k]??={z:p.z,a:p.a,s:new Set};o.s.add(p.b*100+p.l)}
  const lv={};for(const o of Object.values(A))for(const c of o.s)(lv[o.z]??=new Set).add(c%100);
  const G=[];
  if(bins){ // 有 WMS 的库位主数据：库位以它为准。最大有货编号以外的、整条没放过货的，先列为没用过
    for(const [k,gs] of Object.entries(bins.a)){const m=/^([A-Z]+)(\d+)$/.exec(k);if(!m||!ZONES.includes(m[1]))continue;const z=m[1],a=+m[2],u=A[z+'|'+a],mx=u?Math.max(...[...u.s].map(c=>Math.floor(c/100))):0;
      for(const [L,bm] of gs)for(let i=0;i<bm.length;i++)if(bm[i]==='1')for(const l of L)G.push({id:code(z,a,i+1,l),z,a,b:i+1,l,none:i+1>mx,nu:!mx})}
    const has=new Set(G.map(g=>g.id));for(const r of snap.rows){const p=parse(r[0]);if(p&&!has.has(r[0])){has.add(r[0]);G.push({id:r[0],z:p.z,a:p.a,b:p.b,l:p.l,none:false})}}
    return G}
  for(const o of Object.values(A)){
    if(o.s.size<8)continue; // 零星几个库位的巷道，看不出规律，不推算
    const bays=[...new Set([...o.s].map(c=>Math.floor(c/100)))],mx=Math.max(...bays),odd=bays.some(b=>b%2),even=bays.some(b=>b%2===0);
    const L=[...new Set([...o.s].map(c=>c%100))].sort((x,y)=>x-y);
    for(let b=1;b<=mx;b++){if(b%2?!odd:!even)continue;const none=SMALL.includes(o.z)&&!bays.includes(b);for(const l of L)G.push({id:code(o.z,o.a,b,l),z:o.z,a:o.a,b,l,none})}
  }
  return G;
}
const openKey=g=>g.nu||!['S','T','U','Z'].includes(g.z)?g.z+p2(g.a):g.z, cap=z=>bins?.mx?.[z]??(['S','T','U','Z','P'].includes(z)?2:1);
// 要分开：商品资料 dims[编码]=[长,宽,高,重量,是不是香水类,货主]，尺寸从大到小。体积是立方英尺
const EAT=/\bgumm(y|ies)|capsule|softgel|probiotic|supplement|electrolyte|energy drink|loaded protein|protein powder|whey|creatine|milk powder|powdered milk|matcha|cat treats|\bsnacks?\b|cookies|\bcoffee beans?\b|食品/i, CHEM=/perfume|parfum|cologne|paint|marker|body glaze|glaze oil|body drops|body wash|shampoo|soap|remover|deterg|bleach|insect|pesticid/i;
const SBIN=[18,12,10], BMAX=50, FULL=94, BIN=111; // 小库位按 WMS 规格 18×12×10 英寸（1.25 立方英尺）算；同款合并不超过 50；大库位规格 111 立方英尺，两种加起来超过 85%（94）算太满，超过 111 多半是尺寸录错
const dv=d=>d[0]*d[1]*d[2]/1728, dOK=d=>{const v=d&&dv(d),r=v?d[3]/v:0;return!!v&&r<150&&(r>=1||v<=.02)&&d[3]>0},
  // 大件：最长边超过 14 英寸，或一件超过 0.25 立方英尺（小库位的五分之一）。大件只有几件也留在大库位
  dBig=d=>d[0]>14||dv(d)>.25,
  // 一个小库位能整齐摆下几件：六个方向里最多的
  fitN=d=>Math.max(...[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]].map(p=>p.reduce((n,i,x)=>n*Math.floor(SBIN[x]/d[i]+1e-9),1)));
const gram=s=>{s=s.toLowerCase().replace(/\s+/g,' ');const m=new Map;for(let i=0;i<s.length-1;i++){const g=s.slice(i,i+2);m.set(g,(m.get(g)||0)+1)}return m}, alike=(a,b)=>{const x=gram(a),y=gram(b);let n=0,t=0;for(const v of x.values())t+=v;for(const [k,v] of y){t+=v;n+=Math.min(v,x.get(k)||0)}return t?2*n/t:0};
function splits(raw){
  const Bg=[],inS=new Set,nm=k=>snap.names[k]?.[0]||'';
  for(const [b,rs] of raw){const p=parse(b);if(!p)continue;if(SMALL.includes(p.z))for(const r of rs)inS.add(r[1]);
    else if(['S','T','U','Z'].includes(p.z)){const m=new Map;for(const r of rs){const o=m.get(r[1])||m.set(r[1],{k:r[1],q:0,ok:true,lots:new Set}).get(r[1]);o.q+=r[2];o.lots.add(r[4]+'|'+r[5]);if(r[3]||!r[6])o.ok=false}
      Bg.push({b,l:[...m.values()].map(o=>{const d=dims[o.k];o.v=dOK(d)&&o.q*dv(d)<=111?o.q*dv(d):null;return o})})}}
  const small=o=>o.ok&&o.v!=null&&!dBig(dims[o.k])&&o.q<=fitN(dims[o.k])&&!inS.has(o.k),out=[],tgt={};
  for(const {b,l} of Bg)if(l.length===1&&l[0].v!=null&&!small(l[0]))(tgt[l[0].k]??=[]).push({b,o:l[0]});
  const same=(o,b)=>(tgt[o.k]||[]).filter(z=>z.b!==b&&o.v!=null&&z.o.v+o.v<=BMAX&&[...o.lots].join()===[...z.o.lots].join())[0];
  const add=(o,b,why,kind,bin,keep,pair)=>{const to=(kind==='small'?'SM-':'BG-')+b,j={sku:o.k,name:nm(o.k),to,tq:0,others:0,why:[],lot:'',exp:'',pl:'',nl:1,q:o.q,all:o.q,sp:{why,kind,bin,keep,pair,bv:pair??o.v??999,v:o.v??999}};j.mv=j.left=[{sku:o.k,from:b,to,q:o.q,occ:0,done:false}];out.push(j)};
  for(const {b,l} of Bg){
    if(l.length===1){if(small(l[0]))add(l[0],b,0,'small');continue}
    if(l.length!==2||l.some(o=>!o.ok))continue;
    const [x,y]=l,dx=dims[x.k],dy=dims[y.k];if(!dx||!dy)continue;
    // 两种货都只有一点点，都搬走才能空出这个大库位：有同款的并过去，没有的各放一个小库位
    if(l.every(o=>o.v!=null&&!dBig(dims[o.k])&&!inS.has(o.k)&&(same(o,b)&&o.v<=3||small(o)))){for(const o of l){const t=same(o,b);add(o,b,0,t?'same':'small',t?.b,null,x.v+y.v)}continue}
    const near=[0,1,2].every(i=>Math.abs(dx[i]-dy[i])<=Math.max(.6,.1*Math.max(dx[i],dy[i]))),nx=nm(x.k),ny=nm(y.k),chem=(o,d)=>d[4]||CHEM.test(nm(o.k)),eat=n=>EAT.test(n)&&!CHEM.test(n),sum=x.v!=null&&y.v!=null?x.v+y.v:0;
    const why=eat(nx)&&chem(y,dy)||eat(ny)&&chem(x,dx)?2:sum>FULL&&sum<=BIN?3:dx[5]===dy[5]&&near||alike(nx,ny)>=.8?1:0;if(!why)continue;
    const op=[];for(const o of l){const t=same(o,b);if(t)op.push([0,o,'same',t.b]);if(small(o))op.push([1,o,'small'])}
    if(why===1&&!op.some(z=>!dBig(dims[z[1].k])))continue; // 长得像、但是大件的，不拆
    op.sort((p,q)=>p[0]-q[0]||p[1].v-q[1].v);const [,o,kind,bin]=op[0]||[2,l.slice().sort((p,q)=>(p.v??999)-(q.v??999))[0],'big'],z=l.find(i=>i!==o);
    add(o,b,why,kind,bin,{k:z.k,q:z.q})}
  const rk=j=>[0,30,10,20][j.sp.why]+(j.sp.kind==='big'?1:0); // 先空出大库位，再食品和化学品，再太满，最后长得像
  return out.sort((a,b)=>rk(a)-rk(b)||a.sp.bv-b.sp.bv||(a.left[0].from<b.left[0].from?-1:1))}
function build(){
  const raw=new Map,sku=new Map;
  for(const r of snap.rows){if(!raw.has(r[0]))raw.set(r[0],[]);raw.get(r[0]).push(r);if(!sku.has(r[1]))sku.set(r[1],[]);sku.get(r[1]).push(r)}
  const now=new Map([...raw].map(([k,v])=>[k,v.map(r=>r.slice())]));
  const cur=Object.values(moves).filter(m=>m.snap===snap.id);
  for(const m of cur){const f=now.get(m.from);if(f){const k=f.filter(r=>r[1]!==m.sku);k.length?now.set(m.from,k):now.delete(m.from)}
    const t=now.get(m.to)||[];const e=t.find(r=>r[1]===m.sku);if(e)e[2]+=m.q;else t.push([m.to,m.sku,m.q,0,'','',1]);now.set(m.to,t)}
  const G=grid(),lvl={};
  for(const g of G){const o=lvl[g.z+g.l]??=[0,0];o[1]++;if(raw.has(g.id))o[0]++}
  const stat={};
  for(const g of G){const k=marks[g.id];
    g.s=now.has(g.id)?'occ':k?.s==='bad'?'bad':k?.s==='used'&&k.snap===snap.id?'used':k?.s!=='ok'&&(g.none&&!cfg.open?.[openKey(g)]||!bins&&lvl[g.z+g.l][0]/lvl[g.z+g.l][1]<.6)?'check':'empty';
    const o=stat[g.z]??={n:0,occ:0,empty:0,check:0,bad:0};o.n++;o[g.s==='used'?'occ':g.s]++}
  const big=['S','T','U',...(cfg.z?['Z']:[])],jobs=[],zoneOf=b=>parse(b)?.z;
  for(const [k,rs] of sku){
    const sm=rs.filter(r=>SMALL.includes(zoneOf(r[0]))),bg=rs.filter(r=>big.includes(zoneOf(r[0])));
    const mine=cur.filter(m=>m.sku===k), had=Object.values(moves).some(m=>m.sku===k);
    if(!bg.length||!sm.length||(new Set(sm.map(r=>r[0])).size<2&&!had))continue;
    const lots={};for(const r of sm)if(!held(r))(lots[r[4]+'|'+r[5]]??=[]).push(r);
    for(const [lk,ls] of Object.entries(lots)){ // 同商品、同批次、同失效日期才并到一起
      const same=bg.filter(r=>r[4]+'|'+r[5]===lk),me=mine.filter(m=>ls.some(r=>r[0]===m.from)),t=same.find(r=>r[0]===me[0]?.to)||same.sort((a,b)=>b[2]-a[2])[0],why=[];
      const occ=ls.reduce((s,r)=>s+r[3],0);
      if(!t)why.push('大库位没有同一批次的货，先不移');
      if(occ)why.push(`移出库位有 ${occ} 件占用，先确认订单`);
      if([...ls,...(t?[t]:[])].some(r=>!r[6]))why.push('有残品或异常状态');
      const mv=ls.map(r=>({sku:k,from:r[0],to:t?.[0]||'',q:r[2],occ:r[3],done:me.some(m=>m.from===r[0])})).sort((a,b)=>a.from<b.from?-1:1);
      const left=mv.filter(m=>!m.done),q=left.reduce((s,m)=>s+m.q,0);
      jobs.push({sku:k,name:snap.names[k]?.[0]||'',mv,left,q,to:t?.[0]||'',tq:t?t[2]+mv.reduce((s,m)=>s+(m.done?m.q:0),0):0,others:t?new Set(raw.get(t[0]).map(r=>r[1])).size-1:0,why,lot:ls[0][4],exp:ls[0][5],pl:ls[0][7]||'',nl:Object.keys(lots).length});
    }
  }
  for(const j of jobs)j.all=j.mv.reduce((s,m)=>s+m.q,0); // 按整单排序，点了一条也不会换位置
  jobs.sort((a,b)=>a.all/a.mv.length-b.all/b.mv.length||b.mv.length-a.mv.length);
  const open=new Set(jobs.filter(j=>j.left.length).map(j=>j.sku+'|'+j.to)),go=new Map;
  for(const j of jobs)if(!j.why.length)for(const m of j.left)if(!ticked(m))go.set(m.from,m);
  M={open,go,part:jobs.filter(j=>j.to&&j.left.length&&j.left.length<j.mv.length),G,stat,now,sku,jobs,wait:jobs.filter(fin),ready:jobs.filter(j=>j.left.length&&!j.why.length&&!fin(j)),check:jobs.filter(j=>j.left.length&&j.why.length&&j.left.length===j.mv.length&&!fin(j))};
  {const S=splits(raw);M.jobs=[...jobs,...S];M.split=S.filter(j=>!fin(j));M.wait=M.jobs.filter(fin)}
  M.top=new Set(M.ready.filter(j=>!busy(j)&&!notMine(j)).slice(0,10));M.first=new Set([...M.top].flatMap(x=>x.left.map(m=>m.from)));
}
// 先移：平均每清空一个小库位，要搬的件数最少的 10 单
const isTop=j=>M.top.has(j);
const sum=(zs,k)=>zs.reduce((s,z)=>s+(M.stat[z]?.[k]||0),0);

/* ---------- 画面 ---------- */
const mover=j=>{const m=j.left.find(m=>ticked(m)&&!isMine(m));return m&&ticks[tid(m)].w||''};
const SPW=['一个小库位就装得下，搬走能空出这个大库位','两种货很像，找货慢，有空再分开','吃的和化学品、香水、护肤品放在一起，要分开','两种货加起来太满，要分开'];
const SPG=[[2,'食品和化学品分开','怕串味、怕漏，早点做。'],[3,'太满的分开','两种货加起来超过大库位的 85%。'],[1,'长得像的分开，不急','不急，人手有空再做。没分开之前，拿货时核对编码最后 4 位。']];
const asgT=j=>{const k=jkey(j),d=dueOf(k);return(jobOf(j)===my()?'分给我的':`分给 ${esc(jobOf(j))}`)+(d<TD()?`，${md(d)} 没做完`:d>TD()?`，${md(d)} 做`:'')};
function spHTML(j){
  const s=j.sp,m=j.left[0],on=ticked(m);
  return `<article class="job sp"><div class="jh"><div><h3>${esc(j.name)||'（无名称）'}</h3>${jobOf(j)&&!on?`<p class="asg">${asgT(j)}</p>`:''}<p class="why">${s.pair!=null?'这个大库位里两种货都很少，两种都搬走，就能空出来':SPW[s.why]}</p></div></div>
  <div class="flow"><div><p class="cap">从这里拿走</p><div class="src${on?' d':''}"><button class="loc" data-see="${esc(m.from)}" title="在货架图上看位置">ATC-${esc(m.from)}</button><span>${on&&real(m)!==m.q?`✓ 实际 ${F(real(m))} 件，系统 ${F(m.q)} 件`:`${on?'✓ ':''}${F(m.q)} 件`}</span><i></i><small>${where(m.from)}</small>${on?'':ui.edit===tid(m)?`<div class="ed"><label for="fixN">实际找到</label><input id="fixN" type="number" inputmode="numeric" min="0" step="1" aria-label="实际件数"><button data-fixok="${esc(tid(m))}">保存</button><button data-fix0="${esc(tid(m))}">找不到，0 件</button><button data-fix="">取消</button></div>`:`<button class="fix" data-fix="${esc(tid(m))}">数量不对</button>`}</div><p class="code">只拿这个编码：<b data-no>${esc(j.sku)}</b></p></div>
  <div class="arr"><i></i><span>共 ${F(m.q)} 件</span></div>
  <div><p class="cap">放到这里</p><div class="dst">${s.kind==='same'?`<b>ATC-${esc(s.bin)}</b><span>${where(s.bin)}</span><span>那里已经有同款</span>`:s.kind==='small'?'<b>一个空的小库位</b><span>WA 或 WB，挑近的。在货架图上找蓝色的“空”。</span><span>一个小库位只放一种货。</span>':'<b>一个空的大库位</b><span>S、T、U、Z 里找。没有空的，先做能空出大库位的单。</span>'}<button data-ticks="${esc(j.sku+'|'+j.to)}">${on?'✓ 已全部完成，点这里撤销':'全部完成'}</button></div>${s.keep?`<p class="code">留在原来库位的：<b data-no>${esc(s.keep.k)}</b><br><span data-no>${esc(snap.names[s.keep.k]?.[0]||'')}</span></p>`:''}</div></div></article>`}
function jobHTML(j){
  if(j.sp)return spHTML(j);
  const lot=j.lot==='1'&&!j.pl?'没有分批次':`批次 ${esc(j.pl||j.lot)}`,ex=j.exp&&j.exp!=='-'?`，失效日期 ${esc(j.exp)}`:'';
  return `<article class="job${isTop(j)?' top':''}"><div class="jh"><div><h3>${isTop(j)?'<em class="tag">先移</em>':''}${esc(j.name)||'（无名称）'}</h3>${jobOf(j)&&!fin(j)?`<p class="asg">${asgT(j)}</p>`:''}${busy(j)?`<p class="prog">${mover(j)?esc(mover(j))+' 正在移这一单，请先做别的':'有人正在移这一单，请先做别的'}</p>`:j.left.some(ticked)&&!fin(j)?`<p class="prog">还没做完：完成 ${j.left.filter(ticked).length} 个，还剩 ${j.left.filter(m=>!ticked(m)).length} 个</p>`:''}<p class="mute">${esc(j.sku)}，${lot}${ex}${j.nl>1?'（这个商品有多个批次，分开移）':''}</p></div></div>
  ${j.why.length?`<p class="why">${esc(j.why.join('；'))}</p>`:''}
  <div class="flow"><div><p class="cap">从这里拿走</p>${j.mv.map(m=>`<div class="src${m.done||ticked(m)?' d':''}"><button class="loc" data-see="${esc(m.from)}" title="在货架图上看位置">ATC-${esc(m.from)}</button><span>${ticked(m)&&real(m)!==m.q?`✓ 实际 ${F(real(m))} 件，系统 ${F(m.q)} 件`:`${m.done||ticked(m)?'✓ ':''}${F(m.q)} 件${m.occ?`，占用 ${F(m.occ)}`:''}`}</span>${m.to&&!m.done?`<button data-tick="${esc(m.sku+'|'+m.from)}"${ticked(m)?'':' class="go"'}>${ticked(m)?'撤销':'完成'}</button>`:'<i></i>'}<small>${where(m.from)}</small>${m.to&&!m.done&&!ticked(m)?ui.edit===tid(m)?`<div class="ed"><label for="fixN">实际找到</label><input id="fixN" type="number" inputmode="numeric" min="0" step="1" aria-label="实际件数"><button data-fixok="${esc(tid(m))}">保存</button><button data-fix0="${esc(tid(m))}">找不到，0 件</button><button data-fix="">取消</button></div>`:`<button class="fix" data-fix="${esc(tid(m))}">数量不对</button>`:''}</div>`).join('')}</div>
  <div class="arr"><i></i><span>${j.left.length?`共 ${F(j.left.reduce((s,m)=>s+real(m),0))} 件`:'已移完'}</span></div>
  <div><p class="cap">放到这里</p><div class="dst${j.to?'':' no'}">${j.to?`<b>ATC-${esc(j.to)}</b><span>${where(j.to)}</span>${(q=>nums('目标库位现有',j.tq,q,j.tq+q,q<j.q?`比系统少 ${F(j.q-q)} 件`:q>j.q?`比系统多 ${F(q-j.q)} 件`:''))(j.left.reduce((s,m)=>s+real(m),0))}${j.others>0?`<span>里面还有 ${j.others} 种别的商品</span>`:''}${j.left.length?`<button data-ticks="${esc(j.sku+'|'+j.to)}">${j.left.every(ticked)?'✓ 已全部完成，点这里撤销':'全部完成'}</button>`:''}`:'<b>还没有目标</b>'}</div></div></div></article>`}
const dayOf=t=>{const d=new Date(t);return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`}, gkey=m=>dayOf(m.at)+'|'+m.sku+'|'+m.to;
const half=m=>m.snap===snap.id&&M.open.has(m.sku+'|'+m.to);
const total=all=>{const l=all.filter(m=>m.v!=='bad');return{g:new Set(l.filter(m=>!half(m)).map(gkey)).size,n:l.length,q:l.reduce((s,m)=>s+m.q,0)}};
const nums=(t,b,q,a,note='')=>`<dl class="nums"><div><dt>${t}</dt><dd>${F(b)} 件</dd></div><div><dt>移入</dt><dd>+${F(q)} 件</dd></div><div class="sum"><dt>移完总数</dt><dd>${F(a)} 件</dd></div></dl>${note?`<span>${note}</span>`:''}`;
function doneNums(ms){ // b、a 是移库前后两份库存明细里，目标库位同款的件数
  const l=ms.slice().sort((x,y)=>x.at-y.at),b=l[0].b,a=l.at(-1).a,q=ms.reduce((s,m)=>s+m.q,0);if(b==null||a==null)return'';
  const d=b+q-a;return nums('目标库位原有',b,q,a,d>0?`比相加少 ${F(d)} 件，可能期间已出库`:d<0?`比相加多 ${F(-d)} 件，可能期间有入库`:'')}
function doneHTML(l){ // 按天、再按商品和目标归在一起
  const D={};for(const m of l.slice().sort((a,b)=>b.at-a.at))((D[dayOf(m.at)]??={})[gkey(m)]??=[]).push(m);
  return Object.entries(D).map(([d,G])=>{const t=total(Object.values(G).flat());
    return `<div class="day"><div class="jh"><div><h3>${d===dayOf(Date.now())?'今天，':''}${d}</h3><p>移了 <b>${F(t.g)}</b> 单、<b>${F(t.q)}</b> 件，清空 <b>${F(t.n)}</b> 个小库位</p></div><button data-copy="${d}">复制当天记录</button></div></div>`+
    Object.values(G).map(ms=>{const m0=ms[0];return `<article class="job"><h3>${esc(m0.name||m0.sku)}</h3><p class="mute">${esc(m0.sku)}</p><div class="flow"><div><p class="cap">已从这里移走</p>${ms.slice().sort((a,b)=>a.from<b.from?-1:1).map(m=>{return `<div class="src fin"><b>ATC-${esc(m.from)}</b><span>${F(m.q)} 件</span></div>`}).join('')}</div><div class="arr"><i></i><span>共 ${F(ms.reduce((s,m)=>s+m.q,0))} 件</span></div><div><p class="cap">放到了这里</p><div class="dst"><b>ATC-${esc(m0.to)}</b>${doneNums(ms)}</div></div></div></article>`}).join('')}).join('');
}
/* ---------- 总览：空位、今天的人、还要做的任务、等主管处理的。home.js 画 ---------- */
function homeData(){return onDay('',()=>{
  const S=z=>{const s=M.stat[z]||{};return{z,e:s.empty||0,n:(s.occ||0)+(s.empty||0)}},L=TEAM,C=cntList(),op=j=>j.left.length&&!fin(j);
  const P=L.map(w=>{const t=taskOf(w),f=fTask(w),c=C.filter(c=>cWho(c)===w&&eff('cnt_'+c.k)===TD()),x=(k,l,d)=>({k,n:l.length,d:l.filter(d).length});
    return{w,t:[x('move',t.jobs,fin),x('patrol',t.ais,aDone),x('empty',t.es,aDone),x('find',f,fSt),x('count',c,c=>!cOpen(c))].filter(y=>y.n)}});
  const row=(k,l,g)=>({k,g:l.filter(g).length,u:l.filter(x=>!g(x)).length}),J=k=>rowsOf(k).flatMap(r=>r.js).filter(op),ls=lost.l.filter(x=>fSt(x)!=='y');
  const W=[...['up','down','apart'].map(k=>row(k,J(k),j=>jobOf(j))),row('patrol',allA('').filter(k=>!aDone(k)),ow),row('find',ls,x=>fWho(x)&&!fSt(x)),row('count',C.filter(cOpen),cWho)];
  return{T:TD(),at:snap.at,big:['S','T','U','Z'].map(S),small:SMALL.map(S),P,W,I:LG.map(([k,t])=>({k,t,n:ls.filter(x=>lgOf(x.b)===k).length})),L:logins(),diff:Object.keys(diffs).length,nf:ls.filter(x=>fSt(x)==='n').length,asg:can('assign')>0,team:L}})}
const goLost=k=>{ui.lg=k;ui.lw=who;ui.ll=0;$('lq').value='';location.hash='lost'};
function overview(){window.HOME?.draw({...homeData(),zone:z=>{ui.zone=z;ui.aisle=0;ui.from=null;location.hash='inbound';redo()},lost:goLost})}
// 每人每天做完几个任务。以前的名字：Bryan 现在是 Brayan，Samantha 现在是 Samy
const AKA={Bryan:'Brayan',Samantha:'Samy'}, nowN=w=>!TEAM.includes(w)&&TEAM.includes(AKA[w])?AKA[w]:w;
function doneDays(){const o={},g=(w,d)=>{w=nowN(w||'');return TEAM.includes(w)?o[w+'|'+d]??={move:0,patrol:0,empty:0,count:0,find:0}:null},p=(w,at,k,n=1)=>{const r=at&&g(w,dayOf(at));if(r)r[k]+=n};
  for(const l of Object.values(logs))for(const r of l.r||[]){const x=g(r.w,r.d);if(x){x.move+=r.j||0;x.find+=r.f||0}}
  const J=new Set;for(const t of Object.values(ticks))if(t.snap===snap.id){const k=t.w+t.sku+dayOf(t.at)+(toOf().get(tid(t))||'');if(!J.has(k)){J.add(k);p(t.w,t.at,'move')}}
  for(const [k,x] of Object.entries(aisles)){const D=new Set;for(const r of x?.r||[]){const q=r.w+dayOf(r.at);if(!D.has(q)){D.add(q);p(r.w,r.at,isE(k)?'empty':'patrol')}}}
  for(const c of Object.values(counts))for(const r of c?.r||[])p(r.w,r.at,'count');for(const f of Object.values(found))if(f?.r==='y'||f?.r==='n')p(f.w,f.at,'find');return o}
// 谁登录了看板：员工打开看板就记下当天第一次和最后一次的时间，存在 aisles/att_名字 {r:[],s:{日期:[第一次,最后一次]}}
let aisOK=false;function seenMe(){if(!db||!aisOK||document.hidden||!acct()||WH.me.role==='admin'||can('mine')!==2&&can('assign')!==2)return;const k='att_'+WH.me.n,o=aisles[k]?.s||{},d=TD(),now=Date.now(),c=o[d];if(c&&now-c[1]<9e5)return;
  const cut=addD(d,-45),s=Object.fromEntries(Object.entries(o).filter(([x])=>x>=cut));s[d]=[c?.[0]||now,now];aisles[k]={r:[],s};save('aisles/'+k,aisles[k])}
setInterval(seenMe,20000);document.addEventListener('visibilitychange',seenMe);
function logins(){const K=doneDays(),T=TD();return TEAM.map(w=>({w,d:Array.from({length:7},(_,i)=>{const d=addD(T,i-6),s=aisles['att_'+w]?.s?.[d],k=K[w+'|'+d],n=k?Object.values(k).reduce((a,b)=>a+b,0):0;return{d,a:s?.[0]||0,b:s?.[1]||0,n}})}))}
// 每个货的轨迹，谁在哪一天做了什么：从 WMS 库存日志整理，只有能分配任务的人看得到
// 轨迹里已经有的日子，下面的历史记录就不重复
const oldH=(s,E)=>{const d=can('assign')>0&&window.HOME?.first(s);return d?E.filter(e=>e[0]<d):E};
const opHTML=(s,id)=>can('assign')>0&&window.HOME?.ops(s,id,db,()=>{if(location.hash.startsWith('#lost'))lostV()})||'';
const qty=id=>(M.now.get(id)||[]).reduce((n,r)=>n+r[2],0), sideOf=b=>b%2?'右手边':'左手边';
// 照片确认过 WA02：每组 2 个编号；4 层的巷道照此处理，5 层的按每组 3 个画，等现场确认
function where(id){const p=parse(id);if(!p)return'';const four=p.z==='WA'&&p.a<=7;return SMALL.includes(p.z)?`${p.z}${p2(p.a)} 巷道，${sideOf(p.b)}，${four?`从巷道牌数第 ${Math.ceil(Math.ceil(p.b/2)/2)} 组，`:''}第 ${p.l} 层`:p.z==='A'?`A 区 ${p2(p.a)} 排，第 ${p.b} 个托盘`:`${p.z}${p2(p.a)} 巷道，${sideOf(p.b)}第 ${Math.ceil(p.b/2)} 个托盘`}
// 格子下面写编号，一行，不写 ATC-（Sabrina 要求）
const binNo=x=>`<small>${x.id}</small>`;
// 画一条巷道，俯视：人从左往右走进巷道，上面是左手边，下面是右手边。货架图和空位核对共用
function laneHTML(g,name,sm,cell,note){
  const L=[...new Set(g.map(x=>x.l))].sort((a,b)=>b-a),per=!sm?99:L.length>4?3:2,one=g[0]?.z==='A',by=[0,1].map(o=>[...new Set(g.filter(x=>one?o:x.b%2===o).map(x=>x.b))].sort((a,b)=>a-b)),len=Math.max(by[0].length,by[1].length),m=new Map(g.map(x=>[x.b*100+x.l,x]));
  const side=o=>{const B=by[o],S=[];if(!B.length)return'';for(let i=0;i<len;i+=per)S.push(Array.from({length:Math.min(per,len-i)},(_,k)=>B[i+k]));
    const head=one?`<h3 class="hd">按编号从小到大<span class="mute" style="font-weight:400">${note(null)}</span></h3>`:`<h3 class="hd">${sideOf(o||2)}（${o?'单号':'双号'}）<span class="mute" style="font-weight:400">${note(o)}</span></h3>`;
    return (o?'':head)+`<div class="shelf${sm?'':o?' floor odd':' floor'}">${S.map(c=>`<div class="bay" style="grid-template-columns:repeat(${c.length},minmax(100px,1fr));flex-grow:${c.length}">${L.map(l=>c.map(b=>{const x=m.get(b*100+l);return x?cell(x,b,l):'<i></i>'}).join('')).join('')}</div>`).join('')}</div>`+(o?head:'')};
  return `<div class="shelfw"><div class="lane">${side(0)}<div class="walk"><span><b>${name}</b> 巷道口，往里走</span><i></i></div>${side(1)}</div></div>`}
function racks(){
  const as=[...new Set(M.G.filter(g=>g.z===ui.zone).map(g=>g.a))].sort((a,b)=>a-b),cnt=a=>M.G.filter(g=>g.z===ui.zone&&g.a===a&&g.s==='empty').length;
  if(!as.includes(ui.aisle))ui.aisle=as.find(cnt)??as[0];
  $('zone').innerHTML=ZONES.filter(z=>M.stat[z]).map(z=>`<option value="${z}"${z===ui.zone?' selected':''}>${z}（${M.stat[z].empty}）</option>`).join('');
  $('aisle').innerHTML=as.map(a=>`<option value="${a}"${a===ui.aisle?' selected':''}>${p2(a)}（${cnt(a)}）</option>`).join('');
  const g=M.G.filter(x=>x.z===ui.zone&&x.a===ui.aisle),L=[...new Set(g.map(x=>x.l))].sort((a,b)=>b-a),mx=Math.max(...g.map(x=>x.b)),sm=SMALL.includes(ui.zone),name=ui.zone+p2(ui.aisle),mvN=g.filter(x=>M.go.has(x.id)).length,ftN=g.filter(x=>M.go.has(x.id)&&M.first.has(x.id)).length;
  $('rackH').textContent=`${name}：${cnt(ui.aisle)} 个空位${mvN?`，${mvN} 个可以移${ftN?`，其中 ${ftN} 个先移`:''}`:''}`;
  $('rackN').textContent=ui.zone==='A'?'A 区还没到现场看过，先按编号从 01 排到 20。现场怎么摆，确认后再改。':`站在巷道口往里走：左手边是双号，右手边是单号，都从小到大往里数。${sm?`最上面是第 ${L[0]} 层，最下面是第 1 层。`:'这个区是地面托盘，只有一层，标签贴在黄线边上。'}`;
  const T={occ:'有货',used:'刚被占用',move:'先移走',may:'可以移',empty:'空位',check:'待核实',bad:'不能用'},old=[...document.querySelectorAll('.shelfw')].map(e=>e.scrollLeft),same=ui.drawn===name;
  $('racks').innerHTML=laneHTML(g,name,sm,(x,b,l)=>{const k=M.go.has(x.id)&&x.s==='occ'?M.first.has(x.id)?'move':'may':x.s;
    return `<button data-bin="${x.id}" class="cell ${k}${ui.pick===x.id?' on':''}" aria-label="${x.id} ${T[k]}"><span>${k==='empty'?'空':k==='check'?'？':k==='bad'?'×':k==='used'?'占用':F(qty(x.id))+(cap(x.z)>1&&new Set((M.now.get(x.id)||[]).map(r=>r[1])).size<cap(x.z)?`<em>1/${cap(x.z)}</em>`:'')}</span>${binNo(x)}</button>`},o=>`　${g.filter(x=>(o==null||x.b%2===o)&&x.s==='empty').length} 个空位`);
  {const nu=g.filter(x=>x.s==='check'&&x.none),k=nu[0]&&openKey(nu[0]),c=k?M.G.filter(x=>x.s==='check'&&x.none&&openKey(x)===k).length:0;$('rackU').innerHTML=c?`<p>虚线“？”的库位在 WMS 里有编号，但是看板一直没见到有货。先看一眼现场能不能用。</p>${canUp()?`<button data-op="${k}">${k} 这 ${c} 个都能放货</button>`:''}`:''}
  document.querySelector('.shelfw').scrollLeft=same?old[0]||0:0;
  ui.drawn=name;pick();
}
function show(id,jump){const p=parse(id);if(!p)return;ui.zone=p.z;ui.aisle=p.a;ui.pick=id;if(jump&&!/^#inbound(&|$)/.test(location.hash)){ui.see=1;ui.from={h:VIEWS.find(k=>!$('v-'+k).hidden)||'overview',y:scrollY};location.hash='inbound';return}racks();see()}
function see(){const c=document.querySelector('.cell.on');if(!c)return;const w=c.closest('.shelfw');w.scrollLeft+=c.getBoundingClientRect().left-w.getBoundingClientRect().left-w.clientWidth/2;c.scrollIntoView({block:'center',inline:'nearest'})}
function inbound(){racks();if(ui.see){ui.see=0;requestAnimationFrame(see)}}
function pick(){
  const g=M.G.find(x=>x.id===ui.pick);$('pick').hidden=!g;if(!g)return;
  const inb=M.now.get(g.id);let t=`<b>ATC-${g.id}</b>（${where(g.id)}）<br>`,B=[];
  const go=M.go.get(g.id);
  if(go)t+=`${M.first.has(g.id)?'先移走':'可以移'}：${esc((snap.names[go.sku]?.[0]||go.sku).slice(0,34))}，${F(go.q)} 件，放到 <b>ATC-${esc(go.to)}</b>`;
  else if(inb)t+=inb.slice(0,3).map(r=>`${esc((snap.names[r[1]]?.[0]||r[1]).slice(0,34))}，${F(r[2])} 件`).join('；')+(inb.length>3?`；还有 ${inb.length-3} 条`:'');
  else if(g.s==='bad'){t+='已标记为不能用';B=[['','恢复']]}
  else if(g.s==='check'){t+='没有库存记录，请到现场确认';B=[['ok','能放货'],['bad','不能用']]}
  else t+=g.s==='used'?'占用':'空位，放完货点一下这个格子';
  $('pickT').innerHTML=t;$('pickB').innerHTML=B.map((b,i)=>`<button data-mark="${b[0]}"${i||b[0]==='bad'?'':' class="go"'}>${b[1]}</button>`).join('')+'<button data-mark="x">关闭</button>';
}
function find(){
  const q=$('q').value.trim().toLowerCase().replace(/^atc-/,'');if(q.length<2){$('found').innerHTML='';return}
  const ks=Object.keys(snap.names),ex=ks.filter(k=>k===q||snap.names[k][1].some(c=>c.toLowerCase()===q)),hit=ex.length?ex:ks.filter(k=>k.includes(q)||snap.names[k][0].toLowerCase().includes(q));
  const E=M.G.filter(g=>g.s==='empty'&&SMALL.includes(g.z)),btn=g=>`<button data-goto="${g.id}">ATC-${g.id}</button>`;
  if(!hit.length){$('found').innerHTML='<p>货架上没有这个商品。可以直接用下面货架图里的任意空位。</p>';return}
  const at=new Map;for(const rs of M.now.values())for(const r of rs){if(!at.has(r[1]))at.set(r[1],[]);at.get(r[1]).push(r)}
  const big=['S','T','U',...(cfg.z?['Z']:[])];
  $('found').innerHTML=hit.slice(0,5).map(k=>{const rs=(at.get(k)||[]).slice().sort((a,b)=>b[2]-a[2]),b=rs.find(r=>big.includes(parse(r[0])?.z)),r0=rs.find(r=>SMALL.includes(parse(r[0])?.z));let adv;
    if(b)adv=`<p>先放 <b>ATC-${esc(b[0])}</b>，那里已有 ${F(b[2])} 件同款。</p>`;
    else{const p=r0&&parse(r0[0]),near=E.slice().sort((x,y)=>p?((x.z!==p.z)-(y.z!==p.z)||Math.abs(x.a-p.a)-Math.abs(y.a-p.a)||Math.abs(x.b-p.b)-Math.abs(y.b-p.b)):0).slice(0,4);adv=`<p>大库位没有同款，${p?'离现有库存最近的空位':'可用空位'}：</p><div class="row" style="margin-top:6px">${near.map(btn).join('')}</div>`}
    return `<div class="hit"><h3>${esc(snap.names[k][0])}</h3><p class="mute">${esc(k)}，现在在 ${rs.slice(0,6).map(r=>'ATC-'+esc(r[0])+'（'+F(r[2])+'）').join('、')}${rs.length>6?` 等 ${rs.length} 处`:''}</p>${adv}</div>`}).join('')+(hit.length>5?`<p class="mute">还有 ${F(hit.length-5)} 个商品符合，请输入得更具体。</p>`:'');
}
function diffHTML(q){
  const l=Object.values(diffs).filter(d=>!q||(d.sku+d.name+d.from).toLowerCase().includes(q)).sort((a,b)=>b.at-a.at),less=l.reduce((s,d)=>s+Math.max(0,d.q-d.n),0),more=l.reduce((s,d)=>s+Math.max(0,d.n-d.q),0);
  if(!l.length)return'<p>没有数量不对的库位。</p>';
  return `<div class="day"><div class="jh"><div><h3>${F(l.length)} 个库位数量不对</h3><p>一共少 ${F(less)} 件，多 ${F(more)} 件。请盘点后在 WMS 里调整库存，调整好之前不会再推送给员工。</p></div><button data-copydiff="1">复制盘点清单</button></div></div>`+
  l.map(d=>`<article class="job two"><div><h3>${esc(d.name||d.sku)}</h3><p class="mute">${esc(d.sku)}</p><p class="mute">${dayOf(d.at)}</p></div><div class="df"><button class="loc" data-see="${esc(d.from)}">ATC-${esc(d.from)}</button><p>系统 <b>${F(d.q)}</b> 件　实际 <b>${F(d.n)}</b> 件　<b class="why">${d.n<d.q?`少 ${F(d.q-d.n)} 件`:`多 ${F(d.n-d.q)} 件`}</b></p><button data-solved="${esc(d.sku+'_'+d.from)}">已处理</button></div></article>`).join('');
}
function transfer(){
  const box=$('fixN'),keepN=box?.value,foc=box&&document.activeElement===box;
  list();const b=$('fixN');if(b&&box){b.value=keepN;if(foc)b.focus()}
}
function list(){
  const f={wait:'done',check:'ready',split:'down'}[$('tf').value]||$('tf').value||'ready',q=$('tq').value.trim().toLowerCase().replace(/^atc-/,'');
  // 三类和“分配任务”用同一个 rowsOf 算，两边数字一定一样
  const dn=Object.values(moves),C={ready:sumOf('up'),down:sumOf('down'),apart:sumOf('apart')};$('useZ').checked=!!cfg.z;
  $('tH').textContent=`还有 ${F(C.ready.n+C.down.n+C.apart.n)} 单没做完`;$('tS').textContent=C[f]?`这一类 ${F(C[f].n)} 单：已经分了 ${F(C[f].g)} 单，还没分 ${F(C[f].n-C[f].g)} 单`:'';
  for(const [k,t] of [['ready',`小库位 → 大库位 ${F(C.ready.n)}`],['down',`大库位 → 小库位 ${F(C.down.n)}`],['apart',`大库位 → 大库位 ${F(C.apart.n)}`],['diff',`数量不对 ${F(Object.keys(diffs).length)}`],['done',`已完成 ${F(total(dn).g+M.wait.length)}`]]){const b=$('b-'+k);b.textContent=t;b.setAttribute('aria-pressed',k===f)}
  $('ts').hidden=$('zl').hidden=f==='done'||f==='diff';
  if(f==='down'||f==='apart'){$('ts').hidden=$('zl').hidden=$('more').hidden=true;const l=M.split.filter(j=>kind(j)===f).filter(j=>!q||(j.sku+j.name+j.left[0].from+(j.sp.keep?.k||'')).toLowerCase().includes(q)),ub=new Set(l.filter(j=>!j.sp.why).map(j=>j.left[0].from)),a=f==='down'?l.filter(j=>ub.has(j.left[0].from)):[],b=l.filter(j=>!a.includes(j));
    $('jobs').innerHTML=!Object.keys(dims).length?'<p>还没有商品尺寸。请在 WMS 的“货品管理”里导出，用“更新库存”上传。</p>':(a.length?`<div class="first"><h3>先做这 ${a.length} 单，能空出 ${new Set(a.map(j=>j.left[0].from)).size} 个大库位</h3><p>整个大库位只放了一点点货，搬到小库位就行。</p></div>`+a.map(jobHTML).join(''):'')+SPG.map(([w,t,n])=>{const g=b.filter(j=>j.sp.why===w);return g.length?`<h3 class="rest">${t}，${g.length} 单</h3><p class="mute">${n}</p>`+g.map(jobHTML).join(''):''}).join('')||'<p>没有要分开的。</p>';return}
  if(f==='diff'){$('more').hidden=true;$('jobs').innerHTML=diffHTML(q);return}
  if(f==='done'){$('more').hidden=true;
    const W=M.wait.filter(j=>!q||(j.sku+j.name+j.to+j.mv.map(m=>m.from).join()).toLowerCase().includes(q)).sort((a,b)=>Math.max(...b.left.map(m=>ticks[tid(m)].at))-Math.max(...a.left.map(m=>ticks[tid(m)].at)));
    $('jobs').innerHTML=(W.length?`<div class="day"><h3>刚做完 ${F(W.length)} 单</h3><p>已经不会再推给别人。更新库存后，WMS 里没移的会重新出现。</p></div>`+W.map(jobHTML).join(''):'')+doneHTML(dn.filter(m=>m.v!=='bad'&&!half(m)).filter(m=>!q||(m.sku+m.name+m.from+m.to).toLowerCase().includes(q)))||(W.length?'':'<p>还没有整单做完的移库。</p>');return}
  const cmp={few:0,walk:(a,b)=>a.mv[0].from<b.mv[0].from?-1:1,most:(a,b)=>b.mv.length-a.mv.length||a.all-b.all}[$('ts').value];
  let l=[...M.ready,...M.check].filter(j=>!q||(j.sku+j.name+j.to+j.mv.map(m=>m.from).join()).toLowerCase().includes(q));
  if(cmp)l=l.slice().sort(cmp);l=[...l.filter(j=>!notMine(j)),...l.filter(notMine)];
  const A=l.filter(isTop),ck=j=>!!j.why.length,B=[...l.filter(j=>!A.includes(j)&&!ck(j)),...l.filter(ck)],bn=B.filter(j=>!ck(j)).length,sh=B.slice(0,ui.limit),open=A.flatMap(j=>j.left.filter(m=>!ticked(m))),nb=open.length,nq=open.reduce((s,m)=>s+m.q,0);
  $('jobs').innerHTML=(A.length?`<div class="first"><h3>先移这 ${A.length} 单</h3><p>只要搬 <b>${F(nq)}</b> 件，就能空出 <b>${F(nb)}</b> 个小库位</p></div>`+A.map(jobHTML).join(''):'')+(bn?`<h3 class="rest">其他可以移的 ${F(bn)} 单</h3>`:'')+sh.filter(j=>!ck(j)).map(jobHTML).join('')+(sh.some(ck)?`<h3 class="rest">要先核对的 ${F(B.length-bn)} 单</h3>`+sh.filter(ck).map(jobHTML).join(''):'')||'<p>没有符合的商品。</p>';$('more').hidden=B.length<=ui.limit;
}
// 巡查：分到的巷道整条看一遍。marks 里 t:1 是巡查点的：used 空位里有货，odd 混进了别的货，fixed 已放回去
// 空位核对用同样的巷道，编号前面加 E_，和巡查互不影响
const bare=k=>k.replace('E_',''), isE=k=>k.startsWith('E_');
const aisleAll=k=>{const m=/^([A-Z]+)(\d+)$/.exec(bare(k));return M.G.filter(g=>g.z===m[1]&&g.a===+m[2])}, mis=w=>Object.values(marks).filter(m=>m.t&&(m.s==='used'||m.s==='odd')&&(m.w||'')===w&&parse(m.bin)).sort((a,b)=>a.bin<b.bin?-1:1);
// 整条巷道看完：aisles/WA01 {r:[{w,at,n,u}]}，n 是看过几个。今天看过的不再推荐，默认从最久没看的开始
// 每单任务有哪天做（assign 里的 d）；没做完的自动挪到今天。ui.day 是现在看的、分的那一天，空就是今天
const TD=()=>dayOf(Date.now()), VD=()=>ui.day&&ui.day>TD()?ui.day:TD(), onDay=(d,f)=>{const o=ui.day;ui.day=d;try{return f()}finally{ui.day=o}}, md=d=>d.slice(5), addD=(d,i)=>{const t=new Date(d+'T12:00');t.setDate(t.getDate()+i);return dayOf(t)};
const dueOf=k=>{const x=assign[k];return x?x.d||dayOf(x.at):''}, eff=k=>{const d=dueOf(k),t=TD();return d<t?t:d}, late=k=>dueOf(k)<TD();
const dName=d=>d===TD()?'今天':d===addD(TD(),1)?'明天':'周'+'日一二三四五六'[new Date(d+'T12:00').getDay()];
// 巡查每天都有：w 是固定的人，x 里是只换那一天的人
const ow=k=>{const x=assign['aisle_'+k];return x?.x?.[VD()]||x?.w||''}, only=k=>!!assign['aisle_'+k]?.x?.[VD()];
const aLast=k=>aisles[k]?.r?.at(-1), aRecent=k=>dayOf(aLast(k)?.at||0)===VD(), aDone=k=>{if(!isE(k))return aRecent(k);const l=aLast(k);return!!l&&l.at>=(assign['aisle_'+k]?.at||0)}; // 巡查分一次，每天自动重新出现，今天看过才算完成；空位核对分一次做一次
let today=dayOf(Date.now());setInterval(()=>{const d=dayOf(Date.now());if(d!==today){today=d;redo()}},60000);
const doneD=j=>dayOf(Math.max(...j.left.map(m=>ticks[tid(m)]?.at||0)));
const taskOf=w=>{const V=VD(),jobs=M.jobs.filter(j=>j.to&&j.left.length&&jobOf(j)===w&&(fin(j)?doneD(j):eff(jkey(j)))===V),K=Object.keys(assign).filter(k=>k.startsWith('aisle_')).map(k=>k.slice(6)).sort();
  return{jobs,ais:K.filter(k=>!isE(k)&&ow(k)===w),es:K.filter(k=>isE(k)&&assign['aisle_'+k].w===w&&(aDone(k)?dayOf(aLast(k).at):eff('aisle_'+k))===V)}};
const cntOf=w=>cntList().filter(c=>cWho(c)===w&&cOpen(c)&&eff('cnt_'+c.k)===VD());
const todoN=w=>{const t=taskOf(w);return t.jobs.filter(j=>!fin(j)).length+[t.ais,t.es].filter(l=>l.some(k=>!aDone(k))).length+cntOf(w).length};
// 分给这个人、还没找的，不管哪一天
const fMine=w=>w?lost.l.filter(x=>fWho(x)===w&&!fSt(x)):[];
// 日期。员工：日历，自己选哪一天；主管：七天，再加日历。没变就不重画，免得日历打开时被关掉
const setH=(e,H)=>{if(e.dataset.h!==H||!e.firstChild){e.dataset.h=H;e.innerHTML=H}};
function dayBar(id,w){
  if(w){const V=VD(),t=TD(),c=todoN(w);setH($(id),`<button data-day="${V===t?t:addD(V,-1)}" aria-label="前一天"${V===t?' disabled':''}>‹</button><input type="date" data-dayin min="${t}" value="${V}" aria-label="选日期"><button data-day="${addD(V,1)}" aria-label="后一天">›</button><b class="dn1"><span>${dName(V)}</span> <span>${c?`${c} 个任务`:'没有任务'}</span></b>${V===t?'':`<button data-day="${t}">回到今天</button>`}`);return}
  const V=VD(),t=TD(),L=[0,1,2,3,4,5,6].map(i=>addD(t,i)),X=new Set(Object.keys(assign).filter(k=>!/^aisle_[^E]/.test(k)).map(eff));
  const D=[...new Set([...L,...[...X].filter(d=>d>t),V])].sort();
  setH($(id),D.map(d=>`<button data-day="${d}" aria-pressed="${d===V}"><b>${dName(d)}</b><small data-no>${md(d)}</small></button>`).join('')+`<label>别的日期 <input type="date" data-dayin min="${t}" value="${V}"></label>`)}
const desk=w=>Object.values(marks).filter(m=>m.s==='desk'&&(m.w||'')===w&&dayOf(m.at)===dayOf(Date.now())).map(m=>m.bin).sort();
// 找货：库存明细里不在货架上的特殊库位（VLMISS、VLCANC、IB 等）。清单在 state/lost，每次上传库存时重建；found/库位_编码 记谁找到了（y）或没找到（n）
const LG=[['m','VLMISS'],['c','VLCANC'],['r','VLREC'],['i','IB'],['p','VLPICK'],['o','其他']], LRE=/^(VL|(ATC-)?(IB|RB|1B|DMG))/i, lgOf=b=>/^VLMISS/i.test(b)?'m':/^VLCANC/i.test(b)?'c':/^VLREC/i.test(b)?'r':/^VLPI/i.test(b)?'p':/^VL|DMG/i.test(b)?'o':'i';
const fid=x=>x.b.replace(/[^A-Za-z0-9-]/g,'')+'_'+x.s, fKey=x=>'find_'+fid(x), fWho=x=>assign[fKey(x)]?.w||'';
const fSt=x=>{const f=found[fid(x)];return!f?'':f.r==='y'?'y':f.at>=(assign[fKey(x)]?.at||0)?'n':''}; // 没找到以后重新分，就重新开始
const fTask=w=>lost.l.filter(x=>fWho(x)===w&&(fSt(x)?dayOf(found[fid(x)].at):eff(fKey(x)))===VD());
// VLPICK 是拣好等打包的货，当天的是正常的，不用找；隔天还在那里才算。原始清单留在 lostRaw，用来记从哪天开始
let flags={},lostRaw={l:[],at:0};const stuck=x=>!/^VLP(I|A)/i.test(x.b)||x.d<dayOf(Date.now()), setLost=r=>{lostRaw=r;const l=(r.l||[]).filter(stuck).map(x=>{const o=/^VLMISS/i.test(x.b)&&flags.o?.[x.s];return o?{...x,fo:o}:x});lost={...r,l:[...l,...(r.at?flags.d||[]:[]).filter(d=>d.m*6e4>r.at&&!l.some(x=>x.s===d.s&&/^VLMISS/i.test(x.b))).map(d=>({b:'VLMISS',s:d.s,n:d.n,c:d.c||[],q:d.q,d:dayOf(d.m*6e4),g:true,fn:d}))]}};
// 要查的：fo 差异单处理了（offset）但还在 VLMISS；fn 上次上传库存以后新报的少货。state/flags 在读 WMS 日志时写
const flg=x=>x.fo||x.fn&&fSt(x)!=='y', flgHTML=x=>x.fo?`<div class="flg"><p><b>⚑ <span>已 offset，还没转库位</span></b> <span data-no>${md(dayOf(x.fo[0]*6e4))} ${hm(x.fo[0]*6e4)} ${esc(x.fo[1])}</span></p><p>差异单处理了，但是货还记在 VLMISS。请在 WMS 转到实际库位。</p></div>`:x.fn?`<div class="flg"><p><b>⚑ <span>新报少货，还没处理</span></b> <span data-no>${md(dayOf(x.fn.m*6e4))} ${hm(x.fn.m*6e4)} ${esc(x.fn.w)}　${esc(x.fn.b)}</span></p><p>先去上面这个库位再找一遍。</p></div>`:'';
function lostOf(J,num){const m=new Map,t=dayOf(Date.now()),old=new Map(lostRaw.l.map(x=>[fid(x),x])),H=new Map;
  for(const r of [...base.rows,...snap.rows])if(parse(r[0]))(H.get(r[1])||H.set(r[1],new Set).get(r[1])).add(r[0]);
  for(const r of J){const b=String(r['库位编码']).trim(),s=String(r['货品编码']).trim(),q=num(r['总库存']);if(!LRE.test(b)||!/^[A-Za-z0-9_-]{1,50}$/.test(s)||q<=0)continue;
    const g=(r['库存类型']??'良品')==='良品'?1:0,k=b+'|'+s,o=m.get(k);if(o){o.q+=q;o.g&=g;continue}
    m.set(k,{b,s,n:String(r['货品名称']).slice(0,60),c:String(r['货品条码']||'').split(',').map(x=>x.trim()).filter(x=>x&&x!==s).slice(0,3),q,g,w:String(r['货主名称']||'').slice(0,20)})}
  return[...m.values()].map(x=>{const o=old.get(fid(x));return{...x,d:o?.d||t,h:[...new Set([...(o?.h||[]),...(H.get(x.s)||[])])].slice(-8)}})}
async function saveLost(l){setLost({l,at:Date.now()});const ok=new Set(l.map(fid)),rec=[];await db?.doc('state/lost').set(lostRaw);
  for(const [k,f] of Object.entries(found))if(!ok.has(k)&&!k.startsWith('u_')){if(f.r==='y')rec.push({w:f.w||'',d:dayOf(f.at),j:0,n:0,q:0,ok:0,c:0,f:1});delete found[k];save('found/'+k,null)}
  for(const k of Object.keys(assign))if(k.startsWith('find_')&&!ok.has(k.slice(5))){delete assign[k];save('assign/'+k,null)}
  if(rec.length)await db?.doc('log/f'+Date.now()).set({at:Date.now(),r:rec})}
let lx={};const lIdx=()=>{if(lx.id!==snap.id){const m=new Map;for(const r of snap.rows)if(parse(r[0])){const o=m.get(r[1])||m.set(r[1],new Map).get(r[1]);o.set(r[0],(o.get(r[0])||0)+r[2])}lx={id:snap.id,m}}return lx.m};
// 商品照片：state/pics 里存 WMS 图片的网址（编码 -> 网址，~ 前面那段），图片直接从 TikTok 读，不存在这里
const XN=48, shd=s=>{let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))%9973;return h%XN}, XS={}, got=new Set;let xnm=null,xnL=false,xnV=0;
const bigGet=async p=>{const r=await db.doc(p).get();return r.exists?r.data():null};
function needX(ks){if(!db)return;const l=[...new Set(ks.map(shd))].filter(i=>!XS[i]).slice(0,12);if(!l.length)return;for(const i of l)XS[i]=1;
  Promise.all(l.map(i=>bigGet('base/x'+i).then(d=>{if(d){for(const k in d.p)pics[k]??=d.p[k];for(const k in d.h){hist.p[k]??=d.h[k];got.add(k)}}}).catch(()=>{XS[i]=0}))).then(()=>{if(location.hash.startsWith('#lost'))lostV();window.ZERO?.redraw()})}
function needN(){if(!db||xnL)return;xnL=true;bigGet('base/xn').then(d=>{if(d){xnm=d.n;xnV++;ixK='';if(location.hash.startsWith('#lost'))lostV()}}).catch(()=>{xnL=false})}
const picU=(s,w)=>{const u=pics[s];return u&&/^https:\/\/[a-z0-9.-]+\.ttcdn-us\.com\/[\w./-]+$/.test(u)?`${u}~tplv-fhlh96nyum-resize-jpeg:${w}:${w}.jpeg`:''};
const picHTML=x=>{const u=picU(x.s,400);return u?`<button class="ph" data-pic="${esc(x.s)}" aria-label="放大照片"><img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>`:`<a class="ph no" target="_blank" rel="noopener noreferrer" href="https://www.google.com/search?udm=2&q=${encodeURIComponent(x.n||x.s)}">上网看照片</a>`};
// 历史：state/hist 是从 WMS 库存日志整理的，不含操作人。e: [日期, 从, 到, 件数, 类型]，新的在前；b: [货架库位, 最后一次的日期]
const HK=k=>k==='1001.201'?'转残':k==='1001.202'?'转正':k.startsWith('800')?'差异':k.startsWith('701')?'移库':k.startsWith('110')?'上架':k.startsWith('901')?'库存调整':'库存变更';
const binT=(b,x='')=>parse(b)?`<button class="bt2" data-see="${esc(b)}"><b data-no>ATC-${esc(b)}</b>${x}</button>`:`<b data-no>${esc(b)}</b>`, binP=b=>parse(b)?'ATC-'+b:b;
// 最近那一天转进来的，可能同时来自几个库位；只有一笔时才写件数
// IB 不是真正的位置：找不到的货才转到 IB，所以跳过 IB，往前找转进 IB 之前的库位
const isIB=b=>/^(ATC-)?IB-?\d/.test(b);
const lastE=x=>{const h=hist.p[x.s]||{},E=h.e||[];let to=[x.b],day='9999',seen=new Set;for(let k=0;k<6;k++){
    const l=E.filter(e=>e[0]<=day&&e[1]&&e[2].split('+').some(b=>to.includes(b))&&!seen.has(e));if(!l.length)break;
    const d=l.filter(e=>e[0]===l[0][0]),fr=[...new Set(d.flatMap(e=>e[1].split('+')))],ok=fr.filter(b=>!isIB(b)&&!to.includes(b));
    if(ok.length)return[l[0][0],ok.join('+'),to.find(b=>d.some(e=>e[2].split('+').includes(b))),d.length===1&&ok.length===fr.length?d[0][3]:0];
    d.forEach(e=>seen.add(e));day=l[0][0];to=fr.filter(isIB);if(!to.length)break}
  if(day==='9999')return null;const b=(h.b||[]).filter(b=>!isIB(b[0])&&b[1]<=day).sort((p,q)=>q[1].localeCompare(p[1]))[0];return b?[b[1],b[0],'',0]:null};
const histHTML=(E,id)=>E.length?`<details class="hx" data-hx="${esc(id)}"><summary>历史记录 ${E.length} 条</summary><ol>${E.map(e=>`<li><span data-no>${md(e[0])}</span> <b data-no>${esc(e[1].split('+').filter(Boolean).map(binP).join('、')||'—')} → ${esc(e[2].split('+').filter(Boolean).map(binP).join('、')||'—')}</b> <span>${F(e[3])} 件</span> <span class="mute">${HK(e[4])}</span></li>`).join('')}</ol></details>`:'';
function lostHTML(x){
  const H=hist.p[x.s]||{e:[],b:[]},le=lastE(x),lf=le?le[1].split('+'):[],pd=new Map(H.b);
  const on=[...(lIdx().get(x.s)||[])].sort((p,q)=>q[1]-p[1]),now=new Set(on.map(p=>p[0])),hs=[...new Set([...Object.values(moves).filter(m=>m.sku===x.s&&m.v!=='bad').flatMap(m=>[m.to,m.from]),...H.b.map(b=>b[0]),...(x.h||[])])].filter(b=>!now.has(b)&&!lf.includes(b)&&parse(b)).sort((p,q)=>(pd.get(q)||'').localeCompare(pd.get(p)||'')),ot=lost.l.filter(y=>y.s===x.s&&y.b!==x.b),st=fSt(x),f=found[fid(x)],w=fWho(x),id=fid(x);
  const bt=(b,q)=>`<button class="bt2" data-see="${esc(b)}"><b data-no>ATC-${esc(b)}</b>${q?` <span>${F(q)} 件</span>`:''}</button>`, ad=can('assign')>0&&window.HOME?.has(x.s);
  return `<article class="job lost${st==='y'?' d':''}">${st?'':w?`<p class="fw${w===my()?' me':''}"><span>${w} 去找</span> <span data-no>${md(eff(fKey(x)))}</span></p>`:'<p class="fw no">还没分</p>'}${flg(x)?flgHTML(x):''}<div class="jh">${picHTML(x)}<div><h3 data-no>${esc(x.n||x.s)}</h3><p class="mute" data-no>${esc([x.s,...x.c].join(' / '))}</p></div><b class="lq">${F(x.q)} 件</b></div>
  <p><b data-no>${esc(x.b)}</b>${x.g?'':' <span class="why">残品</span>'} <span class="mute">${md(x.d)} 开始记录</span></p>
  ${le?`<div class="le"><p><b><span>最后一次在这里，先找：</span></b></p><div class="row lb">${lf.map(b=>binT(b)).join('')}${le[2]?`<span><span>${md(le[0])} 转到 ${esc(le[2])}${le[3]?`，${F(le[3])} 件`:''}</span></span>`:`<span data-no>${md(le[0])}</span>`}</div></div>`:''}
  ${on.length?`<p class="cap">${le?'这些库位现在有同一种货：':'先找这些库位，里面有同一种货：'}</p><div class="row lb">${on.slice(0,6).map(p=>bt(...p)).join('')}${on.length>6?`<span class="mute">还有 ${on.length-6} 个库位</span>`:''}</div>`:''}
  ${hs.length&&(!ad||!le&&!on.length)?`<p class="cap">以前放过这里：</p><div class="row lb">${hs.slice(0,8).map(b=>`<button class="bt2" data-see="${esc(b)}"><b data-no>ATC-${esc(b)}</b>${pd.has(b)?` <span data-no>${md(pd.get(b))}</span>`:''}</button>`).join('')}${hs.length>8?`<span class="mute">还有 ${hs.length-8} 个库位</span>`:''}</div>`:''}
  ${opHTML(x.s,fid(x))}${histHTML(oldH(x.s,H.e),fid(x))}
  ${ot.length?`<p class="cap">这些地方也有：</p><p>${ot.map(y=>`<b data-no>${esc(y.b)}</b> <span>${F(y.q)} 件</span>`).join('　')}</p>`:''}
  ${on.length||hs.length||ot.length||le?'':'<p class="cap">货架上没有同一种货，也没有以前的记录。</p>'}
  ${st==='y'?`<p class="asg"><span>找到了 ✓</span> <span data-no>${esc(f.w||'')} ${md(dayOf(f.at))}</span></p>${f.snap!==snap.id?'<p class="why">库存更新过，WMS 里还没改。</p>':''}`:(st==='n'?`<p class="why"><span>没找到</span> <span data-no>${esc(f.w||'')} ${md(dayOf(f.at))}</span></p>`:'')}
  ${boss()&&st!=='y'?`<p><label>分给 <select data-fw="${esc(fKey(x))}"><option value="">还没分</option>${TEAM.map(p=>`<option${p===w&&!st?' selected':''}>${p}</option>`).join('')}</select></label></p>`:''}
  <div class="row lb">${RO()||!boss()&&w&&w!==my()?'':st==='y'?`<button data-fx="${id}">撤销</button>`:`<button class="go" data-fy="${id}">找到了</button>${st==='n'?'':`<button data-fn="${id}">没找到</button>`}`}</div></article>`}
const byLost=(x,y)=>(fSt(x)==='y')-(fSt(y)==='y')||y.q-x.q||(x.s<y.s?-1:1);
const FCARD=()=>card('怎么找货','',[['找','先去“最后一次在这里”的库位找，再看它的左右、上下和地上。没有，再去以前放过的库位找。'],['查','用 PDA 扫商品，核对编码和件数。'],['交','找到以后拿到前台交给 Sabrina，点「找到了」。']],[['找不到','点「没找到」，Sabrina 会看到。'],['件数不够','先把找到的拿到前台，告诉 Sabrina 差几件。']]);
// 查任何一种货在哪：库存里有的，列出库位和怎么走；库存是 0 的，用看板记下的最后库位。past：编码 -> [名称, 条码, 最后的库位, 哪天还在]
let ixK='',ix=[];const allIdx=()=>{if(ixK===snap.id+'|'+past.at+'|'+xnV+'|'+(window.ZERO?.v||0))return ix;ixK=snap.id+'|'+past.at+'|'+xnV+'|'+(window.ZERO?.v||0);const m=new Map;for(const [k,v] of Object.entries(snap.names))m.set(k,{s:k,n:v[0],c:v[1]||[]});
  const bb=new Map;for(const r of base.rows)(bb.get(r[1])||bb.set(r[1],new Set).get(r[1])).add(r[0]);
  for(const [k,v] of Object.entries(base.names))if(!m.has(k))m.set(k,{s:k,n:v[0],c:v[1]||[],z:1,p:[...(bb.get(k)||[])],d:''});
  for(const [k,v] of Object.entries(past.p))if(!snap.names[k])m.set(k,{s:k,n:v[0],c:v[1]||[],z:1,p:v[2],d:v[3]});for(const k in xnm||{})if(!m.has(k))m.set(k,{s:k,n:xnm[k][0],c:xnm[k][1]?[xnm[k][1]]:[],z:1,p:[],d:''});for(const g of window.ZERO?.goods()||[]){if(g.p)pics[g.s]??=g.p;const o=m.get(g.s);if(!o)m.set(g.s,{s:g.s,n:g.n,c:g.c,z:1,p:[],d:''});else for(const c of g.c)if(!o.c.includes(c))m.set(g.s,{...o,c:[...new Set([...o.c,...g.c])]})}return ix=[...m.values()].map(x=>({...x,t:(x.s+' '+x.n+' '+x.c.join(' ')).toLowerCase()}))};
// 给“无库存商品”的搜索用：系统里有库存的货，在哪个库位
window.STOCK=q=>{if(!snap?.names||!q)return[];const w=q.split(/\s+/),I=allIdx().filter(x=>!x.z),ex=I.filter(x=>x.s===q||x.c.some(c=>c.toLowerCase()===q)),l=(ex.length?ex:I.filter(x=>w.every(k=>x.t.includes(k)))).slice(0,8);needX(l.map(x=>x.s));return l.map(x=>({s:x.s,n:x.n,c:x.c,u:picU(x.s,200),o:pics[x.s]||'',p:posOf(x.s)})).filter(x=>x.p.length)};
const posOf=s=>[...[...(lIdx().get(s)||[])].sort((a,b)=>b[1]-a[1]).map(p=>['ATC-'+p[0],p[1]]),...lost.l.filter(y=>y.s===s).map(y=>[y.b,y.q])];
let cx=new Map,cxI=null;window.STKOF=ks=>{if(!snap?.names)return[];const I=allIdx();if(cxI!==I){cxI=I;cx=new Map;for(const x of I)if(!x.z)for(const c of [x.s,...x.c]){const k=c.toLowerCase();cx.has(k)?cx.get(k).add(x.s):cx.set(k,new Set([x.s]))}}return[...new Set(ks.flatMap(k=>[...(cx.get(String(k).toLowerCase())||[])]))].map(s=>({s,p:posOf(s)})).filter(x=>x.p.length)};
const zIn=s=>(window.ZERO?.at(s)||[]).map(z=>`<p class="zin"><b>无库存商品里有 ${F(z.q)} 件</b>${z.b?`<b data-no>${esc(z.b)}</b>`:'<span>还没有库位</span>'}${can('zero')?`<button data-zgo="${esc(z.id)}">打开</button>`:''}</p>`).join('');
function skHTML(x,ex='',top=''){const on=[...(lIdx().get(x.s)||[])].sort((p,r)=>r[1]-p[1]),H=hist.p[x.s]?.b||[],HE=hist.p[x.s]?.e||[],pd=new Map(H),nw=new Set(on.map(p=>p[0])),od=[...new Set([...(x.z?x.p||[]:[]),...H.map(b=>b[0])])].filter(b=>!nw.has(b)).sort((p,r)=>(pd.get(r)||x.d||'').localeCompare(pd.get(p)||x.d||'')),lost1=lost.l.filter(y=>y.s===x.s);
    return `<article class="job lost sk${top?' ur':''}">${top}<div class="jh">${picHTML(x)}<div><h3 data-no>${esc(x.n||x.s)}</h3><p class="mute" data-no>${esc([x.s,...x.c].join(' / '))}</p></div><b class="lq">${F(on.reduce((s,p)=>s+p[1],0))} 件</b></div>${zIn(x.s)}${on.length?on.slice(0,ui.sk===x.s?99:5).map(p=>`<div class="wh"><button data-see="${esc(p[0])}"><b data-no>ATC-${esc(p[0])}</b></button><b>${F(p[1])} 件</b><span>${where(p[0])}</span></div>`).join('')+(on.length>5&&ui.sk!==x.s?`<button data-sk="${esc(x.s)}">还有 ${on.length-5} 个库位</button>`:''):`<p class="why">${x.z?'系统里库存是 0。实物可能还在最后的库位附近。':'不在货架上，看下面的找货记录。'}</p>`}${lost1.length?`<p class="cap">这些地方也有：</p><p>${lost1.map(y=>`<b data-no>${esc(y.b)}</b> <span>${F(y.q)} 件</span>`).join('　')}</p>`:''}${od.length&&!(on.length&&can('assign')>0&&window.HOME?.has(x.s))?`<p class="cap">${on.length?'以前放过这里：':'最后放过这里，从最近的开始找：'}</p>`+(on.length?`<div class="row lb">${od.slice(0,10).map(b=>`<button class="bt2" data-see="${esc(b)}"><b data-no>ATC-${esc(b)}</b>${pd.has(b)?` <span data-no>${md(pd.get(b))}</span>`:''}</button>`).join('')}</div>`:od.slice(0,5).map(b=>`<div class="wh"><button data-see="${esc(b)}"><b data-no>ATC-${esc(b)}</b></button>${pd.get(b)||x.d?`<b data-no>${md(pd.get(b)||x.d)}</b>`:''}<span>${where(b)}</span></div>`).join('')):''}${opHTML(x.s,'q_'+x.s+(top?'u':''))}${histHTML(oldH(x.s,HE),'q_'+x.s+(top?'u':''))}${ex}</article>`}
function seekHTML(q){
  needN();
  const I=allIdx(),ex=I.filter(x=>x.s===q||x.c.some(c=>c.toLowerCase()===q)),w=q.split(/\s+/),hit=ex.length?ex:I.filter(x=>w.every(k=>x.t.includes(k))),lk=new Set(lost.l.map(x=>x.s));
  const byB=parse(q.toUpperCase())?(M.now.get(q.toUpperCase())||[]).map(r=>r[1]):[],L=(byB.length?I.filter(x=>byB.includes(x.s)):hit).sort((x,y)=>(x.z||0)-(y.z||0));
  if(!L.length)return{ks:new Set,h:`<p class="nf"><b>库存里没有这个货。</b></p>${/^\d{6,}$/.test(q)?'<p>可能是库存已经变成 0。把编码发给 Sabrina，查 WMS 库存日志里最后的库位。</p>':'<p>换个编码、条码，或者名称里的一个词再试。</p>'}`};
  needX(L.slice(0,10).map(x=>x.s));
  return{ks:new Set(L.map(x=>x.s)),h:L.slice(0,10).map(x=>skHTML(x,URG&&boss()?`<p class="uq"><label><b>紧急，分给</b> <select data-uw="${esc(x.s)}"><option value="">选名字</option>${TEAM.map(p=>`<option>${p}</option>`).join('')}</select></label></p>`:'')).join('')+(L.length>10?`<p class="mute">还有 ${F(L.length-10)} 种符合，请输入得更具体。</p>`:'')}}
const hm=t=>{const d=new Date(t);return d.getHours()+':'+p2(d.getMinutes())}, uR=k=>found['u_'+k], URG=false, uL=()=>!URG?[]:Object.entries(urgent).map(([k,u])=>({k,...u,f:uR(k)})).sort((x,y)=>x.at-y.at), uOpen=u=>!u.f||u.f.r==='s';
function sendU(items,w,q){const at=Date.now(),ks=[];items.forEach((x,i)=>{const k=at.toString(36)+i;urgent[k]={s:x.s,n:(x.n||'').slice(0,80),w,at,q:q||''};ks.push(k);save('urgent/'+k,urgent[k])});for(const [k,u] of Object.entries(urgent))if(at-u.at>3*864e5){delete urgent[k];save('urgent/'+k,null);if(uR(k)){delete found['u_'+k];save('found/u_'+k,null)}}
  redo();toast(`已发给 ${w}，${ks.length} 个急货。`,[],()=>{for(const k of ks){delete urgent[k];save('urgent/'+k,null)}redo()})}
const HV=()=>location.hash.slice(1).split('&')[0];
const uM=v=>{const I=allIdx(),one=c=>{const q=c.toLowerCase();return I.find(x=>x.s===q||x.c.some(b=>b.toLowerCase()===q))},tk=v.split(/[\s,，;；]+/).filter(Boolean),hit=tk.map(one),code=/^[A-Za-z0-9_-]{6,}$/;return hit.some(Boolean)||tk.every(c=>code.test(c)&&/\d/.test(c))?tk.map((c,i)=>hit[i]||(code.test(c)?{s:c,n:''}:null)).filter(Boolean):[{s:'',n:v}]};
function uPv(){const v=$('uI').value.trim();let H='';if(v.length>1){let L=uM(v),pickx=false;if(L.length===1&&!L[0].s){const ws=v.toLowerCase().split(/\s+/);L=allIdx().filter(x=>{const t=(x.s+' '+x.n+' '+x.c.join(' ')).toLowerCase();return ws.every(w=>t.includes(w))}).slice(0,5);pickx=true}
    needN();needX(L.map(x=>x.s));H=(pickx?`<p class="mute">${L.length?'点一下，选要找的货：':'没有找到这个名称。'}</p>`:'')+L.map(x=>{const p=[...(lIdx().get(x.s)||[])].sort((y,z)=>z[1]-y[1]).slice(0,3).map(y=>`ATC-${y[0]} · ${F(y[1])}`).join('、'),b=`${picU(x.s,100)?`<img class="th" src="${esc(picU(x.s,100))}" alt="" referrerpolicy="no-referrer">`:''}<span><b data-no>${esc(x.n||x.s)}</b><small data-no>${esc(x.s)}${p?'　'+esc(p):''}</small>${(window.ZERO?.at(x.s)||[]).map(z=>`<small class="why"><span>无库存商品里有 ${F(z.q)} 件</span> <span data-no>${esc(z.b)}</span></small>`).join('')}${x.n?p?'':'<small class="why">货架上没有库存</small>':'<small class="why">库存里没有这个编码，请核对一下。</small>'}</span>`;return pickx?`<button class="up" data-up="${esc(x.s)}">${b}</button>`:`<div class="up">${b}<button data-uv="${esc(x.s)}">看库位和历史</button></div>`}).join('')+'<button id="uC" class="bk">← 清空，返回</button>'}
  if($('uP').dataset.h!==H){$('uP').dataset.h=H;$('uP').innerHTML=H}}
function urgV(v){
  const all=uL(),me=my(),B=boss(),mine=wk()&&me?all.filter(u=>u.w===me&&uOpen(u)):[],back=B?all.filter(u=>!uOpen(u)):[];
  for(const u of mine)if(!u.f&&live&&!document.hidden&&(!acct()||WH.can('mine')===2||WH.can('lost')===2)){found['u_'+u.k]={w:me,at:Date.now(),r:'s'};save('found/u_'+u.k,found['u_'+u.k]);u.f=found['u_'+u.k];try{navigator.vibrate?.([300,120,300])}catch(e){}}
  const b=$('ub'),t=mine.length?`紧急：有 ${mine.length} 个货要马上找`:back.length?`紧急找货有结果了：${back.length} 个`:'';b.hidden=!t||B&&v==='lost';if(b.textContent!==t)b.textContent=t;
  const ix2=mine.length?new Map(allIdx().map(x=>[x.s,x])):null;if(mine.length)needN(),needX(mine.map(u=>u.s).filter(Boolean));
  const H=mine.map(u=>skHTML(ix2.get(u.s)||{s:u.s||'',n:u.n||u.s,c:[],z:1,p:[],d:''},`<div class="row ubt"><button class="go big" data-uy="${u.k}">找到了</button><button class="big" data-un="${u.k}">没找到</button></div>`,`<p class="ut"><b>紧急，马上找</b> <span data-no>${hm(u.at)}</span>${u.q?` <b>要 ${F(u.q)} 件</b>`:''}</p>`)).join('')+(mine.length?'<p class="mute">找到以后，马上拿到前台交给 Sabrina，再点“找到了”。</p>':'');
  for(const id of['mU','lU']){const e=$(id);if(e.dataset.h!==H){e.dataset.h=H;const op=[...e.querySelectorAll('details[open]')].map(d=>d.dataset.hx);e.innerHTML=H;for(const d of e.querySelectorAll('details'))if(op.includes(d.dataset.hx))d.open=true}}
  $('uB').hidden=!URG||!B||!!$('lq').value.trim();if(!URG||!B)return;uPv();if(!$('uW').options.length)$('uW').innerHTML='<option value="">选名字</option>'+TEAM.map(p=>`<option>${p}</option>`).join('');
  const S=all.slice().reverse().map(u=>`<div class="hv us ${u.f?.r||''}"><span><b data-no>${esc(u.n||u.s)}</b><small data-no>${esc(u.s)}</small>${uOpen(u)?`<small>${u.f?`<span>${u.w} 看到了</span> <span data-no>${hm(u.f.at)}</span>`:`<span>${u.w} 还没看到</span> <span data-no>${hm(u.at)}</span>`}</small>`:`<strong>${u.f.r==='y'?`${u.f.w||u.w} 找到了 ✓`:`${u.f.w||u.w} 没找到`} <span data-no>${hm(u.f.at)}</span></strong>`}</span><button data-ux="${u.k}">${uOpen(u)?'取消':'知道了'}</button></div>`).join('');if($('uS').dataset.h!==S){$('uS').dataset.h=S;$('uS').innerHTML=S}}
function lostV(){
  const op=lost.l.filter(x=>fSt(x)!=='y'),me=wk()?fMine(my()):[],q=$('lq').value.trim().toLowerCase().replace(/^atc-/,''),sk=q.length>1?seekHTML(q):null;if(!ui.lg||ui.lw!==who||ui.lg==='me'&&!me.length||ui.lg==='f'&&!lost.l.some(flg)){ui.lw=who;ui.lg=me.length?'me':'m'}
  const g=ui.lg,L=(q?lost.l.filter(x=>sk?.ks.has(x.s)||(x.s+x.n+x.c.join()+x.b).toLowerCase().includes(q)):g==='me'?me:g==='f'?lost.l.filter(flg):lost.l.filter(x=>lgOf(x.b)===g)).sort(byLost),lm=ui.ll||=20;
  $('lH').textContent=lost.at?`还有 ${F(op.length)} 种货要找`:'找货';
  $('lS').textContent=boss()?'系统里有这些货，但是不在货架上。在每一种货下面选名字，就是谁去找。':'系统里有这些货，但是不在货架上。写着你名字的，由你去找。';$('lC').innerHTML=me.length&&!q?FCARD():'';$('lCopy').hidden=!boss();
  $('lK').innerHTML=(me.length?`<button data-lg="me" aria-pressed="${!q&&g==='me'}">分给我的 ${me.length}</button>`:'')+(lost.l.some(flg)?`<button data-lg="f" class="fl1" aria-pressed="${!q&&g==='f'}">⚑ <span>要查的</span> <span data-no>${lost.l.filter(flg).length}</span></button>`:'')+LG.map(([k,t])=>`<button data-lg="${k}" aria-pressed="${!q&&k===g}"><span${k==='o'?'':' data-no'}>${t}</span> <span data-no>${F(op.filter(x=>lgOf(x.b)===k).length)}</span></button>`).join('');
  $('lX').hidden=!!q;$('lBk').hidden=!q;$('uB').hidden=!URG||!boss()||!!q;if(URG&&boss()&&!q)uPv();{const h=sk?sk.h+(L.length?'<h2 class="rest">也在找货清单里</h2>':''):'';if(ui.sh!==h){ui.sh=h;const op=[...document.querySelectorAll('#lR details[open]')].map(e=>e.dataset.hx);$('lR').innerHTML=h;for(const e of document.querySelectorAll('#lR details'))if(op.includes(e.dataset.hx))e.open=true}}
  const H=q&&!L.length?' ':!lost.at?'<p>还没有找货清单。请上传一次库存明细。</p>':L.slice(0,lm).map(lostHTML).join('')||(g==='p'?'<p>没有。这里只放隔天还没打包的货，当天拣的是正常的，不用找。</p>':'<p>这一类现在没有货要找。</p>');if(ui.lh!==H||!$('lB').firstChild){ui.lh=H;const op=[...document.querySelectorAll('#lB details[open]')].map(e=>e.dataset.hx);$('lB').innerHTML=H;for(const e of document.querySelectorAll('#lB details'))if(op.includes(e.dataset.hx))e.open=true}$('lMore').hidden=L.length<=lm;needX(L.slice(0,lm).filter(x=>!pics[x.s]).map(x=>x.s))}
function lostPick(w){
  const row=x=>{const k=fKey(x),on=pk.has(k),o=fWho(x),st=fSt(x);return`<label class="pr${on?' on':''}"><input type="checkbox" data-pk="${k}"${on?' checked':''}><span class="pm">${picU(x.s,100)?`<img class="th" src="${esc(picU(x.s,100))}" alt="" loading="lazy" referrerpolicy="no-referrer">`:''}<b data-no>${esc(x.n||x.s)}</b><small data-no>${esc(x.s)}　${esc(x.b)}</small>${st==='n'?`<small class="why"><span>没找到</span> <span data-no>${esc(found[fid(x)].w||'')} ${md(dayOf(found[fid(x)].at))}</span></small>`:''}</span><span class="pq">${F(x.q)} 件</span>${o&&!st?`<em data-no>${o}<br>${md(eff(k))}</em>`:'<em></em>'}</label>`};
  const op=lost.l.filter(x=>fSt(x)!=='y').sort(byLost),free=op.filter(x=>!fWho(x)||fSt(x)==='n'),got=op.filter(x=>!free.includes(x));
  return(!lost.at?'<p>还没有找货清单。请上传一次库存明细。</p>':free.length?LG.map(([k,t])=>{const l=free.filter(x=>lgOf(x.b)===k);return l.length?`<div class="gh"><div><h3${k==='o'?'':' data-no'}>${t}</h3></div><button data-pz="${l.map(fKey).join(' ')}" aria-pressed="${l.every(x=>pk.has(fKey(x)))}">全勾这 ${l.length} 种</button></div>`+l.map(row).join(''):''}).join(''):'<p>都分完了。</p>')+(got.length?'<h3 class="rest">已经分了的，勾了可以换人</h3>'+got.map(row).join(''):'')}
// 盘点：移库确认后的目标库位，各数一遍。员工看不到系统数量；对不上就换一个人再数，两次都不对进“数量不对”
function cntList(){
  const G={},Q=new Map;for(const r of snap.rows){const k=r[1]+'_'+r[0];Q.set(k,(Q.get(k)||0)+r[2])}
  for(const m of Object.values(moves))if(m.v!=='bad')(G[m.sku+'_'+m.to]??=[]).push(m);
  return Object.entries(G).map(([k,l])=>{l.sort((a,b)=>a.at-b.at);const last=l.at(-1).at,r=(counts[k]?.r||[]).filter(c=>c.at>last),sys=Q.get(k)||0,b=l[0].b,q=l.reduce((n,m)=>n+m.q,0),z=r.at(-1);
    return{k,last,sku:l[0].sku,to:l[0].to,name:l[0].name||snap.names[l[0].sku]?.[0]||'',b,q,sys,off:b==null?0:b+q-sys,by:new Set(l.map(m=>m.w).filter(Boolean)),r,st:z&&z.n===z.sys?'ok':r.length>1?'bad':r.length?'again':'new'}})
    .filter(c=>(c.sys||c.r.length)&&(c.r.length||c.last>Date.now()-6048e5)).sort((x,y)=>(y.st==='again')-(x.st==='again')||Math.abs(y.off)-Math.abs(x.off)||(x.to<y.to?-1:1))}
const cOpen=c=>c.st==='new'||c.st==='again', cWho=c=>{const x=assign['cnt_'+c.k];return!x||c.st==='again'&&c.r.at(-1).at>x.at?'':x.w}; // 第一次没对上，自动变回没分配，等主管换人
// 每个任务：几步短句，货架图一条巷道接一条巷道往下排，往下滑就行，最后只按一次
const steps=l=>`<ol class="how">${l.map(x=>`<li>${x}</li>`).join('')}</ol>`, NOLOC='有问题的货：显示 VLMISS、VLCANC、库存是 0，或 PDA 查不到，都拿到前台交给 Sabrina。';
function lanesHTML(L,E){
  if(!L.length)return'';const nm=E?'空位核对':'巡查',op=L.filter(k=>!aDone(k)),dk=L.filter(aDone),pt=E?'le':'la';if(!L.includes(ui[pt]))ui[pt]=op[0]||'';const k=ui[pt],n=k&&bare(k),chip=x=>`<button data-ma="${x}" data-no aria-pressed="${x===k}"${x===k?' class="go"':''}>${bare(x)}</button>`;
  // 看完的收到最下面一排，点开还能看图，也能撤销重新看
  return (op.length?`<h2>${nm}：<span data-no>${aSpan(op)}</span></h2>${E?howTo('看系统里的空位，是不是真的空。',['点一条巷道，看它的图。只看蓝色的空位。是空的，直接走。','里面有货：PDA 打开 Inventory Query Goods，查它的库位，放回原处。','一条看完，点“看完了”，会自动到下一条。']):PTCARD}<p class="mute">蓝色是空的，棕色有货。往右滑，看到巷道尽头。</p>`:`<h2>${nm}：都看完了 ✓</h2>`)+(op.length>1||op.length&&!op.includes(k)?`<div class="row lns" id="ln_${pt}">${op.map(chip).join('')}</div>`:'')+(!k?'':(()=>{const B=aisleAll(k);
    return`<div class="ab" id="ab_${pt}">${laneHTML(B,n,SMALL.includes(B[0].z),x=>{const oc=M.now.has(x.id);return`<i class="cell ${x.s==='bad'?'bad dim':oc?'occ dim':'empty'}"><span>${x.s==='bad'?'×':oc?F(qty(x.id)):'空'}</span>${binNo(x)}</i>`},o=>`　${B.filter(x=>(o==null||x.b%2===o)&&!M.now.has(x.id)).length} 个空位`)}${op.includes(k)?`<button class="go big" data-ad="${k}">${n} 看完了</button>`:`<button class="big" data-au="${k}">${n} 今天看完了 ✓ 点这里重新看</button>`}</div>`})())+(op.length>1?`<button class="big" data-ad="${op.join(' ')}">${op.length} 条巷道全部看完了</button>`:'')+(dk.length?`<p class="mute dn">今天看完的，点一下可以再看图：</p><div class="row lns">${dk.map(chip).join('')}</div>`:'')}
// 三种移库，分配和我的任务都这样分
const KIND=[['down','大库位 → 小库位'],['apart','大库位 → 大库位'],['up','小库位 → 大库位']], kind=j=>!j.sp?'up':j.sp.why===0||j.sp.kind==='small'?'down':'apart';
// 每种任务：先一句话说做什么，再几步怎么做、点哪里算完成、有问题怎么办
const howTo=(what,l)=>`<div class="hw"><p><b>${what}</b></p>${steps([...l,NOLOC])}</div>`;
// 移库和巡查的说明是 Sabrina 写的，原文照用
const card=(ti,top,l,bad)=>`<div class="hw"><h3>${ti}</h3>${top?`<p class="fl">${top}</p>`:''}<ol class="how">${l.map(([b,x])=>`<li><b>${b}</b> — <span>${x}</span></li>`).join('')}</ol><h4>⚠️ 异常处理</h4><ul>${bad.map(([b,x])=>`<li><span>${b}</span> → <span>${x}</span></li>`).join('')}</ul></div>`;
const BADG=['VLMISS、VLCANC、库存为 0 或 PDA 查不到','将货品交至前台 Sabrina。'];
const MVCARD=card('移库操作说明','<span>🔴 来源库位</span> → <span>扫描 Container 条码</span> → <span>🔵 目标库位</span>',[['移出','使用 PDA 扫描 Container 条码，从红色库位按指定数量取货。'],['移入','将货品送至蓝色目标库位，使用 PDA 完成移入。'],['完成','确认移库成功后，点击「全部完成」。']],[['数量不符','点击「数量不对」，填写实际数量。'],BADG]);
const PTCARD=card('每日库位巡查','',[['巡查','每天早上巡视各自负责的区域，检查是否有放错库位的货品。'],['查询','使用 PDA → Inventory Query → Goods，查询货品所属库位。'],['归位','将错放的货品放回系统显示的原库位。']],[BADG]);
function mineV(){
  const w=my();$('whoBox').hidden=!!w;$('dayM').hidden=!w;if(w)dayBar('dayM',w);$('mineB').classList.toggle('fut',!!w&&VD()>TD());if(!w){ui.mh='';$('mineB').innerHTML='<div class="names">'+CREW.map(x=>`<button class="go big" data-who="${x}" data-no>${x}</button>`).join('')+'</div>';return}
  const {jobs,ais,es}=taskOf(w),todo=jobs.filter(j=>!fin(j)),dn=jobs.filter(fin),cs=cntOf(w),fs=fMine(w),h=[],fut=VD()>TD();
  if(!jobs.length&&!ais.length&&!es.length&&!cs.length&&!fs.length)h.push(fut?'<h2>这一天还没有任务</h2>':'<h2>现在没有任务</h2><button class="go big" data-tf="ready">找一单移库来做</button>');
  if(fs.length)h.push(`<h2>找货：还有 ${fs.length} 种</h2><a class="golost" href="#lost">去“找货”页看</a>`);
  h.push(lanesHTML(ais),lanesHTML(es,1));
  if(jobs.length)h.push(todo.length?`<h2>移库：还有 ${F(todo.length)} 单</h2>${MVCARD}`+KIND.map(([k,t])=>{const g=todo.filter(j=>kind(j)===k);return g.length?`<h3 class="rest">${t}，${g.length} 单</h3>`+g.map(jobHTML).join(''):''}).join('')+(dn.length?`<h3 class="rest">我做完的 ${F(dn.length)} 单</h3>`+dn.map(jobHTML).join(''):''):'<h2>移库：都做完了 ✓</h2>'+dn.map(jobHTML).join(''));
  if(cs.length)h.push(`<h2>盘点：还有 ${F(cs.length)} 个库位</h2>${howTo('把移过货的库位再数一遍。',['到写的库位，只数这个商品，别的货不用数。','填一共几件，点“保存”，这一个就完成了。','数到几件就填几件，不用和系统一样。'])}`+cs.map(c=>`<div class="ck"><div><b>ATC-${esc(c.to)}</b><small>${where(c.to)}</small><strong data-no>${esc(c.name)}</strong><small data-no>${esc(c.sku)}</small></div><div class="row"><input class="cq" data-cq="${esc(c.k)}" type="number" inputmode="numeric" min="0" aria-label="一共几件"><button class="go" data-cs="${esc(c.k)}">保存</button></div></div>`).join(''));
  const sx={},hs=h.filter(Boolean);for(const e of $('mineB').querySelectorAll('.ab'))sx[e.id]=[e.querySelector('.walk b').textContent,e.querySelector('.shelfw').scrollLeft];
  const lb=x=>/<h2>([^：<]+)/.exec(x)[1],H=(hs.length>1?`<div class="row">${hs.map((x,i)=>`<button data-tk="${i}">${lb(x)}</button>`).join('')}</div>`:'')+hs.map(x=>`<div class="tk">${x}</div>`).join('');if(ui.mh===H&&$('mineB').firstChild)return;ui.mh=H;$('mineB').innerHTML=H;
  for(const k in sx){const e=$(k);if(e&&e.querySelector('.walk b').textContent===sx[k][0])e.querySelector('.shelfw').scrollLeft=sx[k][1]}
}
// 把 1,2,3,5 写成 1-3、5
const spans=a=>{const o=[];for(const n of a.slice().sort((x,y)=>x-y)){const l=o.at(-1);l&&l[1]===n-1?l[1]=n:o.push([n,n])}return o.map(([x,y])=>x===y?x:x+'-'+y).join('、')};
const aSpan=L=>{const z={};for(const k of L.map(bare)){const m=/^([A-Z]+)(\d+)$/.exec(k);(z[m[1]]??=[]).push(+m[2])}return Object.entries(z).map(([k,a])=>spans(a).toString().split('、').map(s=>s.split('-').map(n=>k+p2(n)).join('-')).join('、')).join('、')};
// 盘点清单和编号，停在盘点、分配任务这两页时编号不变
function cntNo(){
  const C=cntList(),ck=snap.id;if(ui.ck!==ck){ui.ck=ck;ui.cn=new Map}{let n=Math.max(0,...ui.cn.values());for(const c of C.filter(cOpen)){if(!ui.cn.has(c.k))ui.cn.set(c.k,++n);c.no=ui.cn.get(c.k)}}
  return C}
function countV(){
  if(!can('count')){$('cT').innerHTML='';return}
  dayBar('dayC');const C=cntNo();
  const cf=C.filter(c=>cOpen(c)&&!cWho(c)),off=C.filter(c=>cOpen(c)&&c.off).length,ag=C.filter(c=>c.st==='again').length;
  $('cFree').textContent=`还没分配：${cf.length?spans(cf.map(c=>c.no)):'没有'}`;$('cOff').textContent=(ag?`${ag} 个第一次没对上，要换人再数。`:'')+(off?`${off} 个系统数量和应有的不一样（可能已出库），排在最前面。`:'');
  const ST={ok:'对上了',again:'没对上，要再数',bad:'两次都没对上',new:'还没盘'},ord=[...C.filter(cOpen).sort((a,b)=>a.no-b.no),...C.filter(c=>c.st==='bad'),...C.filter(c=>c.st==='ok')];
  $('cT').innerHTML='<thead><tr><th>编号</th><th>目标库位</th><th>商品</th><th>原有</th><th>移入</th><th>应有</th><th>系统现在</th><th>实盘</th><th>谁盘的</th><th>结果</th></tr></thead><tbody>'+ord.map(c=>`<tr${c.st==='bad'||c.st==='again'||c.off&&c.st==='new'?' class="w"':''}><td>${c.no&&cOpen(c)?c.no:''}</td><td>ATC-${esc(c.to)}</td><td data-no>${esc(c.name.slice(0,28))}</td><td>${c.b??''}</td><td>+${F(c.q)}</td><td>${c.b==null?'':F(c.b+c.q)}</td><td>${F(c.sys)}</td><td>${c.r.map(x=>F(x.n)).join(' / ')}</td><td data-no>${esc(c.r.map(x=>x.w||'?').join(' / ')||cWho(c))}</td><td>${ST[c.st]}</td></tr>`).join('')+'</tbody>';
}
// 把一个人没做完的任务转给别人；做完的还算原来的人。t：j 移库，a 空位，c 盘点
const trSel=(t,w)=>`<select data-tr="${t}|${w}" aria-label="转给"><option value="">转给…</option>${TEAM.filter(x=>x!==w).map(x=>`<option>${x}</option>`).join('')}</select>`;
function handOver(t,w,to){
  const {jobs,ais,es}=taskOf(w),C=t==='c'?cntOf(w):[],no=C.filter(c=>c.by.has(to)||c.r.some(z=>z.w===to));
  const ks=t==='f'?fTask(w).filter(x=>!fSt(x)).map(fKey):t==='j'?jobs.filter(j=>!fin(j)).map(j=>'job_'+j.sku+'_'+j.to):t==='a'||t==='e'?(t==='e'?es.filter(k=>!aDone(k)):ais).map(k=>'aisle_'+k):C.filter(c=>!no.includes(c)).map(c=>'cnt_'+c.k),V=VD(),put=x=>{for(const k of ks){const o=assign[k];assign[k]=t==='a'&&o.x?.[V]?{...o,x:{...o.x,[V]:x}}:{...o,w:x};save('assign/'+k,assign[k])}redo()};
  put(to);toast(t==='a'?`已把 ${w} 的 ${ks.length} 条每天巡查转给 ${to}。`:ks.length?`已把 ${w} 没做完的 ${ks.length} ${t==='j'?'单移库':t==='f'?'种要找的货':t==='e'?'条巷道空位核对':'个盘点'}转给 ${to}。`+(no.length?`另外 ${no.length} 个是 ${to} 自己移的或数过的，没有转。`:''):'这些都是他自己移的或数过的，请转给别人。',ks.length?[]:null,()=>put(w))}
// 分配任务：上面一张表，每人一行、每种任务一列。点一格，下面就是这个人的这种任务，勾好再分
// 按单子本身勾，不用编号：编号在不同时间打开的页面里会对不上
const ATY=[['up','小库位 → 大库位'],['down','大库位 → 小库位'],['apart','大库位 → 大库位'],['a','每天巡查'],['e','空位核对'],['f','找货']], pk=new Set;
const TEAM=[...CREW,SPARE], openA=k=>!!assign['aisle_'+k]?.w&&!aDone(k);
const allA=p=>[...new Set(M.G.map(g=>p+g.z+p2(g.a)))].sort((x,y)=>{const f=k=>ZONES.indexOf(bare(k).replace(/\d+/,''))*100+ +bare(k).replace(/\D+/,'');return f(x)-f(y)});
// 可以勾的单：同一个大库位里的两种货放在一起勾
const sumOf=t=>{const l=rowsOf(t).flatMap(r=>r.js),g=l.filter(j=>jobOf(j)).length;return{n:l.length,g}};
function rowsOf(t){
  if(t==='up')return[...M.ready.filter(isTop),...M.ready.filter(j=>!isTop(j)),...M.check.filter(j=>j.to),...M.check.filter(j=>!j.to)].map(j=>({js:[j],no:!j.to})); // no：还没有目标库位，不能分
  const m=new Map;for(const j of M.split)if(kind(j)===t){const b=j.left[0].from;(m.get(b)||m.set(b,[]).get(b)).push(j)}return[...m.values()].map(js=>({js}))}
// 要先做的：和“移库”页红色的一样。小→大是“先移”的 10 单，大→小是能空出大库位的
const urg=(r,t)=>t==='up'?isTop(r.js[0]):t==='down'&&r.js.some(j=>j.sp.why===0);
function pickHTML(t,w){
  if(t==='f')return lostPick(w);
  if(t==='a'||t==='e'){const p=t==='e'?'E_':'',L=allA(p),Z=[...new Set(L.map(k=>bare(k).replace(/\d+/,'')))];
    return `<p>${t==='a'?'固定的人分一次就行，每天早上自动出现。有人请假，就只换那一天。':'只看蓝色的空位。巡查过的巷道，当天不用再分。'}</p>`+Z.map(z=>{const l=L.filter(k=>bare(k).replace(/\d+/,'')===z);
      return `<div class="zr"><button data-pz="${l.map(k=>'aisle_'+k).join(' ')}" aria-pressed="${l.every(k=>pk.has('aisle_'+k))}">${z} 全选</button><div>${l.map(k=>{const o=t==='a'?!!ow(k):openA(k),r=aRecent(k),dd=dueOf('aisle_'+k);return`<button class="ch${o?' o':r?' r':''}" data-pk="aisle_${k}" aria-pressed="${pk.has('aisle_'+k)}"><b data-no>${bare(k)}</b><small${o?' data-no':''}>${o?(aDone(k)?'✓ ':'')+(t==='a'?ow(k)+(only(k)?' 1天':''):assign['aisle_'+k].w+(dd!==TD()?' '+md(dd):'')):r?'✓ 看过':'没分'}</small></button>`}).join('')}</div></div>`}).join('')}
  const all=rowsOf(t).map(r=>({...r,ks:r.js.map(jkey),w:[...new Set(r.js.map(jobOf).filter(Boolean))]})),free=all.filter(r=>!r.w.length),got=all.filter(r=>r.w.length);
  const row=r=>{const j=r.js[0],fr=j.left.filter(m=>!ticked(m)),q=r.js.reduce((s,j)=>s+j.left.reduce((n,m)=>n+(ticked(m)?0:m.q),0),0),on=r.ks.every(k=>pk.has(k)),as=[...new Set(fr.map(m=>m.from.split('-')[0]))];
    if(r.no)return `<div class="pr no"><i></i><span class="pm"><b>${fr.length} 个小库位</b><small data-no>${esc(j.name.slice(0,60))}</small><small class="why">还没有合适的目标库位，不能分</small></span><span class="pq">${F(q)} 件</span><em></em></div>`;
    return `<label class="pr${on?' on':''}${urg(r,t)?' u':''}"><input type="checkbox" data-pk="${r.ks.join(' ')}"${on?' checked':''}><span class="pm"><b>${urg(r,t)?`<i class="tag">${t==='up'?'先移':'先做'}</i>`:''}${t==='up'?(fr.length===1?`<span data-no>ATC-${esc(fr[0].from)}</span>`:`<span>${fr.length} 个小库位</span>`)+` → <span data-no>ATC-${esc(j.to)}</span>`:`<span data-no>ATC-${esc(j.left[0].from)}</span> → <span>${t==='down'?'空的小库位':j.sp.kind==='same'?'有同款的大库位':'空的大库位'}</span>`}</b>${r.js.map(j=>`<small data-no>${esc(j.name.slice(0,60))}</small>`).join('')}${t==='up'?`<small data-no>${as.join('、')}</small>`:''}${t==='up'&&j.why.length?`<small class="why">${esc(j.why.join('；'))}</small>`:''}</span><span class="pq">${F(q)} 件</span>${r.w.length?`<em data-no>${r.w.join('、')}<br>${md(eff(r.ks.find(k=>assign[k]?.w)))}</em>`:'<em></em>'}</label>`};
  const fr1=j=>j.left.filter(m=>!ticked(m)),cnt=l=>l.reduce((s,r)=>s+(r.no?0:r.js.length),0),sec=(l,ti,sub,red)=>!l.length?'':`<div class="gh${red?' first':''}"><div><h3>${ti}</h3>${sub?`<p>${sub}</p>`:''}</div>${cnt(l)?`<button data-pz="${l.filter(r=>!r.no).flatMap(r=>r.ks).join(' ')}" aria-pressed="${l.every(r=>r.no||r.ks.every(k=>pk.has(k)))}">全勾这 ${cnt(l)} 单</button>`:''}</div>`+l.map(row).join('');
  const U=free.filter(r=>urg(r,t)),O=free.filter(r=>!urg(r,t)),uq=U.reduce((s,r)=>s+r.js.reduce((s,j)=>s+fr1(j).reduce((s,m)=>s+m.q,0),0),0);
  const uT=cnt(all.filter(r=>urg(r,t)));
  const body=t==='up'?sec(U,uT>U.length?`先移的 ${uT} 单，还有 ${U.length} 单没分`:`先移这 ${U.length} 单`,`只要搬 ${F(uq)} 件，就能空出 ${F(U.reduce((s,r)=>s+fr1(r.js[0]).length,0))} 个小库位`,1)+sec(O.filter(r=>!r.js[0].why.length),'其他可以移的，不急')+sec(O.filter(r=>r.js[0].why.length),'要先核对的','看清楚红色的原因再分。')
    :sec(U,uT>cnt(U)?`先做的 ${uT} 单，还有 ${cnt(U)} 单没分`:`先做这 ${cnt(U)} 单`,`只要搬 ${F(uq)} 件，就能空出 ${U.length} 个大库位`,1)+[[2,'食品和化学品分开'],[3,'太满的分开'],[1,'长得像的分开，不急']].map(([y,ti])=>sec(O.filter(r=>r.js[0].sp.why===y),ti)).join('');
  return `${free.length?body:'<p>都分完了。</p>'}${got.length?`<h3 class="rest">已经分了的，勾了可以换人</h3>`+got.map(row).join(''):''}`}
// 取消：只换一天的，只取消那一天，固定的人不动
function dropA(k){const o=assign[k],V=VD();if(o?.x?.[V]&&o.w){const x={...o.x};delete x[V];assign[k]={...o,x};save('assign/'+k,assign[k])}else setAsg(k,'')}
function giveOut(L,msg,one){const old=L.map(([k])=>[k,assign[k]]),V=VD();ui.hold=1;for(const [k,w] of L){if(one){const o=assign[k]||{w:'',at:Date.now()},x={[V]:w};for(const d in o.x||{})if(d>=TD()&&d!==V)x[d]=o.x[d];assign[k]={...o,x};save('assign/'+k,assign[k])}else setAsg(k,w)}ui.hold=0;pk.clear();redo();toast(msg,[],()=>{ui.hold=1;for(const [k,o] of old){if(o)assign[k]=o;else delete assign[k];save('assign/'+k,o||null)}ui.hold=0;redo()})}
function assignV(){
  if(!can('assign')||!TEAM.length){$('asgB').innerHTML=$('asgT').innerHTML=$('asgN').innerHTML='';if(can('assign'))$('asgT').innerHTML='<tbody><tr><td>还没有员工账户。先到“账户管理”里创建，再来分配任务。</td></tr></tbody>';return}if(ui.aw&&!TEAM.includes(ui.aw))ui.aw=TEAM[0];
  dayBar('dayA');const t=ui.at??='down',w=ui.aw??=CREW[0],C=cntList(),E=allA('E_'),A=allA('');
  {const ok=new Set(t==='a'||t==='e'?allA(t==='e'?'E_':'').map(k=>'aisle_'+k):t==='f'?lost.l.map(fKey):rowsOf(t).flatMap(r=>r.js.map(jkey)));for(const k of pk)if(!ok.has(k))pk.delete(k)}
  const cell=(p,k,o,d)=>`<td><button data-cell="${p}|${k}"${p===w&&k===t?' aria-pressed="true"':''} class="${o?'o':d?'d':''}">${o?`<b>${F(o)}</b>${d?`<small>做完 ${F(d)}</small>`:'<small>还没做</small>'}`:d?`<b>✓</b><small>做完 ${F(d)}</small>`:'<b>＋</b>'}</button></td>`;
  $('asgT').innerHTML=`<thead><tr><th>员工</th>${ATY.map(([,n])=>`<th>${n}</th>`).join('')}<th>盘点</th></tr></thead><tbody>`+TEAM.map(p=>{const {jobs,ais,es}=taskOf(p),mc=C.filter(c=>cWho(c)===p&&eff('cnt_'+c.k)===VD()),mo=mc.filter(cOpen).length;
    return `<tr${p===w?' class="on"':''}><th data-no>${p}</th>${['up','down','apart'].map(k=>{const l=jobs.filter(j=>kind(j)===k),d=l.filter(fin).length;return cell(p,k,l.length-d,d)}).join('')}${[['a',ais],['e',es]].map(([k,l])=>{const d=l.filter(aDone).length;return cell(p,k,l.length-d,d)}).join('')}${(()=>{const l=fTask(p),d=l.filter(fSt).length;return cell(p,'f',l.length-d,d)})()}<td><a href="#count">${mo?F(mo):mc.length?'✓':'–'}</a></td></tr>`}).join('')
    +(()=>{const co=C.filter(cOpen),X=[...['up','down','apart'].map(k=>{const y=sumOf(k),u=rowsOf(k).filter(r=>urg(r,k)).flatMap(r=>r.js).filter(j=>!jobOf(j)).length;return[y.g,y.n-y.g,u?`<small class="uc">${k==='up'?'先移':'先做'} ${F(u)}</small>`:'']}),[A.filter(ow).length,A.filter(k=>!ow(k)).length,''],[E.filter(openA).length,E.filter(k=>!openA(k)&&!aRecent(k)&&!aRecent(bare(k))).length,''],(()=>{const l=lost.l.filter(x=>fSt(x)!=='y'),g=l.filter(x=>fWho(x)&&!fSt(x)).length;return[g,l.length-g,'']})(),[co.filter(cWho).length,co.filter(c=>!cWho(c)).length,'']];
      return `</tbody><tfoot><tr><th>一共</th>${X.map(([g,u])=>`<td>${F(g+u)}</td>`).join('')}</tr><tr class="s"><th>已经分了</th>${X.map(([g])=>`<td>${F(g)}</td>`).join('')}</tr><tr class="s"><th>还没分</th>${X.map(([,u,s])=>`<td>${F(u)}${s}</td>`).join('')}</tr></tfoot>`})();
  $('asgH').innerHTML=`<span>分给</span> <select id="aWho" aria-label="分给">${TEAM.map(p=>`<option${p===w?' selected':''}>${p}</option>`).join('')}</select>`;
  $('asgK').innerHTML=ATY.map(([k,n])=>`<button data-aty="${k}" aria-pressed="${k===t}">${n}</button>`).join('');
  $('asgB').innerHTML=pickHTML(t,w);
  const np=pk.size;$('asgGo').hidden=!np;const V=VD(),dl=dName(V)+' '+md(V);$('asgGo').innerHTML=(t==='a'?`<button class="go" id="giveGo">把勾的 ${np} 条巷道分给 ${w}，每天</button><button id="giveOne">只换 ${dl}</button>`:`<button class="go" id="giveGo">把勾的 ${np} ${t==='e'?'条巷道':t==='f'?'种货':'单'}分给 ${w}，${dl} 做</button>`)+'<button id="pkX">不勾了</button>';$('asgH1').textContent=`${dl}，谁在做什么`;
  // 右边：这个人现在手上的
  if(!(document.activeElement?.dataset.tr&&Date.now()-ui.trAt<15000)){const {jobs,ais,es}=taskOf(w),todo=jobs.filter(j=>!fin(j)),mc=cntOf(w),fo=fTask(w).filter(x=>!fSt(x)),dk=desk(w),au=mis(w).map(m=>m.bin),x=k=>`<button class="x" data-una1="${k}" aria-label="取消">×</button>`;
    $('asgN').innerHTML=`<h2><span data-no>${w}</span> <span>${dName(VD())+' '+md(VD())} 的任务</span></h2>`+KIND.map(([k,n])=>{const l=todo.filter(j=>kind(j)===k);return l.length?`<h3>${n}，${l.length} 单</h3>`+l.map(j=>`<div class="hv"><span><b data-no>${k==='up'?`→ ATC-${esc(j.to)}`:`ATC-${esc(j.left[0].from)}`}</b><small data-no>${esc(j.name.slice(0,40))}</small>${late(jkey(j))?`<small class="why">${md(dueOf(jkey(j)))} 没做完</small>`:''}</span>${x(jkey(j))}</div>`).join(''):''}).join('')+(todo.length?`<div class="row ax">${trSel('j',w)}<button data-unj="${w}">全部取消</button></div>`:'')
      +[['a',ais,'巡查'],['e',es,'空位核对']].map(([k,l,n])=>{const g=l.filter(z=>!aDone(z)).length,o=k==='a'?l:l.filter(z=>!aDone(z));return o.length?`<h3>${k==='a'?`每天巡查 ${o.length} 条，还有 ${g} 条`:`${n}，还有 ${g} 条`}</h3><div class="hc">${o.map(z=>`<span><b data-no>${bare(z)}</b>${x('aisle_'+z)}</span>`).join('')}</div><div class="row ax">${trSel(k,w)}<button data-un${k}="${w}">全部取消</button></div>`:''}).join('')
      +(fo.length?`<h3>找货，还有 ${fo.length} 种</h3>`+fo.map(y=>`<div class="hv"><span><b data-no>${esc(y.b)}</b><small data-no>${esc(y.n.slice(0,40))}</small>${late(fKey(y))?`<small class="why">${md(dueOf(fKey(y)))} 没做完</small>`:''}</span>${x(fKey(y))}</div>`).join('')+`<div class="row ax">${trSel('f',w)}<button data-unf="${w}">全部取消</button></div>`:'')
      +(mc.length?`<h3>盘点，还有 ${mc.length} 个</h3><div class="row ax">${trSel('c',w)}<button data-unc="${w}">全部取消</button></div>`:'')+(au.length?`<p class="why">放错位置，还没处理：<b>${au.map(x=>'ATC-'+x).join('、')}</b></p>`:'')+(dk.length?`<p>今天交到前台的货，来自：<b>${dk.map(x=>'ATC-'+x).join('、')}</b></p>`:'')+(!todo.length&&!ais.length&&!es.some(z=>!aDone(z))&&!mc.length&&!fo.length?'<p class="mute">这一天还没有任务</p>':'')}
  const T=perf($('aD').value);
  $('asgP').innerHTML='<thead><tr><th>员工</th><th>移库单</th><th>清空库位</th><th>件数</th><th>库存核对过</th><th>巡查库位</th><th>核对空位</th><th>盘点库位</th><th>找到的货</th></tr></thead><tbody>'+T.map(r=>`<tr><td>${r.w||'没选名字'}</td>${['j','n','q','ok','c','e','p','f'].map(k=>`<td>${F(r[k])}</td>`).join('')}</tr>`).join('')+'</tbody>';
}
// 每人做了多少：上传库存时存进 log，加上这次上传以后的
const qtyOf=()=>new Map(snap.rows.map(r=>[r[1]+'_'+r[0],r[2]]));
function tally(T,M0,okSet,Q,to){ // 返回 [{w,d,j,n,q,ok,c}]
  const o={},g=(w,at)=>o[w+'|'+dayOf(at)]??={w,d:dayOf(at),J:new Set,n:0,q:0,ok:0,c:0};
  for(const [k,t] of T){const r=g(t.w||'',t.at);r.n++;r.q+=t.n??Q.get(k)??0;r.J.add(t.sku+'|'+(to.get(k)||''));if(okSet.has(k))r.ok++}
  for(const m of M0)if(['ok','used','bad'].includes(m.s)&&m.w&&!m.t)g(m.w,m.at).c++;
  return Object.values(o).map(({J,...r})=>({...r,j:J.size}))}
const toOf=()=>new Map(M.jobs.flatMap(j=>j.mv.map(m=>[tid(m),j.to])));
function perf(days){
  const one=$('aDay').value,from=one||dayOf(Date.now()-(+days-1)*864e5),inR=d=>one?d===one:d>=from,live=tally(Object.entries(ticks).filter(([,t])=>t.snap===snap.id),Object.values(marks).filter(m=>m.at>(snap.at||0)),new Set,qtyOf(),toOf()),by=Object.fromEntries(CREW.map(w=>[w,{w,j:0,n:0,q:0,ok:0,c:0,e:0,p:0,f:0}]));
  for(const c of Object.values(counts))for(const x of c.r)if(inR(dayOf(x.at)))(by[x.w||'']??={w:x.w||'',j:0,n:0,q:0,ok:0,c:0,e:0,p:0,f:0}).p++;
  for(const [k,a] of Object.entries(aisles))for(const x of a.r)if(inR(dayOf(x.at)))(by[x.w||'']??={w:x.w||'',j:0,n:0,q:0,ok:0,c:0,e:0,p:0,f:0})[isE(k)?'e':'c']+=x.n;
  for(const r of [...Object.values(logs).flatMap(l=>l.r),...live])if(inR(r.d)&&(CREW.includes(r.w)||r.w!=='Sabrina'||r.n||r.c)){const b=by[r.w]??={w:r.w,j:0,n:0,q:0,ok:0,c:0,e:0,p:0,f:0};for(const k of ['j','n','q','ok','c','f'])b[k]+=r[k]||0}
  for(const [k,f] of Object.entries(found))if(f.r==='y'&&f.w!=='Sabrina'&&inR(dayOf(f.at)))(by[f.w||'']??={w:f.w||'',j:0,n:0,q:0,ok:0,c:0,e:0,p:0,f:0}).f++;
  return Object.values(by)}
function setAsg(k,w){if(w){assign[k]={w,at:Date.now(),...(/^aisle_[^E]/.test(k)?{}:{d:VD()})};save('assign/'+k,assign[k])}else{delete assign[k];save('assign/'+k,null)}}
function outbound(){let q=0,b=0;const s=new Set;for(const r of snap.rows)if(r[3]>0){q+=r[3];b++;s.add(r[1])}$('outK').innerHTML=[[F(q),'货架上被占用的件数'],[F(s.size),'涉及的商品']].map(x=>`<div><b>${x[0]}</b><span>${x[1]}</span></div>`).join('')}
function notes(){
  const g=M.G.filter(x=>x.z==='WA'&&x.a===1),c=k=>g.filter(x=>k.includes(x.s)).length,b=new Set(g.map(x=>x.b)).size,l=new Set(g.map(x=>x.l)).size,oth=c(['check','bad']);
  $('nEx').textContent=`例如 WA01 巷道：有 ${b} 个编号，每个 ${l} 层，应该有 ${b} × ${l} = ${g.length} 个库位。有货 ${c(['occ','used'])} 个${oth?`，待核实或不能用 ${oth} 个`:''}，所以空位是 ${c(['empty'])} 个。`;
  const K=['n','occ','check','bad','empty'];
  $('nt').innerHTML='<thead><tr><th>区</th><th>应该有</th><th>有货</th><th>待核实</th><th>不能用</th><th>空位</th></tr></thead><tbody>'+[...ZONES.filter(z=>M.stat[z]).map(z=>[NAMES[z],[z]]),['合计',ZONES]].map(([n,zs])=>`<tr><td>${n}</td>${K.map(k=>`<td>${F(sum(zs,k))}</td>`).join('')}</tr>`).join('')+'</tbody>';
  const B=['S','T','U'];$('nBig').textContent=`S、T、U 应该有 ${F(sum(B,'n'))} 个库位，${F(sum(B,'occ'))} 个有货，全空的有 ${F(sum(B,'empty'))} 个。有货的库位里可能还放得下，要到现场看。`;
  $('nZ').textContent=`${cfg.z?'S、T、U、Z':'S、T、U'} 大库位里已经有同款库存。${cfg.z?'Z 区目前算大库位。':'Z 区目前不算大库位，可以在“移库”页勾选。'}`;
  $('nCk').textContent=bins?`有 ${F(sum(ZONES,'check'))} 个库位在 WMS 里有编号，但是看板一直没见到有货，没有算进空位。`:`有 ${F(sum(ZONES,'check'))} 个库位待核实，没有算进空位。某一层有货的不到六成，或者小库位里某个编号整列都没有记录，就先列为待核实，主要在 WB 第 1 层。`;
}
const VIEWS=['overview','inbound','transfer','outbound','notes','mine','assign','count','lost','zero','users'], STAFF=['mine','lost','transfer','inbound']; // 员工只看这四页
// 员工名单从账户管理来，主管新建的账户马上能分任务
let teamK='';function syncTeam(){const t=WH.team||[],k=t.join();if(k===teamK&&teamK)return;teamK=k;CREW.splice(0,CREW.length,...t);TEAM.splice(0,TEAM.length,...t);$('uW').innerHTML='';$('aW3').innerHTML=t.map(x=>`<option>${x}</option>`).join('');$('who').innerHTML=`<option>${WH.me.n}</option>`}
function route(){if(crewLink()){$('oS').hidden=$('oS').disabled=true;if(who==='Sabrina')who=''} // 分享给员工的链接，不能选主管
  let v=VIEWS.includes(location.hash.slice(1).split('&')[0])?location.hash.slice(1).split('&')[0]:'';const ok=k=>k==='users'?acct()&&WH.me.role==='admin':can(k)>0;
  if(acct()){syncTeam();who=WH.me.n}for(const k of VIEWS){const e=document.querySelector(`nav a[href="#${k}"]`);if(e)e.hidden=!ok(k)}
  $('upBtn').hidden=!canUp();$('who').hidden=acct();$('meB').hidden=!acct();$('inB').hidden=acct()||!window.WH?.acc;if(acct())$('meB').textContent=who;$('who').value=who;
  if(!v||!ok(v)){const w=v;v=wk()&&ok('mine')?'mine':w==='mine'&&ok('assign')?'assign':VIEWS.find(ok)||''}$('noP').hidden=!!v;
  for(const a of document.querySelectorAll('nav a')){const on=a.hash==='#'+v;if(on)a.parentNode.scrollLeft=a.offsetLeft-a.parentNode.offsetLeft-40;on?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current')}
  const rb=$('rackBox'),home=$('v-inbound');if(rb.parentNode!==home)home.append(rb);
  for(const k of VIEWS)$('v-'+k).hidden=k!==v;$('rBk').hidden=v!=='inbound'||!ui.from;return v}
function render(){if(!M)return;const bx=$('fixN'),kv=bx?.value,fo=bx&&document.activeElement===bx;const cq=[...document.querySelectorAll('[data-cq]')].filter(e=>e.value||e===document.activeElement).map(e=>[e.dataset.cq,e.value,e===document.activeElement]),v=route();if(v!=='assign'&&v!=='count')ui.ck='';for(const [id,k] of [['jobs','transfer'],['mineB','mine'],['lB','lost']])if(k!==v)$(id).innerHTML='';({overview,inbound,transfer,outbound,notes,mine:mineV,assign:assignV,count:countV,lost:lostV,zero(){},users(){window.USERS?.()},'':()=>{}})[v]();document.body.classList.toggle('ro',!!v&&v!=='users'&&RO());urgV(v);for(const [k,x,f] of cq){const e=document.querySelector(`[data-cq="${k}"]`);if(e){e.value=x;if(f)e.focus()}}{const b=$('fixN');if(b&&bx){b.value=kv;if(fo)b.focus()}}{const n=my()&&wk()?onDay('',()=>todoN(my())):0;$('n-mine').textContent=n?`我的任务 ${n}`:'我的任务';const m=wk()?fMine(my()).length:0;$('n-lost').textContent=m?`找货 ${m}`:'找货'}
  const old=snap.at?Date.now()-snap.at>864e5:Date.now()-new Date(2026,11,27)>2*864e5;
  $('asof').textContent=!snap.at&&!snap.rows.length?'正在读取库存…':`库存数据：${snap.label}${old&&snap.at?'，已超过一天，请更新':''}${live?'':'，改动暂时只在本机显示'}`}
const redo=()=>{if(base&&(snap.at||WH.none)){if(ui.hold)return;build();render();window.ZERO?.redraw()}};
function say(t,go){$('msgT').textContent=t;$('msgGo').hidden=!go;$('msg').hidden=false}

/* ---------- 保存（大家看到同一份） ---------- */
async function save(path,data){
  if(!db)return;
  try{await(data?db.doc(path).set(data):db.doc(path).delete())}catch(e){toast('没有保存成功：你可能只有查看权限，或者网络断了。这个改动只在本机显示。')}
}
const saveCfg=()=>save('state/settings',{z:!!cfg.z,open:cfg.open||{}});
function mark(bin,s,x){if(s){marks[bin]={bin,s,snap:snap.id,at:Date.now(),...x};if(my())marks[bin].w=my();save('marks/'+bin,marks[bin])}else{delete marks[bin];save('marks/'+bin,null)}redo();if($('q').value)find()}

let tt;function toast(t,undo,f){$('toastT').textContent=t;ui.undo=undo;ui.undoF=f;$('toastU').hidden=!undo;$('toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>{$('toast').hidden=true},undo?8000:15000)}
const lineOf=k=>{for(const j of M.jobs)for(const m of j.left)if(tid(m)===k)return{j,m}};
function done(list,n){ // list: [{j,m}]；n 是实际件数，不填就是和系统一样
  for(const {j,m} of list){const k=tid(m),t={sku:m.sku,from:m.from,snap:snap.id,at:Date.now()};if(my())t.w=my();if(n!=null&&n!==m.q)t.n=n;
    ticks[k]=t;save('ticks/'+k,t);mine=[...mine.filter(x=>!x.startsWith(k+'@')),k+'@'+t.at].slice(-400);
    if(t.n!=null){diffs[k]={sku:m.sku,from:m.from,to:m.to,name:j.name.slice(0,60),q:m.q,n,snap:snap.id,at:t.at};save('diffs/'+k,diffs[k])}}
  try{localStorage.setItem('mine',JSON.stringify(mine))}catch(e){}
  ui.edit='';const j=list[0].j;redo();if(fin(j))toast('这一单已进“已完成”，不会再推给别人。',list.map(x=>tid(x.m)))}
function undone(ks){for(const k of ks){delete ticks[k];save('ticks/'+k,null);if(diffs[k]?.snap===snap.id){delete diffs[k];save('diffs/'+k,null)}}$('toast').hidden=true;redo()}

/* ---------- 读取导出表 ---------- */
let lib=null;const xlsx=()=>lib??=new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';s.onload=ok;s.onerror=()=>{lib=null;no(new Error('读取组件没有加载成功，请刷新再试'))};document.head.append(s)});
// WMS 的“库位”导出：库位主数据。每条巷道存成 [[层…],'0101…']，第 n 位是编号 n 有没有
async function readBins(J){
  const A={},mx={};let n=0;
  for(const r of J){const b=String(r['库位编码']).trim(),p=b.startsWith('ATC-')&&parse(b.slice(4));if(!p||r['库位状态']!=='启用')continue;((A[p.z+p2(p.a)]??={})[p.l]??=new Set).add(p.b);mx[p.z]=Math.max(mx[p.z]||1,+r['最大SKU数量']||1);n++}
  if(n<1000)throw new Error('这份库位表里没有找到足够的货架库位，请导出全部库位。');
  const a={};for(const [k,L] of Object.entries(A)){const g={};for(const [l,S] of Object.entries(L)){const m=Math.max(...S),s=Array.from({length:m},(_,i)=>S.has(i+1)?'1':'0').join('');(g[s]??=[]).push(+l)}a[k]=Object.entries(g).map(([s,l])=>[l,s])}
  bins={at:Date.now(),n,a,mx};await save('state/bins',bins);redo();say(`库位表已更新：一共 ${F(n)} 个启用的库位。以后空位按这张表算。`)}
// WMS 的“货品”导出：商品尺寸。可以分几次传，合在一起
async function readDims(J){
  const x=s=>+(parseFloat(String(s).replace(/,/g,''))||0).toFixed(2),o={...dims};let n=0;
  for(const r of J){const k=String(r['货品编码']).trim();if(!k)continue;if(/E\+/i.test(k))throw new Error('货品编码变成了科学计数法，请直接用 WMS 导出的原文件，不要先用 Excel 另存。');
    o[k]=[...[x(r['长']),x(r['宽']),x(r['高'])].sort((a,b)=>b-a),x(r['重量']),r['UNCode']==='UN1266'?1:0,String(r['货主编码']||'').replace(/\*+/g,'')];n++}
  dims=o;await save('state/dims',{d:o,at:Date.now()});redo();say(`商品尺寸已更新：这次 ${F(n)} 种，一共 ${F(Object.keys(o).length)} 种。要分开的有 ${F(M.split.length)} 单，在“移库”里。`)}
async function readFile(f){
  if(WH.role!=='admin')return;
  if(/\.json$/i.test(f.name)){say('正在保存，请不要关闭页面…');try{await WH.importAll(JSON.parse(await f.text()));location.reload()}catch(e){console.error(e);say('这个文件读不出来')}return}
  say('正在读取 '+f.name+' …');
  try{await xlsx();const wb=XLSX.read(await f.arrayBuffer(),{type:'array'}),J=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{raw:false,defval:''});
    if(J.length&&'库位编码'in J[0]&&'库位状态'in J[0]){await readBins(J);return}
    if(J.length&&'货品编码'in J[0]&&'长'in J[0]&&'重量'in J[0]){await readDims(J);return}
    const need=['库位编码','货品编码','货品名称','总库存','占用库存'],miss=need.filter(k=>!J.length||!(k in J[0]));if(miss.length)throw new Error('这份表缺少列：'+miss.join('、')+'。请用 WMS 的库存明细导出。');
    const num=x=>+String(x).replace(/,/g,'')||0,rows=[],names={};
    for(const r of J){const b=String(r['库位编码']).trim();if(!b.startsWith('ATC-')||!parse(b.slice(4)))continue;const s=String(r['货品编码']).trim(),q=num(r['总库存']);if(!s||q<=0)continue;
      if(/E\+/i.test(s))throw new Error('货品编码变成了科学计数法，请直接用 WMS 导出的原文件，不要先用 Excel 另存。');
      names[s]??=[String(r['货品名称']).slice(0,60),String(r['货品条码']||'').split(',').map(x=>x.trim()).filter(x=>x&&x!==s)];
      rows.push([b.slice(4),s,q,num(r['占用库存']),String(r['批次号']||''),String(r['失效日期']||'').slice(0,10),(r['库存类型']??'良品')==='良品'&&(r['库存状态']??'正常')==='正常'?1:0,String(r['生产批次号']||'')])}
    if(!rows.length)throw new Error('没有找到货架库位，请确认是这个仓库的库存明细。');
    const at=Date.now(),d=new Date(at);pending={id:'s'+at,at,label:`${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())} 更新`,rows,names,from:Math.min(f.lastModified||at,at),lost:lostOf(J,num)};
    {const z=R=>R.map(r=>JSON.stringify(r)).sort().join();if(rows.length===snap.rows.length&&z(rows)===z(snap.rows)){const l=pending.lost;pending=null;await saveLost(l);redo();say(`库存和看板现在的一样，只更新了找货清单：${F(l.filter(stuck).length)} 种。`);return}}
    const nb=new Set(rows.map(r=>r[0])).size,ob=new Set(snap.rows.map(r=>r[0])).size;
    say(`${f.name}：${F(nb)} 个库位有货，现在看板是 ${F(ob)} 个。${nb<ob*.8?'少了两成以上，请确认导出的是全部库存。':''}${snap.at&&pending.from<snap.at-6e4?'这份文件比看板现在的库存还旧，请确认没有选错。':''}`,true);
  }catch(e){pending=null;say(e.message||'这个文件读不出来')}
}
async function commit(){
  const p=pending;if(!p)return;pending=null;$('msgGo').hidden=true;const S0=snap,prev=snap.id,prevParts=snap.parts||0,has=new Set(p.rows.map(r=>r[0]+'|'+r[1])),todo=[],upd={};
  const gone=[];for(const [id,m] of Object.entries(moves))if(m.v!=='ok')has.has(m.from+'|'+m.sku)||m.v==='bad'?gone.push(id):upd[id]={...m,v:'ok'};
  const nq=new Map(p.rows.map(r=>[r[1]+'_'+r[0],r[2]])),solved=Object.keys(diffs).filter(k=>!nq.has(k)||nq.get(k)>diffs[k].q||diffs[k].c&&nq.get(k)===diffs[k].n);
  const cDone=cntList().filter(c=>!cOpen(c)&&cWho(c)).map(c=>'cnt_'+c.k); // 账面清掉了，或者又补了货，就不用再盘
  for(const m of detect(snap.rows,p.rows)){const df=diffs[tid(m)];if(df){if(!df.n)continue;m.q=df.n}const id=m.sku+'_'+m.from+'_'+prev;if(!upd[id]&&!(moves[id]?.v==='ok'))upd[id]={...m,name:(p.names[m.sku]?.[0]||snap.names[m.sku]?.[0]||'').slice(0,60),snap:prev,at:p.at,v:'ok'}}
  const at=(R,m)=>R.reduce((n,x)=>n+(x[0]===m.to&&x[1]===m.sku?x[2]:0),0);for(const m of Object.values(upd)){m.b=at(snap.rows,m);m.a=at(p.rows,m)}
  for(const m of Object.values(upd)){const w=ticks[tid(m)]?.w;if(w)m.w=w}
  const rec=tally(Object.entries(ticks).filter(([k,t])=>t.snap===prev&&!(t.at>p.from&&nq.has(k))),Object.values(marks).filter(m=>m.at>(snap.at||0)),new Set(Object.values(upd).map(tid)),qtyOf(),toOf());
  todo.push(...Object.keys(upd));const settle=()=>{moves={...moves,...upd};for(const id of gone)delete moves[id];for(const k of solved)delete diffs[k]};
  if(db){say('正在保存，请不要关闭页面…');
    try{const L=[...p.rows.map(v=>({k:'r',v})),...Object.entries(p.names).map(([s,v])=>({k:'n',v:[s,...v]}))],parts=[];let c=[],n=0;for(const x of L){const s=JSON.stringify(x);c.push(s);n+=s.length;if(n>60000){parts.push(c);c=[];n=0}}if(c.length)parts.push(c);
      if(!base.rows.length){await WH.saveBase(parts);base={rows:p.rows,names:p.names}}
      for(let i=0;i<parts.length;i++)await db.doc(`snaps/${p.id}/parts/p${i}`).set({j:'['+parts[i].join(',')+']'});
      await db.doc('state/current').set({id:p.id,at:p.at,label:p.label,parts:parts.length,prev,prevParts});
      if(rec.length)await db.doc('log/'+p.id).set({at:p.at,r:rec});
      for(const id of todo)await db.doc('moves/'+id).set(upd[id]);
      for(const id of gone)await db.doc('moves/'+id).delete();
      // 导出之后才点的完成，这份库存里还看不到，要留着，不然会重新推给别人
      for(const [id,t] of Object.entries(ticks)){if(t.snap===p.id)continue;await(t.at>p.from&&nq.has(id)?db.doc('ticks/'+id).set({...t,snap:p.id}):db.doc('ticks/'+id).delete())}
      for(const k of solved)await db.doc('diffs/'+k).delete();
      const inB=new Set(p.rows.map(r=>r[0]));for(const [id,m] of Object.entries(marks))if(m.s==='used'&&m.snap!==p.id)await((m.at>p.from||m.t)&&!inB.has(id)?db.doc('marks/'+id).set({...m,snap:p.id}):db.doc('marks/'+id).delete());
      for(let i=0;i<prevParts;i++)await db.doc(`snaps/${prev}/parts/p${i}`).delete();
      p.parts=parts.length;
    }catch(e){say('更新没有保存成功，看板只在本机换成了新库存。你可能只有查看权限，或者网络断了。');snap=p;settle();redo();return}}
  {const now=new Set(p.rows.map(r=>r[1])),z={...past.p},m=new Map,dd=dayOf(S0.at||p.at);for(const r of S0.rows)if(!now.has(r[1]))(m.get(r[1])||m.set(r[1],[]).get(r[1])).push(r);for(const [s,l] of m)z[s]=[(S0.names[s]?.[0]||'').slice(0,60),(S0.names[s]?.[1]||[]).slice(0,3),l.sort((x,y)=>y[2]-x[2]).slice(0,4).map(r=>r[0]),dd];for(const s in z)if(now.has(s))delete z[s];
    past={at:p.at,p:Object.fromEntries(Object.entries(z).sort((x,y)=>y[1][3]<x[1][3]?-1:1).slice(0,3000))};if(m.size)save('state/past',past)}
  settle();snap=p;if(p.lost)await saveLost(p.lost).catch(()=>say('找货清单没有保存成功，请再上传一次。'));redo();
  if(db){const live=new Set(M.jobs.map(j=>'job_'+j.sku+'_'+j.to));for(const k of Object.keys(assign))if(k.startsWith('job_')&&!live.has(k)||cDone.includes(k))setAsg(k,'')}
  say(`已更新。${todo.length?`自动确认移完了 ${todo.length} 个库位。`:''}还有 ${F(M.ready.length)} 单要移，小库位有 ${F(sum(SMALL,'empty'))} 个空位。`);
}
// 前后两份库存对比：小库位清空了，同款同批次的大库位变多了，就算移库完成
function detect(A,B){
  const old=new Map(A.map(r=>[r[0]+'|'+r[1],r[2]])),now=new Set(B.map(r=>r[0]+'|'+r[1])),G={},out=[],z=b=>parse(b)?.z;
  for(const r of A)if(SMALL.includes(z(r[0]))&&!now.has(r[0]+'|'+r[1]))(G[r[1]+'|'+r[4]]??={s:[],t:[]}).s.push(r);
  for(const r of B){const g=G[r[1]+'|'+r[4]],d=r[2]-(old.get(r[0]+'|'+r[1])||0);if(g&&['S','T','U','Z'].includes(z(r[0]))&&d>0)g.t.push([r[0],d])}
  for(const g of Object.values(G)){if(!g.t.length)continue;g.t.sort((a,b)=>b[1]-a[1]);const inc=g.t.reduce((s,t)=>s+t[1],0);let c=0;
    for(const r of g.s.sort((a,b)=>a[2]-b[2])){c+=r[2];if(c>inc*2)break;out.push({sku:r[1],from:r[0],to:g.t[0][0],q:r[2]})}} // 目标库位同一天可能也在出货，所以只要求增加了一半以上
  return out;
}
const unpack=L=>{const rows=[],names={};for(const x of L)x.k==='r'?rows.push(x.v):names[x.v[0]]=[x.v[1],x.v[2]];return{rows,names}};
async function connect(){
  const d=await window.claude?.use?.('db');if(!d)return;db=d;
  const err=()=>{live=false;$('off').hidden=false;render()};
  d.collection('marks').onSnapshot(s=>{marks=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));redo()},err);
  d.collection('ticks').onSnapshot(s=>{ticks=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));redo()},err);
  d.collection('diffs').onSnapshot(s=>{diffs=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));redo()},err);
  d.collection('assign').onSnapshot(s=>{assign=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));redo()},err);
  d.collection('counts').onSnapshot(s=>{counts=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));redo()},err);
  d.collection('aisles').onSnapshot(s=>{aisles=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));aisOK=true;seenMe();redo()},err);
  d.collection('urgent').onSnapshot(s=>{urgent=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));redo()},err);
  d.collection('found').onSnapshot(s=>{found=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));redo()},err);
  d.doc('state/lost').onSnapshot(s=>{if(s.exists){setLost(s.data());redo()}},err);
  d.collection('log').onSnapshot(s=>{logs=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));redo()},err);
  d.collection('moves').onSnapshot(s=>{moves=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));live=true;$('off').hidden=true;redo()},err);
  d.doc('state/past').onSnapshot(s=>{if(s.exists){past=s.data();redo()}},err);
  d.doc('state/flags').onSnapshot(s=>{flags=s.exists?s.data():{};setLost(lostRaw);redo()},()=>{});
  d.doc('state/hist').onSnapshot(s=>{if(s.exists){{const x=s.data();hist={...x,p:{...Object.fromEntries([...got].map(k=>[k,hist.p[k]])),...x.p}}}redo()}},err);
  d.doc('state/pics').onSnapshot(s=>{if(s.exists){pics={...pics,...s.data().p};redo()}},err);
  d.doc('state/dims').onSnapshot(s=>{if(s.exists){dims=s.data().d||{};redo()}},err);
  d.doc('state/bins').onSnapshot(s=>{if(s.exists){bins=s.data();redo()}},err);
  d.doc('state/settings').onSnapshot(s=>{if(s.exists){cfg={...cfg,...s.data()};redo()}},err);
  d.doc('state/current').onSnapshot(async s=>{if(!s.exists){WH.none=1;redo();return}const c=s.data();if(c.id===snap.id)return;
    try{const ps=await Promise.all(Array.from({length:c.parts},(_,i)=>d.doc(`snaps/${c.id}/parts/p${i}`).get()));if(ps.some(x=>!x.exists))throw 0;
      snap={id:c.id,at:c.at,label:c.label,parts:c.parts,...unpack(ps.flatMap(x=>JSON.parse(x.data().j)))};redo()}catch(e){say('最新库存没有读全，现在显示的是旧数据，请刷新页面。')}},err);
}

/* ---------- 操作 ---------- */
$('upBtn').onclick=()=>$('file').click();$('file').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)readFile(f)};
addEventListener('dragover',e=>e.preventDefault());addEventListener('drop',e=>{e.preventDefault();const f=e.dataTransfer?.files?.[0];if(f)readFile(f)});
$('msgX').onclick=()=>{$('msg').hidden=true;pending=null};$('msgGo').onclick=commit;
addEventListener('hashchange',()=>{const f=ui.from,back=f&&HV()===f.h;if(HV()!=='inbound')ui.from=null;render();scrollTo(0,back?f.y:0)});document.querySelector('nav .in').addEventListener('click',()=>{ui.from=null;$('rBk').hidden=true});
$('zone').onchange=e=>{ui.zone=e.target.value;ui.aisle=0;ui.pick='';racks()};$('aisle').onchange=e=>{ui.aisle=+e.target.value;ui.pick='';racks()};
$('who').onchange=e=>{who=e.target.value;try{localStorage.setItem('who',who)}catch(e){}redo();if(who&&!boss())toast('选好了。看板会记下你做完的任务，主管可以看到。')};$('aD').onchange=()=>{$('aDay').value='';assignV()};$('aDay').onchange=()=>assignV();
document.addEventListener('change',e=>{const us=e.target.dataset.uw;if((us||e.target.dataset.fw)&&!boss())return;if(us&&e.target.value){const w=e.target.value;e.target.value='';sendU([allIdx().find(x=>x.s===us)||{s:us}],w);$('lBk').click();return}const fk=e.target.dataset.fw;if(fk){const w=e.target.value,o=assign[fk],up=()=>{ui.lh='';redo()};onDay('',()=>setAsg(fk,w));e.target.blur();up();toast(w?`分给 ${w} 去找了。`:'取消了。',[],()=>{if(o)assign[fk]=o;else delete assign[fk];save('assign/'+fk,o||null);up()});return}if(e.target.dataset.dayin==null)return;const v=e.target.value;if(/^20\d\d-\d\d-\d\d$/.test(v)){ui.day=v>TD()?v:'';ui.la=ui.le='';ui.ck='';for(const b of document.querySelectorAll('.days'))b.dataset.h='';redo()}});$('nextA').onclick=()=>{const o=[...new Set(M.G.filter(g=>g.z===ui.zone&&g.s==='empty').map(g=>g.a))].sort((a,b)=>a-b);if(!o.length)return;ui.aisle=o.find(a=>a>ui.aisle)??o[0];ui.pick='';racks()};
$('copyA').onclick=async()=>{const t=M.G.filter(g=>g.z===ui.zone&&g.a===ui.aisle&&g.s==='empty').map(g=>'ATC-'+g.id);try{await navigator.clipboard.writeText(t.join('\n'));say(`已复制 ${t.length} 个空位`)}catch(e){say('复制不了：'+t.join('、'))}};
let tm;$('pv').onclick=e=>{if(e.target===$('pv')||e.target===$('pvI'))$('pv').close()};$('pv').onclose=()=>$('pvI').removeAttribute('src');$('lq').oninput=()=>{ui.ll=20;lostV()};$('lq').onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();$('lBk').click()}};{let um;$('uI').oninput=()=>{clearTimeout(um);um=setTimeout(uPv,200)};$('uI').onkeydown=$('uQ').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();uPv();$('uW').value?$('uGo').click():$('uW').focus()}}}$('q').oninput=()=>{clearTimeout(tm);tm=setTimeout(find,200)};$('tq').oninput=$('tf').onchange=$('ts').onchange=()=>{ui.limit=20;transfer()};$('more').onclick=()=>{ui.limit+=20;transfer()};
$('asgN').addEventListener('focusin',()=>{ui.trAt=Date.now()});$('asgB').addEventListener('change',e=>{const k=e.target.dataset.pk;if(!k)return;for(const x of k.split(' '))e.target.checked?pk.add(x):pk.delete(x);assignV();document.querySelector(`#asgB [data-pk="${k}"]`)?.focus({preventScroll:true})});$('asgH').addEventListener('change',e=>{ui.aw=e.target.value;assignV()});
$('asgN').addEventListener('change',e=>{const s=e.target,to=s.value;if(!s.dataset.tr||!to)return;s.blur();handOver(...s.dataset.tr.split('|'),to)});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='fixN')document.querySelector('[data-fixok]').click()});
$('useZ').onchange=e=>{if(!canUp()){e.target.checked=!!cfg.z;return}cfg={...cfg,z:e.target.checked};saveCfg();redo()};
const MUT=['op','una1','au','ad','cs','unc','unj','unf','uy','un','ux','fy','fn','fx','una','une','ticks','tick','fix','fix0','fixok','solved','mark'],MID=['giveOne','giveGo','cGo','uGo'];
document.addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;const d=t.dataset;
  if(MUT.some(k=>k in d)||MID.includes(t.id)){const u=t.closest('#mU,#lU,#v-mine')&&can('mine')===2;if(RO()&&!u){toast('你只能看，不能改。');return}}
  if(d.ma){ui[isE(d.ma)?'le':'la']=d.ma;redo()}
  else if(d.tk)document.querySelectorAll('.tk')[+d.tk]?.scrollIntoView({block:'start'})
  else if(d.who){$('who').value=d.who;$('who').onchange({target:$('who')})}
  else if(d.op){const o=cfg;cfg={...cfg,open:{...cfg.open,[d.op]:1}};saveCfg();redo();toast('记下了。',[],()=>{cfg=o;saveCfg();redo()})}
  else if(d.cell){const [w,k]=d.cell.split('|');if(ui.at!==k)pk.clear();ui.aw=w;ui.at=k;assignV();$('asgP1').scrollIntoView({block:'start',behavior:'smooth'})}
  else if(d.aty){if(ui.at!==d.aty)pk.clear();ui.at=d.aty;assignV()}
  else if(d.pk){pk.has(d.pk)?pk.delete(d.pk):pk.add(d.pk);assignV()}
  else if(d.pz){const l=d.pz.split(' '),on=l.every(k=>pk.has(k));for(const k of l)on?pk.delete(k):pk.add(k);assignV()}
  else if(t.id==='pkX'){pk.clear();assignV()}
  else if(t.id==='giveOne'){const w=ui.aw,L=[...pk],V=VD();if(L.length)giveOut(L.map(k=>[k,w]),`${md(V)} 这一天，${L.length} 条巷道的巡查换成 ${w}。`,1)}
  else if(d.day){ui.day=d.day===TD()?'':d.day;ui.la=ui.le='';ui.ck='';redo()}
  else if(t.id==='giveGo'){const w=ui.aw,L=[...pk],V=VD(),dd=V===TD()?'':`，${md(V)} 做`,ai=ui.at==='a'||ui.at==='e',n=ai?L.filter(k=>aRecent(k.slice(6))).length:0;if(L.length)giveOut(L.map(k=>[k,w]),ai?`已把 ${L.length} 条巷道的${ui.at==='e'?'空位核对':'每天巡查'}分给 ${w}${ui.at==='e'?dd:''}。`+(n?(ui.at==='a'?`其中 ${n} 条今天看过了，明天开始。`:`其中 ${n} 条今天看过，会再看一遍。`):''):ui.at==='f'?`已把 ${L.length} 种要找的货分给 ${w}${dd}。`:`已把 ${L.length} 单移库分给 ${w}${dd}。`)}
  else if(d.una1){const k=d.una1,o=assign[k];dropA(k);redo();toast('取消了。',[],()=>{assign[k]=o;save('assign/'+k,o);redo()})}
  else if(d.au){const k=d.au,o=aisles[k],r=o.r.slice(0,-1).filter(x=>isE(k)||dayOf(x.at)!==dayOf(Date.now()));if(r.length)aisles[k]={r};else delete aisles[k];save('aisles/'+k,r.length?aisles[k]:null);ui[isE(k)?'le':'la']=k;redo();toast(`${bare(k)} 可以重新看了。`,[],()=>{aisles[k]=o;save('aisles/'+k,o);redo()})}
  else if(d.ad){const kp=isE(d.ad)?'le':'la',nb=[...document.querySelectorAll(`#ln_${kp} [data-ma]`)].map(e=>e.dataset.ma),nx=nb.includes(d.ad)&&nb[nb.indexOf(d.ad)+1],now=Date.now(),ks=d.ad.split(' '),old=ks.map(k=>[k,aisles[k]]);for(const k of ks){aisles[k]={r:[...(aisles[k]?.r||[]),{w:my(),at:now,n:aisleAll(k).filter(g=>!isE(k)||!M.now.has(g.id)).length}].slice(-40)};save('aisles/'+k,aisles[k])}ui[kp]=nx||'';redo();($('ln_'+kp)||$('ab_'+kp)||$('mineB')).scrollIntoView({block:'start'});
    toast(ks.length>1?`${ks.length} 条巷道看完了。`:`${bare(ks[0])} 看完了。`,[],()=>{for(const [k,o] of old){if(o)aisles[k]=o;else delete aisles[k];save('aisles/'+k,o||null)}ui[kp]=ks[0];redo()})}
  else if(t.id==='cGo'){const x=+$('c1').value,y=+$('c2').value||x,w=$('aW3').value,L=cntList().filter(c=>cOpen(c)&&ui.cn.get(c.k)>=Math.min(x,y)&&ui.cn.get(c.k)<=Math.max(x,y));if(!x||!L.length){toast('没有这几号，请看上面还没分配的编号。');return}
    const no=L.filter(c=>c.by.has(w)||c.r.some(z=>z.w===w)),yes=L.filter(c=>!no.includes(c));for(const c of yes)setAsg('cnt_'+c.k,w);$('c1').value=$('c2').value='';redo();toast(`已把 ${yes.length} 个盘点分给 ${w}${VD()===TD()?'':`，${md(VD())} 做`}。`+(no.length?`另外 ${no.length} 个是他自己移的或数过的，请分给别人。`:''))}
  else if(d.unc){for(const c of cntOf(d.unc))setAsg('cnt_'+c.k,'');redo()}
  else if(d.cs){const k=d.cs,e=document.querySelector(`[data-cq="${k}"]`),v=e.value.trim(),c=cntList().find(x=>x.k===k);if(!/^\d{1,6}$/.test(v)||!c){e.focus();return}
    const old=counts[k],od=diffs[k],r=[...(old?.r||[]),{n:+v,sys:c.sys,w:my(),at:Date.now(),snap:snap.id}].slice(-12);e.value='';counts[k]={sku:c.sku,to:c.to,name:c.name.slice(0,60),r};save('counts/'+k,counts[k]);
    const z=cntList().find(x=>x.k===k);if(z.st==='bad'){diffs[k]={sku:c.sku,from:c.to,to:c.to,name:c.name.slice(0,60),q:c.sys,n:+v,snap:snap.id,at:Date.now(),c:1};save('diffs/'+k,diffs[k])}redo();
    toast('记下了。',[],()=>{if(old){counts[k]=old;save('counts/'+k,old)}else{delete counts[k];save('counts/'+k,null)}if(!od&&diffs[k]?.c){delete diffs[k];save('diffs/'+k,null)}redo()})}
  else if(t.id==='cCopy'){const x=['目标库位\t货品编码\t货品名称\t原有\t移入\t应有\t系统现在\t第一次实盘\t谁盘的\t第二次实盘\t谁盘的',...cntList().map(c=>['ATC-'+c.to,/^\d+$/.test(c.sku)?'="'+c.sku+'"':c.sku,c.name,c.b??'',c.q,c.b==null?'':c.b+c.q,c.sys,c.r[0]?.n??'',c.r[0]?.w??'',c.r[1]?.n??'',c.r[1]?.w??''].join('\t'))].join('\n');navigator.clipboard.writeText(x).then(()=>toast('已复制，可以直接粘贴到 Excel'),()=>toast('浏览器不允许复制，请换个浏览器再试'))}
  else if(d.unj){for(const j of taskOf(d.unj).jobs.filter(j=>!fin(j)))setAsg('job_'+j.sku+'_'+j.to,'');redo()}
  else if(d.unf){for(const x of fTask(d.unf).filter(x=>!fSt(x)))setAsg(fKey(x),'');redo()}
  else if(d.pic){const x=lost.l.find(y=>y.s===d.pic)||allIdx().find(y=>y.s===d.pic),D=$('pv');$('pvI').src=picU(d.pic,1000);$('pvT').textContent=x?x.n+'　'+x.s:d.pic;D.showModal()}
  else if(t.id==='pvX')$('pv').close()
  else if(t.id==='ub'){$('lq').value='';if(HV()==='lost')render();else location.hash='lost';scrollTo(0,0)}
  else if(t.id==='rBk'){location.hash=ui.from?.h||'overview'}
  else if(t.id==='lBk'){$('lq').value='';render();scrollTo(0,0)}
  else if(d.zgo){location.hash='zero';setTimeout(()=>ZERO.open(d.zgo),60)}
  else if(t.id==='uC'){$('uI').value=$('uQ').value='';$('uW').value='';uPv();scrollTo(0,0)}
  else if(d.uv){$('lq').value=d.uv;$('uI').value='';uPv();ui.ll=20;lostV();scrollTo(0,0)}
  else if(d.up){$('uI').value=d.up;uPv();$('uQ').focus()}
  else if(t.id==='uGo'){const v=$('uI').value.trim(),w=$('uW').value;if(!v){$('uI').focus();return}if(!w){$('uW').focus();toast('请选一个人。');return}const L=uM(v);$('uI').value='';const q=$('uQ').value.trim();$('uQ').value='';sendU([...new Map(L.map(x=>[x.s||x.n,x])).values()],w,/^\d{1,5}$/.test(q)?+q:'')}
  else if(d.uy||d.un){const k=d.uy||d.un,o=found['u_'+k];const put=f=>{if(f)found['u_'+k]=f;else delete found['u_'+k];save('found/u_'+k,f||null);redo()};put({w:my(),at:Date.now(),r:d.uy?'y':'n'});toast(d.uy?'记下了：找到了。':'记下了：没找到。',[],()=>put(o))}
  else if(d.ux){const k=d.ux;delete urgent[k];delete found['u_'+k];save('urgent/'+k,null);save('found/u_'+k,null);redo()}
  else if(d.sk){ui.sk=d.sk;lostV()}
  else if(d.lg){ui.lg=d.lg;ui.ll=20;$('lq').value='';lostV()}
  else if(t.id==='lMore'){ui.ll+=20;lostV()}
  else if(d.fy||d.fn||d.fx){const k=d.fy||d.fn||d.fx,o=found[k],put=v=>{if(v)found[k]=v;else delete found[k];save('found/'+k,v||null);redo()};put(d.fx?null:{w:my(),at:Date.now(),r:d.fy?'y':'n',snap:snap.id});toast(d.fx?'撤销了。':d.fy?'记下了：找到了。':'记下了：没找到。',[],()=>put(o))}
  else if(t.id==='lCopy'){const S={y:'找到了',n:'没找到','':''},x=['库位\t货品编码\t条码\t货品名称\t件数\t货主\t类型\t开始记录\t最后所在库位\t哪天转走\t货架上同款库位\t以前放过\t分给\t结果',...lost.l.slice().sort((p,q)=>p.b<q.b?-1:p.b>q.b?1:q.q-p.q).map(y=>[y.b,'="'+y.s+'"',y.c.map(z=>"'"+z).join(' '),y.n,y.q,y.w,y.g?'良品':'残品',y.d,(lastE(y)?.[1]||'').split('+').filter(Boolean).map(binP).join(' '),lastE(y)?.[0]||'',[...(lIdx().get(y.s)||[])].map(p=>'ATC-'+p[0]).join(' '),[...new Set([...(hist.p[y.s]?.b||[]).map(z=>z[0]),...(y.h||[])])].map(z=>'ATC-'+z).join(' '),fWho(y),S[fSt(y)]].join('\t'))].join('\n');navigator.clipboard.writeText(x).then(()=>toast('已复制，可以直接粘贴到 Excel'),()=>toast('浏览器不允许复制，请换个浏览器再试'))}
  else if(d.una||d.une){for(const k of (d.una?taskOf(d.una).ais:taskOf(d.une).es.filter(k=>!aDone(k))))dropA('aisle_'+k);redo()}
  else if(t.id==='aCopy'){const x=['员工\t移库单\t清空库位\t件数\t库存核对过\t巡查库位\t核对空位\t盘点库位\t找到的货',...perf($('aD').value).map(r=>[r.w||'没选名字',r.j,r.n,r.q,r.ok,r.c,r.e,r.p,r.f].join('\t'))].join('\n');navigator.clipboard.writeText(x).then(()=>toast('已复制，可以直接粘贴到 Excel'),()=>toast('浏览器不允许复制，请换个浏览器再试'))}
  else if(d.ticks){const j=M.jobs.find(x=>x.sku+'|'+x.to===d.ticks);if(!j)return;fin(j)?undone(j.left.map(tid)):done(j.left.filter(m=>!ticked(m)).map(m=>({j,m})))}
  else if(d.tick){const x=lineOf(d.tick.replace('|','_'));if(!x)return;ticked(x.m)?undone([tid(x.m)]):done([x])}
  else if(d.fix!=null){ui.edit=d.fix;render();$('fixN')?.focus()}
  else if(d.fix0||d.fixok){const x=lineOf(d.fix0||d.fixok),v=d.fix0?'0':$('fixN').value.trim();if(!x)return;if(!/^\d{1,5}$/.test(v)){$('fixN').focus();return}done([x],+v)}
  else if(d.solved){delete diffs[d.solved];save('diffs/'+d.solved,null);redo()}
  else if(t.id==='toastU'){if(ui.undoF){ui.undoF();$('toast').hidden=true}else undone(ui.undo||[])}
  else if(d.copydiff){const l=Object.values(diffs).sort((a,b)=>a.from<b.from?-1:1),x=['库位\t货品编码\t货品名称\t系统件数\t实际件数\t差异\t日期',...l.map(m=>['ATC-'+m.from,/^\d+$/.test(m.sku)?'="'+m.sku+'"':m.sku,m.name,m.q,m.n,m.n-m.q,dayOf(m.at)].join('\t'))].join('\n');navigator.clipboard.writeText(x).then(()=>toast(`已复制 ${l.length} 条，可以直接粘贴到 Excel`),()=>toast('浏览器不允许复制，请换个浏览器再试'))}
  else if(d.tf){$('tf').value=d.tf;ui.limit=20;if(/^#transfer(&|$)/.test(location.hash))transfer();else location.hash='transfer'}
  else if(d.copy){const l=Object.values(moves).filter(m=>dayOf(m.at)===d.copy).sort((a,b)=>a.at-b.at),x=['日期\t货品编码\t货品名称\t从库位\t到库位\t件数\t目标库位原有\t目标库位移完总数',...l.map(m=>[d.copy,/^\d+$/.test(m.sku)?'="'+m.sku+'"':m.sku,m.name,'ATC-'+m.from,'ATC-'+m.to,m.q,m.b??'',m.a??''].join('\t'))].join('\n');navigator.clipboard.writeText(x).then(()=>say(`已复制 ${l.length} 条，可以直接粘贴到 Excel`),()=>say('浏览器不允许复制，请换个浏览器再试'))}
  else if(d.a){const [z,a]=d.a.split('|');ui.zone=z;ui.aisle=+a;ui.pick='';racks();$('rackSec').scrollIntoView({block:'start'})}
  else if(d.bin&&!RO()&&['empty','used'].includes(M.G.find(x=>x.id===d.bin)?.s)){ui.pick='';const m=marks[d.bin];if(m?.s==='used')mark(d.bin,m.p||'');else{mark(d.bin,'used');if(m?.s==='ok'){marks[d.bin].p='ok';save('marks/'+d.bin,marks[d.bin])}}}
  else if(d.bin){ui.pick=d.bin;for(const x of document.querySelectorAll('.cell.on'))x.classList.remove('on');t.classList.add('on');pick()}
  else if(d.goto)show(d.goto)
  else if(d.see)show(d.see,1);
  else if(d.mark!=null){if(d.mark==='x'){ui.pick='';racks()}else mark(ui.pick,d.mark)}});
const keep=()=>({zone:ui.zone,aisle:ui.aisle,q:$('q').value,tq:$('tq').value,tf:$('tf').value,ts:$('ts').value});
window.claude?.hot?.snapshot?.(keep);
// 从 Lark 退出再打开，回到刚才的页面、搜索和位置（12 小时内）
const posK='wh_pos',putPos=()=>{if(!M)return;try{const v=VIEWS.find(k=>!$('v-'+k).hidden);if(v)localStorage.setItem(posK,JSON.stringify({v,y:Math.round(scrollY),lq:$('lq').value,zq:$('z-q')?.value||'',z:ui.zone,a:ui.aisle,la:ui.la||'',le:ui.le||'',at:Date.now()}))}catch(e){}};
let pos=null;try{pos=JSON.parse(localStorage.getItem(posK))}catch(e){}if(!pos||Date.now()-pos.at>432e5||VIEWS.includes(HV()))pos=null;
if(pos&&VIEWS.includes(pos.v)){location.hash=pos.v;$('lq').value=pos.lq||'';if($('z-q'))$('z-q').value=pos.zq||'';if(pos.z){ui.zone=pos.z;ui.aisle=pos.a}ui.la=pos.la;ui.le=pos.le}
{let n=0;const back=setInterval(()=>{if(!pos||++n>40){clearInterval(back);pos=null;return}if(M&&live&&document.documentElement.scrollHeight>=pos.y+innerHeight*.6){scrollTo(0,pos.y);clearInterval(back);pos=null}},250);for(const e of['touchstart','wheel','keydown'])addEventListener(e,()=>{pos=null},{once:true,passive:true})}
addEventListener('visibilitychange',()=>{if(document.hidden)putPos()});addEventListener('pagehide',putPos);setInterval(()=>{if(!document.hidden&&!pos)putPos()},5000);
const start=async h=>{if(h?.zone){ui.zone=h.zone;ui.aisle=h.aisle;$('q').value=h.q||'';$('tq').value=h.tq||'';$('tf').value=h.tf||'ready';$('ts').value=h.ts||'few'}
  route();try{base=unpack(await WH.base());snap={...snap,...base};redo();if($('q').value)find()}catch(e){$('asof').textContent='库存没有读出来，请刷新页面';console.error(e);return}
  setTimeout(()=>{if(!live)$('off').hidden=false},12000);connect().catch(console.error)};
window.claude?.hot?.ready?window.claude.hot.ready(start):start(window.claude?.hot?.data??{});
}
