import { parseBlob } from 'music-metadata';
const $ = id => document.getElementById(id);
const audio = $('audio');
const MIME = { mp3:'audio/mpeg', m4a:'audio/mp4', aac:'audio/aac', flac:'audio/flac', wav:'audio/wav', ogg:'audio/ogg', opus:'audio/ogg; codecs=opus' };
const ls = { get(k,d){ try{ const v=localStorage.getItem(k); return v===null?d:JSON.parse(v) }catch{ return d } }, set(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)) }catch{} } };

/* ---------- 資料庫：songs 放歌曲資料，files 放音檔 ---------- */
let dbp;
const db = () => dbp ||= new Promise((ok,no)=>{
  const r = indexedDB.open('only-songs',2);
  r.onupgradeneeded = e => { const d=r.result; if(e.oldVersion<1){ d.createObjectStore('songs',{keyPath:'id'}); d.createObjectStore('files') } if(e.oldVersion<2) d.createObjectStore('folders',{keyPath:'id'}) };
  r.onblocked = () => toast('請把這個 app 完全關掉，再重新打開',0);
  r.onsuccess = () => { r.result.onversionchange=()=>r.result.close(); ok(r.result) }; r.onerror = () => no(r.error);
});
async function tx(stores, mode, fn){
  const d = await db();
  return new Promise((ok,no)=>{ const t=d.transaction(stores,mode); const q=fn(t); t.oncomplete=()=>ok(q&&q.result); t.onerror=t.onabort=()=>no(t.error||new Error('abort')) });
}
const getFile = id => tx(['files'],'readonly',t=>t.objectStore('files').get(id));
const saveFolder = f => tx(['folders'],'readwrite',t=>{ t.objectStore('folders').put(f) });
const saveSong = s => tx(['songs'],'readwrite',t=>{ t.objectStore('songs').put(s) });

/* ---------- 讀取歌曲資訊 ---------- */
const C1252 = '\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178';
// 舊 MP3 的中文常以 Big5 / GBK 儲存，直接讀會變亂碼，這裡還原
function fixText(s){
  if(!s) return '';
  s = s.replace(/\0/g,'').trim();
  const b=[]; let hi=0;
  for(const c of s){ let n=c.charCodeAt(0); if(n>255){ const i=C1252.indexOf(c); if(i<0) return s; n=0x80+i } if(n>127) hi++; b.push(n) }
  if(hi<2 || hi/b.filter(n=>n>32).length<.4) return s;
  const dec=(enc)=>{ try{ return new TextDecoder(enc,{fatal:true}).decode(new Uint8Array(b)) }catch{ return null } };
  const leads=(lo,up)=>{ for(let i=0;i<b.length;i++) if(b[i]>127){ if(b[i]<lo||b[i]>up) return false; i++ } return true };
  const big=dec('big5'), gb=dec('gb18030');
  if(big && leads(0xA1,0xC6)) return big;
  if(gb && leads(0xA1,0xD7)) return gb;
  return big||gb||s;
}
function fromName(name){
  const base=name.replace(/\.[^.]+$/,'').replace(/_/g,' ').trim();
  const m=base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if(m && !/^\d+$/.test(m[1])) return {artist:m[1].trim(), title:m[2].trim()};
  return {title:base.replace(/^\d{1,3}\s*[-.．、]\s*(?=\S)/,'')||base, artist:''};
}
const HUES=[18,42,92,150,188,214,258,330];
function hueOf(s){ let h=7; for(const c of s) h=(h*31+c.codePointAt(0))>>>0; return HUES[h%HUES.length] }
async function shrinkCover(pic){
  const url=URL.createObjectURL(new Blob([pic.data],{type:pic.format||'image/jpeg'}));
  try{
    const img=new Image(); img.src=url; await img.decode();
    const n=Math.min(600,Math.max(img.naturalWidth,img.naturalHeight)), k=Math.min(img.naturalWidth,img.naturalHeight), z=Math.min(n,k);
    const c=document.createElement('canvas'); c.width=c.height=z; const g=c.getContext('2d');
    g.drawImage(img,(img.naturalWidth-k)/2,(img.naturalHeight-k)/2,k,k,0,0,z,z);
    const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.86));
    const t=document.createElement('canvas'); t.width=t.height=16; const q=t.getContext('2d'); q.drawImage(c,0,0,16,16);
    const d=q.getImageData(0,0,16,16).data; let x=0,y=0,w=0;
    for(let i=0;i<d.length;i+=4){ const [r,gr,b]=[d[i],d[i+1],d[i+2]], M=Math.max(r,gr,b), m=Math.min(r,gr,b), v=M-m; if(!v) continue;
      const h=(M===r?((gr-b)/v+6)%6:M===gr?(b-r)/v+2:(r-gr)/v+4)*Math.PI/3; x+=Math.cos(h)*v; y+=Math.sin(h)*v; w+=v }
    return {blob, hue:Math.round((Math.atan2(y,x)*180/Math.PI+360)%360), sat:Math.min(45,Math.round(w/256/1.6))};
  }catch{ return null } finally{ URL.revokeObjectURL(url) }
}

/* ---------- 狀態 ---------- */
let songs=[], shown=[], folders=[], openId=null;   // openId：正在看的資料夾
const newId=()=>crypto.randomUUID?.()||Date.now()+'-'+Math.random();
const folderBy=id=>folders.find(f=>f.id===id);
const inFolder=f=>f.songs.map(byId).filter(Boolean);
let base=[], queue=[], pos=-1, cur=null, curUrl='', ready=null, token=0, src='all', fails=0, unlocked=false;
let shuffle=ls.get('shuffle',false), repeat=ls.get('repeat','all');
const byId=id=>songs.find(s=>s.id===id);
const coverUrls=new Map();
const coverUrl=s=>{ if(!s.cover) return ''; if(!coverUrls.has(s.id)) coverUrls.set(s.id,URL.createObjectURL(s.cover)); return coverUrls.get(s.id) };
const fmt=t=>{ if(!isFinite(t)||t<0) return ''; t=Math.floor(t); const h=Math.floor(t/3600), m=Math.floor(t/60)%60, s=String(t%60).padStart(2,'0'); return h?`${h}:${String(m).padStart(2,'0')}:${s}`:`${m}:${s}` };
let toastT; function toast(m,ms=2600){ const t=$('toast'); t.textContent=m; t.classList.add('show'); clearTimeout(toastT); if(ms) toastT=setTimeout(()=>t.classList.remove('show'),ms) }
const icon=(b,n)=>b.querySelector('use').setAttribute('href','#i-'+n);

/* ---------- 畫面 ---------- */
const firstChar=s=>[...s.title.replace(/^[\s\p{P}\p{S}]+/u,'')][0]?.toUpperCase()||'♪';
function paint(el,s){ el.style.setProperty('--h',s.hue); el.style.setProperty('--s',Math.min(26,s.sat)+'%') }
function drawCover(el,s){
  paint(el,s); el.textContent='';
  if(s.cover){ const i=new Image(); i.alt=''; i.loading='lazy'; i.src=coverUrl(s); el.append(i) }
  else{ const t=document.createElement('span'); t.textContent=firstChar(s); t.ariaHidden='true'; el.append(t) }
}
function songRow(s){
  const li=document.createElement('li'); li.dataset.id=s.id;
  const b=document.createElement('button'); b.className='song';
  const c=document.createElement('span'); c.className='cover'; drawCover(c,s);
  const t=document.createElement('span'); t.className='txt';
  const n=document.createElement('b'); n.textContent=s.title;
  const a=document.createElement('small'); a.textContent=s.artist||(s.duration?fmt(s.duration):'未知歌手');
  t.append(n,a); b.append(c,t);
  const m=document.createElement('button'); m.className='ic more'; m.ariaLabel='編輯、分類或刪除 '+s.title; m.innerHTML='<svg><use href="#i-more"/></svg>';
  li.append(b,m); return li;
}
const match=(s,q)=>!q||(s.title+' '+s.artist+' '+s.album).toLowerCase().includes(q);
const bookCover=(el,f)=>{ el.classList.add('book'); drawCover(el,{title:f.name,hue:hueOf(f.name),sat:24}) };
function renderFolders(){
  $('folders').replaceChildren(...folders.map(f=>{
    const li=document.createElement('li'); li.dataset.id=f.id;
    const b=document.createElement('button'); b.className='song';
    const c=document.createElement('span'); c.className='cover'; bookCover(c,f);
    const t=document.createElement('span'); t.className='txt';
    const n=document.createElement('b'); n.textContent=f.name;
    const a=document.createElement('small'); a.textContent=`${inFolder(f).length} 首，${f.mode==='shuffle'?'隨機播放':'循環播放'}`;
    t.append(n,a); b.append(c,t); li.append(b); li.classList.toggle('on',!!cur&&src===f.id); return li }));
  $('noFolders').hidden=!!folders.length;
}
function renderFolder(){
  const f=folderBy(openId); if(!f) return; const l=inFolder(f);
  $('fName').textContent=f.name; $('fCount').textContent=l.length?`${l.length} 首歌`:'';
  $('fList').replaceChildren(...l.map(songRow)); $('fEmpty').hidden=!!l.length;
  $('fLoop').disabled=$('fShuffle').disabled=!l.length; renderFolderMode(); markRow();
}
function renderFolderMode(){ const f=folderBy(openId); if(!f) return; $('fLoop').setAttribute('aria-pressed',f.mode!=='shuffle'); $('fShuffle').setAttribute('aria-pressed',f.mode==='shuffle') }
function renderAll(){ renderList(); renderFolders(); renderFolder() }
function setTab(t){ ls.set('tab',t); const f=t==='folders'; $('songsView').hidden=f; $('foldersView').hidden=!f; $('tabSongs').setAttribute('aria-pressed',!f); $('tabFolders').setAttribute('aria-pressed',f); $('add').hidden=f }
let sortBy=ls.get('sort','added');
function renderList(){
  const q=$('q').value.trim().toLowerCase(), by=sortBy;
  shown=songs.filter(s=>match(s,q));
  const cmp=(a,b)=>a.localeCompare(b,'zh-Hant-TW',{numeric:true});
  shown.sort(by==='title'?(a,b)=>cmp(a.title,b.title):by==='artist'?(a,b)=>(!a.artist-!b.artist)||cmp(a.artist,b.artist)||cmp(a.title,b.title):(a,b)=>b.added-a.added);
  $('list').replaceChildren(...shown.map(songRow));
  $('tabs').hidden=!songs.length&&!folders.length; $('tools').hidden=$('foot').hidden=!songs.length; $('empty').hidden=!!songs.length; $('nohit').hidden=!songs.length||!!shown.length;
  const mb=songs.reduce((n,s)=>n+s.size,0)/1048576;
  $('foot').textContent=`${songs.length} 首歌，佔用 ${mb<1024?Math.max(1,Math.round(mb))+' MB':(mb/1024).toFixed(1)+' GB'}`;
  markRow();
}
function markRow(){ document.querySelectorAll('#folders li').forEach(l=>l.classList.toggle('on',!!cur&&l.dataset.id===src)); document.querySelectorAll('#list li,#fList li').forEach(l=>{ const on=!!cur&&l.dataset.id===cur.id; l.classList.toggle('on',on); on?l.firstChild.setAttribute('aria-current','true'):l.firstChild.removeAttribute('aria-current') }) }
function renderNow(){
  $('mini').hidden=!cur; if(!cur) return closePlayer();
  for(const el of [$('mini'),$('player')]) paint(el,cur);
  drawCover($('miniOpen').querySelector('.cover'),cur); drawCover($('art').firstElementChild,cur);
  $('mini').querySelector('b').textContent=$('pTitle').textContent=cur.title;
  $('mini').querySelector('small').textContent=$('pArtist').textContent=cur.artist;
  $('pFrom').textContent=folderBy(src)?.name||'';
  markRow(); tick();
}
function renderPlay(){
  const on=!audio.paused; for(const b of [$('play'),$('miniPlay')]){ icon(b,on?'pause':'play'); b.ariaLabel=on?'暫停':'播放' }
  if('mediaSession' in navigator) navigator.mediaSession.playbackState=on?'playing':'paused';
}
const LOOP={off:'不循環',get all(){ const f=folderBy(src); return f?`循環「${f.name}」`:'循環全部' },one:'單曲循環'};
function renderModes(){
  $('shuffle').setAttribute('aria-pressed',shuffle);
  $('repeat').setAttribute('aria-pressed',repeat!=='off'); $('repeat').classList.toggle('one',repeat==='one'); $('repeat').ariaLabel=LOOP[repeat];
  audio.loop=repeat==='one';
}
let dragging=false, dragTo=0;
const total=()=>isFinite(audio.duration)&&audio.duration>0?audio.duration:(cur&&cur.duration)||0;
function tick(){
  const d=total(), t=dragging?dragTo:audio.currentTime||0, p=d?Math.min(1,t/d):0;
  $('seek').style.setProperty('--p',p*100+'%'); $('miniBar').style.transform=`scaleX(${p})`;
  $('tNow').textContent=fmt(t)||'0:00'; $('tAll').textContent=fmt(d);
  const s=$('seek'); s.ariaValueMax=Math.round(d); s.ariaValueNow=Math.round(t); s.ariaValueText=`${fmt(t)}，共 ${fmt(d)}`;
}

/* ---------- 播放 ---------- */
const mix=a=>{ a=[...a]; for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]] } return a };
// 換播放範圍：'all' 所有歌曲、'search' 搜尋結果，或資料夾的 id
function setSource(s){ src=s; const f=folderBy(s); shuffle=f?f.mode==='shuffle':ls.get('shuffle',false); renderModes() }
// 資料夾內容改變時，更新正在播的順序
function syncQueue(){
  const f=folderBy(src); if(!f||!cur) return; const ids=inFolder(f).map(s=>s.id), before=queue.slice(0,pos+1).filter(x=>ids.includes(x)).length;
  base=ids; const kept=queue.filter(x=>ids.includes(x)), add=ids.filter(x=>!kept.includes(x)); queue=[...kept,...(shuffle?mix(add):add)];
  const i=queue.indexOf(cur.id); pos=i>=0?i:before-1; prepare();
}
function setQueue(ids,id){ base=[...ids]; queue=shuffle?[id,...mix(base.filter(x=>x!==id))]:[...base]; pos=queue.indexOf(id) }
function nextPos(step){ if(!queue.length) return -1; let p=pos+step; if(p>=queue.length) p=repeat==='off'?-1:0; if(p<0&&step<0) p=repeat==='off'?0:queue.length-1; return p }
function dropReady(){ if(ready){ URL.revokeObjectURL(ready.url); ready=null } }
// 先把下一首準備好，鎖屏時才能立刻接上，不必等讀檔
async function prepare(){
  // 隨機播放聽完一輪，下一輪重新洗牌
  if(shuffle&&repeat==='all'&&queue.length>2&&pos===queue.length-1&&queue[pos]===cur?.id){ queue=[cur.id,...mix(queue.slice(0,-1))]; pos=0 }
  const p=nextPos(1), id=p<0?null:queue[p];
  if(ready&&ready.id===id) return;
  dropReady(); if(!id||id===cur?.id) return;
  const mine=token; try{ const f=await getFile(id); if(f&&mine===token&&queue[nextPos(1)]===id&&!ready) ready={id,url:URL.createObjectURL(f)} }catch{}
}
function begin(s,url,play,at=0){
  const old=curUrl; cur=s; curUrl=url; audio.src=url; audio.loop=repeat==='one';
  if(at) audio.addEventListener('loadedmetadata',()=>{ if(curUrl===url) audio.currentTime=at },{once:true});
  if(play) audio.play().catch(e=>{ if(e.name==='NotAllowedError') toast('請再按一次播放') });
  if(old&&old!==url) URL.revokeObjectURL(old);
  ls.set('last',{id:s.id,t:at,src}); renderNow(); media(); prepare();
}
async function goto(p,play=true){
  if(p<0) return; pos=p; const id=queue[p], s=byId(id), mine=++token; if(!s) return;
  if(ready&&ready.id===id){ const u=ready.url; ready=null; return begin(s,u,play) }
  let f; try{ f=await getFile(id) }catch{}
  if(mine!==token) return;
  if(!f) return toast(`找不到「${s.title}」的檔案，請重新加入`);
  begin(s,URL.createObjectURL(f),play);
}
const SILENT='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
// iPhone 第一次出聲必須在點擊當下呼叫播放
function unlock(){ if(unlocked) return; unlocked=true; if(!curUrl){ audio.src=SILENT; audio.play().catch(()=>{}) } }
const libSource=()=>$('q').value.trim()?'search':'all';
function playFrom(id,list,from){
  unlock(); fails=0; setSource(from); setQueue(list.map(s=>s.id),id);
  if(cur?.id===id&&curUrl){ if(audio.paused) audio.play().catch(()=>{}); renderNow(); prepare(); return openPlayer() }
  goto(pos).then(()=>{ if(cur?.id===id) openPlayer() });
}
function playFolder(mode){
  const f=folderBy(openId), l=f&&inFolder(f); if(!l?.length) return;
  unlock(); fails=0; f.mode=mode; saveFolder(f).catch(()=>{}); if(repeat!=='all'){ repeat='all'; ls.set('repeat',repeat) }
  setSource(f.id); const s=mode==='shuffle'?l[Math.floor(Math.random()*l.length)]:l[0];
  setQueue(l.map(x=>x.id),s.id); renderFolderMode(); renderFolders(); goto(pos); toast(mode==='shuffle'?`隨機播放「${f.name}」`:`循環播放「${f.name}」`,1600);
}
function toggle(){ if(!cur) return; unlocked=true; audio.paused?audio.play().catch(()=>toast('這首歌播不出來')):audio.pause() }
function skip(step){ fails=0; if(step<0&&(audio.currentTime>3||(repeat==='off'&&pos===0))){ audio.currentTime=0; return } const p=nextPos(step); if(p<0) return toast('已經是最後一首'); if(p===pos){ audio.currentTime=0; audio.play().catch(()=>{}); return } goto(p) }
audio.addEventListener('ended',()=>{ if(audio.src!==curUrl) return; const p=nextPos(1); if(p<0) return; if(p===pos){ audio.currentTime=0; audio.play().catch(()=>{}) } else goto(p) });
audio.addEventListener('error',()=>{ if(!curUrl||audio.src!==curUrl) return; toast(`「${cur.title}」播不出來，這個格式手機不支援`); const p=nextPos(1); if(++fails<Math.min(5,queue.length)&&p>=0&&p!==pos) goto(p) });
audio.addEventListener('playing',()=>{ if(audio.src===curUrl) fails=0 });
for(const e of ['play','pause','playing','ended']) audio.addEventListener(e,renderPlay);
let savedAt=0;
audio.addEventListener('timeupdate',()=>{ if(audio.src!==curUrl) return; if(!dragging) tick(); if(Math.abs(audio.currentTime-savedAt)>5){ savedAt=audio.currentTime; if(cur) ls.set('last',{id:cur.id,t:savedAt,src}) } });
audio.addEventListener('pause',()=>{ if(cur&&audio.src===curUrl&&!audio.ended) ls.set('last',{id:cur.id,t:audio.currentTime,src}) });
audio.addEventListener('loadedmetadata',()=>{ if(audio.src!==curUrl) return; tick(); position(); if(cur&&!cur.duration&&isFinite(audio.duration)){ cur.duration=audio.duration; saveSong(cur).catch(()=>{}) } });
audio.addEventListener('seeked',position);

/* ---------- 鎖定畫面控制 ---------- */
function position(){ try{ const d=audio.duration; if(isFinite(d)&&d>0) navigator.mediaSession.setPositionState({duration:d,playbackRate:1,position:Math.min(audio.currentTime,d)}) }catch{} }
async function media(){
  if(!('mediaSession' in navigator)||!cur) return; const s=cur, info={title:s.title,artist:s.artist,album:s.album};
  navigator.mediaSession.metadata=new MediaMetadata(info);
  try{
    const c=document.createElement('canvas'); c.width=c.height=512; const g=c.getContext('2d');
    if(s.cover){ const i=new Image(); i.src=coverUrl(s); await i.decode(); g.drawImage(i,0,0,512,512) }
    else{ await document.fonts.load('380px Yuluoyan,"Jimmy Extra","Klee Rest"',firstChar(s)); g.fillStyle=`hsl(${s.hue} 24% 30%)`; g.fillRect(0,0,512,512); g.fillStyle=`hsl(${s.hue} 45% 84%)`; g.font='380px Yuluoyan,"Jimmy Extra","Klee Rest",-apple-system,"PingFang TC","Noto Sans TC","Noto Sans CJK TC",sans-serif'; g.textAlign='center'; g.textBaseline='middle'; g.fillText(firstChar(s),256,272) }
    if(cur===s) navigator.mediaSession.metadata=new MediaMetadata({...info,artwork:[{src:c.toDataURL('image/jpeg',.85),sizes:'512x512',type:'image/jpeg'}]});
  }catch{}
}
if('mediaSession' in navigator) for(const [k,f] of Object.entries({play:()=>audio.play().catch(()=>{}),pause:()=>audio.pause(),previoustrack:()=>skip(-1),nexttrack:()=>skip(1),seekto:d=>{ audio.currentTime=d.seekTime }})) try{ navigator.mediaSession.setActionHandler(k,f) }catch{}

/* ---------- 加入歌曲 ---------- */
async function importFiles(files){
  const into=folderBy(openId), put=[];
  files=[...files]; if(!files.length) return;
  $('add').disabled=true; let ok=0,dup=0,full=false; const bad=[], fresh=[], t0=Date.now();
  for(let i=0;i<files.length;i++){
    const f=files[i], ext=(f.name.split('.').pop()||'').toLowerCase(), mime=MIME[ext];
    toast(`正在加入 ${i+1} / ${files.length}`,0);
    if(!mime||!audio.canPlayType(mime)||!f.size){ bad.push(f.name); continue }
    const had=songs.find(s=>s.file===f.name&&s.size===f.size); if(had){ dup++; put.push(had.id); continue }
    try{
      const blob=new Blob([await f.arrayBuffer()],{type:mime.split(';')[0]});
      let c={},fm={}; try{ const m=await parseBlob(blob,{duration:false}); c=m.common; fm=m.format }catch{}
      const n=fromName(f.name), title=fixText(c.title), artist=fixText(c.artist||c.albumartist);
      const s={id:newId(), file:f.name, size:f.size, added:t0+(files.length-i)/1000, title:title||n.title, artist:artist||(title?'':n.artist), album:fixText(c.album), duration:fm.duration||0, cover:null, sat:48};
      s.hue=hueOf(s.title+s.artist);
      const pic=c.picture?.[0]&&await shrinkCover(c.picture[0]); if(pic){ s.cover=pic.blob; s.hue=pic.hue; s.sat=pic.sat }
      await tx(['songs','files'],'readwrite',t=>{ t.objectStore('songs').put(s); t.objectStore('files').put(blob,s.id) });
      songs.push(s); fresh.push(s.id); put.push(s.id); ok++;
    }catch(e){ console.error(e); if(e?.name==='QuotaExceededError'){ full=true; break } bad.push(f.name) }
  }
  $('add').disabled=false; $('file').value='';
  if(cur&&src==='all'&&fresh.length){ base.push(...fresh); queue.push(...(shuffle?mix(fresh):fresh)); prepare() }
  if(into){ const n=put.filter(x=>!into.songs.includes(x)); if(n.length){ into.songs.push(...new Set(n)); await saveFolder(into).catch(()=>toast('沒有放進資料夾，請再試一次')); if(src===into.id) syncQueue() } }
  renderAll();
  const m=[]; if(ok) m.push(`已加入 ${ok} 首${into?`到「${into.name}」`:''}`); if(dup) m.push(`${dup} 首已經有了`); if(bad.length) m.push(`${bad.length} 首無法加入：${bad[0]}${bad.length>1?' 等':''}`); if(full) m.push('手機空間不夠，後面的歌沒有加入');
  toast(m.join('，'),bad.length||full?6000:2600);
  if(ok) navigator.storage?.persist?.().catch(()=>{});
}

/* ---------- 操作 ---------- */
$('add').onclick=()=>$('file').click(); $('file').onchange=e=>importFiles(e.target.files);
$('q').oninput=renderList; $('q').onkeydown=e=>{ if(e.key==='Enter') e.target.blur() };
const sortItems=[...$('sortMenu').children]; let sortBack=null;
function labelSort(){ for(const b of sortItems){ const on=b.dataset.by===sortBy; b.setAttribute('aria-checked',on); if(on) $('sort').firstElementChild.textContent=b.textContent } }
function sortMenu(open,focus){
  if($('sortMenu').hidden===!open) return; $('sortMenu').hidden=!open; $('sort').setAttribute('aria-expanded',open);
  if(open){ sortItems.find(b=>b.dataset.by===sortBy)?.focus({preventScroll:true}); if('CloseWatcher' in window){ sortBack=new CloseWatcher(); sortBack.onclose=()=>sortMenu(false,true) } }
  else{ sortBack?.destroy(); sortBack=null; if(focus) $('sort').focus({preventScroll:true}) }
}
labelSort(); $('sort').onclick=()=>sortMenu($('sortMenu').hidden,true);
$('sortMenu').onclick=e=>{ const b=e.target.closest('button'); if(!b) return; sortBy=b.dataset.by; ls.set('sort',sortBy); labelSort(); sortMenu(false,true); renderList() };
$('sortMenu').onkeydown=e=>{ const d={ArrowDown:1,ArrowUp:-1}[e.key]; if(d){ e.preventDefault(); sortItems[(sortItems.indexOf(document.activeElement)+d+3)%3].focus() } else if(e.key==='Escape'){ e.stopPropagation(); sortMenu(false,true) } };
// 選單開著時，點其他地方只會關掉選單，不會誤觸歌曲
addEventListener('click',e=>{ if(!$('sortMenu').hidden&&!e.target.closest('.sortbox')){ e.preventDefault(); e.stopPropagation(); sortMenu(false) } },true);
addEventListener('scroll',()=>sortMenu(false),{passive:true});
$('list').onclick=e=>{ const li=e.target.closest('li'); if(!li) return; e.target.closest('.more')?openEdit(li.dataset.id):playFrom(li.dataset.id,shown,libSource()) };
$('shuffleAll').onclick=()=>{ if(!shown.length) return; unlock(); fails=0; ls.set('shuffle',true); setSource(libSource()); setQueue(shown.map(s=>s.id),shown[Math.floor(Math.random()*shown.length)].id); goto(pos) };
$('play').onclick=$('miniPlay').onclick=toggle; $('next').onclick=$('miniNext').onclick=()=>skip(1); $('prev').onclick=()=>skip(-1);
$('shuffle').onclick=()=>{ shuffle=!shuffle; const f=folderBy(src); if(f){ f.mode=shuffle?'shuffle':'loop'; saveFolder(f).catch(()=>{}); renderFolders(); renderFolderMode() } else ls.set('shuffle',shuffle); if(cur){ queue=shuffle?[cur.id,...mix(base.filter(x=>x!==cur.id))]:[...base]; pos=queue.indexOf(cur.id); prepare() } renderModes(); toast(shuffle?'隨機播放':'依順序播放',1400) };
$('repeat').onclick=()=>{ repeat={off:'all',all:'one',one:'off'}[repeat]; ls.set('repeat',repeat); renderModes(); prepare(); toast(LOOP[repeat],1400) };

/* 播放畫面在歌單的右邊。full：全螢幕；drawer：滑到右邊、左側露出歌單；closed：收起來 */
const P=$('player'), PEEK=76; let mode='closed';
const wide=()=>P.offsetWidth, slideTo=x=>P.style.setProperty('--x',x+'px');
function setMode(m,down=false){
  if(mode==='closed'&&m!=='closed'&&P.classList.contains('down')){ P.classList.add('drag'); P.classList.remove('down'); void P.offsetWidth; P.classList.remove('drag') }
  mode=m; P.classList.toggle('down',m==='closed'&&down); P.classList.toggle('open',m!=='closed'); slideTo(m==='full'?0:m==='drawer'?wide()-PEEK:wide());
  document.body.classList.toggle('beside',m==='drawer'); document.body.style.overflow=m==='full'?'hidden':'';
  P.inert=m==='closed'; $('library').inert=$('folder').inert=$('mini').inert=m==='full';
  for(const c of P.children) if(c!==$('peek')) c.inert=m==='drawer'; $('peek').hidden=m!=='drawer';
}
function openPlayer(){
  if(!cur||mode==='full') return; setMode('full'); history.pushState({...history.state,player:1},''); $('close').focus({preventScroll:true});
  if(!ls.get('hint',false)){ ls.set('hint',true); setTimeout(()=>toast('往右滑，可以看左邊的歌單',3200),700) }
}
const leavePlayer=(m,down)=>{ if(mode==='closed') return; setMode(m,down); if(history.state?.player) history.back() };
function closePlayer(down){ leavePlayer('closed',down===true) }
$('miniOpen').onclick=openPlayer; $('close').onclick=()=>closePlayer(); $('peek').onclick=openPlayer;
addEventListener('keydown',e=>{ if(e.key==='Escape'&&!document.querySelector('dialog[open]')) closePlayer() });
addEventListener('resize',()=>{ P.classList.add('drag'); setMode(mode,P.classList.contains('down')); void P.offsetWidth; P.classList.remove('drag') });

/* 手勢：往右滑露出歌單，再往右滑收起，往左滑回到播放畫面，往下滑也能收起 */
let sw=null;
addEventListener('pointerdown',e=>{ sw=null; if(e.pointerType==='mouse'||!e.isPrimary||!cur||e.target.closest('#seek,dialog,input')||!$('sortMenu').hidden) return; sw={id:e.pointerId,x:e.clientX,y:e.clientY,from:mode,axis:'',pts:[]} });
addEventListener('pointermove',e=>{
  if(!sw||e.pointerId!==sw.id) return; const dx=e.clientX-sw.x, dy=e.clientY-sw.y;
  if(!sw.axis){
    if(Math.hypot(dx,dy)<10) return;
    sw.axis=Math.abs(dx)>Math.abs(dy)*1.2?'x':'y';
    if(sw.axis==='x'){
      if((sw.from==='full'&&dx<0)||(sw.from==='closed'&&dx>0)){ sw=null; return }
      sw.x=e.clientX; sw.base=sw.from==='full'?0:sw.from==='drawer'?wide()-PEEK:wide();
      if(sw.from==='closed'&&P.classList.contains('down')){ P.classList.add('drag'); P.classList.remove('down'); void P.offsetWidth }
      P.classList.add('drag','open'); if(sw.from==='full') document.body.classList.add('beside'); try{ P.setPointerCapture(e.pointerId) }catch{}
    }
  }
  if(sw.axis==='x'){ sw.now=Math.max(0,Math.min(wide(),sw.base+e.clientX-sw.x)); slideTo(sw.now); sw.pts.push([e.timeStamp,e.clientX]); if(sw.pts.length>5) sw.pts.shift() }
});
const endSwipe=(e,cancel)=>{
  const g=sw; if(!g||e.pointerId!==g.id) return; sw=null;
  if(g.axis==='y'){ if(!cancel&&g.from==='full'&&e.clientY-g.y>80) closePlayer(true); return }
  if(g.axis!=='x') return; P.classList.remove('drag');
  const w=wide(), a=g.pts[0], b=g.pts.at(-1), v=b&&b[0]>a[0]&&e.timeStamp-b[0]<80?(b[1]-a[1])/(b[0]-a[0]):0, x=(g.now??g.base), to=x+v*160, d=to-g.base;
  let m=g.from; if(!cancel){ if(g.from==='full') m=x>w-PEEK/2?'closed':to>w*.24?'drawer':'full'; else if(g.from==='drawer') m=d<-40?'full':d>30?'closed':'drawer'; else m=d<-w*.24?'full':'closed' }
  if(m===g.from) setMode(m); else if(m==='full') openPlayer(); else leavePlayer(m);
};
addEventListener('pointerup',e=>endSwipe(e,false)); addEventListener('pointercancel',e=>endSwipe(e,true));
let listY=0;
function showFolder(id){
  if(id===openId) return; if(!openId) listY=scrollY; openId=folderBy(id)?id:null;
  $('library').hidden=!!openId; $('folder').hidden=!openId; if(openId){ renderFolder(); scrollTo(0,0) } else{ renderFolders(); scrollTo(0,listY) }
}
function goFolder(id){ history.pushState({folder:id},''); showFolder(id); $('fBack').focus({preventScroll:true}) }
addEventListener('popstate',()=>{ const s=history.state||{}; if(s.player&&cur) setMode('full'); else if(mode==='full') setMode('closed'); showFolder(s.folder||null) });
$('tabSongs').onclick=()=>setTab('songs'); $('tabFolders').onclick=()=>setTab('folders');
$('folders').onclick=e=>{ const li=e.target.closest('li'); if(li) goFolder(li.dataset.id) };
$('fBack').onclick=()=>history.back();
$('fLoop').onclick=()=>playFolder('loop'); $('fShuffle').onclick=()=>playFolder('shuffle');
$('fList').onclick=e=>{ const li=e.target.closest('li'), f=folderBy(openId); if(!li||!f) return; e.target.closest('.more')?openEdit(li.dataset.id):playFrom(li.dataset.id,inFolder(f),f.id) };

/* 新增、改名、刪除資料夾 */
let fEditing=null, fArm=false; const armF=v=>{ fArm=v; $('fDel').textContent=v?'確定刪除（歌會留著）':'刪除資料夾' };
function editFolder(f){ fEditing=f; armF(false); $('fEditTitle').textContent=f?'資料夾設定':'新增資料夾'; $('fSave').textContent=f?'儲存':'建立'; $('fDel').hidden=!f; $('fInput').value=f?f.name:''; $('fEdit').returnValue=''; $('fEdit').showModal(); $('fInput').focus() }
$('newFolder').onclick=()=>editFolder(null); $('fMore').onclick=()=>editFolder(folderBy(openId)); $('fCancel').onclick=()=>$('fEdit').close();
$('fEdit').onclose=async()=>{
  if($('fEdit').returnValue!=='save') return; const name=$('fInput').value.trim(); if(!name) return; const f=fEditing||{id:newId(),name,songs:[],mode:'loop',added:Date.now()}, old=f.name; f.name=name;
  try{ await saveFolder(f) }catch{ f.name=old; return toast('沒有存成功，請再試一次') }
  if(fEditing){ renderFolders(); renderFolder(); if(cur) $('pFrom').textContent=folderBy(src)?.name||''; toast('已儲存',1400) } else{ folders.push(f); renderFolders(); goFolder(f.id) }
};
$('fDel').onclick=async()=>{ if(!fArm) return armF(true); const f=fEditing;
  try{ await tx(['folders'],'readwrite',t=>{ t.objectStore('folders').delete(f.id) }) }catch{ return toast('沒有刪除成功，請再試一次') }
  folders=folders.filter(x=>x!==f); if(src===f.id){ src='search'; if(cur) $('pFrom').textContent='' } $('fEdit').close(); history.back(); toast(`已刪除資料夾「${f.name}」，歌還在所有歌曲裡`) };

/* 從所有歌曲挑歌放進資料夾 */
let picked=new Set();
const pickLabel=()=>{ $('pSave').textContent=picked.size?`完成（${picked.size} 首）`:'完成' };
function renderPick(){
  const q=$('pq').value.trim().toLowerCase();
  $('pList').replaceChildren(...[...songs].sort((a,b)=>b.added-a.added).filter(s=>match(s,q)).map(s=>{
    const li=document.createElement('li'), l=document.createElement('label'), c=document.createElement('input'), t=document.createElement('span'), n=document.createElement('b'), a=document.createElement('small');
    c.type='checkbox'; c.value=s.id; c.checked=picked.has(s.id); t.className='txt'; n.textContent=s.title; a.textContent=s.artist; t.append(n,a); l.append(c,t); li.append(l); return li }));
}
$('fAdd').onclick=()=>{ if(!songs.length) return $('file').click(); picked=new Set(inFolder(folderBy(openId)).map(s=>s.id)); $('pq').value=''; renderPick(); pickLabel(); $('pick').returnValue=''; $('pick').showModal(); $('pList').scrollTop=0 };
$('pq').oninput=renderPick; $('pq').onkeydown=e=>{ if(e.key==='Enter'){ e.preventDefault(); e.target.blur() } };
$('pList').onchange=e=>{ e.target.checked?picked.add(e.target.value):picked.delete(e.target.value); pickLabel() };
$('pCancel').onclick=()=>$('pick').close(); $('pImport').onclick=()=>{ $('pick').close(); $('file').click() };
async function setMembers(f,ids){ const old=f.songs; f.songs=[...old.filter(x=>ids.has(x)),...[...ids].filter(x=>!old.includes(x))]; try{ await saveFolder(f) }catch{ f.songs=old; return toast('沒有存成功，請再試一次') } if(src===f.id) syncQueue() }
$('pick').onclose=async()=>{ if($('pick').returnValue!=='save') return; const f=folderBy(openId); if(!f) return; await setMembers(f,picked); renderFolder(); renderFolders() };
for(const d of ['fEdit','pick']) $(d).onclick=e=>{ if(e.target===$(d)) $(d).close() };
$('miniOpen').onclick=openPlayer; $('close').onclick=closePlayer;
addEventListener('keydown',e=>{ if(e.key==='Escape'&&!$('edit').open) closePlayer() });
let ty=null; $('player').addEventListener('touchstart',e=>{ ty=e.target.closest('#seek')?null:e.touches[0].clientY },{passive:true});
$('player').addEventListener('touchend',e=>{ if(ty!==null&&e.changedTouches[0].clientY-ty>80) closePlayer(); ty=null });

const sk=$('seek'), at=e=>{ const r=sk.getBoundingClientRect(); dragTo=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*total(); tick() };
sk.onpointerdown=e=>{ if(!total()) return; dragging=true; sk.setPointerCapture(e.pointerId); at(e) };
sk.onpointermove=e=>{ if(dragging) at(e) };
sk.onpointerup=()=>{ if(!dragging) return; dragging=false; audio.currentTime=dragTo; tick() };
sk.onpointercancel=()=>{ dragging=false; tick() };
sk.onkeydown=e=>{ const d={ArrowRight:5,ArrowLeft:-5}[e.key]; if(d){ e.preventDefault(); audio.currentTime=Math.max(0,Math.min(total(),audio.currentTime+d)) } };

let editing=null;
function openEdit(id){ editing=byId(id); if(!editing) return; $('eTitle').value=editing.title; $('eArtist').value=editing.artist; armed(false);
  $('eFolders').hidden=!folders.length; $('eFolders').lastElementChild.replaceChildren(...folders.map(f=>{ const l=document.createElement('label'), c=document.createElement('input'); c.type='checkbox'; c.value=f.id; c.checked=f.songs.includes(id); l.append(c,f.name); return l })); $('edit').returnValue=''; $('edit').showModal() }
let arm=false; function armed(v){ arm=v; $('eDel').textContent=v?'再按一次就刪除':'刪除這首歌' }
$('eCancel').onclick=()=>$('edit').close();
$('edit').onclick=e=>{ if(e.target===$('edit')) $('edit').close() };
$('edit').onclose=async()=>{ if($('edit').returnValue!=='save') return; const s=editing; s.title=$('eTitle').value.trim()||s.title; s.artist=$('eArtist').value.trim(); if(!s.cover) s.hue=hueOf(s.title+s.artist);
  for(const c of $('eFolders').querySelectorAll('input')){ const f=folderBy(c.value); if(f&&c.checked!==f.songs.includes(s.id)){ const n=new Set(f.songs); c.checked?n.add(s.id):n.delete(s.id); await setMembers(f,n) } }
  try{ await saveSong(s); toast('已儲存',1400) }catch{ toast('沒有存成功，請再試一次') } renderAll(); if(cur===s){ renderNow(); media() } };
$('eDel').onclick=async()=>{
  if(!arm) return armed(true); const s=editing;
  const fs=folders.filter(f=>f.songs.includes(s.id));
  try{ await tx(['songs','files','folders'],'readwrite',t=>{ t.objectStore('songs').delete(s.id); t.objectStore('files').delete(s.id); for(const f of fs) t.objectStore('folders').put({...f,songs:f.songs.filter(x=>x!==s.id)}) }); for(const f of fs) f.songs=f.songs.filter(x=>x!==s.id) }catch{ return toast('沒有刪除成功，請再試一次') }
  $('edit').close(); songs=songs.filter(x=>x!==s); const was=cur===s, playing=!audio.paused, i=queue.indexOf(s.id);
  base=base.filter(x=>x!==s.id); queue=queue.filter(x=>x!==s.id); if(i>=0&&i<pos) pos--;
  if(was){ token++; if(queue.length) goto(Math.min(i,queue.length-1),playing); else{ audio.pause(); audio.removeAttribute('src'); URL.revokeObjectURL(curUrl); cur=null; curUrl=''; pos=-1; dropReady(); renderNow(); if('mediaSession' in navigator) navigator.mediaSession.metadata=null } } else prepare();
  if(coverUrls.has(s.id)){ URL.revokeObjectURL(coverUrls.get(s.id)); coverUrls.delete(s.id) }
  renderAll(); toast(`已刪除「${s.title}」`);
};

/* ---------- 避開右下角的 Netlify 標誌 ---------- */
let badgeEl=null; const badgeSize=new ResizeObserver(()=>dodge()), badgeLook=new MutationObserver(()=>dodge());
function dodge(){
  const f=document.querySelector('#nl-badge-frame,body>iframe,html>iframe');
  if(f!==badgeEl){ badgeSize.disconnect(); badgeLook.disconnect(); badgeEl=f; if(f){ badgeSize.observe(f); badgeLook.observe(f,{attributes:true,attributeFilter:['style','class','hidden']}) } }
  let h=0; if(f){ const r=f.getBoundingClientRect(), c=getComputedStyle(f); if(r.height>120) return;   // 標誌展開成說明卡片時，版面不跟著跳
    if(r.width>8&&r.height>8&&c.visibility!=='hidden'&&c.opacity!=='0'&&r.bottom>innerHeight*.7) h=Math.max(0,Math.ceil(innerHeight-r.top)) }
  document.documentElement.style.setProperty('--badge',h+'px');
}
const badgeWatch=new MutationObserver(dodge); badgeWatch.observe(document.documentElement,{childList:true}); badgeWatch.observe(document.body,{childList:true});
addEventListener('resize',dodge); dodge();

/* ---------- 安裝與啟動 ---------- */
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
$('installIos').hidden=standalone||!ios;
let askInstall; addEventListener('beforeinstallprompt',e=>{ e.preventDefault(); askInstall=e; $('installAndroid').hidden=false });
$('install').onclick=async()=>{ if(!askInstall) return; askInstall.prompt(); await askInstall.userChoice; askInstall=null; $('installAndroid').hidden=true };
if('serviceWorker' in navigator){
  // 有新版時自動換上，正在聽歌就等下次打開
  const had=!!navigator.serviceWorker.controller; navigator.serviceWorker.addEventListener('controllerchange',()=>{ if(had&&audio.paused&&!document.querySelector('dialog[open]')&&!$('add').disabled) location.reload() });
  navigator.serviceWorker.register('sw.js').catch(()=>{});
}
(async()=>{
  if(history.state) history.replaceState(null,'');
  renderModes(); renderPlay();
  try{ songs=await tx(['songs'],'readonly',t=>t.objectStore('songs').getAll()); folders=(await tx(['folders'],'readonly',t=>t.objectStore('folders').getAll())).sort((a,b)=>a.added-b.added) }catch{ toast('打不開儲存空間。請關閉無痕模式後再試一次',0) }
  renderAll(); setTab(songs.length||folders.length?ls.get('tab','songs'):'songs');
  const l=ls.get('last',null), s=l&&byId(l.id);
  if(s){ const fo=folderBy(l.src); setSource(fo?.songs.includes(s.id)?fo.id:'all'); setQueue((src==='all'?shown:inFolder(fo)).map(x=>x.id),s.id); const mine=++token, f=await getFile(s.id).catch(()=>null); if(f&&mine===token) begin(s,URL.createObjectURL(f),false,l.t) }
})();
