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
const KEY_PART='rotasPartida',KEY_SENT='rotasSentidos',KEY_SLIDER='rotasAjuste';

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
  return {N,lat,lon,S,segA:Int32Array.from(segA),segB:Int32Array.from(segB),segW:Int32Array.from(segW),len,ways:d.ruas,names:d.nomes,wayTok,nodeSegs,grid,cell,fonte:d.fonte,baixado:d.baixado};
}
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
  return opts.length?{opts,d:o.d,s:o.s}:null;
}

// meio de uma rua pelo nome (para parada sem GPS): só se o nome bater com UMA rua do mapa
function streetMiddle(B,tok){
  const ways=new Set();for(let k=0;k<B.ways.length;k++)if(B.wayTok[k].length&&RO.nameMatch(tok,B.wayTok[k]))ways.add(B.names[B.ways[k][0]]);
  if(ways.size!==1)return null;
  const nm=[...ways][0];let sLa=0,sLo=0,n=0;
  for(const w of B.ways)if(B.names[w[0]]===nm)for(const i of w[3]){sLa+=B.lat[i];sLo+=B.lon[i];n++}
  return n?[sLa/n,sLo/n]:null;
}
// ---------- ordem: menor custo (km + retornos), escolhendo de que lado passar em cada parada ----------
function sliderP(v){return 4000*Math.pow(100/4000,v/100)} // 0 = menos retornos (4 km de “castigo” por retorno) … 100 = menos km (0,1 km)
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
  const P=sliderP(+$('rtSlider').value);
  // encaixa as paradas nas ruas
  const optsOf=[],opts=[],inMap=[],outMap=[];
  for(const s of r.stops){
    // sem GPS: usa o meio da rua com o mesmo nome (posição aproximada), se ela existir no mapa
    if(!s.c&&s.tok.length){const c=streetMiddle(B,s.tok);if(c){s.c=c;s.aprox=true}}
    const sn=s.c&&snap(B,g,s.c,s.tok);
    if(!sn){outMap.push(s);continue}
    s.optIdx=sn.opts.map(o=>{opts.push(o);return opts.length-1});inMap.push(s);
  }
  if(!inMap.length){rtSay('Nenhuma parada da planilha caiu dentro do mapa de Paiçandu e Água Boa.');return}
  inMap.forEach((s,k)=>optsOf[k]=s.optIdx);
  const st=snap(B,g,start,null);if(!st){rtSay('O ponto de partida fica longe das ruas do mapa (Paiçandu e Água Boa). Confira as coordenadas em Configurações.');return}
  // matriz de custos entre os lados das paradas
  const O=opts.length,C=new Float64Array(O*O),Mm=new Float64Array(O*O),Um=new Int32Array(O*O),S0=new Float64Array(O),S0m=new Float64Array(O),S0u=new Int32Array(O);
  S0.fill(Infinity);
  for(const so of st.opts){search(B,g,so.a,so.t,P);for(let o=0;o<O;o++){const v=costTo(B,g,P,so.a,so.t,opts[o].a,opts[o].t);if(v[0]<S0[o]){S0[o]=v[0];S0m[o]=v[1];S0u[o]=v[2]}}}
  for(let p=0;p<O;p++){
    if(p%15===0){rtSay(`Calculando caminhos… ${Math.round(p/O*100)}%`);await new Promise(r=>setTimeout(r,0))}
    search(B,g,opts[p].a,opts[p].t,P);
    for(let o=0;o<O;o++){const v=costTo(B,g,P,opts[p].a,opts[p].t,opts[o].a,opts[o].t);C[p*O+o]=v[0];Mm[p*O+o]=v[1];Um[p*O+o]=v[2]}
  }
  // ordem inicial: sempre a parada mais "barata" a seguir; depois melhora
  rtSay('Montando a ordem…');await new Promise(r=>setTimeout(r,0));
  const n=inMap.length,used=new Uint8Array(n);let order=[],cur=null;
  for(let k=0;k<n;k++){
    let bj=-1,bo=-1,bc=Infinity;
    for(let j=0;j<n;j++){if(used[j])continue;for(const o of optsOf[j]){const c=cur==null?S0[o]:C[cur*O+o];if(c<bc){bc=c;bj=j;bo=o}}}
    if(bj<0){bj=used.indexOf(0);bo=optsOf[bj][0]} // sem caminho conhecido: pega a próxima da lista
    used[bj]=1;order.push(bj);cur=bo;
  }
  order=improve(order,optsOf,S0,C,O,4000);
  const res=bestDirs(order,optsOf,S0,C,O);
  const stats=(ord,ch)=>{let m=S0m[ch[0]],u=S0u[ch[0]];for(let k=1;k<ord.length;k++){m+=Mm[ch[k-1]*O+ch[k]];u+=Um[ch[k-1]*O+ch[k]]}return {km:m/1000,ret:u,ok:isFinite(m)}};
  const our=stats(order,res.choice);
  // comparação: a ordem da Shopee (como veio na planilha)
  const shop=[...Array(n).keys()],resS=bestDirs(shop,optsOf,S0,C,O),theirs=stats(shop,resS.choice);
  // planilha na nova ordem (coluna "Ordem" na frente; as outras colunas como estavam)
  const keep=r.header.map((h,i)=>i).filter(i=>i!==r.iOrd);
  const rows=[...order.map(k=>inMap[k]),...outMap];
  lastOut=[['Ordem',...keep.map(i=>r.header[i])],...rows.map((s,k)=>[k+1,...keep.map(i=>s.row[i]??'')])];
  lastName=String(name||'rota').replace(/\.[^.]+$/,'').replace(/-otimizada$/,'')+'-rota.xlsx';
  // resumo
  $('rtOut').hidden=false;
  $('rtStops').textContent=rows.length;$('rtKm').textContent=our.ok?our.km.toFixed(1).replace('.',','):'?';$('rtRet').textContent=our.ok?our.ret:'?';
  const info=[];
  if(theirs.ok)info.push(`Na ordem da Shopee seriam ${theirs.km.toFixed(1).replace('.',',')} km e ${theirs.ret} retorno${theirs.ret===1?'':'s'}.`);
  const aprox=inMap.filter(s=>s.aprox).length;
  if(aprox)info.push(`${aprox} parada${aprox>1?'s':''} sem GPS ${aprox>1?'foram colocadas':'foi colocada'} no meio da rua com o mesmo nome (posição aproximada).`);
  if(outMap.length)info.push(`${outMap.length} parada${outMap.length>1?'s':''} sem GPS ou fora do mapa de Paiçandu/Água Boa ficaram no fim da lista: confira.`);
  if(bad.length)info.push('Trecho com sentido preferido que não achei no mapa: '+bad.join(' · '));
  $('rtInfo').textContent=info.join(' ');
  rtSay('');
  window.__rotaDebug={order,choice:res.choice,opts,inMap,our,theirs,g,B,Um,Mm,O,S0u,startOpts:st.opts}; // para conferência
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
// ajuste "menos retornos … menos km" (guardado no celular)
{const v=RO.lsGet(KEY_SLIDER);if(typeof v==='number')$('rtSlider').value=v;$('rtSlider').addEventListener('change',()=>RO.lsSet(KEY_SLIDER,+$('rtSlider').value))}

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
window.__rota={loadMap,resolveTrecho,organizar,sentidos:()=>sentidos,search,costTo,sliderP}; // para testes
})();
