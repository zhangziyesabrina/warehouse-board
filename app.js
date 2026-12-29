{
const $=i=>document.getElementById(i), esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'), F=n=>Number(n).toLocaleString('en-US');
const SMALL=['WA','WB'], ZONES=['S','T','U','Z','P','WA','WB'], NAMES={S:'S 区',T:'T 区',U:'U 区',Z:'Z 区',P:'P 区',WA:'WA 区',WB:'WB 区'};
const parse=b=>{const m=/^([A-Z]+)(\d+)-(\d+)-(\d+)$/.exec(b);return m&&ZONES.includes(m[1])?{z:m[1],a:+m[2],b:+m[3],l:+m[4]}:null}, p2=n=>String(n).padStart(2,'0'), code=(z,a,b,l)=>z+p2(a)+'-'+p2(b)+'-'+p2(l);
// rows: [库位, 货品编码, 总库存, 占用, 批次, 失效日期, 良品1/0]; names: 编码 -> [名称, 其他条码]
let base=null, snap={id:'base',label:'—',at:null,rows:[],names:{}}, db=null, live=false, marks={}, moves={}, ticks={}, diffs={}, cfg={z:false}, M=null, pending=null;
const ui={open:new Map,first:'',zone:'WA',aisle:0,pick:'',limit:20};

// ticks：谁点了“完成”，大家实时看到，换新库存后清掉；n 是实际件数，和系统一样时不写
// diffs：实际和系统对不上的库位，盘点调整好之前不再推送。两者都不改库存、空位和已完成数量
const tid=m=>m.sku+'_'+m.from, ticked=m=>ticks[tid(m)]?.snap===snap.id, real=m=>ticked(m)?ticks[tid(m)].n??m.q:m.q;
const fin=j=>j.left.length>0&&j.left.every(ticked), held=r=>{const d=diffs[r[1]+'_'+r[0]];return d&&d.snap!==snap.id};
let mine=[];try{mine=JSON.parse(localStorage.getItem('mine'))||[]}catch(e){}
const isMine=m=>mine.includes(tid(m)+'@'+ticks[tid(m)]?.at), me=(()=>{let v=null;try{v=localStorage.getItem('dev')||Math.random().toString(36).slice(2,10);localStorage.setItem('dev',v)}catch(e){v='x'+Math.random()}return v})();
// 领取：点“我来做”后一小时内，别人看到这单有人在做
const jk=j=>j.sku+'|'+j.to, ck=j=>'job_'+j.sku+'_'+j.to, claim=j=>{const c=marks[ck(j)];return c?.s==='claim'&&Date.now()-c.at<36e5?c:null};
const part=j=>j.left.some(ticked)&&!fin(j), own=j=>claim(j)?.who===me||part(j)&&j.left.some(m=>ticked(m)&&isMine(m)), busy=j=>!fin(j)&&!own(j)&&(part(j)||!!claim(j));

/* ---------- 计算 ---------- */
function grid(){ // 库位骨架：初始导出和当前导出里出现过的库位合并推算
  const A={};
  for(const r of [...base.rows,...snap.rows]){const p=parse(r[0]);if(!p)continue;const k=p.z+'|'+p.a,o=A[k]??={z:p.z,a:p.a,s:new Set};o.s.add(p.b*100+p.l)}
  const lv={};for(const o of Object.values(A))for(const c of o.s)(lv[o.z]??=new Set).add(c%100);
  const G=[];
  for(const o of Object.values(A)){
    if(o.s.size<8)continue; // 零星几个库位的巷道，看不出规律，不推算
    const bays=[...new Set([...o.s].map(c=>Math.floor(c/100)))],mx=Math.max(...bays),odd=bays.some(b=>b%2),even=bays.some(b=>b%2===0);
    const L=[...new Set([...o.s].map(c=>c%100))].sort((x,y)=>x-y);
    for(let b=1;b<=mx;b++){if(b%2?!odd:!even)continue;const none=SMALL.includes(o.z)&&!bays.includes(b);for(const l of L)G.push({id:code(o.z,o.a,b,l),z:o.z,a:o.a,b,l,none})}
  }
  return G;
}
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
    g.s=now.has(g.id)?'occ':k?.s==='bad'?'bad':k?.s==='used'&&k.snap===snap.id?'used':k?.s!=='ok'&&(g.none||lvl[g.z+g.l][0]/lvl[g.z+g.l][1]<.6)?'check':'empty';
    const o=stat[g.z]??={n:0,occ:0,empty:0,check:0,bad:0};o.n++;o[g.s==='used'?'occ':g.s]++}
  const big=['S','T','U',...(cfg.z?['Z']:[])],jobs=[],zoneOf=b=>parse(b)?.z;
  // 同款在一个小库位里放过的最多件数：小库位互相合并时，只合到这个数以内，保证放得下
  const cap=new Map;for(const r of [...base.rows,...snap.rows])if(SMALL.includes(zoneOf(r[0])))cap.set(r[1],Math.max(cap.get(r[1])||0,r[2]));
  for(const [k,rs] of sku){
    const sm=rs.filter(r=>SMALL.includes(zoneOf(r[0]))),bg=rs.filter(r=>big.includes(zoneOf(r[0])));
    const mine=cur.filter(m=>m.sku===k), had=Object.values(moves).some(m=>m.sku===k);
    if(!sm.length)continue;
    if(!bg.length){const lots={};for(const r of sm)if(!held(r)&&!r[3]&&r[6])(lots[r[4]+'|'+r[5]]??=[]).push(r);
      for(const ls of Object.values(lots)){if(ls.length<2)continue;ls.sort((a,b)=>b[2]-a[2]||(a[0]<b[0]?-1:1));const c=cap.get(k);let bestT=null,bestM=[];
        for(const t of ls){let q=t[2];const m=[];for(let i=ls.length-1;i>=0;i--){const r=ls[i];if(r!==t&&q+r[2]<=c){q+=r[2];m.push(r)}}if(m.length>bestM.length){bestT=t;bestM=m}}
        if(!bestM.length)continue;const mv=bestM.map(r=>({sku:k,from:r[0],to:bestT[0],q:r[2],occ:0,done:false})).sort((a,b)=>a.from<b.from?-1:1);
        jobs.push({sku:k,name:snap.names[k]?.[0]||'',mv,left:mv,q:mv.reduce((s,m)=>s+m.q,0),to:bestT[0],tq:bestT[2],others:new Set(raw.get(bestT[0]).map(r=>r[1])).size-1,why:[],lot:bestT[4],exp:bestT[5],pl:bestT[7]||'',nl:Object.keys(lots).length,small:1})}
      continue}
    if(new Set(sm.map(r=>r[0])).size<2&&!had&&sm.reduce((s,r)=>s+r[2],0)>20)continue; // 只剩一个小库位的，20 件以内才顺手并掉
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
  // 费力程度 = 搬的件数 + 每跑一条巷道算 15 件，再除以能空出的库位；按整单算，点了一条也不会换位置。小库位互相合并的排在后面，因为小库位不缺
  for(const j of jobs){j.all=j.mv.reduce((s,m)=>s+m.q,0);j.eff=(j.all+15*new Set([...j.mv.map(m=>m.from),j.to].map(b=>b.split('-')[0])).size)/j.mv.length}
  jobs.sort((a,b)=>(a.small||0)-(b.small||0)||a.eff-b.eff||b.mv.length-a.mv.length);
  const open=new Set(jobs.filter(j=>j.left.length).map(j=>j.sku+'|'+j.to)),go=new Map;
  for(const j of jobs)if(!j.why.length)for(const m of j.left)if(!ticked(m))go.set(m.from,m);
  M={open,go,part:jobs.filter(j=>j.to&&j.left.length&&j.left.length<j.mv.length),G,stat,now,sku,jobs,wait:jobs.filter(fin),ready:jobs.filter(j=>j.left.length&&!j.why.length&&!fin(j)),check:jobs.filter(j=>j.left.length&&j.why.length&&j.left.length===j.mv.length&&!fin(j))};
  M.big=bigJobs(raw,sku,big,new Set(jobs.map(j=>j.to)),cap,G);
  M.top=new Set(M.ready.filter(j=>!busy(j)).slice(0,10));M.first=new Set([...M.top].flatMap(x=>x.left.map(m=>m.from)));
}
// 腾大库位：大库位里总共没几件货的，并到别的同款大库位，或者搬到空的小库位
function bigJobs(raw,sku,big,used,cap,G){
  // 推荐的空位按库存固定分好，别人点了什么都不会变，两个人不会拿到同一个
  const E=G.filter(g=>SMALL.includes(g.z)&&(g.s==='empty'||g.s==='used'||g.s==='bad'&&!raw.has(g.id))).sort((a,b)=>a.l-b.l||a.a-b.a||a.b-b.b),out=[],gone=new Set,zoneOf=b=>parse(b)?.z;
  const C=[...raw].filter(([b,R])=>big.includes(zoneOf(b))&&!used.has(b)&&R.every(r=>!r[3]&&r[6]&&!held(r))).map(([b,R])=>({b,R,q:R.reduce((s,r)=>s+r[2],0)})).filter(x=>x.q<=50).sort((a,b)=>a.q-b.q||(a.b<b.b?-1:1));
  for(const {b,R,q} of C){const sis=R.map(r=>(sku.get(r[1])||[]).find(x=>x[0]!==b&&!gone.has(x[0])&&big.includes(zoneOf(x[0]))&&x[4]===r[4]&&x[5]===r[5]&&x[6]));
    if(q>20&&!sis.every(Boolean))continue;if(sis.filter(x=>!x).length>E.length)break;
    gone.add(b);for(const x of sis)if(x)gone.add(x[0]); // 当了目标的，就不再要求清空
    const give=()=>{let g=E.shift();const k=marks[g.id];while(E.length&&(g.s==='bad'||g.s==='used'&&k?.for!==b)&&marks[g.id]?.for!==b)g=E.pop();return g.id};
    const mv=R.map((r,i)=>({sku:r[1],from:b,to:sis[i]?sis[i][0]:give(),q:r[2],same:!!sis[i],name:snap.names[r[1]]?.[0]||r[1]}));if(marks[b]?.s!=='keep')out.push({b,q,mv})}
  return out;
}
const bigFin=x=>x.mv.every(ticked);
// 先移：平均每清空一个小库位，最不费力的 10 单
const isTop=j=>M.top.has(j);
const sum=(zs,k)=>zs.reduce((s,z)=>s+(M.stat[z]?.[k]||0),0);

/* ---------- 画面 ---------- */
function jobHTML(j){return jobH(j).replace(/<!--[\s\S]*$/,'</article>')}
function jobH(j){
  const lot=j.lot==='1'&&!j.pl?'没有分批次':`批次 ${esc(j.pl||j.lot)}`,ex=j.exp&&j.exp!=='-'?`，失效日期 ${esc(j.exp)}`:'';
  const op=ui.open.get(jk(j))??(own(j)||jk(j)===ui.first),n=j.left.length,c=claim(j);
  return `<article class="job${isTop(j)?' top':''}${op?' op':''}"><button class="sum1" data-open="${esc(jk(j))}" aria-expanded="${op}"><span class="s1"><strong data-no>${esc(j.name)||esc(j.sku)}</strong>${isTop(j)?'<em class="tag">先移</em>':''}${busy(j)?'<em class="prog">有人在做</em>':own(j)&&!fin(j)?'<em class="mineT">我在做</em>':''}</span><span class="s2"><span>搬 ${F(j.all)} 件</span><span>空出 ${F(j.mv.length)} 个库位</span></span><i class="chev"></i></button>
  ${op?'':'<!--'}<div class="jh"><div>${busy(j)?'<p class="prog">有人正在移这一单，请先做别的</p>':part(j)?`<p class="prog">还没做完：完成 ${j.left.filter(ticked).length} 个，还剩 ${j.left.filter(m=>!ticked(m)).length} 个</p>`:''}<p class="mute">${esc(j.sku)}，${lot}${ex}${j.nl>1?'（这个商品有多个批次，分开移）':''}</p><p class="mute">这批货占用的库位：${F(j.mv.length+1)} 个变 1 个</p></div>${n&&!fin(j)&&!j.why.length&&!busy(j)?c?`<button data-unclaim="${esc(jk(j))}">不做了</button>`:part(j)?'':`<button data-claim="${esc(jk(j))}">我来做</button>`:''}</div>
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
function overview(){
  const be=sum(['S','T','U'],'empty'),bn=sum(['S','T','U'],'n'),se=sum(SMALL,'empty'),tk=Object.values(ticks).filter(t=>t.snap===snap.id&&dayOf(t.at)===dayOf(Date.now())),qOf=new Map(snap.rows.map(r=>[r[1]+'_'+r[0],r[2]])),wq=tk.reduce((s,t)=>s+(t.n??qOf.get(t.sku+'_'+t.from)??0),0),t0=total(Object.values(moves).filter(m=>dayOf(m.at)===dayOf(Date.now()))),ex=Object.keys(diffs).length+M.check.length;
  $('head').textContent=`小库位有 ${F(se)} 个空位可放货，S、T、U 全空的大库位只剩 ${F(be)} 个`;
  $('kp').innerHTML=[[F(se),'WA、WB 空位'],[F(be),`S、T、U 空位，共 ${F(bn)} 个`],[F(M.ready.length),'可以整合的移库单'],[F(t0.q+wq),wq?`今天移的件数，其中 ${F(wq)} 件等库存核对`:'今天移的件数'],[F(t0.n+tk.length),tk.length?`今天空出的库位，其中 ${F(tk.length)} 个等库存核对`:'今天空出的库位'],[F(ex),'待处理：数量不对和先核对']].map(x=>`<div><b>${x[0]}</b><span>${x[1]}</span></div>`).join('');
  const by={};for(const g of M.G){const o=by[g.z+'|'+g.a]??=[0,0];o[1]++;if(g.s==='empty')o[0]++}
  $('heat').innerHTML=ZONES.map(z=>{const as=[...new Set(M.G.filter(g=>g.z===z).map(g=>g.a))].sort((a,b)=>a-b);
    let h='';for(let i=0;i<as.length;i+=16){h+=`<b>${i?'':z}</b>`;for(let j=i;j<i+16;j++){const a=as[j];if(a==null){h+='<span></span>';continue}const [e,n]=by[z+'|'+a],r=Math.min(1,e/n*2.6);h+=`<button data-a="${z}|${a}" aria-label="${z}${p2(a)} 巷道，${e} 个空位" style="background:color-mix(in srgb,var(--blue) ${e?Math.round(16+r*84):0}%,var(--bg));color:${r>.5?'var(--on)':'var(--ink)'}">${e}<small>${p2(a)}</small></button>`}}return h}).join('');
  const ck=sum(ZONES,'check');$('checkNote').textContent=ck?`另有 ${F(ck)} 个库位没有算进来，主要在 WB 第 1 层：那一层约一半都没有库存记录，可能是真空着，也可能根本不能放货，要先到现场核实。`:'';
  $('bars').innerHTML=ZONES.filter(z=>M.stat[z]).map(z=>{const s=M.stat[z],n=s.occ+s.empty;return `<div class="bar"><b>${NAMES[z]}</b><i><i style="width:${s.empty/n*100}%"></i></i><span>${F(s.empty)} 空，有货 ${s.empty?Math.min(99.9,s.occ/n*100).toFixed(1):100}%</span></div>`}).join('');
  const all=Object.values(moves),td=total(all.filter(m=>dayOf(m.at)===dayOf(Date.now()))),ta=total(all);
  $('doneK').innerHTML=[['今天',td],['累计',ta]].map(([n,t])=>`<p><b>${n}</b>　${F(t.g)} 单，${F(t.q)} 件，清空 ${F(t.n)} 个小库位</p>`).join('')+(M.wait.length?`<p>另有 ${F(M.wait.length)} 单刚做完，等下次更新库存核对</p>`:'');
  const bl=M.big.filter(x=>!bigFin(x)).length;$('goT').textContent=`${F(M.ready.length)} 单可以移`;$('goB').textContent=`${F(bl)} 个大库位可以腾出来`;$('goF').textContent=`${F(se)} 个小空位，${F(be)} 个大空位`;
  $('topT').innerHTML=M.ready.slice(0,3).map(jobHTML).join('')||'<p>目前没有可以直接移的商品。</p>';
  racks();
}
const qty=id=>(M.now.get(id)||[]).reduce((n,r)=>n+r[2],0), sideOf=b=>b%2?'右手边':'左手边';
// 照片确认过 WA02：每组 2 个编号；4 层的巷道照此处理，5 层的按每组 3 个画，等现场确认
function where(id){const p=parse(id);if(!p)return'';const four=p.z==='WA'&&p.a<=7;return SMALL.includes(p.z)?`${p.z}${p2(p.a)} 巷道，${sideOf(p.b)}，${four?`从巷道牌数第 ${Math.ceil(Math.ceil(p.b/2)/2)} 组，`:''}第 ${p.l} 层`:`${p.z}${p2(p.a)} 巷道，${sideOf(p.b)}第 ${Math.ceil(p.b/2)} 个托盘`}
function racks(){
  const as=[...new Set(M.G.filter(g=>g.z===ui.zone).map(g=>g.a))].sort((a,b)=>a-b),cnt=a=>M.G.filter(g=>g.z===ui.zone&&g.a===a&&g.s==='empty').length;
  if(!as.includes(ui.aisle))ui.aisle=as.find(cnt)??as[0];
  $('zone').innerHTML=ZONES.filter(z=>M.stat[z]).map(z=>`<option value="${z}"${z===ui.zone?' selected':''}>${z}（${M.stat[z].empty}）</option>`).join('');
  $('aisle').innerHTML=as.map(a=>`<option value="${a}"${a===ui.aisle?' selected':''}>${p2(a)}（${cnt(a)}）</option>`).join('');
  const g=M.G.filter(x=>x.z===ui.zone&&x.a===ui.aisle),L=[...new Set(g.map(x=>x.l))].sort((a,b)=>b-a),mx=Math.max(...g.map(x=>x.b)),sm=SMALL.includes(ui.zone),name=ui.zone+p2(ui.aisle),mvN=g.filter(x=>M.go.has(x.id)).length,ftN=g.filter(x=>M.go.has(x.id)&&M.first.has(x.id)).length;
  $('rackH').textContent=`${name}：${cnt(ui.aisle)} 个空位${mvN?`，${mvN} 个可以移${ftN?`，其中 ${ftN} 个先移`:''}`:''}`;
  $('rackN').textContent=`站在巷道口往里走：左手边是双号，右手边是单号，都从小到大往里数。${sm?`最上面是第 ${L[0]} 层，最下面是第 1 层。`:'这个区是地面托盘，只有一层，标签贴在黄线边上。'}`;
  const T={occ:'有货',used:'刚被占用',move:'先移走',may:'可以移',empty:'空位',check:'待核实',bad:'不能用'},per=!sm?99:L.length>4?3:2,old=[...document.querySelectorAll('.shelfw')].map(e=>e.scrollLeft),same=ui.drawn===name;
  const by=[0,1].map(o=>[...new Set(g.filter(x=>x.b%2===o).map(x=>x.b))].sort((a,b)=>a-b)),len=Math.max(by[0].length,by[1].length),m=new Map(g.map(x=>[x.b*100+x.l,x]));
  const side=o=>{const B=by[o],S=[];if(!B.length)return'';for(let i=0;i<len;i+=per)S.push(Array.from({length:Math.min(per,len-i)},(_,k)=>B[i+k]));
    const head=`<h3 class="hd">${sideOf(o||2)}（${o?'单号':'双号'}）<span class="mute" style="font-weight:400">　${g.filter(x=>x.b%2===o&&x.s==='empty').length} 个空位</span></h3>`;
    return (o?'':head)+`<div class="shelf${sm?'':o?' floor odd':' floor'}">${S.map(c=>`<div class="bay" style="grid-template-columns:repeat(${c.length},minmax(52px,1fr));flex-grow:${c.length}">${L.map(l=>c.map(b=>{const x=m.get(b*100+l);if(!x)return'<i></i>';const k=M.go.has(x.id)&&x.s==='occ'?M.first.has(x.id)?'move':'may':x.s;
      return `<button data-bin="${x.id}" class="cell ${k}${ui.pick===x.id?' on':''}" aria-label="${x.id} ${T[k]}"><span>${k==='empty'?'空':k==='check'?'？':k==='bad'?'×':k==='used'?'占用':F(qty(x.id))}</span><small>${p2(b)}-${p2(l)}</small></button>`}).join('')).join('')}</div>`).join('')}</div>`+(o?head:'')};
  // 俯视：人从左往右走进巷道，上面是左手边，下面是右手边
  $('racks').innerHTML=`<div class="shelfw"><div class="lane">${side(0)}<div class="walk"><span><b>${name}</b> 巷道口，往里走</span><i></i></div>${side(1)}</div></div>`;
  document.querySelector('.shelfw').scrollLeft=same?old[0]||0:0;
  ui.drawn=name;pick();
}
function show(id,jump){const p=parse(id);if(!p)return;ui.zone=p.z;ui.aisle=p.a;ui.pick=id;if(jump&&!/^#inbound(&|$)/.test(location.hash)){ui.see=1;location.hash='inbound';return}racks();see()}
function see(){const c=document.querySelector('.cell.on');if(!c)return;const w=c.closest('.shelfw');w.scrollLeft+=c.getBoundingClientRect().left-w.getBoundingClientRect().left-w.clientWidth/2;c.scrollIntoView({block:'center',inline:'nearest'})}
function inbound(){racks();multi();if(ui.see){ui.see=0;requestAnimationFrame(see)}}
function pick(){
  const g=M.G.find(x=>x.id===ui.pick);$('pick').hidden=!g;if(!g)return;
  const inb=M.now.get(g.id);let t=`<b>ATC-${g.id}</b>（${where(g.id)}）<br>`,B=[];
  const go=M.go.get(g.id);
  if(go)t+=`${M.first.has(g.id)?'先移走':'可以移'}：${esc((snap.names[go.sku]?.[0]||go.sku).slice(0,34))}，${F(go.q)} 件，放到 <b>ATC-${esc(go.to)}</b>`;
  else if(inb)t+=inb.slice(0,3).map(r=>`${esc((snap.names[r[1]]?.[0]||r[1]).slice(0,34))}，${F(r[2])} 件`).join('；')+(inb.length>3?`；还有 ${inb.length-3} 条`:'');
  else if(g.s==='used'){t+='刚被占用，别人不要再放。下次更新库存后以库存为准';B=[['','撤销']]}
  else if(g.s==='bad'){t+='已标记为不能用';B=[['','恢复']]}
  else if(g.s==='check'){t+='没有库存记录，请到现场确认';B=[['ok','能放货'],['bad','不能用']]}
  else{t+='空位';B=[['used','已占用'],['bad','不能用']]}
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
function bigHTML(q){
  const l=M.big.filter(x=>!q||(x.b+x.mv.map(m=>m.sku+m.name+m.to).join()).toLowerCase().includes(q)),A=l.filter(x=>!bigFin(x)),D=l.filter(bigFin);
  const one=x=>`<article class="job"><div class="jh"><div><p class="bl"><button class="loc" data-see="${esc(x.b)}">ATC-${esc(x.b)}</button>　<span>里面只有 ${F(x.q)} 件</span></p><p class="mute">${where(x.b)}</p></div>${bigFin(x)?'':`<button data-keep="${esc(x.b)}">放不下，不移</button>`}</div>${x.mv.map(m=>`<div class="bm${ticked(m)?' d':''}"><div><strong data-no>${esc(m.name)}</strong><p>${F(m.q)} 件，放到 <b>ATC-${esc(m.to)}</b></p><p class="mute">${m.same?'那里已有同款同批次':'空的小库位，先看放不放得下'}</p></div><button data-btick="${esc(m.sku+'|'+m.from)}"${ticked(m)?'':' class="go"'}>${ticked(m)?'撤销':'完成'}</button></div>`).join('')}</article>`;
  return `<div class="first"><h3>大库位只剩 ${F(sum(['S','T','U'],'empty'))} 个空的，先腾这些</h3><p>把下面 ${F(A.length)} 个大库位里的零货搬走，每搬空一个，就多一个能放整托货的位置。</p></div>`+(A.slice(0,ui.limit).map(one).join('')||'<p>没有符合的库位。</p>')+(A.length>ui.limit?`<p class="mute">还有 ${F(A.length-ui.limit)} 个，做完上面的会自动补上。</p>`:'')+(D.length?`<h3 class="rest">刚搬空的 ${F(D.length)} 个</h3>`+D.map(one).join(''):'');
}
// 一次找多个空位：优先同一条巷道、挨得最近；不够再加旁边的巷道
function multi(){
  const n=Math.min(60,Math.max(0,parseInt($('mN').value)||0)),zs=$('mT').value==='big'?['S','T','U']:SMALL;if(!n){$('mR').innerHTML='';ui.multi=[];return}
  const by={};for(const g of M.G)if(g.s==='empty'&&zs.includes(g.z))(by[g.z+'|'+g.a]??=[]).push(g);const all=Object.values(by).flat();let best=null;
  for(const L of Object.values(by)){L.sort((a,b)=>a.b-b.b||a.l-b.l);for(let i=0;i+n<=L.length;i++){const w=L[i+n-1].b-L[i].b;if(!best||w<best.w)best={w,L:L.slice(i,i+n)}}}
  if(!best&&all.length>=n){for(const z of zs){const as=Object.keys(by).filter(k=>k.startsWith(z+'|')).map(k=>+k.split('|')[1]).sort((a,b)=>a-b);
    for(let i=0;i<as.length;i++){let L=[],j=i;for(;j<as.length&&L.length<n;j++)L.push(...by[z+'|'+as[j]]);if(L.length>=n){const w=as[j-1]-as[i];if(!best||w<best.w)best={w,L:L.slice(0,n)}}}}
    best??={L:all.sort((a,b)=>zs.indexOf(a.z)-zs.indexOf(b.z)||a.a-b.a||a.b-b.b).slice(0,n)}}
  const L=best?best.L:all;ui.multi=L.map(g=>g.id);const ps=new Set(L.map(g=>g.z+p2(g.a)));
  $('mR').innerHTML=!L.length?'<p>没有空的库位。</p>':`<p>${best?ps.size===1?'这几个空位在同一条巷道：':`一条巷道不够，用了 ${ps.size} 条巷道：`:`只有 ${F(all.length)} 个空位，不够 ${F(n)} 个：`}</p><div class="row" style="margin-top:8px">${L.map(g=>`<button data-goto="${g.id}">ATC-${g.id}</button>`).join('')}</div><button class="go" id="mUse" style="margin-top:12px">这些我要用，别人不要放</button>`;
}
function transfer(){
  const box=$('fixN'),keepN=box?.value,foc=box&&document.activeElement===box;
  list();const b=$('fixN');if(b&&box){b.value=keepN;if(foc)b.focus()}
}
function list(){
  const f=$('tf').value==='wait'?'done':$('tf').value||'ready',q=$('tq').value.trim().toLowerCase().replace(/^atc-/,'');
  $('tH').textContent=`${F(M.ready.length)} 单可以直接移，另有 ${F(M.check.length)} 单要先核对`;$('useZ').checked=!!cfg.z;
  const dn=Object.values(moves);for(const [k,t] of [['ready',`要移的 ${F(M.ready.length)}`],['check',`先核对 ${F(M.check.length)}`],['big',`腾大库位 ${F(M.big.filter(x=>!bigFin(x)).length)}`],['diff',`数量不对 ${F(Object.keys(diffs).length)}`],['done',`已完成 ${F(total(dn).g+M.wait.length)}`]]){const b=$('b-'+k);b.textContent=t;b.setAttribute('aria-pressed',k===f)}
  $('ts').hidden=$('zl').hidden=f==='done'||f==='diff'||f==='big';ui.first='';
  if(f==='big'){$('more').hidden=true;$('jobs').innerHTML=bigHTML(q);return}
  if(f==='diff'){$('more').hidden=true;$('jobs').innerHTML=diffHTML(q);return}
  if(f==='done'){$('more').hidden=true;
    const W=M.wait.filter(j=>!q||(j.sku+j.name+j.to+j.mv.map(m=>m.from).join()).toLowerCase().includes(q)).sort((a,b)=>Math.max(...b.left.map(m=>ticks[tid(m)].at))-Math.max(...a.left.map(m=>ticks[tid(m)].at)));
    $('jobs').innerHTML=(W.length?`<div class="day"><h3>刚做完 ${F(W.length)} 单</h3><p>已经不会再推给别人。更新库存后，WMS 里没移的会回到“要移的”。</p></div>`+W.map(jobHTML).join(''):'')+doneHTML(dn.filter(m=>m.v!=='bad'&&!half(m)).filter(m=>!q||(m.sku+m.name+m.from+m.to).toLowerCase().includes(q)))||(W.length?'':'<p>还没有整单做完的移库。</p>');return}
  const cmp={few:0,walk:(a,b)=>a.mv[0].from<b.mv[0].from?-1:1,most:(a,b)=>b.mv.length-a.mv.length||a.all-b.all}[$('ts').value];
  let l=M[f].filter(j=>!q||(j.sku+j.name+j.to+j.mv.map(m=>m.from).join()).toLowerCase().includes(q));
  if(cmp)l=l.slice().sort(cmp);
  const A=f==='ready'?l.filter(j=>isTop(j)||own(j)).sort((a,b)=>own(b)-own(a)||(cmp?0:a.mv[0].from<b.mv[0].from?-1:1)):[],B=l.filter(j=>!A.includes(j)),open=A.flatMap(j=>j.left.filter(m=>!ticked(m))),nb=open.length,nq=open.reduce((s,m)=>s+m.q,0);ui.first=A[0]?jk(A[0]):'';
  $('jobs').innerHTML=(A.length?`<div class="first"><h3>先移这 ${A.length} 单</h3><p>只要搬 <b>${F(nq)}</b> 件，就能空出 <b>${F(nb)}</b> 个小库位，已经按巷道顺序排好</p></div>`+A.map(jobHTML).join('')+(B.length?`<h3 class="rest">其他可以移的 ${F(B.length)} 单</h3>`:''):'')+B.slice(0,ui.limit).map(jobHTML).join('')||'<p>没有符合的商品。</p>';$('more').hidden=B.length<=ui.limit;
}
function outbound(){let q=0,b=0;const s=new Set;for(const r of snap.rows)if(r[3]>0){q+=r[3];b++;s.add(r[1])}$('outK').innerHTML=[[F(q),'货架上被占用的件数'],[F(s.size),'涉及的商品']].map(x=>`<div><b>${x[0]}</b><span>${x[1]}</span></div>`).join('')}
function notes(){
  const g=M.G.filter(x=>x.z==='WA'&&x.a===1),c=k=>g.filter(x=>k.includes(x.s)).length,b=new Set(g.map(x=>x.b)).size,l=new Set(g.map(x=>x.l)).size,oth=c(['check','bad']);
  $('nEx').textContent=`例如 WA01 巷道：有 ${b} 个编号，每个 ${l} 层，应该有 ${b} × ${l} = ${g.length} 个库位。有货 ${c(['occ','used'])} 个${oth?`，待核实或不能用 ${oth} 个`:''}，所以空位是 ${c(['empty'])} 个。`;
  const K=['n','occ','check','bad','empty'];
  $('nt').innerHTML='<thead><tr><th>区</th><th>应该有</th><th>有货</th><th>待核实</th><th>不能用</th><th>空位</th></tr></thead><tbody>'+[...ZONES.filter(z=>M.stat[z]).map(z=>[NAMES[z],[z]]),['合计',ZONES]].map(([n,zs])=>`<tr><td>${n}</td>${K.map(k=>`<td>${F(sum(zs,k))}</td>`).join('')}</tr>`).join('')+'</tbody>';
  const B=['S','T','U'];$('nBig').textContent=`S、T、U 应该有 ${F(sum(B,'n'))} 个库位，${F(sum(B,'occ'))} 个有货，全空的有 ${F(sum(B,'empty'))} 个。有货的库位里可能还放得下，要到现场看。`;
  $('nZ').textContent=`${cfg.z?'S、T、U、Z':'S、T、U'} 大库位里已经有同款的，先并到大库位。${cfg.z?'Z 区目前算大库位。':'Z 区目前不算大库位，可以在“移库”页勾选。'}`;
  $('nCk').textContent=`有 ${F(sum(ZONES,'check'))} 个库位待核实，没有算进空位。某一层有货的不到六成，或者小库位里某个编号整列都没有记录，就先列为待核实，主要在 WB 第 1 层。`;
}
function route(){const v=['overview','inbound','transfer','outbound','notes'].includes(location.hash.slice(1).split('&')[0])?location.hash.slice(1).split('&')[0]:'overview';
  for(const a of document.querySelectorAll('nav a')){const on=a.hash==='#'+v;if(on)a.parentNode.scrollLeft=a.offsetLeft-a.parentNode.offsetLeft-40;on?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current')}
  const rb=$('rackBox'),home=v==='overview'?$('rackHere'):$('v-inbound');if(rb.parentNode!==home)home.append(rb);
  for(const k of ['overview','inbound','transfer','outbound','notes'])$('v-'+k).hidden=k!==v;return v}
function render(){if(!M)return;({overview,inbound,transfer,outbound,notes})[route()]();
  const old=snap.at?Date.now()-snap.at>864e5:Date.now()-new Date(2026,11,27)>2*864e5;
  $('asof').textContent=!snap.at&&!snap.rows.length?'正在读取库存…':`库存数据：${snap.label}${old&&snap.at?'，已超过一天，请更新':''}${live?'':'，改动暂时只在本机显示'}`}
const redo=()=>{if(base&&(snap.at||WH.none)){build();render()}},redraw=()=>render();
function say(t,go){$('msgT').textContent=t;$('msgGo').hidden=!go;$('msg').hidden=false}

/* ---------- 保存（大家看到同一份） ---------- */
async function save(path,data){
  if(!db)return;
  try{await(data?db.doc(path).set(data):db.doc(path).delete())}catch(e){toast('没有保存成功：你可能只有查看权限，或者网络断了。这个改动只在本机显示。')}
}
function mark(bin,s){if(s){marks[bin]={bin,s,snap:snap.id,at:Date.now()};save('marks/'+bin,marks[bin])}else{delete marks[bin];save('marks/'+bin,null)}redo();if($('q').value)find()}

let tt;function toast(t,undo,f){$('toastT').textContent=t;ui.undo=undo;ui.undoF=f;$('toastU').hidden=!undo;$('toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>{$('toast').hidden=true},undo?8000:15000)}
const lineOf=k=>{for(const j of M.jobs)for(const m of j.left)if(tid(m)===k)return{j,m}};
function done(list,n){ // list: [{j,m}]；n 是实际件数，不填就是和系统一样
  for(const {j,m} of list){const k=tid(m),t={sku:m.sku,from:m.from,snap:snap.id,at:Date.now()};if(n!=null&&n!==m.q)t.n=n;
    ticks[k]=t;save('ticks/'+k,t);mine=[...mine.filter(x=>!x.startsWith(k+'@')),k+'@'+t.at].slice(-400);
    if(t.n!=null){diffs[k]={sku:m.sku,from:m.from,to:m.to,name:j.name.slice(0,60),q:m.q,n,snap:snap.id,at:t.at};save('diffs/'+k,diffs[k])}}
  try{localStorage.setItem('mine',JSON.stringify(mine))}catch(e){}
  ui.edit='';const j=list[0].j;if(fin(j)&&marks[ck(j)]){delete marks[ck(j)];save('marks/'+ck(j),null)}if(fin(j))ui.open.delete(jk(j));redo();if(fin(j))toast('这一单已进“已完成”，不会再推给别人。',list.map(x=>tid(x.m)))}
function undone(ks){for(const k of ks){const f=ticks[k]?.from,bm=M.big.find(x=>x.b===f)?.mv.find(m=>tid(m)===k);if(bm&&marks[bm.to]?.for===f){delete marks[bm.to];save('marks/'+bm.to,null)}delete ticks[k];save('ticks/'+k,null);if(diffs[k]?.snap===snap.id){delete diffs[k];save('diffs/'+k,null)}}$('toast').hidden=true;redo()}

/* ---------- 读取导出表 ---------- */
let lib=null;const xlsx=()=>lib??=new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';s.onload=ok;s.onerror=()=>{lib=null;no(new Error('读取组件没有加载成功，请刷新再试'))};document.head.append(s)});
async function readFile(f){
  if(WH.role!=='admin')return;
  if(/\.json$/i.test(f.name)){say('正在保存，请不要关闭页面…');try{await WH.importAll(JSON.parse(await f.text()));location.reload()}catch(e){console.error(e);say('这个文件读不出来')}return}
  say('正在读取 '+f.name+' …');
  try{await xlsx();const wb=XLSX.read(await f.arrayBuffer(),{type:'array'}),J=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{raw:false,defval:''});
    const need=['库位编码','货品编码','货品名称','总库存','占用库存'],miss=need.filter(k=>!J.length||!(k in J[0]));if(miss.length)throw new Error('这份表缺少列：'+miss.join('、')+'。请用 WMS 的库存明细导出。');
    const num=x=>+String(x).replace(/,/g,'')||0,rows=[],names={};
    for(const r of J){const b=String(r['库位编码']).trim();if(!/^ATC-[A-Z]+\d+-\d+-\d+$/.test(b)||!parse(b.slice(4)))continue;const s=String(r['货品编码']).trim(),q=num(r['总库存']);if(!s||q<=0)continue;
      if(/E\+/i.test(s))throw new Error('货品编码变成了科学计数法，请直接用 WMS 导出的原文件，不要先用 Excel 另存。');
      names[s]??=[String(r['货品名称']).slice(0,60),String(r['货品条码']||'').split(',').map(x=>x.trim()).filter(x=>x&&x!==s)];
      rows.push([b.slice(4),s,q,num(r['占用库存']),String(r['批次号']||''),String(r['失效日期']||'').slice(0,10),(r['库存类型']??'良品')==='良品'&&(r['库存状态']??'正常')==='正常'?1:0,String(r['生产批次号']||'')])}
    if(!rows.length)throw new Error('没有找到货架库位，请确认是这个仓库的库存明细。');
    const at=Date.now(),d=new Date(at);pending={id:'s'+at,at,label:`${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())} 更新`,rows,names,from:Math.min(f.lastModified||at,at)};
    const nb=new Set(rows.map(r=>r[0])).size,ob=new Set(snap.rows.map(r=>r[0])).size;
    say(`${f.name}：${F(nb)} 个库位有货，现在看板是 ${F(ob)} 个。${nb<ob*.8?'少了两成以上，请确认导出的是全部库存。':''}${snap.at&&pending.from<snap.at-6e4?'这份文件比看板现在的库存还旧，请确认没有选错。':''}`,true);
  }catch(e){pending=null;say(e.message||'这个文件读不出来')}
}
async function commit(){
  const p=pending;if(!p)return;pending=null;$('msgGo').hidden=true;const prev=snap.id,prevParts=snap.parts||0,has=new Set(p.rows.map(r=>r[0]+'|'+r[1])),todo=[],upd={};
  const gone=[];for(const [id,m] of Object.entries(moves))if(m.v!=='ok')has.has(m.from+'|'+m.sku)||m.v==='bad'?gone.push(id):upd[id]={...m,v:'ok'};
  const nq=new Map(p.rows.map(r=>[r[1]+'_'+r[0],r[2]])),solved=Object.keys(diffs).filter(k=>!nq.has(k)||nq.get(k)>diffs[k].q); // 账面清掉了，或者又补了货，就不用再盘
  for(const m of detect(snap.rows,p.rows)){const df=diffs[tid(m)];if(df){if(!df.n)continue;m.q=df.n}const id=m.sku+'_'+m.from+'_'+prev;if(!upd[id]&&!(moves[id]?.v==='ok'))upd[id]={...m,name:(p.names[m.sku]?.[0]||snap.names[m.sku]?.[0]||'').slice(0,60),snap:prev,at:p.at,v:'ok'}}
  const at=(R,m)=>R.reduce((n,x)=>n+(x[0]===m.to&&x[1]===m.sku?x[2]:0),0);for(const m of Object.values(upd)){m.b=at(snap.rows,m);m.a=at(p.rows,m)}
  todo.push(...Object.keys(upd));const settle=()=>{moves={...moves,...upd};for(const id of gone)delete moves[id];for(const k of solved)delete diffs[k]};
  if(db){say('正在保存，请不要关闭页面…');
    try{const L=[...p.rows.map(v=>({k:'r',v})),...Object.entries(p.names).map(([s,v])=>({k:'n',v:[s,...v]}))],parts=[];let c=[],n=0;for(const x of L){const s=JSON.stringify(x);c.push(s);n+=s.length;if(n>60000){parts.push(c);c=[];n=0}}if(c.length)parts.push(c);
      if(!base.rows.length){await WH.saveBase(parts);base={rows:p.rows,names:p.names}}
      for(let i=0;i<parts.length;i++)await db.doc(`snaps/${p.id}/parts/p${i}`).set({j:'['+parts[i].join(',')+']'});
      await db.doc('state/current').set({id:p.id,at:p.at,label:p.label,parts:parts.length,prev,prevParts});
      for(const id of todo)await db.doc('moves/'+id).set(upd[id]);
      for(const id of gone)await db.doc('moves/'+id).delete();
      // 导出之后才点的完成，这份库存里还看不到，要留着，不然会重新推给别人
      for(const [id,t] of Object.entries(ticks)){if(t.snap===p.id)continue;await(t.at>p.from&&nq.has(id)?db.doc('ticks/'+id).set({...t,snap:p.id}):db.doc('ticks/'+id).delete())}
      for(const k of solved)await db.doc('diffs/'+k).delete();
      const bins=new Set(p.rows.map(r=>r[0]));for(const [id,m] of Object.entries(marks))if(m.s==='claim'){if(Date.now()-m.at>36e5)await db.doc('marks/'+id).delete()}else if(m.s==='keep'){if(!bins.has(id))await db.doc('marks/'+id).delete()}else if(m.s==='used'&&m.snap!==p.id)await(m.at>p.from&&!bins.has(id)?db.doc('marks/'+id).set({...m,snap:p.id}):db.doc('marks/'+id).delete());
      for(let i=0;i<prevParts;i++)await db.doc(`snaps/${prev}/parts/p${i}`).delete();
      p.parts=parts.length;
    }catch(e){say('更新没有保存成功，看板只在本机换成了新库存。你可能只有查看权限，或者网络断了。');snap=p;settle();redo();return}}
  settle();snap=p;redo();
  say(`已更新。${todo.length?`自动确认移完了 ${todo.length} 个库位。`:''}还有 ${F(M.ready.length)} 单要移，小库位有 ${F(sum(SMALL,'empty'))} 个空位。`);
}
// 前后两份库存对比：小库位清空了，同款同批次的大库位变多了，就算移库完成
function detect(A,B){
  const old=new Map(A.map(r=>[r[0]+'|'+r[1],r[2]])),now=new Set(B.map(r=>r[0]+'|'+r[1])),G={},out=[],hasB=new Set,z=b=>parse(b)?.z;
  for(const r of A)if(SMALL.includes(z(r[0]))&&!now.has(r[0]+'|'+r[1]))(G[r[1]+'|'+r[4]+'|'+r[5]]??={s:[],t:[]}).s.push(r);
  for(const r of B){const g=G[r[1]+'|'+r[4]+'|'+r[5]],d=r[2]-(old.get(r[0]+'|'+r[1])||0),bz=['S','T','U','Z'].includes(z(r[0]));if(bz)hasB.add(r[1]);if(g&&d>0&&(bz||SMALL.includes(z(r[0]))&&old.has(r[0]+'|'+r[1])))g.t.push([r[0],d,r[1],bz])}
  for(const g of Object.values(G))g.t=g.t.filter(t=>t[3]||!hasB.has(t[2]));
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
  d.collection('moves').onSnapshot(s=>{moves=Object.fromEntries(s.docs.map(x=>[x.id,x.data()]));live=true;$('off').hidden=true;redo()},err);
  d.doc('state/settings').onSnapshot(s=>{if(s.exists){cfg={...cfg,...s.data()};redo()}},err);
  d.doc('state/current').onSnapshot(async s=>{if(!s.exists){WH.none=1;redo();return}const c=s.data();if(c.id===snap.id)return;
    try{const ps=await Promise.all(Array.from({length:c.parts},(_,i)=>d.doc(`snaps/${c.id}/parts/p${i}`).get()));if(ps.some(x=>!x.exists))throw 0;
      snap={id:c.id,at:c.at,label:c.label,parts:c.parts,...unpack(ps.flatMap(x=>JSON.parse(x.data().j)))};redo()}catch(e){say('最新库存没有读全，现在显示的是旧数据，请刷新页面。')}},err);
}

/* ---------- 操作 ---------- */
$('upBtn').onclick=()=>$('file').click();$('file').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)readFile(f)};
addEventListener('dragover',e=>e.preventDefault());addEventListener('drop',e=>{e.preventDefault();const f=e.dataTransfer?.files?.[0];if(f)readFile(f)});
$('msgX').onclick=()=>{$('msg').hidden=true;pending=null};$('msgGo').onclick=commit;
addEventListener('hashchange',()=>{render();scrollTo(0,0)});
$('zone').onchange=e=>{ui.zone=e.target.value;ui.aisle=0;ui.pick='';racks()};$('aisle').onchange=e=>{ui.aisle=+e.target.value;ui.pick='';racks()};
$('mN').oninput=$('mT').onchange=multi;$('nextA').onclick=()=>{const o=[...new Set(M.G.filter(g=>g.z===ui.zone&&g.s==='empty').map(g=>g.a))].sort((a,b)=>a-b);if(!o.length)return;ui.aisle=o.find(a=>a>ui.aisle)??o[0];ui.pick='';racks()};
$('copyA').onclick=async()=>{const t=M.G.filter(g=>g.z===ui.zone&&g.a===ui.aisle&&g.s==='empty').map(g=>'ATC-'+g.id);try{await navigator.clipboard.writeText(t.join('\n'));say(`已复制 ${t.length} 个空位`)}catch(e){say('复制不了：'+t.join('、'))}};
let tm;$('q').oninput=()=>{clearTimeout(tm);tm=setTimeout(find,200)};$('tq').oninput=$('tf').onchange=$('ts').onchange=()=>{ui.limit=20;transfer()};$('more').onclick=()=>{ui.limit+=20;transfer()};
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='fixN')document.querySelector('[data-fixok]').click()});
$('useZ').onchange=e=>{cfg={...cfg,z:e.target.checked};save('state/settings',{z:cfg.z});redo()};
document.addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;const d=t.dataset;
  if(d.open){const k=d.open,j=M.jobs.find(x=>jk(x)===k);ui.open.set(k,t.getAttribute('aria-expanded')!=='true');redraw()}
  else if(d.claim||d.unclaim){const j=M.jobs.find(x=>jk(x)===(d.claim||d.unclaim));if(!j)return;const k=ck(j);if(d.claim){if(busy(j))return;marks[k]={bin:k,s:'claim',who:me,at:Date.now()};ui.open.set(jk(j),true);save('marks/'+k,marks[k])}else{delete marks[k];ui.open.delete(jk(j));save('marks/'+k,null)}redo()}
  else if(d.keep){mark(d.keep,'keep');toast('记下了，这个大库位不再推荐。',[],()=>mark(d.keep,''))}
  else if(d.btick){const [sku,from]=d.btick.split('|'),k=sku+'_'+from,m0=M.big.find(y=>y.b===from)?.mv.find(m=>m.sku===sku);if(ticks[k]?.snap===snap.id)undone([k]);else{if(m0&&!m0.same&&!marks[m0.to]){marks[m0.to]={bin:m0.to,s:'used',for:from,snap:snap.id,at:Date.now()};save('marks/'+m0.to,marks[m0.to])}const x={sku,from,snap:snap.id,at:Date.now()};ticks[k]=x;save('ticks/'+k,x);redo();const b=M.big.find(y=>y.b===from);if(b&&bigFin(b))toast('这个大库位搬空了。下次更新库存后变成空位。',b.mv.map(tid))}}
  else if(t.id==='mUse'){const L=ui.multi,at=Date.now();for(const b of L){marks[b]={bin:b,s:'used',snap:snap.id,at};save('marks/'+b,marks[b])}$('mN').value='';redo();toast(`已留好 ${L.length} 个库位，别人不会再放。`,[],()=>{for(const b of L){delete marks[b];save('marks/'+b,null)}redo()})}
  else if(d.ticks){const j=M.jobs.find(x=>x.sku+'|'+x.to===d.ticks);if(!j)return;fin(j)?undone(j.left.map(tid)):done(j.left.filter(m=>!ticked(m)).map(m=>({j,m})))}
  else if(d.tick){const x=lineOf(d.tick.replace('|','_'));if(!x)return;ticked(x.m)?undone([tid(x.m)]):done([x])}
  else if(d.fix!=null){ui.edit=d.fix;transfer();$('fixN')?.focus()}
  else if(d.fix0||d.fixok){const x=lineOf(d.fix0||d.fixok),v=d.fix0?'0':$('fixN').value.trim();if(!x)return;if(!/^\d{1,5}$/.test(v)){$('fixN').focus();return}done([x],+v)}
  else if(d.solved){delete diffs[d.solved];save('diffs/'+d.solved,null);redo()}
  else if(t.id==='toastU'){if(ui.undoF){ui.undoF();$('toast').hidden=true}else undone(ui.undo||[])}
  else if(d.copydiff){const l=Object.values(diffs).sort((a,b)=>a.from<b.from?-1:1),x=['库位\t货品编码\t货品名称\t系统件数\t实际件数\t差异\t日期',...l.map(m=>['ATC-'+m.from,/^\d+$/.test(m.sku)?'="'+m.sku+'"':m.sku,m.name,m.q,m.n,m.n-m.q,dayOf(m.at)].join('\t'))].join('\n');navigator.clipboard.writeText(x).then(()=>toast(`已复制 ${l.length} 条，可以直接粘贴到 Excel`),()=>toast('浏览器不允许复制，请换个浏览器再试'))}
  else if(d.tf){$('tf').value=d.tf;ui.limit=20;if(/^#transfer(&|$)/.test(location.hash))transfer();else location.hash='transfer'}
  else if(d.copy){const l=Object.values(moves).filter(m=>dayOf(m.at)===d.copy).sort((a,b)=>a.at-b.at),x=['日期\t货品编码\t货品名称\t从库位\t到库位\t件数\t目标库位原有\t目标库位移完总数',...l.map(m=>[d.copy,/^\d+$/.test(m.sku)?'="'+m.sku+'"':m.sku,m.name,'ATC-'+m.from,'ATC-'+m.to,m.q,m.b??'',m.a??''].join('\t'))].join('\n');navigator.clipboard.writeText(x).then(()=>say(`已复制 ${l.length} 条，可以直接粘贴到 Excel`),()=>say('浏览器不允许复制，请换个浏览器再试'))}
  else if(d.a){const [z,a]=d.a.split('|');ui.zone=z;ui.aisle=+a;ui.pick='';racks();$('rackSec').scrollIntoView({block:'start'})}
  else if(d.bin){ui.pick=d.bin;for(const x of document.querySelectorAll('.cell.on'))x.classList.remove('on');t.classList.add('on');pick()}
  else if(d.goto)show(d.goto)
  else if(d.nav)location.hash=d.nav;
  else if(d.see)show(d.see,1);
  else if(d.mark!=null){if(d.mark==='x'){ui.pick='';racks()}else mark(ui.pick,d.mark)}});
const keep=()=>({zone:ui.zone,aisle:ui.aisle,q:$('q').value,tq:$('tq').value,tf:$('tf').value,ts:$('ts').value});
window.claude?.hot?.snapshot?.(keep);
const start=async h=>{if(h?.zone){ui.zone=h.zone;ui.aisle=h.aisle;$('q').value=h.q||'';$('tq').value=h.tq||'';$('tf').value=h.tf||'ready';$('ts').value=h.ts||'few'}
  route();try{base=unpack(await WH.base());snap={...snap,...base};redo();if($('q').value)find()}catch(e){$('asof').textContent='库存没有读出来，请刷新页面';console.error(e);return}
  setTimeout(()=>{if(!live)$('off').hidden=false},12000);connect().catch(console.error)};
window.claude?.hot?.ready?window.claude.hot.ready(start):start(window.claude?.hot?.data??{});
}
