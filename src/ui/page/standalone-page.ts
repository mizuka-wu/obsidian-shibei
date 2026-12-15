// ui/page/standalone-page.ts —— 独立页面（C-003 / C-004）：与侧栏共享同一 core 门面的第二客户端。
// Notion AI 风格：整页居中对话 或 侧边面板形态（?layout=panel / 头部 ⇄ 切换，记忆在 localStorage）；
// ?theme=dark|light 覆盖主题（Obsidian 内嵌标签页传入）。
// 单文件 vanilla HTML/JS，由 page-server 注入 token 后下发。只走 HTTP API，页面永远拿不到 API key。
// 注意：页面里的"当前笔记/选中"上下文 = Obsidian 里当前活动编辑器（服务端解析）。

export function renderStandalonePage(token: string): string {
  return PAGE_HTML.replaceAll('__TOKEN__', token);
}

const PAGE_HTML = `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>拾贝</title>
<style>
:root { --bg:#fff; --fg:#37352f; --muted:#9b9a97; --border:#e9e9e7; --hover:#f7f6f5; --user:#f1f1ef; --err:#f6e0e0; --card:#fff; --shadow:0 4px 16px rgba(15,15,15,.08); --btn:#37352f; --btntext:#fff; }
@media (prefers-color-scheme: dark){ :root { --bg:#191919; --fg:#e6e6e4; --muted:#71706c; --border:#2f2f2f; --hover:#202020; --user:#2c2c2c; --err:#432222; --card:#202020; --shadow:0 4px 16px rgba(0,0,0,.4); --btn:#e6e6e4; --btntext:#191919; } }
html[data-theme=light]{ --bg:#fff; --fg:#37352f; --muted:#9b9a97; --border:#e9e9e7; --hover:#f7f6f5; --user:#f1f1ef; --err:#f6e0e0; --card:#fff; --shadow:0 4px 16px rgba(15,15,15,.08); --btn:#37352f; --btntext:#fff; }
html[data-theme=dark]{ --bg:#191919; --fg:#e6e6e4; --muted:#71706c; --border:#2f2f2f; --hover:#202020; --user:#2c2c2c; --err:#432222; --card:#202020; --shadow:0 4px 16px rgba(0,0,0,.4); --btn:#e6e6e4; --btntext:#191919; }
* { box-sizing:border-box }
body { margin:0; font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif; background:var(--bg); color:var(--fg); height:100vh; display:flex; }
#col { flex:1; display:flex; flex-direction:column; min-width:0; background:var(--bg); }
body[data-layout=panel] { background:#00000022; justify-content:flex-end; }
body[data-layout=panel] #col { width:420px; max-width:100%; border-left:1px solid var(--border); box-shadow:-8px 0 24px rgba(0,0,0,.12); }
header { display:flex; align-items:center; gap:8px; padding:10px 16px; color:var(--muted); font-size:13px; }
header b { color:var(--fg); font-size:14px; }
.spacer { flex:1 }
.icobtn { background:none; border:0; color:var(--muted); border-radius:6px; padding:4px 8px; cursor:pointer; font-size:13px; }
.icobtn:hover { background:var(--hover); color:var(--fg) }
#msgs { flex:1; overflow-y:auto; padding:8px 24px 16px; }
#col2 { max-width:720px; margin:0 auto; display:flex; flex-direction:column; gap:14px; width:100%; }
body[data-layout=panel] #col2 { max-width:none; padding:0 4px }
.greet { text-align:center; margin-top:14vh; }
.greet h1 { font-size:22px; font-weight:600; margin:0 0 6px }
.greet p { color:var(--muted); margin:0; font-size:13px }
.urow { display:flex; justify-content:flex-end }
.urow .ub { background:var(--user); border-radius:16px; padding:6px 14px; max-width:80%; white-space:pre-wrap; word-break:break-word }
.arow { white-space:pre-wrap; word-break:break-word }
.err { background:var(--err); border-radius:8px; padding:6px 12px }
.hint { color:var(--muted); font-size:12px }
#stage { color:var(--muted); font-size:12px; padding:0 24px; min-height:18px }
#plan { max-width:720px; margin:6px auto; border:1px solid var(--border); border-radius:8px; padding:10px 14px; display:none; background:var(--card); width:calc(100% - 48px) }
#plan pre { white-space:pre-wrap; margin:6px 0; font-size:12px; color:var(--muted) }
footer { padding:8px 24px 16px }
#composer { position:relative; max-width:720px; margin:0 auto; border:1px solid var(--border); border-radius:16px; box-shadow:var(--shadow); background:var(--card); padding:10px 12px 8px }
body[data-layout=panel] #composer { max-width:none }
textarea { width:100%; border:0; outline:0; resize:none; background:transparent; color:var(--fg); font:inherit; min-height:24px; max-height:200px; }
#crow { display:flex; align-items:center; gap:8px; margin-top:4px }
#crow label { font-size:12px; color:var(--muted); display:flex; gap:4px; align-items:center; cursor:default }
.skillSel { background:none; border:0; color:var(--muted); font-size:12px; max-width:130px; outline:0; }
.sendb { width:28px; height:28px; border-radius:50%; border:0; background:var(--btn); color:var(--btntext); cursor:pointer; font-size:15px; line-height:1; }
.sendb:disabled { opacity:.35; cursor:default }
.btn { background:var(--btn); color:var(--btntext); border:0; border-radius:6px; padding:5px 12px; font-size:13px; cursor:pointer }
.btn.ghost { background:none; color:var(--muted); border:1px solid var(--border) }
.btn:hover { opacity:.85 }
.acts { display:flex; gap:6px; margin-top:2px; min-height:22px }
.act { background:none; border:0; color:var(--muted); font-size:12px; cursor:pointer; padding:2px 6px; border-radius:4px }
.act:hover { background:var(--hover); color:var(--fg) }
.chips { margin-top:6px; display:flex; flex-wrap:wrap; gap:4px; align-items:center }
.chip { background:var(--hover); border:1px solid var(--border); border-radius:10px; padding:1px 8px; font-size:12px; color:var(--fg); cursor:pointer; white-space:nowrap }
.tlines { margin:2px 0 }
.tline { font-size:11px; color:var(--muted); overflow-wrap:anywhere }
.chip:hover { background:var(--user) }
.cin{white-space:pre-wrap;word-break:break-word;overflow-y:auto;min-height:44px;max-height:200px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;outline:none}
.cin:empty::before{content:attr(data-placeholder);opacity:.35;pointer-events:none}
.cchip{display:inline-flex;align-items:center;vertical-align:baseline;background:var(--hover);border:1px solid var(--border);border-radius:10px;padding:0 8px;font-size:11px;user-select:none;-webkit-user-select:none;cursor:default;white-space:nowrap}
#pop { position:fixed; z-index:20; right:16px; bottom:90px; width:min(420px,92vw); max-height:60vh; overflow:auto; background:var(--card); border:1px solid var(--border); border-radius:12px; box-shadow:var(--shadow); padding:12px 14px; display:none }
#pop h3 { margin:0 0 6px; font-size:13px; word-break:break-all }
#pop pre { white-space:pre-wrap; font-family:inherit; font-size:12.5px; color:var(--muted); margin:0 0 8px }
#slashpop{position:absolute;left:0;right:0;bottom:calc(100% + 6px);background:var(--card);border:1px solid var(--border);border-radius:12px;box-shadow:var(--shadow);max-height:280px;overflow:auto;display:none;padding:4px;z-index:20}
.sgroup{font-size:10px;color:var(--muted);padding:4px 8px 2px}
.srow{display:flex;align-items:baseline;gap:8px;padding:5px 8px;border-radius:6px;cursor:pointer}
.srow.is-active,.srow:hover{background:var(--hover)}
.sname{font-size:13px;color:var(--fg)}
.sdesc{flex:1;min-width:0;font-size:10px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stok{margin-left:auto;font-family:ui-monospace,monospace;font-size:10px;color:var(--muted)}
.sempty{color:var(--muted);font-size:12px;padding:6px 8px}
.caret:after { content:'▍'; animation:bl 1s steps(2) infinite; color:var(--muted) }
@keyframes bl { 50% { opacity:0 } }
</style>
</head>
<body>
<div id="col">
  <header><b>拾贝</b><span class="hint" id="ctxhint">上下文 = Obsidian 正在编辑的笔记</span><div class="spacer"></div>
    <button class="icobtn" id="laybtn" title="整页 / 侧边面板切换">⇄</button></header>
  <div id="msgs"><div id="col2">
    <div class="greet" id="greet"><h1>有什么可以帮你的？</h1><p>@路径/文件 附加笔记 · 路径以 / 结尾附加整个文件夹 · 开头 / 唤出技能与命令</p></div>
  </div></div>
  <div id="stage"></div>
  <div id="plan"></div>
  <footer><div id="composer">
    <div id="in" class="cin" contenteditable="true" data-placeholder="询问拾贝…（Enter 发送，Shift+Enter 换行）"></div>
    <div id="slashpop"></div>
    <div id="crow"><label><input type="checkbox" id="rewrite">原地改写选中</label>
      <select id="skill" class="skillSel"><option value="">自动匹配技能</option></select>
      <div class="spacer"></div>
      <button class="sendb" id="send" title="发送（生成中再点 = 停止）">↑</button></div>
  </div></footer>
</div>
<div id="pop"></div>
<script>
var TOKEN='__TOKEN__';
var H={'Content-Type':'application/json'}; if(TOKEN)H['x-shibei-token']=TOKEN;
var running=false,requestId=null,streamEl=null,lastPlan=null,connected=false,lastArow=null,lastRunBody=null,lastTline=null;
function fail(e){ addMsg('连不上拾贝服务（'+(e&&e.message?e.message:e)+'）——这台机器的 Obsidian 开着吗？设置里「独立页面服务」开了吗？','err'); }
var STAGES={'assemble-context':'装配上下文…','match-skill':'匹配技能…','call-model':'调用模型…','make-plan':'生成写回计划…'};
function $(id){return document.getElementById(id)}
function esc(s){var d=document.createElement('div');d.textContent=s;return d.innerHTML}

// URL 参数：theme=dark|light（Obsidian 内嵌时传入）；layout=panel（侧边面板形态）
var QS=new URLSearchParams(location.search);
if(QS.get('theme'))document.documentElement.setAttribute('data-theme',QS.get('theme'));
var layout=localStorage.getItem('sb-layout')||QS.get('layout')||'page';
function applyLayout(){document.body.setAttribute('data-layout',layout);$('laybtn').textContent=layout==='panel'?'⤢':'⇄'}
$('laybtn').onclick=function(){layout=layout==='panel'?'page':'panel';localStorage.setItem('sb-layout',layout);applyLayout()};
applyLayout();

function addMsg(text,cls){
  var g=$('greet'); if(g)g.remove();
  var d=document.createElement('div');
  if(cls==='user'){ var r=document.createElement('div'); r.className='urow'; var b=document.createElement('div'); b.className='ub'; b.textContent=text; r.appendChild(b); d=r; }
  else if(cls==='hint'||cls==='err'){ d.className=cls; d.textContent=text; }
  else { d.className='arow'; d.textContent=text; }
  $('col2').appendChild(d); $('msgs').scrollTop=1e9; return d;
}
// C-017：带动作条的回答轮（复制/重新生成）+ 流式光标；旧回答自动失去「重新生成」
function addArow(){
  var g=$('greet'); if(g)g.remove();
  if(lastArow){ var old=lastArow.querySelector('.act--regen'); if(old)old.remove(); }
  var d=document.createElement('div'); d.className='arow';
  var tx=document.createElement('div'); tx.className='txt caret'; d.appendChild(tx);
  var tl=document.createElement('div'); tl.className='tlines'; d.appendChild(tl); lastTline=null;
  var acts=document.createElement('div'); acts.className='acts';
  var cp=document.createElement('button'); cp.className='act'; cp.textContent='复制';
  cp.onclick=function(){ navigator.clipboard.writeText(tx.textContent); };
  var rg=document.createElement('button'); rg.className='act act--regen'; rg.textContent='重新生成';
  rg.onclick=function(){ if(running||!lastRunBody||!lastArow)return; lastArow.remove(); lastArow=null;
    fetch('/api/rewind',{method:'POST',headers:H,body:JSON.stringify({session:'page'})}).then(function(){ runBody(lastRunBody); }); };
  acts.appendChild(cp); acts.appendChild(rg); d.appendChild(acts);
  $('col2').appendChild(d); $('msgs').scrollTop=1e9; lastArow=d; return tx;
}
function addChips(row,items){
  var box=document.createElement('div'); box.className='chips';
  var lb=document.createElement('span'); lb.className='hint'; lb.textContent='自动检索 '+items.length+'：'; box.appendChild(lb);
  items.forEach(function(it){ var p=it.path||it; var b=document.createElement('button'); b.className='chip';
    b.textContent=p.split('/').pop().replace(/\\.md$/i,''); b.title=p; b.onclick=function(){ openPop(p); }; box.appendChild(b); });
  row.appendChild(box); $('msgs').scrollTop=1e9;
}
function isWS(c){ var n=c.charCodeAt(0); return n===32||n===9||n===10||n===13; }
function cinSer(){
  var out='';
  function walk(n){
    if(n.nodeType===3){ out+=n.nodeValue||''; return; }
    if(n.nodeType!==1) return;
    if(n.tagName==='BR'){ out+=String.fromCharCode(10); return; }
    if(n.classList&&n.classList.contains('cchip')){
      out+=(n.getAttribute('data-type')==='mention')?'@'+(n.getAttribute('data-path')||''):(n.getAttribute('data-text')||'');
      return;
    }
    if(n.tagName==='DIV'||n.tagName==='P'){ if(out&&!isWS(out.slice(-1))) out+=String.fromCharCode(10); }
    var kids=n.childNodes;
    for(var i=0;i<kids.length;i++) walk(kids[i]);
    if(n.tagName==='DIV'||n.tagName==='P') out+=String.fromCharCode(10);
  }
  walk($('in'));
  return out;
}
function makeChip(path){
  var s=document.createElement('span');
  s.className='cchip'; s.setAttribute('contenteditable','false');
  s.setAttribute('data-type','mention'); s.setAttribute('data-path',path);
  s.textContent='@'+path.split('/').pop(); s.title=path;
  return s;
}
function insertChipAtStart(chip){
  var el=$('in'); el.focus();
  el.insertBefore(document.createTextNode(' '),el.firstChild);
  el.insertBefore(chip,el.firstChild);
  var r=document.createRange(); r.setStartAfter(chip.nextSibling); r.collapse(true);
  var s=window.getSelection(); s.removeAllRanges(); s.addRange(r);
}
function snapMention(){
  var s=window.getSelection();
  if(!s||!s.rangeCount) return;
  var n=s.anchorNode; if(!n||n.nodeType!==3) return;
  var t=n.nodeValue||'', pos=s.anchorOffset, before=t.slice(0,pos);
  if(!before.length||!isWS(before.slice(-1))) return;
  var i=before.length-1;
  while(i>=0&&isWS(before[i]))i--;
  var end=i+1;
  while(i>=0&&!isWS(before[i])&&before[i]!=='@')i--;
  if(i<0||before[i]!=='@')return;
  var token=before.slice(i+1,end);
  if(!token)return;
  fetch('/api/note?path='+encodeURIComponent(token),{headers:H}).then(function(r){return r.json()}).then(function(d){
    if(!d||d.error){ return fetch('/api/note?path='+encodeURIComponent(token+'.md'),{headers:H}).then(function(r2){return r2.json()}).then(function(d2){ return (!d2||d2.error)?null:d2.path; }); }
    return d.path;
  }).then(function(path){
    if(!path)return;
    var text2=n.nodeValue||'';
    var at=text2.indexOf('@'+token);
    if(at<0)return;
    var tail=n.splitText(at);
    tail.deleteData(0,token.length+2);
    var chip=makeChip(path);
    n.parentNode.insertBefore(chip,tail);
    n.parentNode.insertBefore(document.createTextNode(' '),tail);
    var r=document.createRange(); r.setStart(tail,0); r.collapse(true);
    var sel=window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }).catch(function(){});
}
function openPop(p){
  var pop=$('pop'); pop.style.display='block'; pop.innerHTML='<h3>'+esc(p)+'</h3><pre>加载中…</pre>';
  fetch('/api/note?path='+encodeURIComponent(p),{headers:H}).then(function(r){return r.json()}).then(function(d){
    if(d.error){ pop.innerHTML='<h3>'+esc(p)+'</h3><pre>'+esc(d.error)+'</pre>'; return; }
    pop.innerHTML='<h3>'+esc(d.path)+'</h3><pre>'+esc(String(d.content).slice(0,2500))+'</pre>';
    var a=document.createElement('button'); a.className='btn'; a.textContent='就这篇追问';
    a.onclick=function(){ insertChipAtStart(makeChip(d.path)); pop.style.display='none'; };
    var c=document.createElement('button'); c.className='btn ghost'; c.textContent='关闭';
    c.onclick=function(){ pop.style.display='none'; };
    pop.appendChild(a); pop.appendChild(document.createTextNode(' ')); pop.appendChild(c);
  }).catch(function(e){ pop.innerHTML='<h3>'+esc(p)+'</h3><pre>读取失败：'+esc(String(e))+'</pre>'; });
}
function loadHistory(){
  fetch('/api/history?session=page',{headers:H}).then(function(r){connected=true;return r.json()}).then(function(d){
    (d.messages||[]).forEach(function(m){ addMsg(m.content, m.role==='user'?'user':'arow'); });
  }).catch(function(e){ fail(e); });
}
function loadSkills(){
  return fetch('/api/skills',{headers:H}).then(function(r){return r.json()}).then(function(d){
    skillCache=d.skills||[];
    skillReady=true;
    var sel=$('skill');
    (d.skills||[]).forEach(function(s){ var o=document.createElement('option'); o.value=s.id; o.textContent=(s.sourceType==='bundled'?s.name+' ·内置':s.name); sel.appendChild(o); });
    refreshSlash();
  }).catch(function(){ skillReady=true; refreshSlash(); });
}
var dataP=Promise.all([loadSkills(),loadCommands()]);

// C-050: 行首 / 技能与命令菜单(对齐 Claude Code: 选中回填 /token 文本, Enter 发送时生效)
// 全部零正则零转义: 字符判定走 isWS(charCodeAt), 反斜杠层数经工具传输不可信(C-026/C-050 实锤)
var slashItems=[],slashIdx=0,skillCache=[],cmdCache=[],skillReady=false,cmdReady=false;
function hasSpace(s){ for(var i=0;i<s.length;i++){ if(isWS(s.charAt(i))) return true; } return false; }
function tokOf(name,id){ return hasSpace(name)?id:name; }
function caretBefore(){
  var s=window.getSelection();
  if(!s||!s.rangeCount||!$('in').contains(s.anchorNode)) return cinSer();
  var r=document.createRange(); r.selectNodeContents($('in')); r.setEnd(s.anchorNode,s.anchorOffset);
  return r.toString();
}
function slashQ(){
  var b=caretBefore();
  if(!b.length||b.charAt(0)!=='/') return null;
  for(var i=1;i<b.length;i++){ if(isWS(b.charAt(i))) return null; }
  return b.slice(1);
}
function loadCommands(){
  return fetch('/api/commands',{headers:H}).then(function(r){return r.json()}).then(function(d){ cmdCache=d.commands||[]; cmdReady=true; refreshSlash(); }).catch(function(){ cmdReady=true; refreshSlash(); });
}
function refreshSlash(){
  if($('slashpop')&&$('slashpop').style.display==='block'){ var q=slashQ(); if(q!==null){ updateSlash(q); } }
}
function slashAll(){
  var out=[];
  skillCache.forEach(function(s){ out.push({kind:'skill',id:s.id,name:s.name,desc:s.description||'',token:tokOf(s.name,s.id)}); });
  cmdCache.forEach(function(c){ out.push({kind:'command',id:c.id,name:c.name,desc:'',token:tokOf(c.name,c.id)}); });
  return out;
}
function matchSlash(raw,items){
  if(raw.charAt(0)!=='/') return null;
  var best=null,bestLen=0;
  items.forEach(function(it){
    [it.token,it.name,it.id].forEach(function(key){
      var p='/'+key;
      if(raw.slice(0,p.length)!==p) return;
      if(raw.length>p.length&&!isWS(raw.charAt(p.length))) return;
      if(p.length>bestLen){ best=it; bestLen=p.length; }
    });
  });
  if(!best) return null;
  var rest=raw.slice(bestLen),k=0;
  while(k<rest.length&&isWS(rest.charAt(k))) k++;
  return {item:best,rest:rest.slice(k)};
}
function updateSlash(q){
  var ql=q.toLowerCase();
  function hit(it){ return !ql || it.name.toLowerCase().indexOf(ql)>=0 || it.token.toLowerCase().indexOf(ql)>=0 || it.desc.toLowerCase().indexOf(ql)>=0; }
  function rank(it){ return (ql && it.name.toLowerCase().indexOf(ql)===0)?0:1; }
  var all=slashAll().filter(hit);
  all.sort(function(a,b){ return rank(a)-rank(b); });
  var skills=all.filter(function(it){ return it.kind==='skill'; }).slice(0,5);
  var cmds=all.filter(function(it){ return it.kind==='command'; }).slice(0,5);
  slashItems=skills.concat(cmds); slashIdx=0;
  renderSlash();
}
function renderSlash(){
  var pop=$('slashpop'); pop.innerHTML='';
  if(!(skillReady&&cmdReady)){
    var ld=document.createElement('div'); ld.className='sempty'; ld.textContent='技能加载中…';
    pop.appendChild(ld);
  }
  if(!slashItems.length){
    if(skillReady&&cmdReady){ var e=document.createElement('div'); e.className='sempty'; e.textContent='无匹配的技能或命令'; pop.appendChild(e); }
    pop.style.display='block'; return;
  }
  [['skill','技能'],['command','命令']].forEach(function(g){
    var rows=slashItems.filter(function(it){ return it.kind===g[0]; });
    if(!rows.length) return;
    var h=document.createElement('div'); h.className='sgroup'; h.textContent=g[1]; pop.appendChild(h);
    rows.forEach(function(it){
      var idx=slashItems.indexOf(it);
      var row=document.createElement('div'); row.className='srow'+(idx===slashIdx?' is-active':'');
      var n=document.createElement('span'); n.className='sname'; n.textContent=it.name; row.appendChild(n);
      if(it.desc){ var d=document.createElement('span'); d.className='sdesc'; d.textContent=it.desc; row.appendChild(d); }
      if(it.token!==it.name){ var t=document.createElement('span'); t.className='stok'; t.textContent=it.token; row.appendChild(t); }
      row.addEventListener('mousedown',function(ev){ ev.preventDefault(); });
      row.addEventListener('click',function(){ pickSlash(idx); });
      pop.appendChild(row);
    });
  });
  pop.style.display='block';
}
function moveSlash(d){
  if(!slashItems.length) return;
  slashIdx=(slashIdx+d+slashItems.length)%slashItems.length;
  renderSlash();
  var a=$('slashpop').querySelector('.is-active');
  if(a&&a.scrollIntoView) a.scrollIntoView({block:'nearest'});
}
function locateText(abs){
  var w=document.createTreeWalker($('in'),NodeFilter.SHOW_TEXT),n,c=0;
  while((n=w.nextNode())){ var len=(n.nodeValue||'').length; if(c+len>=abs) return {node:n,offset:abs-c}; c+=len; }
  return {node:$('in'),offset:$('in').childNodes.length};
}
function pickSlash(i){
  var it=slashItems[i]; if(!it) return;
  var sel=window.getSelection();
  if(sel&&sel.rangeCount&&sel.anchorNode&&$('in').contains(sel.anchorNode)){
    var endNode=sel.anchorNode, endOffset=sel.anchorOffset;
    if(endNode.nodeType===3){ var t=endNode.nodeValue||''; while(endOffset<t.length&&!isWS(t.charAt(endOffset))) endOffset++; }
    var s=locateText(0);
    var del=document.createRange(); del.setStart(s.node,s.offset); del.setEnd(endNode,endOffset);
    del.deleteContents();
    var tn=document.createTextNode('/'+it.token+' ');
    del.insertNode(tn); del.setStartAfter(tn); del.collapse(true);
    sel.removeAllRanges(); sel.addRange(del);
  } else { $('in').textContent='/'+it.token+' '; }
  closeSlash(); $('in').focus();
}
function closeSlash(){ slashItems=[]; var p=$('slashpop'); if(p) p.style.display='none'; }

function parseInput(raw){
  var ctx={currentNote:true,selection:$('rewrite').checked}; var notes=[]; var folder;
  var input=raw.replace(/(?:^|\\s)@([^\\s@]+)/g,function(_m,t){
    if(t.charAt(t.length-1)==='/'){ folder=t.replace(/\\/+$/,''); }
    else { notes.push(/\\.md$/i.test(t)?t:t+'.md'); }
    return ' ';
  }).trim();
  if(notes.length)ctx.notePaths=notes;
  if(folder)ctx.folder=folder;
  return {input:input,ctx:ctx};
}

function setRunning(v){ running=v; $('send').textContent=v?'■':'↑'; if(!v){$('stage').textContent='';streamEl=null;} }

function showPlan(plan){
  lastPlan=plan; var p=$('plan');
  var lines=(plan.operations||[]).map(function(o){var a=o.kind==='replace-anchor'&&o.anchor?'，锚「'+(o.anchor.length>24?o.anchor.slice(0,24)+'…':o.anchor)+'」':'';return o.kind+' → '+o.notePath+(o.locationHint?'（'+o.locationHint+'）':'')+a}).join('\\n');
  p.innerHTML='<b>写回计划</b><pre>'+esc((plan.summary?plan.summary+'\\n':'')+lines)+'</pre>'+
    '<button class="btn" id="papply">应用写回</button> <button class="btn ghost" id="pignore">忽略</button>';
  p.style.display='block';
  $('papply').onclick=function(){
    $('papply').disabled=true;
    fetch('/api/apply',{method:'POST',headers:H,body:JSON.stringify({plan:lastPlan})})
      .then(function(r){return r.json()})
      .then(function(res){ p.style.display='none'; addMsg(res.partialFailure?'写回部分失败：已写入部分可用 Obsidian 回滚命令恢复':'写回完成 ✓','hint'); })
      .catch(function(e){ addMsg('写回失败：'+e,'err'); $('papply').disabled=false; });
  };
  $('pignore').onclick=function(){ p.style.display='none'; };
}

function handleEvent(e){
  if(e.type==='stage'){ requestId=e.requestId; $('stage').textContent=STAGES[e.stage]||e.stage; }
  else if(e.type==='tool'){
    if(e.status==='start')$('stage').textContent='🔌 调用工具 '+e.tool+'…';
    else if(e.status==='done')$('stage').textContent='✓ '+e.tool+(e.detail?'：'+e.detail:'');
    else $('stage').textContent='✗ '+e.tool+(e.detail?'：'+e.detail:'');
    if(lastArow){ var box=lastArow.querySelector('.tlines'); if(box){
      var nm=(e.tool||'').indexOf('__')>=0?e.tool.slice(e.tool.indexOf('__')+2):e.tool;
      var ic=e.status==='start'?'…':e.status==='done'?'✓':'✗';
      if(e.status==='start'||!lastTline){ lastTline=document.createElement('div'); lastTline.className='tline'; box.appendChild(lastTline); }
      lastTline.textContent=ic+' '+nm;
      if(e.status!=='start'&&e.detail)lastTline.textContent+=' \u00b7 '+e.detail.split(String.fromCharCode(10))[0].slice(0,40);
    } }
  }
  else if(e.type==='token'){ if(streamEl){ streamEl.textContent+=e.text; $('msgs').scrollTop=1e9; } }
  else if(e.type==='done'){
    var r=e.result;
    if(streamEl&&r.replyText)streamEl.textContent=r.replyText;
    if(streamEl)streamEl.classList.remove('caret');
    if(r.autoContext&&r.autoContext.length&&lastArow)addChips(lastArow,r.autoContext);
    if(r.usage&&r.usage.promptTokens!=null)addMsg('tokens: 提示 '+r.usage.promptTokens+' / 输出 '+r.usage.completionTokens,'hint');
    if(r.finish==='cancelled')$('stage').textContent='已取消';
    if(r.plan)showPlan(r.plan);
  }
  else if(e.type==='error'){ if(streamEl&&!streamEl.textContent&&streamEl.parentElement&&lastArow)lastArow.remove(); else if(streamEl){streamEl.textContent+='（出错）';streamEl.classList.remove('caret');} addMsg('出错：'+((e.error&&e.error.message)||e.message||''),'err'); }
}

async function send(){
  if(running){ // 生成中再点一次 = 停止
    if(requestId)fetch('/api/stop',{method:'POST',headers:H,body:JSON.stringify({requestId:requestId})});
    return;
  }
  var raw=cinSer().trim(); if(!raw)return;
  closeSlash();
  // C-050: /命令=拦截执行不进模型, /技能=显式命中随消息走, 未知=/ 开头的普通文本照发
  if(raw.charAt(0)==='/'){ try{ await dataP; }catch(e2){} }
  var hit=matchSlash(raw,slashAll());
  if(hit&&hit.item.kind==='command'){
    var cmd=hit.item;
    $('in').textContent=hit.rest;
    fetch('/api/command',{method:'POST',headers:H,body:JSON.stringify({id:cmd.id})})
      .then(function(r){return r.json()})
      .then(function(d){ addMsg(d&&d.ok?('已执行：'+cmd.name):('命令执行失败：'+cmd.name),'hint'); })
      .catch(function(){ addMsg('命令执行失败：'+cmd.name,'err'); });
    return;
  }
  var skillTok=(hit&&hit.item.kind==='skill')?hit.item:null;
  var pr=parseInput(skillTok?hit.rest:raw);
  if(!pr.input){ addMsg(skillTok?'只写了技能名，请补充问题':'只写了引用，请补充问题','hint'); return; }
  addMsg(raw,'user'); $('in').innerHTML=''; $('in').style.height='auto'; $('plan').style.display='none';
  lastRunBody={sessionId:'page',input:pr.input,context:pr.ctx,skillId:skillTok?skillTok.id:$('skill').value||undefined,mode:$('rewrite').checked?'rewrite-selection':'chat'};
  await runBody(lastRunBody);
}
async function runBody(body){
  streamEl=addArow(); setRunning(true);
  try{
    var resp=await fetch('/api/run',{method:'POST',headers:H,body:JSON.stringify(body)});
    if(!resp.ok){ var m='HTTP '+resp.status; try{ var j=await resp.json(); if(j.error)m=j.error; }catch(_j){} addMsg(m==='401'?'访问令牌不对：设置页复制最新访问链接。':m,'err'); setRunning(false); return; }
    if(!resp.body){ addMsg('服务未返回数据流','err'); setRunning(false); return; }
    var reader=resp.body.getReader(), dec=new TextDecoder(), buf='';
    while(true){
      var it=await reader.read(); if(it.done)break;
      buf+=dec.decode(it.value,{stream:true});
      var i;
      while((i=buf.indexOf('\\n\\n'))>=0){
        var frame=buf.slice(0,i); buf=buf.slice(i+2);
        var line=frame.split('\\n').find(function(l){return l.indexOf('data:')===0});
        if(line){ try{ handleEvent(JSON.parse(line.slice(5).trim())); }catch(_e){} }
      }
    }
  }catch(e){ fail(e); }
  setRunning(false);
}

$('send').onclick=send;
$('in').addEventListener('keydown',function(e){
  if(e.isComposing||e.keyCode===229)return;
  if(slashItems.length&&$('slashpop').style.display==='block'){
    if(e.key==='ArrowDown'){ e.preventDefault(); moveSlash(1); return; }
    if(e.key==='ArrowUp'){ e.preventDefault(); moveSlash(-1); return; }
    if((e.key==='Enter'&&!e.shiftKey)||e.key==='Tab'){ e.preventDefault(); pickSlash(slashIdx); return; }
    if(e.key==='Escape'){ e.preventDefault(); closeSlash(); return; }
  }
  if(e.key==='Enter'&&!e.shiftKey){ e.preventDefault(); send(); }
});
$('in').addEventListener('input',function(){
  snapMention();
  var q=slashQ();
  if(q!==null){ updateSlash(q); } else { closeSlash(); }
  this.style.height='auto'; this.style.height=Math.min(this.scrollHeight,200)+'px';
});
$('in').addEventListener('blur',function(){ closeSlash(); });
loadHistory();
</script>
</body>
</html>`;
