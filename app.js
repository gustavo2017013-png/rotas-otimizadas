{
// ===== leitor/gravador de planilha sem internet =====
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(b){let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return(c^0xFFFFFFFF)>>>0}
const unxml=s=>String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(m,e)=>e[0]==='#'?String.fromCodePoint(e[1]==='x'||e[1]==='X'?parseInt(e.slice(2),16):+e.slice(1)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[e.toLowerCase()]);
const toxml=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'');

async function unzip(buf){
  const u=new Uint8Array(buf),dv=new DataView(buf),files={};
  let e=-1;for(let i=u.length-22;i>=Math.max(0,u.length-70000);i--)if(dv.getUint32(i,true)===0x06054b50){e=i;break}
  if(e<0)throw new Error('zip');
  const n=dv.getUint16(e+10,true);let p=dv.getUint32(e+16,true);const dec=new TextDecoder();
  for(let k=0;k<n;k++){
    if(dv.getUint32(p,true)!==0x02014b50)break;
    const m=dv.getUint16(p+10,true),cs=dv.getUint32(p+20,true),nl=dv.getUint16(p+28,true),xl=dv.getUint16(p+30,true),cl=dv.getUint16(p+32,true),lo=dv.getUint32(p+42,true);
    const name=dec.decode(u.subarray(p+46,p+46+nl));
    const ds=lo+30+dv.getUint16(lo+26,true)+dv.getUint16(lo+28,true);
    files[name]={m,data:u.subarray(ds,ds+cs)};
    p+=46+nl+xl+cl;
  }
  return async name=>{
    const f=files[name]||files[Object.keys(files).find(k=>k.toLowerCase()===name.toLowerCase())];if(!f)return null;
    let out=f.data;
    if(f.m===8)out=new Uint8Array(await new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    return dec.decode(out);
  };
}
const tagRe=(t,flags='g')=>new RegExp(`<(?:\\w+:)?${t}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${t}>)`,flags);
const texts=x=>[...String(x||'').matchAll(tagRe('t'))].map(m=>unxml(m[1]||'')).join('');
const colNum=r=>{let n=0;for(const ch of r.replace(/\d+/g,''))n=n*26+ch.toUpperCase().charCodeAt(0)-64;return n-1};

async function readXlsx(buf){
  const get=await unzip(buf);
  let path='xl/worksheets/sheet1.xml';
  const wb=await get('xl/workbook.xml'),rels=await get('xl/_rels/workbook.xml.rels');
  if(wb&&rels){
    const sh=wb.match(/<(?:\w+:)?sheet\b[^>]*>/);const id=sh&&(sh[0].match(/r:id="([^"]+)"/)||[])[1];
    const rel=id&&[...rels.matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)].map(m=>m[0]).find(r=>r.includes(`Id="${id}"`));
    const tg=rel&&(rel.match(/Target="([^"]+)"/)||[])[1];
    if(tg)path=tg.startsWith('/')?tg.slice(1):'xl/'+tg.replace(/^\.\//,'');
  }
  const ssx=await get('xl/sharedStrings.xml');
  const ss=ssx?[...ssx.matchAll(tagRe('si'))].map(m=>texts((m[1]||'').replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g,''))):[];
  const xml=await get(path);if(!xml)throw new Error('sheet');
  const aoa=[];
  for(const rm of xml.matchAll(tagRe('row'))){
    const head=rm[0].match(/^<[^>]*>/)[0];const rn=(head.match(/\br="(\d+)"/)||[])[1];
    const ri=rn?+rn-1:aoa.length;const row=[];let ci=0;
    for(const cm of String(rm[1]||'').matchAll(tagRe('c'))){
      const ch=cm[0].match(/^<[^>]*>/)[0];const r=(ch.match(/\br="([A-Z]+\d*)"/i)||[])[1];if(r)ci=colNum(r);
      const t=(ch.match(/\bt="(\w+)"/)||[])[1]||'n';const inner=cm[1]||'';
      const v=(inner.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)||[])[1];
      let val='';
      if(t==='s')val=ss[+v]??'';else if(t==='inlineStr')val=texts(inner);else if(t==='b')val=v==='1'?'VERDADEIRO':'FALSO';else val=v==null?'':unxml(v);
      row[ci]=val;ci++;
    }
    for(let i=0;i<row.length;i++)if(row[i]==null)row[i]='';
    aoa[ri]=row;
  }
  for(let i=0;i<aoa.length;i++)if(!aoa[i])aoa[i]=[];
  return aoa;
}
function readCsv(text){
  text=text.replace(/^﻿/,'');
  const first=text.split(/\r?\n/)[0]||'';const d=(first.match(/;/g)||[]).length>(first.match(/,/g)||[]).length?';':(first.includes('\t')?'\t':',');
  const out=[];let row=[],f='',q=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(q){if(c==='"'){if(text[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
    else if(c==='"')q=true;else if(c===d){row.push(f);f=''}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(f);out.push(row);row=[];f=''}
    else f+=c;
  }
  if(f||row.length){row.push(f);out.push(row)}
  return out;
}
function zip(entries){
  const enc=new TextEncoder(),parts=[],cd=[];let off=0;
  for(const [name,str] of entries){
    const nm=enc.encode(name),data=enc.encode(str),crc=crc32(data);
    const h=new DataView(new ArrayBuffer(30));
    h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x0800,true);h.setUint16(8,0,true);h.setUint16(10,0,true);h.setUint16(12,0x21,true);
    h.setUint32(14,crc,true);h.setUint32(18,data.length,true);h.setUint32(22,data.length,true);h.setUint16(26,nm.length,true);h.setUint16(28,0,true);
    parts.push(new Uint8Array(h.buffer),nm,data);
    const c=new DataView(new ArrayBuffer(46));
    c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x0800,true);c.setUint16(10,0,true);c.setUint16(12,0,true);c.setUint16(14,0x21,true);
    c.setUint32(16,crc,true);c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,nm.length,true);c.setUint32(42,off,true);
    cd.push(new Uint8Array(c.buffer),nm);
    off+=30+nm.length+data.length;
  }
  const cdSize=cd.reduce((t,a)=>t+a.length,0);
  const e=new DataView(new ArrayBuffer(22));
  e.setUint32(0,0x06054b50,true);e.setUint16(8,entries.length,true);e.setUint16(10,entries.length,true);e.setUint32(12,cdSize,true);e.setUint32(16,off,true);
  return new Blob([...parts,...cd,new Uint8Array(e.buffer)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
function colName(i){let s='';i++;while(i){const m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=Math.floor((i-1)/26)}return s}
// amarelas: números das linhas (0 = cabeçalho) que saem com a linha inteira pintada de amarelo (Atenção PNR)
function writeXlsx(aoa,widths,amarelas){
  const Y=amarelas instanceof Set?amarelas:new Set(amarelas||[]);
  const rows=aoa.map((r,ri)=>{const am=ri>0&&Y.has(ri),st=am?' s="2"':'';return `<row r="${ri+1}"${am?' s="2" customFormat="1"':''}>`+r.map((v,ci)=>{
    const ref=colName(ci)+(ri+1),s=String(v??'');
    if(ri>0&&typeof v==='number')return `<c r="${ref}"${st}><v>${v}</v></c>`;
    if(ri>0&&/^-?\d{1,9}$/.test(s))return `<c r="${ref}"${st}><v>${s}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${ri===0?' s="1"':st}><is><t xml:space="preserve">${toxml(s)}</t></is></c>`;
  }).join('')+'</row>'}).join('');
  const cols=widths?`<cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>`:'';
  return zip([
    ['[Content_Types].xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Paradas" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/></cellXfs></styleSheet>'],
    ['xl/worksheets/sheet1.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData></worksheet>`]
  ]);
}
// ===== fim =====

const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=s=>String(s??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();

const FIELDS=[
  ['seq','Sequência',['sequence','sequencia','ordem','seq','posicao','order']],
  ['stop','Parada (Stop)',['stop','parada','paradas']],
  ['addr','Endereço',['destination address','endereco','address','logradouro','rua','destino']],
  ['num','Número',['numero','number','n']],
  ['comp','Complemento',['complemento','complement','address 2','apto']],
  ['bairro','Bairro',['bairro','neighborhood','district']],
  ['city','Cidade',['city','cidade','municipio']],
  ['cep','CEP',['zipcode','cep','postal','zip']],
  ['code','Código do pacote',['spx tn','tracking','rastreio','codigo','pedido','order id','tn','at id']],
  ['name','Destinatário',['recipient','destinatario','nome','cliente','name']],
  ['lat','Latitude',['latitude','lat']],
  ['lon','Longitude',['longitude','lng','lon']]
];

let rows=[],headers=[],map={},stops=[],fname='rota',srcName='';

function say(t){const m=$('msg');m.textContent=t;m.style.display=t?'block':'none'}

function guess(){
  map={};const used=new Set();
  for(const [k,,keys] of FIELDS){
    let best=-1,score=0;
    headers.forEach((h,i)=>{
      if(used.has(i))return;const n=norm(h);
      keys.forEach((kw,j)=>{const s=(n===kw?100:(kw.length>2&&n.includes(kw))?60:0)-j;if(s>score){score=s;best=i}});
    });
    if(best>=0&&score>0){map[k]=best;used.add(best)}
  }
}


const val=(r,k)=>map[k]==null?'':String(r[map[k]]??'').trim();

function seqOf(r){const v=val(r,'seq');const n=parseFloat(v.replace(',','.'));return v!==''&&!isNaN(n)?n:null}
// sequência juntada: "12, 13"; pacotes sem sequência: "+" (a letra da casa, A/B, vai para as Notas)
function seqLabel(s){
  const nums=[...new Set(s.items.map(seqOf).filter(n=>n!=null))].sort((a,b)=>a-b);
  const plus=s.items.filter(r=>seqOf(r)==null).length;
  return [...nums.map(String),...Array(plus).fill('+')].join(', ');
}
function coord(r){const a=parseFloat(val(r,'lat').replace(',','.')),b=parseFloat(val(r,'lon').replace(',','.'));return isNaN(a)||isNaN(b)||(!a&&!b)?null:[a,b]}
function dist(p,q){if(!p||!q)return Infinity;const dy=(p[0]-q[0])*110540,dx=(p[1]-q[1])*111320*Math.cos(p[0]*Math.PI/180);return Math.hypot(dx,dy)}
// ===== regra de agrupamento: uma linha por endereço (mesma rua + mesmo número) =====
// A coluna Stop NÃO agrupa: a Shopee põe casas vizinhas com números diferentes na mesma Stop.
const STREET_TYPES=/\b(rua|r|avenida|av|avda|travessa|trav|tv|alameda|al|estrada|estr|est|rodovia|rod|praca|pca|pc|largo|lgo|viela|beco)\b/g;
const NUM_RE=/^(?:n[º°o]?\.?\s*)?(\d+)\s*([a-z])?(?![\p{L}\d])/iu;
// acha o número da casa: primeiro trecho (depois da rua) que começa com número; o que vem depois é ignorado.
// O número é SÓ a parte com algarismos ("2188B" → 2188); a letra vai para as Notas.
function findNum(a){
  const parts=String(a).split(/[,;]|\s[-–]\s/);
  for(let i=1;i<parts.length;i++){
    const m=parts[i].trim().match(NUM_RE);
    if(m)return {street:parts.slice(0,i).join(' - '),num:m[1].replace(/^0+(?=\d)/,'')};
  }
  const m=String(a).match(/^(.*?\p{L}.*?)[\s,]+(?:n[º°o]?\.?\s*)?(\d+)\s*([a-z])?(?![\p{L}\d])/iu);
  return m?{street:m[1],num:m[2].replace(/^0+(?=\d)/,'')}:null;
}
// trecho do nome que é bairro ("Av Silvio Alves - Jd Pioneiro") ou a cidade: não faz parte do nome da rua
const BAIRRO_RE=/^(jd|jardim|vila|vl|parque|pq|conj|conjunto|residencial|res|centro|zona|bairro|distrito|loteamento|lot|chacara|chacaras|condominio|cond)\b/;
function stripBairro(st,r){
  const segs=String(st).split(/\s[-–]\s/);if(segs.length<2)return String(st);
  const b=norm(val(r,'bairro')),c=norm(val(r,'city'));
  const keep=[segs[0],...segs.slice(1).filter(x=>{const n=norm(x);return n&&!BAIRRO_RE.test(n)&&n!==b&&n!==c&&!isDistrict(x)})];
  return keep.join(' - ');
}
// nome da cidade escrito antes da rua: "Paiçandu Anízio Monteschio, 697" → "Anízio Monteschio, 697"
function stripCityPrefix(a,r){
  const s=String(a),first=s.split(',')[0];
  for(const cn of new Set([norm(val(r,'city')),cityNorm(val(r,'city'))])){
    if(!cn)continue;const nw=cn.split(' ').length,words=first.trim().split(/\s+/);
    if(words.length>nw&&norm(words.slice(0,nw).join(' '))===cn){
      const rest=words.slice(nw).join(' ').replace(/^[\s\-–:,]+/,'');
      if(/\p{L}{2,}/u.test(rest))return rest+s.slice(first.length);
    }
  }
  return s;
}
// ===== distrito Água Boa escrito no lugar da rua =====
// "Água Boa, 286, Rua Mandaguari"        → "Rua Mandaguari, 286"
// "Avenida ipiranga - Agua boa, 211, Casa" → "Avenida ipiranga, 211, Casa"
// Vale para o endereço exportado, o agrupamento e a comparação com os endereços cadastrados.
const isDistrict=p=>/^(distrito( de)? )?agua boa$/.test(norm(p));
// a rua que vem depois do número é aceita se tiver tipo de via com nome ("Rua Mandaguari")
// ou se for uma rua cadastrada nas listas ("Mandaguari") — assim "Casa", "Fundos" etc. nunca viram rua
const DISTRICT_FIRST=/^\s*(?:distrito\s+(?:de\s+)?)?[aá]gua\s+boa\s*[,;\-–]?\s*(?:n[º°o]?\.?\s*)?(\d+\s*[a-z]?)(?![\p{L}\d])\s*[,;\-–]?\s*(.+)$/iu;
function looksLikeStreet(via){
  const n=norm(via);if(!n||isDistrict(via))return false;
  if(HAS_TYPE.test(n)&&n.split(' ').length>=2)return true;
  const t=streetTokens(via);if(!t.length)return false;
  try{return [...mine,...shared.entries].some(e=>{const et=streetTokens(e.rua);return et.length&&sameStreet(t,et,new Set(),'fix')})}catch(e){return false}
}
function fixDistrict(a){
  const s=String(a??'');
  // distrito antes do número e a rua depois: "Água Boa, 286, Rua Mandaguari", "Agua boa 286 rua mandaguari",
  // "Água Boa, 286 - Rua Mandaguari", "Água Boa,286,Mandaguari" (Mandaguari cadastrada)
  const m=s.match(DISTRICT_FIRST);
  if(m){
    const rest=m[2].split(','),via=rest[0].trim();
    if(looksLikeStreet(via))return [via,m[1].trim(),...rest.slice(1)].join(',');
  }
  const parts=s.split(',');
  // "- Água Boa" / "Água Boa" colado no nome da rua (antes do número)
  if(parts.length>=2&&!isDistrict(parts[0])){
    const st=parts[0].replace(/\s*[-–]\s*(?:distrito\s+(?:de\s+)?)?[aá]gua\s+boa\s*$/iu,'').replace(/^\s*(?:distrito\s+(?:de\s+)?)?[aá]gua\s+boa\s*[-–]\s*/iu,'');
    if(st!==parts[0]&&/\p{L}/u.test(st))return [st,...parts.slice(1)].join(',');
  }
  return String(a??'');
}
const addrOf=r=>fixDistrict(stripCityPrefix(val(r,'addr'),r));
// número da casa: só os algarismos ("335 A", "2188B", "197-B" → 335, 2188, 197)
function houseNum(r){
  const n=val(r,'num');
  if(n){const m=norm(n).match(/\d+/);if(m)return m[0].replace(/^0+(?=\d)/,'')}
  const f=findNum(addrOf(r));return f?f.num:'';
}
const houseDigits=houseNum;
// cidade para comparar: sem acento/maiúscula; Água Boa é distrito de Paiçandu
const cityNorm=v=>{const n=norm(v);return n==='agua boa'?'paicandu':n};
const cityOf=r=>cityNorm(val(r,'city'));
const NOT_SHOPEE='Essa planilha não está no formato da Shopee. Confira se baixou o arquivo certo.';
// ===== quando duas linhas são a MESMA parada (mesmo número e mesma cidade são sempre obrigatórios) =====
//  - nome igual depois de normalizar → junta (mesmo com GPS um pouco diferente)
//  - nome igual só com erro de digitação ou com palavra faltando → junta se o GPS estiver a até 150 m
//  - nome bem diferente, mas GPS a até 25 m e o mesmo primeiro nome → junta (ex.: "Av Silvio Barros, 1010" e "Av Silvio Alves - Jd Pioneiro, 1010")
//  - primeiro nome diferente nunca junta ("Dr Anísio Monteschio" x "Marcelo Monteschio"; "Darcy" x "Arthur Zirondi")
//  - CEP e bairro não contam; número diferente nunca junta, mesmo com a mesma coordenada
const GROUP_TYPO_M=150,GROUP_NEAR_M=25;
function sameStop(x,y){
  if(x.k&&x.k===y.k)return true;
  if(!x.n)return false; // sem número: só junta com nome igual
  if(!x.t.length||!y.t.length)return false;
  const d=dist(x.g,y.g);
  if(d<=GROUP_TYPO_M&&nameMatch(x.t,y.t))return true;
  if(d<=GROUP_NEAR_M&&wordCost(x.t[0],y.t[0])>=0)return true;
  return false;
}
function group(){
  // o app reconhece sozinho as colunas da planilha da Shopee; sem endereço e sequência, não é a planilha certa
  if(map.addr==null||map.seq==null){stops=[];$('out').hidden=true;say(NOT_SHOPEE);return}
  say('');
  // 1) junta as linhas da mesma parada (comparando só dentro do mesmo número + mesma cidade)
  const par=rows.map((_,i)=>i);
  const find=i=>{while(par[i]!==i){par[i]=par[par[i]];i=par[i]}return i};
  const union=(i,j)=>{const a=find(i),b=find(j);if(a!==b)par[Math.max(a,b)]=Math.min(a,b)};
  // sem número: mesma rua + mesmo texto no lugar do número ("sem n, Rcc solução ambiental" = "s/n, RCC Solucao Ambiental")
  const info=rows.map(r=>{const t=streetTokens(streetOf(r)),n=houseNum(r);return {t,n,g:coord(r),k:(n?[...t].sort().join(' '):[...t].sort().join(' ')+'|'+refTokens(rowRefText(r)).join(' '))}});
  const buckets={};
  rows.forEach((r,i)=>{if(!info[i].k&&!info[i].t.length)return;const b=cityOf(r)+'#'+info[i].n;(buckets[b]=buckets[b]||[]).push(i)});
  for(const b in buckets){const ids=buckets[b];for(let p=0;p<ids.length;p++)for(let q=p+1;q<ids.length;q++)if(sameStop(info[ids[p]],info[ids[q]]))union(ids[p],ids[q])}
  const byRoot=new Map();let lastSeq=0;
  rows.forEach((r,i)=>{
    const sq=seqOf(r);if(sq!=null)lastSeq=sq;
    const g=find(i);let s=byRoot.get(g);
    if(!s){s={key:'G'+g,items:[],r,fallback:lastSeq+0.5+i*1e-6};byRoot.set(g,s)}
    s.items.push(r);
  });
  stops=[...byRoot.values()];
  // 2) ordem: menor sequência do endereço
  for(const s of stops){
    let best=null;for(const r of s.items){const q=seqOf(r);if(q!=null&&(best==null||q<seqOf(best)))best=r}
    if(best){s.r=best;s.pos=seqOf(best)}else s.extra=true;
  }
  // 3) endereço só com pacotes "+": linha própria logo depois da parada mais próxima
  stops.filter(s=>s.extra).forEach((s,j)=>{
    const c=coord(s.r);let near=null,bestD=Infinity;
    for(const t of stops){if(t.extra)continue;for(const x of t.items){const d=dist(coord(x),c);if(d<bestD){bestD=d;near=t}}}
    s.pos=near?near.pos+0.5+j*1e-6:s.fallback;
  });
  stops.sort((a,b)=>a.pos-b.pos);
  stops.forEach((s,i)=>{s.n=i+1;s.id=s.key;s.label=seqLabel(s)});
  render();
}
// colunas repetidas (ex.: Bairro): se for a mesma coisa escrita diferente, mostra uma só
function merged(s,c){
  if(c===map.seq)return s.label;
  if(c===map.lat||c===map.lon)return String(s.r[c]??'');
  const seen=new Set(),v=[];
  // coluna Stop: números inteiros ("1", não "1.0"); Stops diferentes juntos sem repetir: "3, 4"
  const fix=c===map.stop?(x=>x.replace(/^(-?\d+)[.,]0+$/,'$1')):(x=>x);
  for(const r of s.items){const x=fix(String(r[c]??'').trim()),k=norm(x)||x;if(x&&!seen.has(k)){seen.add(k);v.push(x)}}
  if(c===map.stop)v.sort((a,b)=>(parseFloat(a)||0)-(parseFloat(b)||0));
  return v.join(c===map.code||c===map.stop?', ':' / ');
}


// ===== partes do endereço: rua, número e complemento (o que vem depois do número) =====
const UFS=new Set('ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to'.split(' '));
const STATES=new Set(['acre','alagoas','amapa','amazonas','bahia','ceara','distrito federal','espirito santo','goias','maranhao','mato grosso','mato grosso do sul','minas gerais','para','paraiba','parana','pernambuco','piaui','rio de janeiro','rio grande do norte','rio grande do sul','rondonia','roraima','santa catarina','sao paulo','sergipe','tocantins','brasil','brazil']);
const isNA=n=>!n||/^(n a|na|null|undefined|sem complemento|nenhum)$/.test(n);
// pedaço do endereço que é só cidade / estado / CEP / "N/A" (não é complemento)
function placeTest(r){
  const city=norm(val(r,'city')),cep=val(r,'cep').replace(/\D/g,'');
  const placeTok=new Set([...city.split(' '),...[...STATES].join(' ').split(' '),...UFS].filter(Boolean));
  return p=>{
    const n=norm(p),d=String(p).replace(/\D/g,'');
    if(isNA(n))return true;
    if((cep&&d===cep&&!/[a-z]/.test(n))||/^\d{5}\s?-?\s?\d{3}$/.test(String(p).trim()))return true;
    if((city&&n===city)||STATES.has(n)||UFS.has(n))return true;
    const t=n.split(' ');
    return (city&&n.includes(city)||[...STATES].some(s=>s.length>3&&n.includes(s)))&&t.every(x=>placeTok.has(x)||x===cep);
  };
}
function addrParts(r){
  const a=String(addrOf(r)),isPlace=placeTest(r);
  let street='',num='',rest=[];
  const parts=a.split(',');
  for(let i=1;i<parts.length;i++){
    const p=parts[i].trim(),m=p.match(NUM_RE);
    // o número é só a parte com algarismos; a letra ("2188B", "335 A") vai para o complemento/Notas
    if(m){street=parts.slice(0,i).join(',').trim();num=m[1];rest=[(m[2]?m[2].toUpperCase()+' ':'')+p.slice(m[0].length),...parts.slice(i+1)];break}
  }
  if(!num){
    const m=a.match(/^(.*?\p{L}.*?)[\s,]+(?:n[º°o]?\.?\s*)?(\d+)\s*([a-z])?(?![\p{L}\d])/iu);
    if(m){street=m[1].trim();num=m[2];rest=[(m[3]?m[3].toUpperCase():''),...a.slice(m[0].length).split(',')]}
  }
  const parsed=!!num;
  // sem número ("avenida ivai, sem n, Rcc solução ambiental"): o que vem depois da rua é a descrição
  if(!parsed)rest=parts.slice(1);
  const n=val(r,'num');if(n&&!num)num=(norm(n).match(/\d+/)||[n])[0];
  if(!street)street=parts[0].trim();
  street=stripBairro(street,r);
  const bairro=norm(val(r,'bairro'));
  // bairro não é descrição ("Jd Pioneiro"); nome de condomínio/residencial continua nas Notas
  rest=rest.map(x=>x.replace(/^[\s\-–:;.\/]+|[\s\-–:;.\/]+$/g,'').trim()).filter(x=>x&&!isSN(x)&&!isPlace(x)&&!/^(jd|jardim|vila|vl|parque|pq|bairro|zona|distrito)\b/.test(norm(x))&&norm(x)!==bairro);
  // "335 A, Casa A": a letra sozinha some quando o complemento já diz "Casa A"
  if(rest.length>1&&/^[a-z]$/i.test(rest[0])&&rest.slice(1).some(x=>new RegExp('\\bcasa\\s*'+rest[0]+'\\b','i').test(norm(x))))rest.shift();
  const c=val(r,'comp');if(c&&!isNA(norm(c))&&!rest.some(x=>norm(x)===norm(c)))rest.push(c);
  return {street:street.replace(/\s+/g,' '),num,comp:rest.join(', '),parsed};
}
// endereço sem tipo de via ganha "Rua " na frente ("Santa Isabel, 46" → "Rua Santa Isabel, 46").
// Não mexe se já começa com um tipo de via, mesmo abreviado ou escrito errado ("Ria", "Rua:", "Av", "R.").
const HAS_TYPE=/^(rua|r|ria|rau|ru|av|ave|avenida|aveninda|avda|travessa|trav|tv|alameda|al|estrada|estr|est|rodovia|rod|praca|pca|pc|largo|lgo|viela|beco)\b/;
// nunca põe "Rua" na frente do distrito ("Água Boa, 286" continua assim)
// também não põe se o texto já tem um tipo de via no meio ("Final da Rua Floraí, 323")
const VIA_INSIDE=/\b(rua|avenida|av|travessa|alameda|estrada|rodovia|praca)\b/;
const withType=st=>{const n=norm(st);return !st||HAS_TYPE.test(n)||VIA_INSIDE.test(n.replace(/,.*$/,''))||/^(distrito( de)? )?agua boa\b/.test(n)?st:'Rua '+st};
// endereço limpo da linha: rua + número, da forma mais completa entre os pacotes, sem complemento
function cleanStreet(s){
  let best=null;
  for(const r of s.items){const p=addrParts(r);if(p.num&&(!best||p.street.length>best.street.length))best=p}
  if(!best){const p=addrParts(s.r);return withType(p.street)+(isSN(houseNum(s.r))?', S/N':'')} // sem número: mantém "S/N"
  return withType(best.street+', '+best.num); // só o número; letra (A/B) e descrições ficam nas Notas
}
// Notas (para o Circuit): o que o cliente escreveu depois do número, em toda linha.
// Vários pacotes: sem repetir, com a quantidade. Se não der para separar o número, vai o texto original inteiro.
function notes(s){
  const list=s.items.map(r=>{
    const p=addrParts(r);
    if(p.parsed||p.num||p.comp||String(addrOf(r)).includes(','))return p.comp;
    return String(addrOf(r)).split(',').map(x=>x.trim()).filter(x=>x&&!isNA(norm(x))).join(', '); // não deu para separar: texto inteiro
  });
  if(s.items.length===1)return list[0];
  const order=[],count={},disp={};let none=0;
  for(const c of list){const k=norm(c);if(!k){none++;continue}if(!(k in count)){count[k]=0;disp[k]=c;order.push(k)}count[k]++}
  if(!order.length)return '';
  // alguns pacotes sem descrição: "Casa (2) · sem complemento (1)"
  return [...order.map(k=>`${disp[k]} (${count[k]})`),...(none?[`sem complemento (${none})`]:[])].join(' · ');
}
// "Apto 12 (1) · Apto 34 (2) · sem complemento (1)"; um pacote só: só o complemento dele
function complements(s){
  const list=s.items.map(r=>addrParts(r).comp);
  if(s.items.length===1)return list[0];
  const order=[],count={},disp={};let none=0;
  for(const c of list){const k=norm(c);if(!k){none++;continue}if(!(k in count)){count[k]=0;disp[k]=c;order.push(k)}count[k]++}
  if(!order.length)return '';
  return [...order.map(k=>`${disp[k]} (${count[k]})`),...(none?[`sem complemento (${none})`]:[])].join(' · ');
}
// endereço que vai para o Circuit: rua + número + a descrição do cliente depois do número, como na planilha da Shopee.
// O Circuit mostra essa descrição na linha cinza embaixo do endereço ("Sobrado de esquina", "Clinica Riabilitare").
// Vários pacotes: as descrições diferentes juntas, sem repetir ("Casa A / Casa B").
function addrForCircuit(s){
  const base=cleanStreet(s),seen=new Set(),d=[];
  for(const r of s.items){const c=addrParts(r).comp,k=norm(c);if(k&&!seen.has(k)){seen.add(k);d.push(c)}}
  return d.length?base+', '+d.join(' / '):base;
}
function originals(s){
  const seen=new Set(),v=[];
  for(const r of s.items){const a=String(val(r,'addr')).trim();if(a&&!seen.has(a)){seen.add(a);v.push(a)}}
  return v.join(' / ');
}
// endereço completo (só linhas sem GPS): "Rua Floraí, 123, Água Boa, Paiçandu - PR, 87140-000"
function fullAddr(s){
  const st=cleanStreet(s);
  const r=s.r;let bairro=String(val(r,'bairro')).trim();
  let city=String(val(r,'city')).trim();
  // Água Boa é distrito de Paiçandu: no endereço completo vai "Água Boa" como bairro e Paiçandu como cidade
  if(norm(city)==='agua boa'){if(!bairro||isNA(norm(bairro)))bairro=city;city='Paiçandu'}
  let d=val(r,'cep').replace(/\D/g,'');
  if(!city||d.length!==8){ // sem as colunas: tenta achar no próprio endereço
    const isPlace=placeTest(r);
    for(const p of String(val(r,'addr')).split(',').map(x=>x.trim())){
      const n=norm(p),dd=p.replace(/\D/g,'');
      if(d.length!==8&&dd.length===8&&!/[a-z]/.test(n))d=dd;
      else if(!city&&isPlace(p)&&n&&!isNA(n)&&!STATES.has(n)&&!UFS.has(n)&&!/\d/.test(n))city=p;
    }
  }
  const cepTxt=d.length===8?d.slice(0,5)+'-'+d.slice(5):'';
  const b=bairro&&norm(bairro)!==norm(city)&&!isNA(norm(bairro))?bairro:'';
  return [st,b,(city?city+' - ':'')+'PR',cepTxt].filter(Boolean).join(', ');
}

// ===== Ajuste de GPS por ENDEREÇO cadastrado (rua + número + cidade). Não muda o agrupamento. =====
// Ordem para cada linha:
//   a) endereço exato cadastrado → coordenadas cadastradas ("endereço corrigido")
//   b) endereço da mesma rua e cidade com número próximo → "ponto esperado"; GPS da Shopee a até 300 m = mantém,
//      a mais de 300 m (ou sem GPS) = troca pelo ponto esperado ("endereço vizinho")
//   c) nada cadastrado → GPS da Shopee sem mexer.
// "Minha lista" (só neste celular) tem prioridade sobre a "Lista compartilhada" (Google Planilhas).
// NÃO existe lista de ruas, nem apagar GPS, nem nenhuma regra automática por distância do centro da rota.
const VIZ_PAR=300,VIZ_UM=100,VIZ_RAIO=300;
const PR={latMin:-26.8,latMax:-22.4,lonMin:-54.7,lonMax:-48.0};
const inPR=c=>!!c&&c[0]>=PR.latMin&&c[0]<=PR.latMax&&c[1]>=PR.lonMin&&c[1]<=PR.lonMax;
const clip=(s,n=120)=>String(s??'').replace(/[<>]/g,'').trim().replace(/\s+/g,' ').slice(0,n);
const fmtC=c=>c?`${+c[0].toFixed(7)}, ${+c[1].toFixed(7)}`:'';
const fmtDate=t=>new Date(t).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});

// coordenadas coladas do Google Maps: "-23.4521, -52.0533" (também aceita "-23,4521 -52,0533")
function parseCoord(v){
  if(Array.isArray(v))v=v.join(', ');
  const s=String(v??'').trim().replace(/[()°]/g,'');
  if(!s)return null;
  const m=s.match(/^(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/)||s.match(/^(-?\d{1,3}(?:,\d+)?)\s*(?:;|\s|,\s)\s*(-?\d{1,3}(?:,\d+)?)$/);
  if(!m)return null;
  const a=+m[1].replace(',','.'),b=+m[2].replace(',','.');
  return isFinite(a)&&isFinite(b)&&Math.abs(a)<=90&&Math.abs(b)<=180?[a,b]:null;
}
// confere um endereço (formulário, lista salva ou linha da planilha do Google). Explica o erro em português simples.
// "sem número": vazio, "S/N", "SN", "s/nº", "sem número"
const isSN=n=>/^(s ?n( o)?|sem n(umero|o)?|sem numero)?$/.test(norm(n));
function checkAddr(x){
  if(!x||typeof x!=='object')return {err:'linha vazia'};
  const rua=clip(x.rua),cidade=clip(x.cidade,60),obs=clip(x.obs,200);
  // Número: algarismos (270, 335A), vazio/"S/N", ou o TEXTO que vem no lugar do número ("Rcc solução ambiental")
  let numero=clip(x.numero,60);
  if(isSN(numero))numero=''; // número vazio ou "S/N": vale (ex.: "Correios, S/N")
  if(!streetTokens(rua).length)return {err:'falta o nome da rua'};
  if(numero&&!isHouseNum(numero)&&!/\p{L}{2,}/u.test(numero))return {err:`o número “${numero}” não é um número de casa (ex.: 270, 335A, S/N ou o nome que vem no lugar do número)`};
  if(!norm(cidade))return {err:'falta a cidade'};
  // Coordenadas: opcionais. Preenchidas = valem como endereço corrigido.
  const cTxt=Array.isArray(x.coord)?x.coord:String(x.coord??'').trim();
  let c=null;
  if(String(cTxt).trim()){
    c=parseCoord(cTxt);
    if(!c)return {err:'as coordenadas estão num formato que não entendi (cole como o Google Maps mostra: -23.4521, -52.0533)'};
    if(!inPR(c))return {err:inPR([c[1],c[0]])?'as coordenadas estão invertidas (primeiro vem a latitude, ex.: -23.45; depois a longitude, ex.: -52.05)':'as coordenadas ficam fora do Paraná'};
  }
  // Atenção (PNR): sim/não + motivo
  const pnr=simNao(x.pnr),motivo=pnr?clip(x.motivo,200):'';
  if(!c&&!obs&&!pnr)return {err:'preencha as coordenadas, a observação ou marque Atenção (PNR)'};
  return {e:{rua,numero:isHouseNum(numero)?numero.replace(/\s+/g,'').toUpperCase():numero,cidade,coord:c,obs,pnr,motivo}};
}
// "sim", "s", "x", "true", "verdadeiro", "1" = sim
const simNao=v=>v===true||/^(sim|s|x|true|verdadeiro|1|yes)$/.test(norm(v));
// número de casa de verdade (só algarismos, com ou sem letra)
const isHouseNum=n=>/^\d{1,6}\s*[a-z]?$/i.test(String(n).trim());
// cadastro com TEXTO no lugar do número ("Rcc solução ambiental")
const isRefNum=n=>!!String(n||'').trim()&&!isHouseNum(n)&&!isSN(n);
const refTokens=s=>norm(s).split(' ').filter(t=>t&&!LINK.has(t));
// a descrição de uma linha SEM número bate com o texto cadastrado no lugar do número?
// Todas as palavras do cadastro aparecem na linha (com erro de digitação de sempre), ou a linha tem 2+ palavras e todas estão no cadastro.
function refMatch(entryRef,rowText){
  const a=refTokens(entryRef),b=refTokens(rowText);if(!a.length||!b.length)return false;
  const inside=(s,l)=>{const used=new Set();return s.every(t=>{const j=l.findIndex((u,k)=>!used.has(k)&&wordCost(t,u)>=0);if(j<0)return false;used.add(j);return true})};
  return inside(a,b)||(b.length>=2&&inside(b,a));
}
// texto que veio no lugar do número numa linha sem número: "avenida ivai, sem n, Rcc solução ambiental" → "Rcc solução ambiental"
function rowRefText(r){
  const isPlace=placeTest(r);
  return String(addrOf(r)).split(',').slice(1).map(x=>x.replace(/^[\s\-–:;.\/]+|[\s\-–:;.\/]+$/g,'').trim()).filter(x=>x&&!isSN(x)&&!isPlace(x)).join(', ');
}

// ----- reconhecer a mesma rua -----
// tipo de via, títulos e palavras de ligação não contam; "S."/"Sta."/"Sto." = São/Santa/Santo
// tipos de via e títulos (com e sem abreviação): Vereador (Ver.), Prefeito (Pref.), Deputado (Dep.), Senador, Governador (Gov.),
// Presidente (Pres.), Professor/a (Prof./Profa.), Doutor/a (Dr./Dra.), Padre (Pe.), Dom, Arcebispo, Marechal (Mal.),
// Coronel (Cel.), Capitão (Cap.), Tenente (Ten.), Sargento (Sgt.), Soldado (Sd.), Engenheiro (Eng.)
const TITLES=new Set(('r rua ria rau ru av ave avenida avda al alameda tv trav travessa est estr estrada rod rodovia pc pca praca lgo largo viela beco '+
  'ver vereador pref prefeito dep deputado sen senador gov governador pres presidente prof profa professor professora dr dra d doutor doutora '+
  'pe padre dom arcebispo mal marechal cel coronel cap capitao ten tenente sgt sargento sd soldado eng engenheiro gen general frei cb cabo').split(' '));
const LINK=new Set(['de','da','do','das','dos','e']);
const SAINT=new Set(['s','sao','santo','santa','sta','sto','sto']);
const streetTokens=s=>norm(s).split(' ').filter(t=>t&&!TITLES.has(t)&&!LINK.has(t)).map(t=>SAINT.has(t)?'sao':t);
const numKey=n=>norm(n).replace(/\s+/g,'').replace(/^0+(?=\d)/,'');
const numInt=n=>{const m=String(n).match(/\d+/);return m?+m[0]:NaN};
const addrKey2=e=>cityNorm(e.cidade)+'|'+streetTokens(e.rua).join(' ')+'#'+numKey(e.numero);
// só o nome da rua (antes do número), sem bairro/cidade/referência
function streetOf(r){const a=addrOf(r);const f=findNum(a);return stripBairro(f?f.street:String(a).split(',')[0],r)}
function lev(a,b){let p=[...Array(b.length+1).keys()];for(let i=1;i<=a.length;i++){const c=[i];for(let j=1;j<=b.length;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));p=c}return p[b.length]}
// ----- comparar nomes de rua PALAVRA POR PALAVRA -----
// a) erro de digitação dentro de uma palavra: até 6 letras → 1; de 7 a 10 → 2; 11 ou mais → 3
//    ("Berlofa" = "Berloffa"; "Montesquio" = "Monteschio"; "beanco" = "Branco"; "férias" = "farias")
// b) palavra faltando é aceita se TODAS as outras baterem ("Marcelo Monteschio" = "Primo Marcelo Monteschio")
// c) uma palavra inteira diferente = ruas diferentes ("Dr Anísio Monteschio" x "Marcelo Monteschio"; "Darcy" x "Arthur Zirondi")
const wordLimit=L=>L<=2?0:L<=6?1:L<=10?2:3;
function wordCost(a,b){if(!a||!b)return -1;if(a===b)return 0;const lim=wordLimit(Math.max(a.length,b.length));if(!lim||Math.abs(a.length-b.length)>lim)return -1;const d=lev(a,b);return d<=lim?d:-1}
// devolve {cost, missing} quando é a mesma rua; null quando não é. maxTotal limita o total de letras erradas.
function nameMatch(a,b,maxTotal=Infinity){
  if(!a.length||!b.length)return null;
  const [s,l]=a.length<=b.length?[a,b]:[b,a];
  if(s.length<Math.min(2,l.length))return null; // um sobrenome sozinho ("Godoy") não basta
  const used=new Set();let cost=0;
  for(const t of s){
    let best=-1,bi=-1;
    l.forEach((u,j)=>{if(used.has(j))return;const d=wordCost(t,u);if(d>=0&&(best<0||d<best)){best=d;bi=j}});
    if(bi<0)return null; // palavra inteira diferente
    used.add(bi);cost+=best;
  }
  return cost<=maxTotal?{cost,missing:l.length-s.length}:null;
}
// endereço corrigido: regra acima; endereço vizinho: no máximo 1 letra de diferença no total
function sameStreet(addrT,entryT,common,mode='fix'){return !!nameMatch(addrT,entryT,mode==='viz'?1:Infinity)}

// ----- listas: "Meus endereços corrigidos" (este celular) e "Endereços de todos" (planilha do Google) -----
// A lista de todos é LIDA pelo CSV publicado (todo mundo, em silêncio). Só o administrador (com a chave salva
// no próprio celular) vê e edita essa lista; as mudanças vão para o Apps Script dele.
const MY_KEY='rotasMinhaLista',SH_KEY='rotasListaCompartilhada',CFG_KEY='rotasConfigLista',CITY_KEY='rotasUltimaCidade';
const ADM_KEY='rotasAdmin',QUEUE_KEY='rotasAdminFila',RECENT_KEY='rotasAdminRecentes';
const OLD_FIX='rotasEnderecosCorrigidos',OLD_STREETS=['rotasRuasGpsErrado2','rotasRuasGpsErrado'];
// link do CSV publicado da planilha de todos (preenchido pelo dono do app; não é segredo: só dá para LER)
const DEFAULT_CSV='https://docs.google.com/spreadsheets/d/e/2PACX-1vSwLpTIc0vUCEfKcDWVfWFNB6hCf6kwrVJYbECzkTtbolultHtdjQfOOVbcvFMnFkmuCwIGbsEvdpul/pub?gid=797823147&single=true&output=csv';
const lsGet=k=>{try{return JSON.parse(localStorage.getItem(k)||'null')}catch(e){return null}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){return false}};
const newId=()=>{const a=new Uint8Array(12);crypto.getRandomValues(a);return [...a].map(b=>b.toString(16).padStart(2,'0')).join('')};
let mine=(()=>{
  const v=lsGet(MY_KEY);if(Array.isArray(v))return v.map(x=>checkAddr(x).e).filter(Boolean);
  // primeira vez: os "Endereços corrigidos" antigos viram os "Meus endereços corrigidos"
  const old=lsGet(OLD_FIX);const out=Array.isArray(old)?old.map(x=>checkAddr({...x,obs:''}).e).filter(Boolean):[];
  lsSet(MY_KEY,out);return out;
})();
try{for(const k of OLD_STREETS)localStorage.removeItem(k)}catch(e){} // a lista antiga de ruas deixou de existir
const withId=(x,e)=>e?{...e,id:String(x&&x.id||'').replace(/[^\w-]/g,'').slice(0,64)}:null;
let shared=(()=>{const o=lsGet(SH_KEY);if(o&&Array.isArray(o.entries))return {at:+o.at||0,entries:o.entries.map(x=>withId(x,checkAddr(x).e)).filter(Boolean),warnings:Array.isArray(o.warnings)?o.warnings.slice(0,100).map(String):[]};return {at:0,entries:[],warnings:[]}})();
let shStatus='';
const saveMine=()=>lsSet(MY_KEY,mine);
// configurações do administrador (só neste celular): chave, endereço do Apps Script e, se quiser, outro link de CSV
function adm(){const o=lsGet(ADM_KEY)||{};return {key:String(o.key||''),script:String(o.script||''),ok:!!o.ok}}
function cfg(){const o=lsGet(CFG_KEY)||{};return {csv:String(o.csv||DEFAULT_CSV)}}
const isAdmin=()=>{const a=adm();return a.ok&&!!a.key&&!!a.script};
const isSheetUrl=u=>{try{const x=new URL(u);return x.protocol==='https:'&&x.hostname==='docs.google.com'&&x.pathname.startsWith('/spreadsheets/')}catch(e){return false}};
const isScriptUrl=u=>{try{const x=new URL(u);return x.protocol==='https:'&&x.hostname==='script.google.com'&&/^\/macros\/s\/[\w-]+\/exec$/.test(x.pathname)}catch(e){return false}};
// (só nos testes no computador: aceita endereços do próprio servidor local)
const isLocalTest=u=>location.hostname==='localhost'&&/^\/__teste\//.test(u);
const okCsvUrl=u=>isSheetUrl(u)||isLocalTest(u);
const okScriptUrl=u=>isScriptUrl(u)||isLocalTest(u);

// lê o CSV da planilha de todos. Linha ruim é ignorada (com aviso); planilha vazia/errada não apaga a última cópia boa.
function parseShared(text){
  text=String(text).replace(/^﻿/,'');
  if(/^\s*</.test(text))return {err:'o link não devolveu uma planilha (confira se ela está publicada na web como CSV)'};
  const aoa=readCsv(text);
  let h=aoa.findIndex(r=>r&&r.some(c=>String(c).trim()));
  if(h<0)return {err:'a lista de todos veio vazia'};
  const H=aoa[h].map(x=>norm(x));
  const col=(...ks)=>H.findIndex(x=>ks.some(k=>x===k||x.startsWith(k)));
  const ci={rua:col('rua'),numero:col('numero'),cidade:col('cidade'),coord:col('coordenada'),obs:col('observ'),id:col('id'),pnr:col('atencao'),motivo:col('motivo')};
  if(ci.rua<0||ci.cidade<0)return {err:'a primeira linha da planilha precisa ter as colunas Rua, Número, Cidade e Coordenadas'};
  const entries=[],warnings=[];
  for(let i=h+1;i<aoa.length;i++){
    const r=aoa[i]||[];if(!r.some(c=>String(c).trim()))continue;
    const g=k=>ci[k]>=0?r[ci[k]]??'':'';
    const c=checkAddr({rua:g('rua'),numero:g('numero'),cidade:g('cidade'),coord:g('coord'),obs:g('obs'),pnr:g('pnr'),motivo:g('motivo')});
    if(c.err)warnings.push(`Linha ${i+1}: ${c.err}.`);else entries.push(withId({id:g('id')},c.e));
  }
  if(!entries.length)return {err:warnings.length?'nenhuma linha da planilha está preenchida certo':'a lista de todos veio vazia',warnings};
  return {entries,warnings};
}
let refreshing=null;
function refreshShared(){
  const url=cfg().csv;
  if(!url||!okCsvUrl(url)){shStatus=url?'O link da lista de todos não é de uma planilha do Google.':'';drawLists();return Promise.resolve()}
  if(refreshing)return refreshing;
  shStatus='Atualizando a lista de todos…';drawLists();
  refreshing=(async()=>{
    const ctl=new AbortController(),tm=setTimeout(()=>ctl.abort(),12000);
    try{
      // só LEITURA (GET) da planilha publicada: nada da rota vai junto
      const res=await fetch(url,{method:'GET',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:ctl.signal});
      if(!res.ok)throw new Error('http '+res.status);
      const text=await res.text();
      if(text.length>3e6)throw new Error('grande');
      const r=parseShared(text);
      if(r.err){shStatus=`Não atualizei: ${r.err}.`+(shared.at?` Continuo usando a cópia de ${fmtDate(shared.at)}.`:'');if(r.warnings&&r.warnings.length)shStatus+=' '+r.warnings.slice(0,3).join(' ')}
      else{shared={at:Date.now(),entries:r.entries,warnings:r.warnings};lsSet(SH_KEY,shared);shStatus=''}
    }catch(e){
      shStatus=(navigator.onLine===false?'Sem internet':'Não consegui baixar a lista de todos agora')+(shared.at?`: usando a cópia de ${fmtDate(shared.at)}.`:'.');
    }finally{clearTimeout(tm);refreshing=null;drawLists();if(stops.length)render()}
  })();
  return refreshing;
}

// ----- modo administrador: envia mudanças para o Apps Script (fila guardada se falhar) -----
// Só a ação (adicionar/editar/apagar), o endereço cadastrado e a chave vão para o script. NUNCA dados da planilha da rota.
let queue=Array.isArray(lsGet(QUEUE_KEY))?lsGet(QUEUE_KEY):[];
// mudanças já aceitas pelo script, mostradas por 20 min até o CSV publicado atualizar
let recent=(Array.isArray(lsGet(RECENT_KEY))?lsGet(RECENT_KEY):[]).filter(o=>Date.now()-o.t<20*60*1000);
async function callScript(payload){
  const a=adm();
  if(!okScriptUrl(a.script))throw new Error('script');
  const ctl=new AbortController(),tm=setTimeout(()=>ctl.abort(),20000);
  try{
    // corpo em texto simples (o Apps Script não aceita outro tipo vindo do navegador)
    let res;
    try{res=await fetch(a.script,{method:'POST',body:JSON.stringify({...payload,chave:a.key}),credentials:'omit',referrerPolicy:'no-referrer',redirect:'follow',signal:ctl.signal})}
    catch(e){throw new Error(e&&e.name==='AbortError'?'demora':'internet')}
    const j=await res.json().catch(()=>null);
    if(!j||typeof j!=='object')throw new Error('resposta');
    return j;
  }finally{clearTimeout(tm)}
}
// motivo da falha em português simples
const FALHA={
  internet:'Sem internet: não consegui falar com o Apps Script.',
  demora:'O Apps Script demorou demais para responder (internet fraca?).',
  resposta:'O Apps Script respondeu de um jeito que o app não entende. Confira em Configurações se o endereço do Apps Script está certo e se ele está implantado para “Qualquer pessoa”.',
  script:'O endereço do Apps Script em Configurações não está certo.',
  chave:'Chave errada: o Apps Script recusou a chave de administrador. Confira a chave em Configurações.',
  versao:'O Apps Script está desatualizado: faça a atualização para a versão 3. Endereço sem coordenadas ou com Atenção (PNR) só é aceito na versão 3 (na versão antiga a Atenção e o Motivo se perdiam).'};
const falhaMsg=e=>FALHA[e&&e.message]||FALHA.internet;
// versão do Apps Script (a 3 aceita endereço sem coordenadas e a Atenção PNR); perguntada uma vez por abertura do app
let scriptVer=null;
async function versaoScript(){
  if(scriptVer!=null)return scriptVer;
  const j=await callScript({acao:'testar'});
  if(!j.ok)throw new Error(j.erro==='chave'?'chave':'resposta');
  scriptVer=+j.versao||2;return scriptVer;
}
const precisaV3=e=>!!e&&(!e.coord||!!e.pnr||!!e.motivo);
// motivo da última falha de cada endereço, mostrado no próprio cartão da lista
const ERR_KEY='rotasAdminErros';
let cardErr=(()=>{const v=lsGet(ERR_KEY);return v&&typeof v==='object'&&!Array.isArray(v)?v:{}})();
const setCardErr=(e,t)=>{if(!e)return;const k=addrKey2(e);if(t)cardErr[k]=t;else delete cardErr[k];lsSet(ERR_KEY,cardErr)};
const CARD={internet:'Ainda não foi: sem internet. O app tenta de novo sozinho.',demora:'Ainda não foi: o Apps Script demorou para responder (internet fraca?). O app tenta de novo sozinho.',
  resposta:'Ainda não foi: o Apps Script não respondeu direito. Confira o endereço dele em Configurações.',script:'Não foi: o endereço do Apps Script em Configurações não está certo.',
  chave:'Não foi: chave errada. Confira a chave em Configurações.',versao:'Não foi: o Apps Script está desatualizado. Atualize para a versão 3.'};
const cardMsg=e=>CARD[e&&e.message]||CARD.internet;
let flushing=false;
// envia a fila; quando falha, mostra o motivo (vermelho, a tela rola até a mensagem)
async function flushQueue(quieto){
  const alerta=quieto?(t,e)=>{adSay0(t);$('adMsg').classList.toggle('err',!!e)}:adAlert; // tentativa automática: não rola a tela
  if(flushing)return {busy:true};
  if(!queue.length||!isAdmin())return {refused:!isAdmin()&&!!adm().key};
  flushing=true;let sent=0,refused=false,erro='',perdeu=false;
  try{
    while(queue.length){
      const op=queue[0];
      if(op.acao!=='apagar'&&precisaV3(op.endereco)){
        let v;try{v=await versaoScript()}catch(e){if(e.message==='chave'){refused=true;setCardErr(op.endereco,CARD.chave)}else{erro=falhaMsg(e);setCardErr(op.endereco,cardMsg(e))}break}
        if(v<3){queue.shift();erro=FALHA.versao;perdeu=true;setCardErr(op.endereco,CARD.versao);continue}
      }
      let j;
      try{j=await callScript({acao:op.acao,id:op.id,endereco:op.endereco,antes:op.antes})}catch(e){erro=falhaMsg(e);setCardErr(op.endereco,cardMsg(e));break} // tenta de novo depois
      if(j.ok){queue.shift();recent.push({...op,t:Date.now()});sent++;setCardErr(op.endereco,null)}
      else if(j.erro==='chave'){refused=true;setCardErr(op.endereco,CARD.chave);break}
      else{queue.shift();perdeu=true;const t=String(j.erro||'erro').slice(0,80);
        if(/inv[aá]lido/.test(t)){scriptVer=null;if(precisaV3(op.endereco)){scriptVer=2;erro=FALHA.versao;setCardErr(op.endereco,CARD.versao)}else{erro=`O Apps Script recusou o endereço (${t}): confira rua, cidade e coordenadas.`;setCardErr(op.endereco,`Não foi: o Apps Script recusou o endereço (${t}). Confira rua, cidade e coordenadas.`)}}
        else{erro=`O Apps Script não aceitou a mudança (${t}).`;setCardErr(op.endereco,`Não foi: o Apps Script não aceitou (${t}).`)}}
    }
  }finally{
    flushing=false;lsSet(QUEUE_KEY,queue);lsSet(RECENT_KEY,recent);
    drawLists();if(stops.length)render();
    if(refused){const a=adm();lsSet(ADM_KEY,{...a,ok:false});alerta(FALHA.chave+(queue.length?' A mudança ficou guardada.':''),true)}
    else if(erro)alerta(erro+(queue.length?' A mudança ficou guardada e o app tenta de novo sozinho.':perdeu?' O endereço continua salvo neste celular.':''),true)
    else if(sent&&!queue.length)adSay('Salvo. Chega nos colegas em alguns minutos.');
  }
  return {refused,erro,sent};
}
function enqueue(op){queue.push({...op,q:Date.now()});lsSet(QUEUE_KEY,queue);drawLists();return flushQueue()}
// a mensagem do resultado já é mostrada por flushQueue; aqui só o caso de já haver um envio em andamento
const afterSend=()=>r=>{if(r&&r.busy)adSay('Já tem um envio em andamento; este vai logo em seguida.')};
setInterval(()=>{if(queue.length)flushQueue(true)},60000);
// lista de todos como o administrador vê: CSV + mudanças recentes/pendentes por cima
function sharedView(){
  let list=shared.entries.map(e=>({...e}));
  const key=e=>e.id||('k:'+addrKey2(e));
  for(const op of [...recent,...queue]){
    const k=op.id||(op.antes?'k:'+addrKey2(op.antes):'');
    const i=list.findIndex(e=>key(e)===k||(op.antes&&addrKey2(e)===addrKey2(op.antes)));
    if(op.acao==='apagar'){if(i>=0)list.splice(i,1)}
    else if(op.acao==='editar'){if(i>=0)list[i]={...op.endereco,id:op.id||list[i].id};else list.push({...op.endereco,id:op.id})}
    else if(op.acao==='adicionar'){if(!list.some(e=>e.id&&e.id===op.id))list.push({...op.endereco,id:op.id})}
  }
  return list;
}

// junta as listas: Meus endereços primeiro; da lista de todos, só o que não repete um dos meus
// (o mesmo endereço nas duas listas: vale o meu; o que estiver vazio no meu vem da lista de todos)
function allAddrs(){
  const all=isAdmin()?sharedView():shared.entries;
  const tk=new Map(all.map(e=>[addrKey2(e),e]));
  const mk=new Set(mine.map(addrKey2));
  return [...mine.map(e=>{const t=tk.get(addrKey2(e));return t?{...e,coord:e.coord||t.coord||null,obs:e.obs||t.obs||'',pnr:!!(e.pnr||t.pnr),motivo:e.motivo||t.motivo||'',src:'meus'}:{...e,src:'meus'}}),
    ...all.filter(e=>!mk.has(addrKey2(e))).map(e=>({...e,src:'todos'}))];
}
// separa por cidade e por rua; palavras repetidas entre ruas diferentes da mesma cidade não são "principais"
function buildIndex(list){
  const by={};
  for(const e of list){const c=cityNorm(e.cidade),t=streetTokens(e.rua);if(!c||!t.length)continue;const k=t.join(' ');const city=by[c]=by[c]||{streets:new Map(),common:new Set()};if(!city.streets.has(k))city.streets.set(k,{t,entries:[]});city.streets.get(k).entries.push(e)}
  for(const c in by){const cnt={};for(const {t} of by[c].streets.values())for(const w of new Set(t))cnt[w]=(cnt[w]||0)+1;by[c].common=new Set(Object.keys(cnt).filter(w=>cnt[w]>1))}
  return by;
}
const GPS_LABEL={fix:'endereço corrigido',viz:'endereço vizinho'};
function expectedPoint(entries,n){
  const nums=entries.filter(e=>e.coord&&isHouseNum(e.numero)).map(e=>({e,n:numInt(e.numero)})); // cadastros sem número ou com texto nunca entram aqui
  const eq=nums.find(x=>x.n===n);if(eq)return eq.e.coord;
  let lo=null,hi=null;
  for(const x of nums){if(x.n<n&&(!lo||x.n>lo.n))lo=x;if(x.n>n&&(!hi||x.n<hi.n))hi=x}
  if(lo&&hi&&hi.n-lo.n<=VIZ_PAR){const f=(n-lo.n)/(hi.n-lo.n);return [lo.e.coord[0]+(hi.e.coord[0]-lo.e.coord[0])*f,lo.e.coord[1]+(hi.e.coord[1]-lo.e.coord[1])*f]}
  const near=[lo,hi].filter(x=>x&&Math.abs(x.n-n)<=VIZ_UM).sort((a,b)=>Math.abs(a.n-n)-Math.abs(b.n-n))[0];
  return near?near.e.coord:null;
}
function computeGps(){
  const idx=buildIndex(allAddrs());
  const tot={fix:0,viz:0};
  // s.cad = o endereço cadastrado que bate (para a Observação e a Atenção PNR, mesmo sem coordenadas)
  // s.gps = só quando o cadastro tem coordenadas (e a planilha tem colunas de GPS)
  const achou=(s,ex)=>{s.cad=ex;if(ex.coord&&map.lat!=null&&map.lon!=null){s.gps={tipo:'fix',coord:ex.coord,src:ex.src};tot.fix++}};
  for(const s of stops){
    s.gps=null;s.cad=null;
    for(const r of s.items){
      const city=idx[cityOf(r)];if(!city)continue;
      if(isDistrict(streetOf(r)))continue; // "Água Boa" sozinho não é nome de rua: não compara nem calcula vizinho
      const t=streetTokens(streetOf(r)),nk=numKey(houseNum(r));
      const streets=[...city.streets.values()];
      const entries=streets.filter(st=>sameStreet(t,st.t,city.common,'fix')).flatMap(st=>st.entries); // tolerância do endereço exato
      if(!entries.length)continue;
      if(!nk){
        // linha SEM número: primeiro o cadastro com o mesmo texto no lugar do número ("Rcc solução ambiental");
        // depois o cadastro S/N da rua (ex.: "Correios, S/N")
        const ref=rowRefText(r);
        const ex=(ref&&entries.find(e=>isRefNum(e.numero)&&refMatch(e.numero,ref)))||entries.find(e=>!numKey(e.numero));
        if(ex){achou(s,ex);break}
        continue;
      }
      // a) endereço exato (cadastro com o mesmo número)
      const ex=entries.find(e=>numKey(e.numero)&&numKey(e.numero)===nk);
      if(ex){achou(s,ex);break}
      // (regra do "endereço vizinho" DESLIGADA a pedido: em ruas com numeração fora de ordem, como a Av. Ivaí,
      //  ela trocava o GPS certo da Shopee pelo ponto de um número vizinho. Só o endereço EXATO é corrigido.)
    }
    // b) nada cadastrado para esse endereço exato: GPS da Shopee sem mexer
  }
  return tot;
}

// ----- tela -----
const sayIn=id=>t=>{const m=$(id);m.textContent=t;m.style.display=t?'block':'none'};
const mySay=sayIn('myMsg'),cfSay=sayIn('cfMsg'),adSay0=sayIn('adMsg');
const adSay=t=>{adSay0(t);$('adMsg').classList.remove('err')};
// mensagem que precisa ser vista (erro do envio): vermelha e a tela rola até ela
const adAlert=(t,err)=>{adSay0(t);const m=$('adMsg');m.classList.toggle('err',!!err);if(t)m.scrollIntoView({block:'center',behavior:'smooth'})};
const numTxt=n=>n||'S/N';
// linha de detalhe do cadastro: cidade · coordenadas · observação; e a etiqueta amarela de Atenção (PNR)
const cadSmall=e=>[e.cidade,e.coord?fmtC(e.coord):'sem coordenadas',e.obs].filter(Boolean).map(esc).join(' · ')+(e.pnr?`<em class="pnrtxt">Atenção PNR${e.motivo?': '+esc(e.motivo):''}</em>`:'');
const pnrTag=e=>e.pnr?'<span class="tag pnr">Atenção</span>':'';
const itemHtml=(e,i,btns)=>`<li><span>${esc(e.rua)}, ${esc(numTxt(e.numero))} ${pnrTag(e)}<small>${cadSmall(e)}</small></span>${btns?`<span class="lbtn"><button data-e="${i}" aria-label="Editar ${esc(e.rua)}">Editar</button><button data-i="${i}" aria-label="Apagar ${esc(e.rua)}">Apagar</button></span>`:''}</li>`;
let myEdit=-1,adEdit=null,adCache=[];
function drawLists(){
  // meus endereços (todo mundo)
  $('myN').textContent=mine.length;
  $('myList').innerHTML=mine.map((e,i)=>itemHtml(e,i,true)).join('')||'<li class="hint">Nenhum endereço corrigido neste celular.</li>';
  $('myCopy').disabled=!mine.length;
  // administrador: UMA lista só (os meus + os de todos), cada um com etiqueta; os colegas continuam só com "Meus endereços corrigidos"
  const admin=isAdmin();
  $('admin').hidden=!admin;$('mylist').hidden=admin;
  {const rt=$('rota');if(rt)rt.hidden=!admin} // "Organizar rota": só no app do administrador, por enquanto
  $('cadT').textContent=(admin?'3':'2')+'. Cadastrar endereços'; // sem a parte 2, o cadastro vira a parte 2
  if(!admin)return;
  adCache=adminItems();
  const loc=adCache.filter(x=>!x.todos).length;
  $('adPush').hidden=!loc;$('adPush').textContent=loc===1?'Enviar o endereço “Só neste celular” para todos':`Enviar os ${loc} endereços “Só neste celular” para todos`;
  $('adN').textContent=adCache.length;
  $('shInfo').textContent=shared.at?`Lista de todos atualizada em ${fmtDate(shared.at)}, ${shared.entries.length} endereço${shared.entries.length===1?'':'s'}.`:(cfg().csv?'A lista de todos ainda não foi baixada.':'O link da lista de todos ainda não foi colocado no app.');
  const st=$('shMsg');st.textContent=shStatus;st.style.display=shStatus?'block':'none';
  $('shWarnD').hidden=!shared.warnings.length;
  $('shWarnS').textContent=`${shared.warnings.length} linha${shared.warnings.length===1?'':'s'} da planilha ignorada${shared.warnings.length===1?'':'s'} (toque para ver o motivo)`;
  $('shWarn').innerHTML=shared.warnings.map(w=>`<li>${esc(w)}</li>`).join('');
  $('adVer').hidden=!(scriptVer!=null&&scriptVer<3);
  const qn=queue.length,q=$('adQueue');q.textContent=qn?`${qn} mudança${qn>1?'s':''} esperando internet para ser enviada${qn>1?'s':''}. O app tenta de novo sozinho.`:'';q.style.display=qn?'block':'none';
  const s=norm($('adSearch').value);
  const shown=adCache.map((x,i)=>[x,i]).filter(([x])=>!s||norm(`${x.e.rua} ${x.e.numero} ${x.e.cidade} ${x.e.obs} ${x.e.pnr?'atencao pnr '+x.e.motivo:''}`).includes(s));
  $('adList').innerHTML=shown.map(([x,i])=>{
    const e=x.e,tag=x.pend?'<span class="tag pend">Pendente de envio</span>':x.todos?'<span class="tag all">Todos</span>':'<span class="tag loc">Só neste celular</span>';
    const send=!x.todos?`<button data-s="${i}">Enviar para todos</button>`:'';
    const del=adConfirm===i?`<button class="danger" data-i="${i}">Confirmar: apagar</button>`:`<button data-i="${i}" aria-label="Apagar ${esc(e.rua)}">Apagar</button>`;
    const ce=cardErr[addrKey2(e)];
    return `<li><span>${esc(e.rua)}, ${esc(numTxt(e.numero))} ${tag}${pnrTag(e)}<small>${cadSmall(e)}</small>${ce?`<b class="cerr">${esc(ce)}</b>`:''}</span><span class="lbtn">${send}<button data-e="${i}" aria-label="Editar ${esc(e.rua)}">Editar</button>${del}</span></li>`;
  }).join('')||`<li class="hint">${s?'Nada encontrado.':'Nenhum endereço corrigido ainda.'}</li>`;
}
// lista única do administrador: endereços de todos (com as mudanças pendentes) + os que estão só neste celular
let adConfirm=-1;
function adminItems(){
  const view=sharedView(),vk=new Set(view.map(addrKey2));
  const pend=e=>queue.some(op=>(op.id&&e.id&&op.id===e.id&&op.acao!=='apagar')||(op.endereco&&addrKey2(op.endereco)===addrKey2(e)));
  const items=view.map(e=>({e,todos:true,pend:pend(e),mi:mine.findIndex(m=>addrKey2(m)===addrKey2(e))}));
  mine.forEach((m,i)=>{if(!vk.has(addrKey2(m)))items.push({e:m,todos:false,pend:false,mi:i})});
  return items;
}
const lastCity=()=>{try{return localStorage.getItem(CITY_KEY)||'Paiçandu'}catch(e){return 'Paiçandu'}};
const rememberCity=c=>{try{localStorage.setItem(CITY_KEY,c)}catch(e){}};
// formulário genérico (meus endereços / endereços de todos)
const F=p=>({rua:$(p+'Rua'),num:$(p+'Num'),city:$(p+'City'),coord:$(p+'Coord'),obs:$(p+'Obs'),pnr:$(p+'Pnr'),motivo:$(p+'Motivo'),title:$(p+'FormT'),save:$(p+'Save'),cancel:$(p+'Cancel')});
const motivoVis=p=>{const f=F(p);f.motivo.closest('label').hidden=!f.pnr.checked};
function formReset(p){const f=F(p);f.title.textContent='Adicionar endereço';f.save.textContent='Adicionar';f.cancel.hidden=true;for(const k of ['rua','num','coord','obs','motivo'])f[k].value='';f.pnr.checked=false;motivoVis(p);f.city.value=lastCity();if(p==='ad'){$('adAll').checked=true;$('adAllWarn').hidden=true}}
function formFill(p,e,title){const f=F(p);f.rua.value=e.rua;f.num.value=e.numero||'';f.city.value=e.cidade;f.coord.value=fmtC(e.coord);f.obs.value=e.obs||'';f.pnr.checked=!!e.pnr;f.motivo.value=e.motivo||'';motivoVis(p);f.title.textContent=title;f.save.textContent='Salvar';f.cancel.hidden=false;f.rua.scrollIntoView({block:'center'});f.coord.focus()}
const formRead=p=>{const f=F(p);return checkAddr({rua:f.rua.value,numero:f.num.value,cidade:f.city.value,coord:f.coord.value,obs:f.obs.value,pnr:f.pnr.checked,motivo:f.motivo.value})};
for(const p of ['my','ad'])F(p).pnr.addEventListener('change',()=>{motivoVis(p);if(F(p).pnr.checked)F(p).motivo.focus()});
// texto do cadastro na mensagem de "salvo"
const cadMsg=e=>[e.coord?fmtC(e.coord):'',e.obs?'obs.: '+e.obs:'',e.pnr?'ATENÇÃO PNR'+(e.motivo?' - '+e.motivo:''):''].filter(Boolean).join(' · ');
// meus endereços corrigidos
function saveMineForm(){
  const c=formRead('my');if(c.err){mySay('Não salvei: '+c.err+'.');return}
  const e=c.e;
  if(mine.some((x,i)=>i!==myEdit&&addrKey2(x)===addrKey2(e))){mySay('Esse endereço já está na sua lista. Toque em Editar nele para mudar.');return}
  const editing=myEdit>=0;
  if(editing)mine[myEdit]=e;else mine.push(e);
  saveMine();rememberCity(e.cidade);myEdit=-1;formReset('my');drawLists();
  mySay(`${editing?'Salvo':'Adicionado'}: ${e.rua}, ${numTxt(e.numero)} (${e.cidade}) → ${cadMsg(e)}`);
  if(stops.length)render();
}
$('mySave').addEventListener('click',saveMineForm);
$('myCancel').addEventListener('click',()=>{myEdit=-1;formReset('my');mySay('')});
for(const id of ['myRua','myNum','myCity','myCoord','myObs','myMotivo'])$(id).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();saveMineForm()}});
$('myList').addEventListener('click',e=>{
  const ed=e.target.closest('button[data-e]'),rm=e.target.closest('button[data-i]');
  if(ed){const i=+ed.dataset.e;myEdit=i;formFill('my',mine[i],`Editando: ${mine[i].rua}, ${numTxt(mine[i].numero)}`);mySay('');return}
  if(rm){const i=+rm.dataset.i;const [gone]=mine.splice(i,1);if(myEdit===i){myEdit=-1;formReset('my')}else if(myEdit>i)myEdit--;saveMine();drawLists();mySay(`Apagado: ${gone.rua}, ${numTxt(gone.numero)} (${gone.cidade})`);if(stops.length)render()}
});
// "Copiar para enviar": uma linha por endereço, colunas separadas por tabulação (cola certinho no Google Planilhas)
$('myCopy').addEventListener('click',async()=>{
  const t=mine.map(e=>[e.rua,numTxt(e.numero),e.cidade,fmtC(e.coord),e.obs||'','',e.pnr?'Sim':'',e.motivo||''].map(v=>String(v).replace(/[\t\r\n]+/g,' ')).join('\t')).join('\n');
  let ok=false;
  try{await navigator.clipboard.writeText(t);ok=true}catch(e){
    try{const ta=document.createElement('textarea');ta.value=t;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();ok=document.execCommand('copy');ta.remove()}catch(err){}
  }
  mySay(ok?`${mine.length} endereço${mine.length===1?'':'s'} copiado${mine.length===1?'':'s'}. Cole no WhatsApp e mande para o Gustavo incluir para todos.`:'Não deu para copiar automaticamente neste celular.');
});
// lista única do administrador. "Valer para todos" (marcado por padrão): salva neste celular E envia para a lista de todos.
// Desmarcado: fica só neste celular. Editar/apagar um endereço de todos atualiza a lista de todos sozinho.
const antes=e=>({rua:e.rua,numero:e.numero,cidade:e.cidade});
function saveAdminForm(){
  if(!isAdmin())return;
  const c=formRead('ad');if(c.err){adSay('Não salvei: '+c.err+'.');return}
  const e=c.e,all=$('adAll').checked,ed=adEdit;
  if(adminItems().some(x=>addrKey2(x.e)===addrKey2(e)&&!(ed&&addrKey2(x.e)===addrKey2(ed.e)))){adSay('Esse endereço já está na lista. Toque em Editar nele para mudar.');return}
  rememberCity(e.cidade);
  // 1) neste celular
  const mi=ed?mine.findIndex(m=>addrKey2(m)===addrKey2(ed.e)):-1;
  if(mi>=0)mine[mi]=e;else mine.push(e);
  saveMine();
  // 2) lista de todos
  let op=null;
  if(ed&&ed.todos)op=all?{acao:'editar',id:ed.e.id||'',antes:antes(ed.e),endereco:e}:{acao:'apagar',id:ed.e.id||'',antes:antes(ed.e)};
  else if(all)op={acao:'adicionar',id:newId(),endereco:e};
  adEdit=null;formReset('ad');drawLists();if(stops.length)render();
  if(!op){adSay(ed&&ed.todos?'Salvo só neste celular (saiu da lista de todos).':'Salvo só neste celular.');return}
  adAlert('Enviando para todos…');enqueue(op).then(afterSend());
}
$('adSave').addEventListener('click',saveAdminForm);
$('adCancel').addEventListener('click',()=>{adEdit=null;formReset('ad');adSay('')});
for(const id of ['adRua','adNum','adCity','adCoord','adObs','adMotivo'])$(id).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();saveAdminForm()}});
$('adAll').addEventListener('change',()=>{$('adAllWarn').hidden=!(adEdit&&adEdit.todos&&!$('adAll').checked)});
$('adSearch').addEventListener('input',drawLists);
$('adList').addEventListener('click',e=>{
  const ed=e.target.closest('button[data-e]'),rm=e.target.closest('button[data-i]'),sd=e.target.closest('button[data-s]');
  if(ed){const x=adCache[+ed.dataset.e];adEdit={...x};adConfirm=-1;formFill('ad',x.e,`Editando: ${x.e.rua}, ${numTxt(x.e.numero)}`);$('adAll').checked=x.todos;$('adAllWarn').hidden=true;adSay('');drawLists();return}
  if(sd){const x=adCache[+sd.dataset.s];setCardErr(x.e,null);adAlert(`Enviando para todos: ${x.e.rua}, ${numTxt(x.e.numero)}…`);enqueue({acao:'adicionar',id:newId(),endereco:x.e}).then(afterSend());return}
  if(rm){
    const i=+rm.dataset.i;
    if(adConfirm!==i){adConfirm=i;drawLists();adSay('Toque em “Confirmar: apagar” para apagar'+(adCache[i].todos?' (sai da lista de todos também).':'.'));return}
    const x=adCache[i];adConfirm=-1;
    if(x.mi>=0){mine.splice(x.mi,1);saveMine()}
    if(adEdit&&addrKey2(adEdit.e)===addrKey2(x.e)){adEdit=null;formReset('ad')}
    if(stops.length)render();
    if(x.todos){adAlert('Apagando da lista de todos…');enqueue({acao:'apagar',id:x.e.id||'',antes:antes(x.e)}).then(afterSend())}
    else{drawLists();adSay(`Apagado: ${x.e.rua}, ${numTxt(x.e.numero)}.`)}
  }
});
// manda de uma vez todos os "Só neste celular" para a lista de todos
$('adPush').addEventListener('click',()=>{
  if(!isAdmin())return;
  const add=adminItems().filter(x=>!x.todos).map(x=>x.e);
  if(!add.length){adSay('Todos os seus endereços já estão na lista de todos.');return}
  for(const e of add)queue.push({acao:'adicionar',id:newId(),endereco:e,q:Date.now()});
  lsSet(QUEUE_KEY,queue);adAlert(`Enviando ${add.length} endereço${add.length>1?'s':''}…`);drawLists();
  flushQueue().then(afterSend());
});
$('shNow').addEventListener('click',()=>refreshShared());
// configurações: chave de administrador (fica só neste celular) e endereço do Apps Script
function cfgFormFill(){const a=adm();$('cfKey').value=a.key;$('cfScript').value=a.script;$('cfCsv').value=(lsGet(CFG_KEY)||{}).csv||'';$('cfAdminBox').hidden=!isAdmin();$('cfOut').hidden=!a.key}
$('cfSave').addEventListener('click',async()=>{
  const key=$('cfKey').value.trim(),script=$('cfScript').value.trim();
  if(!key){cfSay('Cole a chave de administrador.');return}
  if(!okScriptUrl(script)){cfSay('O endereço do Apps Script precisa começar com https://script.google.com/macros/s/ e terminar com /exec.');return}
  lsSet(ADM_KEY,{key,script,ok:false});cfSay('Conferindo a chave…');
  let j=null,falha=null;try{j=await callScript({acao:'testar'})}catch(e){falha=e}
  if(j&&j.ok){scriptVer=+j.versao||2;lsSet(ADM_KEY,{key,script,ok:true});cfSay('Chave aceita. Agora “Endereços corrigidos” mostra os seus e os de todos numa lista só.'+(scriptVer<3?' Atenção: '+FALHA.versao:''));refreshShared();flushQueue()}
  else if(j&&j.erro==='chave'){lsSet(ADM_KEY,{key,script,ok:false});cfSay('Chave recusada. Confira se copiou a chave inteira.')}
  else cfSay((falha?falhaMsg(falha):FALHA.resposta)+' Guardei; tente “Salvar” de novo depois.');
  cfgFormFill();drawLists();
});
$('cfOut').addEventListener('click',()=>{try{localStorage.removeItem(ADM_KEY)}catch(e){}cfgFormFill();drawLists();cfSay('A chave foi apagada deste celular.')});
$('cfCsvSave').addEventListener('click',()=>{
  const csv=$('cfCsv').value.trim();
  if(csv&&!okCsvUrl(csv)){cfSay('O link do CSV precisa ser de uma planilha do Google (começa com https://docs.google.com/spreadsheets/).');return}
  lsSet(CFG_KEY,csv?{csv}:{});cfSay(csv?'Link da lista salvo neste celular.':'Voltei para o link que vem no app.');refreshShared();
});
formReset('my');formReset('ad');cfgFormFill();drawLists();
addEventListener('online',()=>{refreshShared();flushQueue()});
refreshShared(); // ao abrir o app
flushQueue();
// administrador: confere a versão do Apps Script ao abrir (aviso na área de administrador se for a antiga)
if(isAdmin())versaoScript().then(()=>drawLists(),()=>{});

function render(){
  $('out').hidden=false;
  $('sPk').textContent=stops.reduce((t,s)=>t+s.items.length,0);
  $('sSt').textContent=stops.length;
  const g=computeGps(),total=g.fix+g.viz;
  $('sGps').textContent=total;
  $('sGpsInfo').textContent=total?'Ajuste de GPS: '+[g.fix?`${g.fix} endereço${g.fix>1?'s':''} corrigido${g.fix>1?'s':''}`:'',g.viz?`${g.viz} endereço${g.viz>1?'s':''} vizinho${g.viz>1?'s':''}`:''].filter(Boolean).join(' · ')+'. As outras linhas ficaram com o GPS da Shopee.':'Nenhum ajuste de GPS: todas as linhas ficaram com o GPS da Shopee.';
  $('sFile').textContent=srcName+' → '+fname+'-otimizada.xlsx';
  $('sRota').textContent=rotaInfo([headers,...rows],srcName).txt;
  const pn=stops.filter(s=>s.cad&&s.cad.pnr).map(s=>({addr:cleanStreet(s),motivo:s.cad.motivo}));
  pnrBox($('sPnr'),pn);
}
// "Rota de 11/12/2026 · AT20261211ESJ9N": a data vem do AT ID (AT + ano mês dia); sem AT ID, do nome do arquivo
function rotaInfo(aoa,name){
  let h=-1,iA=-1;
  for(let i=0;i<Math.min(10,aoa.length)&&iA<0;i++){const r=aoa[i]||[];const j=r.findIndex(c=>norm(c)==='at id');if(j>=0){h=i;iA=j}}
  const ats=[];
  if(iA>=0)for(const r of aoa.slice(h+1))for(const v of String((r||[])[iA]??'').split(/[\/,]/)){const t=v.trim();if(/^AT\w+$/i.test(t)&&!ats.includes(t.toUpperCase()))ats.push(t.toUpperCase())}
  let data='';
  const m=ats.length&&ats[0].match(/^AT(\d{4})(\d{2})(\d{2})/);
  if(m)data=`${m[3]}/${m[2]}/${m[1]}`;
  else{const f=String(name||'').match(/(\d{1,2})[-_.](\d{1,2})[-_.](\d{4})/);if(f)data=`${f[1].padStart(2,'0')}/${f[2].padStart(2,'0')}/${f[3]}`}
  const txt=(data?`Rota de ${data}`:'Rota sem data')+(ats.length?` · ${ats.slice(0,3).join(', ')}${ats.length>3?' …':''}`:' · sem AT ID')+(ats.length>1?' (atenção: mais de um AT ID nesta planilha)':'');
  return {data,ats,txt};
}
// quadro amarelo: "X endereços com atenção" e a lista deles
function pnrBox(el,list){
  if(!el)return;el.hidden=!list.length;if(!list.length){el.innerHTML='';return}
  el.innerHTML=`<b>${list.length} endereço${list.length>1?'s':''} com atenção (PNR)</b><ul>${list.map(x=>`<li>${x.i?esc(x.i)+'. ':''}${esc(x.addr)}${x.motivo?' — '+esc(x.motivo):''}</li>`).join('')}</ul>`;
}

function load(aoa,name){
  aoa=aoa.filter(r=>r&&r.some(c=>String(c??'').trim()!==''));
  if(aoa.length<2){say('A planilha parece vazia.');$('out').hidden=true;return}
  let h=0;for(let i=0;i<Math.min(10,aoa.length);i++){if(aoa[i].filter(c=>typeof c==='string'&&c.trim()).length>=3){h=i;break}}
  headers=aoa[h].map(c=>String(c??'').trim());rows=aoa.slice(h+1);
  srcName=name||'rota';fname=srcName.replace(/\.[^.]+$/,'');
  guess();group();
}

// cada planilha começa do zero: apaga tudo da rota anterior antes de ler a nova
function limparRota(){rows=[];headers=[];map={};stops=[];srcName='';fname='rota';$('out').hidden=true}
let leitura=0; // se escolher outra planilha antes de terminar, a leitura antiga é descartada
async function readFile(f){
  if(!f)return;
  const eu=++leitura;limparRota();
  say('Lendo a planilha…');
  refreshShared(); // pega a lista compartilhada mais nova (se tiver internet); quando chegar, o resultado é refeito
  try{
    const buf=await f.arrayBuffer();const u=new Uint8Array(buf);
    const isZip=u[0]===0x50&&u[1]===0x4B;
    if(isZip&&typeof DecompressionStream==='undefined'){say('Este navegador é antigo para ler .xlsx. Atualize o Chrome ou abra no computador.');return}
    const aoa=isZip?await readXlsx(buf):readCsv(new TextDecoder().decode(u));
    if(eu!==leitura)return;
    say('');load(aoa,f.name);
  }catch(err){if(eu!==leitura)return;limparRota();say(NOT_SHOPEE)}
}
$('file').addEventListener('change',e=>{readFile(e.target.files[0]);e.target.value=''});
const dz=$('drop');
['dragenter','dragover'].forEach(t=>dz.addEventListener(t,e=>{e.preventDefault();dz.classList.add('on')}));
['dragleave','drop'].forEach(t=>dz.addEventListener(t,e=>{e.preventDefault();dz.classList.remove('on')}));
dz.addEventListener('drop',e=>readFile(e.dataTransfer.files[0]));

// colunas extras no fim: Qtd pacotes, Complementos, Notas, Ajuste de GPS, (Endereço completo), Endereços originais
const OLD_EXTRA=['GPS removido','Endereço completo']; // nomes antigos: saem se a planilha já tinha sido otimizada
function lean(){
  computeGps();
  const hasGps=s=>!!(s.gps&&s.gps.coord)||!!coord(s.r);
  // "Endereço completo" só aparece se alguma linha ficar sem GPS
  const needFull=map.lat!=null&&map.lon!=null&&stops.some(s=>!hasGps(s));
  const EXTRA=['Qtd pacotes','Complementos','Notas','Ajuste de GPS',...(needFull?['Endereço completo']:[]),'Endereços originais'];
  const cell=(s,i)=>{
    if(s.gps&&s.gps.coord&&(i===map.lat||i===map.lon))return s.gps.coord[i===map.lat?0:1];
    if(i===map.addr)return addrForCircuit(s);
    if(i===map.seq)return seqComPnr(s.label,s.cad);
    return merged(s,i);
  };
  // se a planilha já foi otimizada antes, as colunas extras antigas saem e entram as novas (sem repetir)
  const extraN=new Set([...EXTRA,...OLD_EXTRA,'Qtd pacotes','Complementos','Notas','Ajuste de GPS','Endereços originais'].map(norm));
  const keep=headers.map((h,i)=>i).filter(i=>!extraN.has(norm(headers[i])));
  return [[...keep.map(i=>headers[i]||'Coluna '+(i+1)),...EXTRA],
    ...stops.map(s=>[...keep.map(i=>cell(s,i)),s.items.length,complements(s),notasDe(s),s.gps?GPS_LABEL[s.gps.tipo]:'',...(needFull?[hasGps(s)?'':fullAddr(s)]:[]),originals(s)])];
}
// Notas: "ATENÇÃO PNR - motivo", depois a observação cadastrada, depois as descrições do cliente (só texto simples)
const PNR_TXT='ATENÇÃO PNR';
function notasDe(s){
  const c=s.cad,n=notes(s);
  const pnr=c&&c.pnr?PNR_TXT+(c.motivo?' - '+c.motivo:''):'';
  const obs=c&&c.obs&&!norm(n).includes(norm(c.obs))?c.obs:'';
  return [pnr,obs,n].filter(Boolean).join(' · ');
}
// Sequence com o aviso no fim (o Circuit só mostra a Sequence na parada): "115 (ATENÇÃO PNR - motivo)".
// O motivo vai inteiro, como foi cadastrado. Se a Sequence já tiver o aviso (planilha corrigida de novo), não repete.
const pnrAviso=motivo=>`(${PNR_TXT}${motivo?' - '+String(motivo).trim():''})`;
const tiraAviso=v=>String(v??'').replace(/\s*\(\s*ATEN\S*\s+PNR\b[\s\S]*\)\s*$/i,'').trim();
function seqComPnr(label,cad){const base=tiraAviso(label);return cad&&cad.pnr?(base?base+' ':'')+pnrAviso(cad.motivo):base}
// linhas com Atenção PNR (pela coluna Notas): saem pintadas de amarelo
const pnrRows=L=>{const iN=L[0].findIndex(h=>norm(h)==='notas');const out=new Set();if(iN<0)return out;L.forEach((r,i)=>{if(i&&isPnrNota(r[iN]))out.add(i)});return out};
const isPnrNota=v=>/^atencao pnr\b/.test(norm(v));
function leanBlob(){
  const L=lean(),w={'Qtd pacotes':12,'Complementos':40,'Notas':40,'Ajuste de GPS':20,'Endereço completo':52,'Endereços originais':70};
  const n=L[0].findIndex(h=>h==='Qtd pacotes');
  return writeXlsx(L,L[0].map((h,i)=>i>=n?w[h]:i===map.addr?40:i===map.code?40:i===map.seq?18:14),pnrRows(L));
}
$('dl').addEventListener('click',()=>{
  if(!stops.length)return;
  try{
    const url=URL.createObjectURL(leanBlob());
    const a=document.createElement('a');a.href=url;a.download=fname+'-otimizada.xlsx';document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    say('Planilha otimizada baixada. Procure em Downloads: '+fname+'-otimizada.xlsx');
  }catch(e){say('Não consegui baixar a planilha.')}
});
$('sh').addEventListener('click',async()=>{
  if(!stops.length)return;
  const file=new File([leanBlob()],fname+'-otimizada.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  try{await navigator.share({files:[file],title:'Rota otimizada'})}catch(e){if(e&&e.name!=='AbortError')say('Não deu para compartilhar daqui. Use “Baixar planilha otimizada”.')}
});
try{const t=new File([''],'a.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});if(!(navigator.canShare&&navigator.canShare({files:[t]})))$('sh').hidden=true}catch(e){$('sh').hidden=true}

// app instalável: guarda tudo no celular para abrir sem internet (só quando aberto pelo link, não como arquivo)
if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol))addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
// peças usadas pelo "Organizar rota" (route.js)
// planilha original da Shopee → a mesma correção da parte 1 (devolve null se não for planilha de rota)
function corrigirAoa(aoa,name){
  leitura++;limparRota();load(aoa,name);
  if(!stops.length){limparRota();say('');return null}
  return lean();
}
window.RO={readXlsx,readCsv,writeXlsx,norm,esc,streetTokens,nameMatch,isAdmin,lsGet,lsSet,dist,corrigirAoa,rotaInfo,pnrBox,isPnrNota,pnrRows,pnrAviso,tiraAviso};
}
