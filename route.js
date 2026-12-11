// Rotas Otimizadas — "Organizar rota" (por enquanto só no app do administrador).
// Calcula a ordem das paradas pelas ruas de verdade, SEM internet e sem nenhum serviço pago:
//  - mapa das ruas: ruas.js (© colaboradores do OpenStreetMap, ODbL), carregado só quando esta parte é usada;
//  - respeita a mão de cada rua e os "trechos com sentido preferido";
//  - evita meia-volta (retorno) e, entre rotas parecidas, prefere a de menos km;
//  - sai do ponto de partida (casa ou localização atual) e termina na última entrega.
// Nada da planilha nem do ponto de partida é enviado para lugar nenhum.
(()=>{
'use strict';
const RO=window.RO;if(!RO)return;
const $=id=>document.getElementById(id);
const sayIn=id=>t=>{const m=$(id);if(!m)return;m.textContent=t;m.style.display=t?'block':'none'};
const rtSay=sayIn('rtMsg'),seSay=sayIn('seMsg'),ptSay=sayIn('ptMsg');
const KEY_PART='rotasPartida',KEY_SENT='rotasSentidos';

// ---------- trechos com sentido preferido (só neste celular) ----------
const SENT_DEFAULT=[{rua:'Avenida Vereador Sílvio Alves',de:'Rua Marechal Castelo Branco',ate:'Avenida Ivaí',obs:'Da marginal (entrada da PR-323) até a Av. Ivaí: só descendo (um lado só para estacionar). Depois da Ivaí, nos dois sentidos.'}];
let sentidos=(()=>{const v=RO.lsGet(KEY_SENT);return Array.isArray(v)?v.filter(x=>x&&x.rua&&x.de&&x.ate):SENT_DEFAULT.map(x=>({...x}))})();
const saveSent=()=>RO.lsSet(KEY_SENT,sentidos);

// ---------- ponto de partida (só neste celular; nunca no código publicado) ----------
function parseCoord(s){
  const m=String(s||'').trim().replace(/[()°]/g,'').match(/^(-?\d{1,3}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)$/);
  if(!m)return null;const a=+m[1].replace(',','.'),b=+m[2].replace(',','.');
  return isFinite(a)&&isFinite(b)&&a>=-34&&a<=6&&b>=-74&&b<=-32?[a,b]:null;
}
const fmt=c=>`${+c[0].toFixed(7)}, ${+c[1].toFixed(7)}`;
function partida(){const v=RO.lsGet(KEY_PART);return v&&Array.isArray(v.c)?v.c:null}

// ---------- mapa das ruas → grafo com mão de direção ----------
let BASE=null,G=null,loading=null;
function loadMap(){
  if(BASE)return Promise.resolve(BASE);
  if(loading)return loading;
  loading=new Promise((res,rej)=>{
    if(window.RUAS){res(window.RUAS);return}
    const s=document.createElement('script');s.src='ruas.js';
    s.onload=()=>window.RUAS?res(window.RUAS):rej(new Error('mapa'));s.onerror=()=>rej(new Error('mapa'));
    document.head.appendChild(s);
  }).then(d=>{BASE=buildBase(d);return BASE}).catch(e=>{loading=null;throw e});
  return loading;
}
function buildBase(d){
  const N=d.nos.length/2,lat=new Float64Array(N),lon=new Float64Array(N);
  for(let i=0;i<N;i++){lat[i]=d.nos[2*i]/1e6;lon[i]=d.nos[2*i+1]/1e6}
  const segA=[],segB=[],segW=[];
  d.ruas.forEach((w,k)=>{const ns=w[3];for(let i=0;i+1<ns.length;i++){if(ns[i]===ns[i+1])continue;segA.push(ns[i]);segB.push(ns[i+1]);segW.push(k)}});
  const S=segA.length,len=new Float64Array(S);
  for(let s=0;s<S;s++)len[s]=m2(lat[segA[s]],lon[segA[s]],lat[segB[s]],lon[segB[s]]);
  const wayTok=d.ruas.map(w=>RO.streetTokens(d.nomes[w[0]]||''));
  // segmentos de cada nó (para achar cruzamentos)
  const nodeSegs=Array.from({length:N},()=>[]);
  for(let s=0;s<S;s++){nodeSegs[segA[s]].push(s);nodeSegs[segB[s]].push(s)}
  // grade para achar a rua mais perto de um ponto
  const cell=0.002,grid=new Map();
  for(let s=0;s<S;s++){const a=segA[s],b=segB[s];
    const i0=Math.floor(Math.min(lat[a],lat[b])/cell),i1=Math.floor(Math.max(lat[a],lat[b])/cell),j0=Math.floor(Math.min(lon[a],lon[b])/cell),j1=Math.floor(Math.max(lon[a],lon[b])/cell);
    for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){const k=i+':'+j;let l=grid.get(k);if(!l)grid.set(k,l=[]);l.push(s)}}
  // trechos de rua entre duas esquinas: pedaços ligados por pontos com só 2 caminhos (sem cruzamento)
  const deg=new Int32Array(N);
  for(let n=0;n<N;n++){const nb=new Set();for(const s of nodeSegs[n])nb.add(segA[s]===n?segB[s]:segA[s]);deg[n]=nb.size}
  const chain=new Int32Array(S).fill(-1),off0=new Float64Array(S),sgn=new Int8Array(S),chainLen=[];
  for(let s0=0;s0<S;s0++){
    if(chain[s0]>=0)continue;
    const id=chainLen.length;chain[s0]=id;
    const fw=[[s0,1]];let node=segB[s0],cur=s0;
    while(deg[node]===2){const nx=nodeSegs[node].find(x=>x!==cur&&chain[x]<0);if(nx==null)break;chain[nx]=id;const dir=segA[nx]===node?1:-1;fw.push([nx,dir]);node=dir===1?segB[nx]:segA[nx];cur=nx}
    const bk=[];node=segA[s0];cur=s0;
    while(deg[node]===2){const nx=nodeSegs[node].find(x=>x!==cur&&chain[x]<0);if(nx==null)break;chain[nx]=id;const dir=segB[nx]===node?1:-1;bk.unshift([nx,dir]);node=dir===1?segA[nx]:segB[nx];cur=nx}
    let off=0;for(const [s,dir] of bk.concat(fw)){off0[s]=dir===1?off:off+len[s];sgn[s]=dir;off+=len[s]}
    chainLen.push(off);
  }
  return {N,lat,lon,S,segA:Int32Array.from(segA),segB:Int32Array.from(segB),segW:Int32Array.from(segW),len,ways:d.ruas,names:d.nomes,wayTok,nodeSegs,grid,cell,fonte:d.fonte,baixado:d.baixado,deg,chain,off0,sgn,chainLen};
}
// posição de um ponto ao longo do seu trecho de rua (em metros a partir de uma das esquinas)
const chainPos=(B,s,t)=>B.off0[s]+B.sgn[s]*t*B.len[s];
function m2(a,b,c,d){const dy=(a-c)*110540,dx=(b-d)*111320*Math.cos(a*Math.PI/180);return Math.hypot(dx,dy)}

// acha um trecho preferido no mapa: a rua, entre o cruzamento com "de" e o cruzamento com "até"
function resolveTrecho(B,e){
  const tR=RO.streetTokens(e.rua),tD=RO.streetTokens(e.de),tA=RO.streetTokens(e.ate);
  const isW=(k,t)=>t.length&&B.wayTok[k].length&&!!RO.nameMatch(B.wayTok[k],t);
  const rSeg=[];for(let s=0;s<B.S;s++)if(isW(B.segW[s],tR))rSeg.push(s);
  if(!rSeg.length)return {err:`não achei a rua “${e.rua}” no mapa`};
  const rNodes=new Set();rSeg.forEach(s=>{rNodes.add(B.segA[s]);rNodes.add(B.segB[s])});
  const touch=t=>[...rNodes].filter(n=>B.nodeSegs[n].some(s=>isW(B.segW[s],t)));
  const st=touch(tD),en=touch(tA);
  if(!st.length)return {err:`não achei onde “${e.rua}” cruza com “${e.de}”`};
  if(!en.length)return {err:`não achei onde “${e.rua}” cruza com “${e.ate}”`};
  // caminho mais curto pela própria rua, de um cruzamento ao outro
  const adj=new Map();rSeg.forEach(s=>{for(const [u,v,dir] of [[B.segA[s],B.segB[s],0],[B.segB[s],B.segA[s],1]]){let l=adj.get(u);if(!l)adj.set(u,l=[]);l.push([v,s,dir])}});
  let best=null;
  for(const s0 of st){
    const dist=new Map([[s0,0]]),prev=new Map(),q=[[0,s0]];
    while(q.length){q.sort((a,b)=>a[0]-b[0]);const [d,u]=q.shift();if(d>dist.get(u))continue;
      for(const [v,s,dir] of adj.get(u)||[]){const nd=d+B.len[s];if(nd<(dist.has(v)?dist.get(v):Infinity)){dist.set(v,nd);prev.set(v,[u,s,dir]);q.push([nd,v])}}}
    for(const e0 of en){if(e0===s0||!dist.has(e0))continue;const d=dist.get(e0);if(!best||d<best.d){const segs=[];let x=e0;while(x!==s0){const [u,s,dir]=prev.get(x);segs.unshift([s,dir]);x=u}best={d,segs,start:s0,end:e0}}}
  }
  if(!best)return {err:`a rua “${e.rua}” não liga “${e.de}” a “${e.ate}” no mapa`};
  return best;
}

// monta os arcos (sentidos permitidos) com a mão das ruas + trechos preferidos
function buildGraph(B){
  const A=2*B.S,ok=new Uint8Array(A);
  for(let s=0;s<B.S;s++){const ow=B.ways[B.segW[s]][1];ok[2*s]=ow!==-1?1:0;ok[2*s+1]=ow!==1?1:0}
  const trechos=sentidos.map(e=>{const r=resolveTrecho(B,e);if(r.segs)for(const [s,dir] of r.segs){ok[2*s+(dir^1)]=0;ok[2*s+dir]=1}return r});
  const from=a=>(a&1)?B.segB[a>>1]:B.segA[a>>1],to=a=>(a&1)?B.segA[a>>1]:B.segB[a>>1];
  // saídas e entradas de cada nó (formato compacto)
  const oc=new Int32Array(B.N+1),ic=new Int32Array(B.N+1);
  for(let a=0;a<A;a++)if(ok[a]){oc[from(a)+1]++;ic[to(a)+1]++}
  for(let i=0;i<B.N;i++){oc[i+1]+=oc[i];ic[i+1]+=ic[i]}
  const out=new Int32Array(oc[B.N]),inn=new Int32Array(ic[B.N]),po=oc.slice(),pi=ic.slice();
  for(let a=0;a<A;a++)if(ok[a]){out[po[from(a)]++]=a;inn[pi[to(a)]++]=a}
  return {A,ok,from,to,oc,out,ic,inn,trechos,L:new Float64Array(A),M:new Float64Array(A),U:new Int32Array(A),done:new Uint8Array(A),pred:new Int32Array(A)};
}
// busca a partir de uma posição (arco a, fração t): custo = metros + P por meia-volta
function search(B,g,a0,t0,P){
  const {L,M,U,done,out,oc,to,pred}=g;L.fill(Infinity);done.fill(0);pred.fill(-1);
  const heap=[];const push=(c,a)=>{heap.push([c,a]);let i=heap.length-1;while(i){const p=(i-1)>>1;if(heap[p][0]<=heap[i][0])break;[heap[p],heap[i]]=[heap[i],heap[p]];i=p}};
  const pop=()=>{const top=heap[0],last=heap.pop();if(heap.length){heap[0]=last;let i=0;for(;;){const l=2*i+1,r=l+1;let m=i;if(l<heap.length&&heap[l][0]<heap[m][0])m=l;if(r<heap.length&&heap[r][0]<heap[m][0])m=r;if(m===i)break;[heap[m],heap[i]]=[heap[i],heap[m]];i=m}}return top};
  const rem=(1-t0)*B.len[a0>>1];L[a0]=rem;M[a0]=rem;U[a0]=0;push(rem,a0);
  while(heap.length){
    const [c,a]=pop();if(done[a])continue;done[a]=1;
    const v=to(a);
    for(let k=oc[v];k<oc[v+1];k++){
      const b=out[k],ut=(b===(a^1))?1:0,nc=c+B.len[b>>1]+ut*P;
      if(nc<L[b]){L[b]=nc;M[b]=M[a]+B.len[b>>1];U[b]=U[a]+ut;pred[b]=a;push(nc,b)}
    }
  }
}
// custo até uma parada (arco b, fração t): entra no começo de b vindo de qualquer arco que chega nele
function costTo(B,g,P,a0,t0,b,t){
  if(b===a0&&t>=t0){const m=(t-t0)*B.len[b>>1];return [m,m,0]}
  const u=g.from(b);let best=[Infinity,Infinity,0];
  for(let k=g.ic[u];k<g.ic[u+1];k++){const c=g.inn[k];if(g.L[c]===Infinity)continue;const ut=(b===(c^1))?1:0,v=g.L[c]+ut*P+t*B.len[b>>1];if(v<best[0])best=[v,g.M[c]+t*B.len[b>>1],g.U[c]+ut]}
  return best;
}
// rua mais perto do ponto; prefere a rua com o mesmo nome do endereço
function snap(B,g,c,tok){
  const ci=Math.floor(c[0]/B.cell),cj=Math.floor(c[1]/B.cell);let best=null,bestName=null;
  for(let i=ci-1;i<=ci+1;i++)for(let j=cj-1;j<=cj+1;j++){
    for(const s of B.grid.get(i+':'+j)||[]){
      if(!g.ok[2*s]&&!g.ok[2*s+1])continue;
      const a=B.segA[s],b=B.segB[s];
      const k=Math.cos(c[0]*Math.PI/180),ax=B.lon[a]*k,ay=B.lat[a],bx=B.lon[b]*k,by=B.lat[b],px=c[1]*k,py=c[0];
      const dx=bx-ax,dy=by-ay,l2=dx*dx+dy*dy;let t=l2?((px-ax)*dx+(py-ay)*dy)/l2:0;t=Math.max(0,Math.min(1,t));
      const d=m2(c[0],c[1],ay+t*dy,(ax+t*dx)/k),o={s,t,d};
      if(!best||d<best.d)best=o;
      if(tok&&tok.length&&B.wayTok[B.segW[s]].length&&RO.nameMatch(tok,B.wayTok[B.segW[s]])&&(!bestName||d<bestName.d))bestName=o;
    }
  }
  const o=bestName&&bestName.d<120?bestName:best;
  if(!o||o.d>250)return null; // longe de qualquer rua do mapa
  const opts=[];if(g.ok[2*o.s])opts.push({a:2*o.s,t:o.t});if(g.ok[2*o.s+1])opts.push({a:2*o.s+1,t:1-o.t});
  return opts.length?{opts,d:o.d,s:o.s,t:o.t}:null;
}

// meio de uma rua pelo nome (para parada sem GPS): só se o nome bater com UMA rua do mapa
function streetMiddle(B,tok){
  const ways=new Set();for(let k=0;k<B.ways.length;k++)if(B.wayTok[k].length&&RO.nameMatch(tok,B.wayTok[k]))ways.add(B.names[B.ways[k][0]]);
  if(ways.size!==1)return null;
  const nm=[...ways][0];let sLa=0,sLo=0,n=0;
  for(const w of B.ways)if(B.names[w[0]]===nm)for(const i of w[3]){sLa+=B.lat[i];sLo+=B.lon[i];n++}
  return n?[sLa/n,sLo/n]:null;
}
// ---------- ordem: configuração fixa ----------
// meia-volta só quando o caminho sem ela for mais de 500 m mais longo (ou rua sem saída);
// passar por um trecho de rua com paradas de outro bloco, sem entregar, também "custa" (deixar parada para trás / voltar na mesma rua).
let P_RET=500,PASSA=250,MESMA_RUA=300,W_FORA=250,W_VOLTA=250;const PERTO=60,MAX_BLOCO=12;let NEAR_PAIRS=[],W_NEAR=250;
// mesmo custo que costTo, mas também devolve o arco por onde chegou (para saber por quais ruas passou)
function costTo2(B,g,a0,t0,b,t){
  if(b===a0&&t>=t0){const m=(t-t0)*B.len[b>>1];return [m,m,0,-1]}
  const u=g.from(b);let best=[Infinity,Infinity,0,-1];
  for(let k=g.ic[u];k<g.ic[u+1];k++){const c=g.inn[k];if(g.L[c]===Infinity)continue;const ut=(b===(c^1))?1:0,v=g.L[c]+ut*P_RET+t*B.len[b>>1];if(v<best[0])best=[v,g.M[c]+t*B.len[b>>1],g.U[c]+ut,c]}
  return best;
}
// quantos trechos de rua com paradas de OUTROS blocos o caminho atravessa (sem contar o de saída e o de chegada)
function passados(B,g,a0,c,b1,b2,chainBlocks){
  let n=0;const seen=new Set();
  for(let x=c,guard=0;x>=0&&x!==a0&&guard<100000;x=g.pred[x],guard++){
    const ch=B.chain[x>>1];if(seen.has(ch))continue;seen.add(ch);
    const bl=chainBlocks.get(ch);if(bl)for(const q of bl)if(q!==b1&&q!==b2){n++;break}
  }
  return n;
}
// sorteio com semente fixa (o mesmo resultado toda vez)
function rng(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
// formas de fazer um bloco numa passada só: sequência das paradas e de que lado passar em cada uma
function blockVariants(ks,optsOf,C,O,key,near,rua){
  if(ks.length===1)return optsOf[ks[0]].map(o=>({seq:[ks[0]],ch:[o],en:o,ex:o,ic:0}));
  // custo de uma sequência dentro do bloco: caminho + 60 m por par de paradas vizinhas (até 60 m) que ficaria longe na ordem
  // + 150 m cada vez que a sequência volta numa rua que já tinha deixado
  const foraIn=ord=>{let f=0;for(let i=0;i<ord.length;i++)for(let j=i+4;j<ord.length;j++)if(near(ord[i],ord[j]))f++;
    const seen=new Set();let volta=0;ord.forEach((k,i)=>{const r=rua(k);if(!r)return;if(i&&rua(ord[i-1])===r)return;if(seen.has(r))volta++;seen.add(r)});return f*W_FORA+volta*W_VOLTA};
  const seqCost=ord=>{let prev=optsOf[ord[0]].map(()=>0);for(let k=1;k<ord.length;k++){const po=optsOf[ord[k-1]];prev=optsOf[ord[k]].map(o=>{let b=Infinity;po.forEach((p,i)=>{const c=prev[i]+C[p*O+o];if(c<b)b=c});return b})}return Math.min(...prev)+foraIn(ord)};
  const polish=ord=>{let best=seqCost(ord),ch=true,guard=0;const n=ord.length;
    while(ch&&guard++<50){ch=false;
      for(let i=0;i<n-1;i++)for(let j=i+1;j<n;j++){const c2=ord.slice(0,i).concat(ord.slice(i,j+1).reverse(),ord.slice(j+1));const v=seqCost(c2);if(v<best-1e-6){ord=c2;best=v;ch=true}}
      for(let i=0;i<n;i++)for(let j=0;j<n;j++){if(i===j)continue;const r=ord.slice();const [x]=r.splice(i,1);r.splice(j,0,x);const v=seqCost(r);if(v<best-1e-6){ord=r;best=v;ch=true}}}
    return ord};
  const orders=[];
  const asc=ks.slice().sort((a,b)=>key(a)-key(b));orders.push(asc,asc.slice().reverse());
  if(ks.length>=4&&ks.length<=MAX_BLOCO){ // também a ordem "mais perto primeiro" a partir de cada parada
    for(const s0 of ks){const left=new Set(ks);left.delete(s0);const o=[s0];let cur=s0;
      while(left.size){let bk=null,bc=Infinity;for(const k of left)for(const p of optsOf[cur])for(const q of optsOf[k]){const c=C[p*O+q];if(c<bc){bc=c;bk=k}}if(bk==null)bk=left.values().next().value;left.delete(bk);o.push(bk);cur=bk}
      orders.push(o)}
  }
  if(ks.length>=3&&ks.length<=MAX_BLOCO){ // melhora só as 3 melhores ordens
    const top=orders.map(o=>[seqCost(o),o]).sort((a,b)=>a[0]-b[0]).slice(0,3);for(const [,o] of top){const p=polish(o);orders.push(p,p.slice().reverse())}}
  const vars=new Map();
  for(const ord of orders){const pen=foraIn(ord);
    for(const o0 of optsOf[ord[0]]){
      let prev=[{o:o0,c:0,p:null}];
      for(let k=1;k<ord.length;k++){prev=optsOf[ord[k]].map(o=>{let b=null;for(const q of prev){const c=q.c+C[q.o*O+o];if(!b||c<b.c)b={o,c,p:q}}return b})}
      for(const q of prev){if(!isFinite(q.c))continue;const ch=[];for(let x=q;x;x=x.p)ch.unshift(x.o);
        const id=o0+':'+q.o,old=vars.get(id),ic=q.c+pen;if(!old||ic<old.ic)vars.set(id,{seq:ord,ch,en:o0,ex:q.o,ic})}
    }
  }
  let v=[...vars.values()].sort((a,b)=>a.ic-b.ic).slice(0,6);
  if(!v.length)v=[{seq:asc,ch:asc.map(k=>optsOf[k][0]),en:optsOf[asc[0]][0],ex:optsOf[asc[asc.length-1]][0],ic:Infinity}];
  return v;
}
// custo total de uma ordem de blocos, escolhendo a melhor forma de fazer cada bloco
function evalBlocks(ord,V,S0,C,O,want){
  let prev=V[ord[0]].map(v=>({v,c:S0[v.en]+v.ic,p:null}));
  for(let k=1;k<ord.length;k++){
    prev=V[ord[k]].map(w=>{let b=null;for(const q of prev){const c=q.c+C[q.v.ex*O+w.en]+w.ic;if(!b||c<b.c)b={v:w,c,p:q}}return b});
  }
  let end=prev[0];for(const q of prev)if(q.c<end.c)end=q;
  // blocos com paradas vizinhas (até 60 m) devem ficar um logo depois do outro
  let pen=0;if(NEAR_PAIRS.length){const pos=new Int32Array(V.length);ord.forEach((b,i)=>pos[b]=i);for(const [a,b,w] of NEAR_PAIRS)if(Math.abs(pos[a]-pos[b])>1)pen+=w*W_NEAR}
  if(!want)return end.c+pen;
  const ch=[];for(let q=end;q;q=q.p)ch.unshift(q.v);return {cost:end.c+pen,vars:ch};
}
// melhora a ordem: move pedaços de 1 a 10 blocos (Or-opt) e inverte pedaços (2-opt) até não melhorar mais
function localSearch(ord,V,S0,C,O,deadline){
  let best=evalBlocks(ord,V,S0,C,O),n=ord.length,changed=true;
  while(changed&&performance.now()<deadline){
    changed=false;
    for(let len=1;len<=Math.min(10,n-1);len++)for(let i=0;i+len<=n;i++){
      const blk=ord.slice(i,i+len),rest=ord.slice(0,i).concat(ord.slice(i+len));
      for(let j=0;j<=rest.length;j++){if(j===i)continue;const cand=rest.slice(0,j).concat(blk,rest.slice(j));const c=evalBlocks(cand,V,S0,C,O);if(c<best-1e-6){ord=cand;best=c;changed=true;break}}
      if(performance.now()>deadline)return {ord,cost:best};
    }
    for(let i=0;i<n-1;i++){for(let j=i+1;j<n;j++){const cand=ord.slice(0,i).concat(ord.slice(i,j+1).reverse(),ord.slice(j+1));const c=evalBlocks(cand,V,S0,C,O);if(c<best-1e-6){ord=cand;best=c;changed=true}}
      if(performance.now()>deadline)return {ord,cost:best}}
  }
  return {ord,cost:best};
}
// primeira ordem: sempre o bloco mais "barato" a seguir (com um pouco de sorteio nas outras tentativas)
function greedyBlocks(V,S0,C,O,rnd){
  const nb=V.length,used=new Uint8Array(nb),ord=[];let cur=-1;
  for(let k=0;k<nb;k++){
    const cand=[];
    for(let b=0;b<nb;b++){if(used[b])continue;let bc=Infinity;for(const v of V[b]){const c=(cur<0?S0[v.en]:C[cur*O+v.en])+v.ic;if(c<bc)bc=c}cand.push([bc,b])}
    cand.sort((a,b)=>a[0]-b[0]);
    const pick=rnd&&cand.length>1&&rnd()<0.3?cand[Math.min(cand.length-1,1+Math.floor(rnd()*2))]:cand[0];
    const b=pick[1];used[b]=1;ord.push(b);
    let bv=V[b][0],bc=Infinity;for(const v of V[b]){const c=(cur<0?S0[v.en]:C[cur*O+v.en])+v.ic;if(c<bc){bc=c;bv=v}}cur=bv.ex;
  }
  return ord;
}
// ordem que varre o mapa por regiões (curva de Hilbert pelo centro de cada bloco): boa ordem de partida
function hilbertOrder(cent){
  let la0=Infinity,la1=-Infinity,lo0=Infinity,lo1=-Infinity;cent.forEach(([a,b])=>{la0=Math.min(la0,a);la1=Math.max(la1,a);lo0=Math.min(lo0,b);lo1=Math.max(lo1,b)});
  const N=256,sp=Math.max(la1-la0,lo1-lo0)||1;
  const h=(x,y)=>{let d=0;for(let s=N/2;s>0;s>>=1){const rx=(x&s)>0?1:0,ry=(y&s)>0?1:0;d+=s*s*((3*rx)^ry);if(ry===0){if(rx===1){x=s-1-x;y=s-1-y}[x,y]=[y,x]}}return d};
  return cent.map(([a,b],i)=>[h(Math.min(N-1,Math.floor((b-lo0)/sp*N)),Math.min(N-1,Math.floor((a-la0)/sp*N))),i]).sort((p,q)=>p[0]-q[0]).map(x=>x[1]);
}
async function solveBlocks(V,S0,C,O,progress,cent){
  // Para por NÚMERO de tentativas (não por tempo): o resultado é o mesmo em qualquer celular, só demora mais num aparelho lento.
  const T0=performance.now(),SEGURO=120000,TENT=6,SACUDIDAS=60,TOTAL=1+2+TENT+SACUDIDAS;let feitos=0;
  let best=null;
  const step=async()=>{feitos++;progress(`Melhorando a ordem… ${Math.min(99,Math.round(feitos/TOTAL*100))}%`);await new Promise(r=>setTimeout(r,25))};
  const tryOrd=ord=>{const r=localSearch(ord,V,S0,C,O,T0+SEGURO);if(!best||r.cost<best.cost-1e-6)best=r};
  tryOrd(greedyBlocks(V,S0,C,O,null));await step();
  if(cent){const h=hilbertOrder(cent);tryOrd(h);await step();tryOrd(h.slice().reverse());await step()}
  // outras tentativas, começando de ordens diferentes
  const R=rng(17);
  for(let k=0;k<TENT;k++){tryOrd(greedyBlocks(V,S0,C,O,R));await step()}
  // "sacudidas" na melhor ordem (troca de pedaços de lugar) e melhora de novo
  for(let k=0;k<SACUDIDAS&&best.ord.length>=8&&performance.now()-T0<SEGURO;k++){
    const n=best.ord.length,p=[1+Math.floor(R()*(n-3))];p.push(p[0]+1+Math.floor(R()*(n-p[0]-2)));p.push(p[1]+1+Math.floor(R()*(n-p[1]-1)));
    const o=best.ord;tryOrd(o.slice(0,p[0]).concat(o.slice(p[1],p[2]),o.slice(p[0],p[1]),o.slice(p[2])));await step();
  }
  return best;
}
// conferência: pares de paradas a até 60 m uma da outra cuja posição na ordem difere em mais de 3
// E em que a rota saiu para longe (alguma parada no meio a mais de 150 m das duas) e voltou depois.
// (Num trecho com muitas entregas juntas, numa passada só, é normal vizinhas ficarem a 4+ posições.)
function foraDeSequencia(seq){
  const out=[];
  for(let i=0;i<seq.length;i++)for(let j=i+4;j<seq.length;j++){
    const a=seq[i],b=seq[j];if(a.aprox||b.aprox)continue;
    const d=m2(a.c[0],a.c[1],b.c[0],b.c[1]);if(d>PERTO)continue;
    let saiu=false;for(let k=i+1;k<j&&!saiu;k++){const x=seq[k];if(x.c&&m2(x.c[0],x.c[1],a.c[0],a.c[1])>150&&m2(x.c[0],x.c[1],b.c[0],b.c[1])>150)saiu=true}
    if(saiu)out.push({i:i+1,j:j+1,d:Math.round(d)});
  }
  return out;
}
function bestDirs(order,optsOf,S0,C,O){
  // programação dinâmica: para cada parada escolhe o sentido (lado) que dá o menor custo total
  let prev=optsOf[order[0]].map(o=>({o,c:S0[o],p:null}));const hist=[prev];
  for(let k=1;k<order.length;k++){
    const cur=optsOf[order[k]].map(o=>{let b=null;for(const q of prev){const c=q.c+C[q.o*O+o];if(!b||c<b.c)b={o,c,p:q}}return b});
    hist.push(cur);prev=cur;
  }
  let end=prev[0];for(const q of prev)if(q.c<end.c)end=q;
  const choice=[];for(let q=end;q;q=q.p)choice.unshift(q.o);
  return {cost:end.c,choice};
}
function costOf(order,optsOf,S0,C,O){
  let prev=optsOf[order[0]].map(o=>S0[o]);
  for(let k=1;k<order.length;k++){const po=optsOf[order[k-1]],no=optsOf[order[k]];const cur=new Array(no.length).fill(Infinity);
    for(let i=0;i<po.length;i++)for(let j=0;j<no.length;j++){const c=prev[i]+C[po[i]*O+no[j]];if(c<cur[j])cur[j]=c}prev=cur}
  return Math.min(...prev);
}
function improve(order,optsOf,S0,C,O,ms){
  const t0=performance.now();let best=costOf(order,optsOf,S0,C,O),n=order.length,changed=true;
  while(changed&&performance.now()-t0<ms){
    changed=false;
    // mover um bloco de 1 a 3 paradas para outro lugar
    for(let len=1;len<=3&&!changed;len++)for(let i=0;i+len<=n&&!changed;i++){
      const blk=order.slice(i,i+len),rest=order.slice(0,i).concat(order.slice(i+len));
      for(let j=0;j<=rest.length;j++){if(j===i)continue;const cand=rest.slice(0,j).concat(blk,rest.slice(j));const c=costOf(cand,optsOf,S0,C,O);if(c<best-1e-6){order=cand;best=c;changed=true;break}}
      if(performance.now()-t0>ms)break;
    }
    // inverter um pedaço da ordem
    for(let i=0;i<n-1&&!changed;i++){for(let j=i+1;j<n;j++){const cand=order.slice(0,i).concat(order.slice(i,j+1).reverse(),order.slice(j+1));const c=costOf(cand,optsOf,S0,C,O);if(c<best-1e-6){order=cand;best=c;changed=true;break}}if(performance.now()-t0>ms)break}
  }
  return order;
}

// ---------- planilha otimizada → paradas ----------
function readStops(aoa){
  aoa=aoa.filter(r=>r&&r.some(c=>String(c??'').trim()!==''));
  if(aoa.length<2)return {err:'A planilha está vazia.'};
  const H=aoa[0].map(h=>RO.norm(h));
  const ix=k=>H.findIndex(h=>h===k);
  const iQ=ix('qtd pacotes'),iLa=ix('latitude'),iLo=ix('longitude'),iAd=H.findIndex(h=>h==='destination address'||h.startsWith('endereco')&&h!=='endereco completo'&&h!=='enderecos originais');
  if(iQ<0||iLa<0||iLo<0)return {err:'Essa não é a planilha otimizada pelo app. Primeiro use “Corrigir planilha”, lá em cima, e depois escolha aqui o arquivo que termina em “-otimizada.xlsx”.'};
  const iOrd=ix('ordem');
  const stops=aoa.slice(1).map((r,i)=>{
    const la=parseFloat(String(r[iLa]??'').replace(',','.')),lo=parseFloat(String(r[iLo]??'').replace(',','.'));
    const addr=String(r[iAd]??'');
    return {i,row:r,c:isFinite(la)&&isFinite(lo)&&la&&lo?[la,lo]:null,tok:RO.streetTokens(addr.split(',')[0]||'')};
  });
  return {header:aoa[0],iOrd,stops};
}

// ---------- organizar ----------
let lastOut=null,lastName='rota';
async function organizar(aoa,name){
  rtSay('');$('rtOut').hidden=true;lastOut=null;
  const r=readStops(aoa);if(r.err){rtSay(r.err);return}
  // ponto de partida
  let start=null;
  if($('rtFromHere').checked){
    rtSay('Pegando a sua localização…');
    start=await new Promise(res=>{if(!navigator.geolocation){res(null);return}navigator.geolocation.getCurrentPosition(p=>res([p.coords.latitude,p.coords.longitude]),()=>res(null),{enableHighAccuracy:true,timeout:15000,maximumAge:60000})});
    if(!start){rtSay('Não consegui pegar a sua localização (permissão negada ou sem sinal de GPS). Use a partida das Configurações.');return}
  }else{start=partida();if(!start){rtSay('Coloque o ponto de partida (coordenadas da sua casa) em Configurações, ou marque “Sair da minha localização agora”.');return}}
  rtSay('Carregando o mapa das ruas…');
  let B;try{B=await loadMap()}catch(e){rtSay('Não consegui abrir o mapa das ruas. Abra o app uma vez com internet para ele ficar guardado.');return}
  const g=buildGraph(B);G=g;
  const bad=g.trechos.map((t,i)=>t.err?`“${sentidos[i].rua}”: ${t.err}`:'').filter(Boolean);
  // encaixa as paradas nas ruas
  const optsOf=[],opts=[],inMap=[],outMap=[];
  for(const s of r.stops){
    // sem GPS: usa o meio da rua com o mesmo nome (posição aproximada), se ela existir no mapa
    if(!s.c&&s.tok.length){const c=streetMiddle(B,s.tok);if(c){s.c=c;s.aprox=true}}
    const sn=s.c&&snap(B,g,s.c,s.tok);
    if(!sn){outMap.push(s);continue}
    s.seg=sn.s;s.segT=sn.t;s.chain=B.chain[sn.s];
    s.optIdx=sn.opts.map(o=>{opts.push(o);return opts.length-1});inMap.push(s);
  }
  if(!inMap.length){rtSay('Nenhuma parada da planilha caiu dentro do mapa de Paiçandu e Água Boa.');return}
  inMap.forEach((s,k)=>optsOf[k]=s.optIdx);
  const st=snap(B,g,start,null);if(!st){rtSay('O ponto de partida fica longe das ruas do mapa (Paiçandu e Água Boa). Confira as coordenadas em Configurações.');return}
  // blocos: paradas do mesmo trecho de rua (entre duas esquinas) e paradas a até 60 m uma da outra
  // + paradas da MESMA rua a até 300 m uma da outra (mesmo com esquinas no meio): a rua é feita numa passada só.
  // Os blocos não passam de 12 paradas (senão o bloco "engole" meio bairro e o cálculo trava no celular);
  // só o mesmo trecho entre duas esquinas fica sempre junto.
  const n=inMap.length,par=[...Array(n).keys()],sz=new Int32Array(n).fill(1),fnd=x=>{while(par[x]!==x)x=par[x]=par[par[x]];return x};
  const uni=(a,b,force)=>{a=fnd(a);b=fnd(b);if(a===b)return;if(!force&&sz[a]+sz[b]>MAX_BLOCO)return;par[b]=a;sz[a]+=sz[b]};
  const wName=s=>{const nm=B.names[B.ways[B.segW[s.seg]][0]]||'';return RO.norm(nm)};
  const links=[];
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const a=inMap[i],b=inMap[j],d=m2(a.c[0],a.c[1],b.c[0],b.c[1]);
    if(a.chain===b.chain)links.push([0,d,i,j]);else if(d<=PERTO)links.push([1,d,i,j]);else if(d<=MESMA_RUA&&wName(a)&&wName(a)===wName(b))links.push([2,d,i,j])}
  links.sort((x,y)=>x[0]-y[0]||x[1]-y[1]);
  for(const [k,,i,j] of links)uni(i,j,k===0);
  const bIdx=new Map(),blocks=[],blockOf=new Int32Array(n);
  for(let i=0;i<n;i++){const rt=fnd(i);if(!bIdx.has(rt)){bIdx.set(rt,blocks.length);blocks.push([])}const b=bIdx.get(rt);blocks[b].push(i);blockOf[i]=b}
  const chainBlocks=new Map();inMap.forEach((s,i)=>{let l=chainBlocks.get(s.chain);if(!l)chainBlocks.set(s.chain,l=new Set());l.add(blockOf[i])});
  const optStop=new Int32Array(opts.length);inMap.forEach((s,k)=>s.optIdx.forEach(o=>optStop[o]=k));
  // matriz de custos entre os lados das paradas (metros + 500 m por retorno + 250 m por rua de outro bloco atravessada)
  const O=opts.length,C=new Float64Array(O*O),Mm=new Float64Array(O*O),Um=new Int32Array(O*O),S0=new Float64Array(O),S0m=new Float64Array(O),S0u=new Int32Array(O);
  S0.fill(Infinity);
  for(const so of st.opts){search(B,g,so.a,so.t,P_RET);for(let o=0;o<O;o++){const v=costTo2(B,g,so.a,so.t,opts[o].a,opts[o].t);if(!isFinite(v[0]))continue;const c=v[0]+PASSA*passados(B,g,so.a,v[3],-1,blockOf[optStop[o]],chainBlocks);if(c<S0[o]){S0[o]=c;S0m[o]=v[1];S0u[o]=v[2]}}}
  for(let p=0;p<O;p++){
    if(p%15===0){rtSay(`Calculando caminhos… ${Math.round(p/O*100)}%`);await new Promise(r=>setTimeout(r,25))}
    search(B,g,opts[p].a,opts[p].t,P_RET);const bp=blockOf[optStop[p]];
    for(let o=0;o<O;o++){const v=costTo2(B,g,opts[p].a,opts[p].t,opts[o].a,opts[o].t);const bo=blockOf[optStop[o]];
      C[p*O+o]=isFinite(v[0])?v[0]+(bo===bp?0:PASSA*passados(B,g,opts[p].a,v[3],bp,bo,chainBlocks)):Infinity;Mm[p*O+o]=v[1];Um[p*O+o]=v[2]}
  }
  // cada bloco é feito inteiro, numa passada só
  rtSay('Montando a ordem…');await new Promise(r=>setTimeout(r,25));
  const posKey=k=>{const s=inMap[k];return chainPos(B,s.seg,s.segT)};
  const V=blocks.map(ks=>{
    const sameChain=ks.every(k=>inMap[k].chain===inMap[ks[0]].chain);
    let key=posKey;
    if(!sameChain){ // direção principal do bloco (para ordenar as paradas de um lado ao outro)
      let mx=0,my=0;ks.forEach(k=>{mx+=inMap[k].c[1];my+=inMap[k].c[0]});mx/=ks.length;my/=ks.length;
      let sxx=0,syy=0,sxy=0;ks.forEach(k=>{const x=inMap[k].c[1]-mx,y=inMap[k].c[0]-my;sxx+=x*x;syy+=y*y;sxy+=x*y});
      const ang=0.5*Math.atan2(2*sxy,sxx-syy),cx=Math.cos(ang),cy=Math.sin(ang);
      key=k=>(inMap[k].c[1]-mx)*cx+(inMap[k].c[0]-my)*cy;
    }
    const near=(a,b)=>{const p=inMap[a],q=inMap[b];return !p.aprox&&!q.aprox&&m2(p.c[0],p.c[1],q.c[0],q.c[1])<=PERTO};
    return blockVariants(ks,optsOf,C,O,key,near,k=>wName(inMap[k]));
  });
  {const m=new Map();for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const a=blockOf[i],b=blockOf[j];if(a===b||inMap[i].aprox||inMap[j].aprox)continue;
    if(m2(inMap[i].c[0],inMap[i].c[1],inMap[j].c[0],inMap[j].c[1])<=PERTO){const k=Math.min(a,b)+':'+Math.max(a,b);m.set(k,(m.get(k)||0)+1)}}
   NEAR_PAIRS=[...m].map(([k,w])=>{const [a,b]=k.split(':').map(Number);return [a,b,w]})}
  const cent=blocks.map(ks=>{let a=0,b=0;ks.forEach(k=>{a+=inMap[k].c[0];b+=inMap[k].c[1]});return [a/ks.length,b/ks.length]});
  const sol=await solveBlocks(V,S0,C,O,rtSay,cent);
  const ev=evalBlocks(sol.ord,V,S0,C,O,true);
  const order=[],choice=[];ev.vars.forEach(v=>{order.push(...v.seq);choice.push(...v.ch)});
  const statsCh=ch=>{let m=S0m[ch[0]],u=S0u[ch[0]];for(let k=1;k<ch.length;k++){m+=Mm[ch[k-1]*O+ch[k]];u+=Um[ch[k-1]*O+ch[k]]}return {km:m/1000,ret:u,ok:isFinite(m)}};
  const our=statsCh(choice);
  // comparação: a ordem da Shopee (como veio na planilha)
  const shop=[...Array(n).keys()],resS=bestDirs(shop,optsOf,S0,C,O),theirs=statsCh(resS.choice);
  // conferência: paradas a até 60 m uma da outra cuja ordem difere em mais de 3
  const fora=foraDeSequencia(order.map(k=>inMap[k]));
  // planilha na nova ordem (coluna "Ordem" na frente; as outras colunas como estavam)
  const keep=r.header.map((h,i)=>i).filter(i=>i!==r.iOrd);
  const rows=[...order.map(k=>inMap[k]),...outMap];
  lastOut=[['Ordem',...keep.map(i=>r.header[i])],...rows.map((s,k)=>[k+1,...keep.map(i=>s.row[i]??'')])];
  lastName=String(name||'rota').replace(/\.[^.]+$/,'').replace(/-otimizada$/,'')+'-rota.xlsx';
  // resumo
  $('rtOut').hidden=false;
  $('rtStops').textContent=rows.length;$('rtKm').textContent=our.ok?our.km.toFixed(1).replace('.',','):'?';$('rtRet').textContent=our.ok?our.ret:'?';
  $('rtFora').textContent=fora.length;
  $('rtForaList').textContent=fora.length?'Paradas deixadas para trás (a rota passou perto, foi embora e voltou depois): '+fora.slice(0,15).map(f=>`${f.i} e ${f.j} (${f.d} m)`).join(' · ')+(fora.length>15?' …':''):'Nenhuma parada ficou para trás: a rota não sai para longe e volta depois para buscar parada que estava ao lado.';
  const info=[];
  if(theirs.ok)info.push(`Na ordem da Shopee seriam ${theirs.km.toFixed(1).replace('.',',')} km e ${theirs.ret} retorno${theirs.ret===1?'':'s'}.`);
  if(our.ok&&our.ret)info.push(`Retorno só onde não tem outro jeito (rua sem saída) ou onde evita mais de 500 m de volta.`);
  const aprox=inMap.filter(s=>s.aprox).length;
  if(aprox)info.push(`${aprox} parada${aprox>1?'s':''} sem GPS ${aprox>1?'foram colocadas':'foi colocada'} no meio da rua com o mesmo nome (posição aproximada).`);
  if(outMap.length)info.push(`${outMap.length} parada${outMap.length>1?'s':''} sem GPS ou fora do mapa de Paiçandu/Água Boa ficaram no fim da lista: confira.`);
  if(bad.length)info.push('Trecho com sentido preferido que não achei no mapa: '+bad.join(' · '));
  $('rtInfo').textContent=info.join(' ');
  rtSay('');
  window.__rotaDebug={order,choice,opts,inMap,our,theirs,fora,blocks,g,B,Um,Mm,O,S0u,startOpts:st.opts}; // para conferência
}
$('rtFile').addEventListener('change',async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  rtSay('Lendo a planilha…');
  try{
    const buf=await f.arrayBuffer(),u=new Uint8Array(buf),isZip=u[0]===0x50&&u[1]===0x4B;
    const aoa=isZip?await RO.readXlsx(buf):RO.readCsv(new TextDecoder().decode(u));
    await organizar(aoa,f.name);
  }catch(err){rtSay('Não consegui ler esse arquivo. Escolha a planilha “-otimizada.xlsx” que o app gerou.')}
});
const rtBlob=()=>RO.writeXlsx(lastOut,lastOut[0].map((h,i)=>i===0?8:/destination address/i.test(h)?44:/notas|complementos/i.test(h)?36:14));
$('rtDl').addEventListener('click',()=>{
  if(!lastOut)return;
  const url=URL.createObjectURL(rtBlob()),a=document.createElement('a');a.href=url;a.download=lastName;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  rtSay('Planilha baixada: '+lastName+' (procure em Downloads).');
});
$('rtSh').addEventListener('click',async()=>{
  if(!lastOut)return;
  const file=new File([rtBlob()],lastName,{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  try{await navigator.share({files:[file],title:'Rota organizada'})}catch(e){if(e&&e.name!=='AbortError')rtSay('Não deu para compartilhar daqui. Use “Baixar”.')}
});
try{const t=new File([''],'a.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});if(!(navigator.canShare&&navigator.canShare({files:[t]})))$('rtSh').hidden=true}catch(e){$('rtSh').hidden=true}

// ---------- Configurações: ponto de partida ----------
function drawPartida(){const c=partida();$('ptCoord').value=c?fmt(c):''}
$('ptSave').addEventListener('click',()=>{
  const t=$('ptCoord').value.trim();
  if(!t){try{localStorage.removeItem(KEY_PART)}catch(e){}ptSay('Ponto de partida apagado deste celular.');return}
  const c=parseCoord(t);if(!c){ptSay('Não entendi as coordenadas. Cole como o Google Maps mostra, por exemplo: -23.4521, -52.0533');return}
  RO.lsSet(KEY_PART,{c});drawPartida();ptSay('Ponto de partida salvo só neste celular: '+fmt(c));
});
$('ptHere').addEventListener('click',()=>{
  if(!navigator.geolocation){ptSay('Este celular não oferece localização.');return}
  ptSay('Pegando a sua localização…');
  navigator.geolocation.getCurrentPosition(p=>{$('ptCoord').value=fmt([p.coords.latitude,p.coords.longitude]);ptSay('Localização preenchida. Confira e toque em “Salvar partida”.')},()=>ptSay('Não consegui pegar a localização (permissão negada ou sem sinal).'),{enableHighAccuracy:true,timeout:15000});
});
drawPartida();

// ---------- trechos com sentido preferido: lista + mapa simples ----------
function drawSent(){
  $('seN').textContent=sentidos.length;
  $('seList').innerHTML=sentidos.map((e,i)=>`<li><span>${RO.esc(e.rua)}<small>só no sentido: de ${RO.esc(e.de)} → até ${RO.esc(e.ate)}${e.obs?' · '+RO.esc(e.obs):''}</small></span><span class="lbtn"><button data-m="${i}">Ver no mapa</button><button data-i="${i}">Apagar</button></span></li>`).join('')||'<li class="hint">Nenhum trecho.</li>';
}
$('seList').addEventListener('click',async ev=>{
  const m=ev.target.closest('button[data-m]'),d=ev.target.closest('button[data-i]');
  if(d){const [x]=sentidos.splice(+d.dataset.i,1);saveSent();drawSent();$('seMap').innerHTML='';seSay('Apagado: '+x.rua);return}
  if(m){seSay('Abrindo o mapa…');try{const B=await loadMap();drawMap(B,sentidos[+m.dataset.m])}catch(e){seSay('Não consegui abrir o mapa das ruas. Abra o app uma vez com internet.')}}
});
$('seAdd').addEventListener('click',async()=>{
  const e={rua:$('seRua').value.trim(),de:$('seDe').value.trim(),ate:$('seAte').value.trim(),obs:''};
  if(!e.rua||!e.de||!e.ate){seSay('Preencha a rua, onde começa e onde termina (as ruas que cruzam).');return}
  let B;try{B=await loadMap()}catch(err){seSay('Não consegui abrir o mapa das ruas. Abra o app uma vez com internet.');return}
  const r=resolveTrecho(B,e);if(r.err){seSay('Não salvei: '+r.err+'.');return}
  sentidos.push(e);saveSent();drawSent();$('seRua').value=$('seDe').value=$('seAte').value='';
  drawMap(B,e);seSay(`Salvo: ${e.rua}, de ${e.de} até ${e.ate} (${Math.round(r.d)} m). Confira no mapa abaixo.`);
});
$('seReset').addEventListener('click',()=>{const have=new Set(sentidos.map(x=>RO.norm(x.rua+'|'+x.de+'|'+x.ate)));let n=0;for(const e of SENT_DEFAULT)if(!have.has(RO.norm(e.rua+'|'+e.de+'|'+e.ate))){sentidos.push({...e});n++}saveSent();drawSent();seSay(n?'Trecho inicial recolocado.':'O trecho inicial já está na lista.')});
// mapa simples: as ruas em volta, o trecho marcado em laranja com setas no sentido permitido
function drawMap(B,e){
  const r=resolveTrecho(B,e);if(r.err){$('seMap').innerHTML='';seSay('Não achei no mapa: '+r.err+'.');return}
  const pts=[];r.segs.forEach(([s])=>{pts.push(B.segA[s],B.segB[s])});
  let la0=Infinity,la1=-Infinity,lo0=Infinity,lo1=-Infinity;for(const n of pts){la0=Math.min(la0,B.lat[n]);la1=Math.max(la1,B.lat[n]);lo0=Math.min(lo0,B.lon[n]);lo1=Math.max(lo1,B.lon[n])}
  const pad=0.0025;la0-=pad;la1+=pad;lo0-=pad;lo1+=pad;
  const k=Math.cos((la0+la1)/2*Math.PI/180),W=400,Hh=Math.max(260,Math.min(520,W*(la1-la0)/((lo1-lo0)*k)));
  const X=lon=>((lon-lo0)/(lo1-lo0)*W).toFixed(1),Y=lat=>((la1-lat)/(la1-la0)*Hh).toFixed(1);
  const inBox=n=>B.lat[n]>=la0&&B.lat[n]<=la1&&B.lon[n]>=lo0&&B.lon[n]<=lo1;
  let bg='';for(let s=0;s<B.S;s++){const a=B.segA[s],b=B.segB[s];if(!inBox(a)&&!inBox(b))continue;bg+=`M${X(B.lon[a])} ${Y(B.lat[a])}L${X(B.lon[b])} ${Y(B.lat[b])}`}
  let hi='',ar='';r.segs.forEach(([s,dir],i)=>{const a=dir?B.segB[s]:B.segA[s],b=dir?B.segA[s]:B.segB[s];hi+=`M${X(B.lon[a])} ${Y(B.lat[a])}L${X(B.lon[b])} ${Y(B.lat[b])}`;if(i%2===0)ar+=`<line x1="${X(B.lon[a])}" y1="${Y(B.lat[a])}" x2="${X(B.lon[b])}" y2="${Y(B.lat[b])}" stroke="#e4572e" stroke-width="5" marker-end="url(#seta)"/>`});
  const s0=r.start,e0=r.end;
  // texto do lado de dentro do mapa (não corta na borda)
  const lbl=(n,txt)=>{const x=+X(B.lon[n]),y=+Y(B.lat[n]),right=x>W-170;return `<text x="${right?x-10:x+10}" y="${y+4}" font-size="13" fill="currentColor"${right?' text-anchor="end"':''}>${txt}</text>`};
  $('seMap').innerHTML=`<svg viewBox="0 0 ${W} ${Hh.toFixed(0)}" role="img" aria-label="Mapa do trecho ${RO.esc(e.rua)}"><defs><marker id="seta" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#e4572e"/></marker></defs>`+
    `<path d="${bg}" stroke="#9aa3b2" stroke-width="2" fill="none" stroke-linecap="round"/>`+
    `<path d="${hi}" stroke="#e4572e" stroke-width="5" fill="none" stroke-linecap="round"/>${ar}`+
    `<circle cx="${X(B.lon[s0])}" cy="${Y(B.lat[s0])}" r="7" fill="#1f7a4d"/>${lbl(s0,'começo: '+RO.esc(e.de))}`+
    `<circle cx="${X(B.lon[e0])}" cy="${Y(B.lat[e0])}" r="7" fill="#b42318"/>${lbl(e0,'fim: '+RO.esc(e.ate))}</svg>`+
    `<p class="hint">Em laranja: o trecho da ${RO.esc(e.rua)} (${Math.round(r.d)} m). As setas mostram o único sentido em que a rota vai andar ali. Mapa: © colaboradores do OpenStreetMap.</p>`;
  seSay('');
}
drawSent();
window.__rota={loadMap,resolveTrecho,organizar,sentidos:()=>sentidos,search,costTo,cfg:(o)=>{({P_RET=P_RET,PASSA=PASSA,MESMA_RUA=MESMA_RUA,W_FORA=W_FORA,W_VOLTA=W_VOLTA,W_NEAR=W_NEAR}=o)}}; // para testes
})();
