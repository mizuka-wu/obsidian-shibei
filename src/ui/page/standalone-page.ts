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
#composer { max-width:720px; margin:0 auto; border:1px solid var(--border); border-radius:16px; box-shadow:var(--shadow); background:var(--card); padding:10px 12px 8px }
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
</style>
</head>
<body>
<div id="col">
  <header><b>拾贝</b><span class="hint" id="ctxhint">上下文 = Obsidian 正在编辑的笔记</span><div class="spacer"></div>
    <button class="icobtn" id="laybtn" title="整页 / 侧边面板切换">⇄</button></header>
  <div id="msgs"><div id="col2">
    <div class="greet" id="greet"><h1>有什么可以帮你的？</h1><p>@路径/文件 附加笔记 · 路径以 / 结尾附加整个文件夹</p></div>
  </div></div>
  <div id="stage"></div>
  <div id="plan"></div>
  <footer><div id="composer">
    <textarea id="in" rows="1" placeholder="询问拾贝…（Enter 发送，Shift+Enter 换行）"></textarea>
    <div id="crow"><label><input type="checkbox" id="rewrite">原地改写选中</label>
      <select id="skill" class="skillSel"><option value="">自动匹配技能</option></select>
      <div class="spacer"></div>
      <button class="sendb" id="send" title="发送（生成中再点 = 停止）">↑</button></div>
  </div></footer>
</div>
<script>
var TOKEN='__TOKEN__';
var H={'Content-Type':'application/json'}; if(TOKEN)H['x-shibei-token']=TOKEN;
var running=false,requestId=null,streamEl=null,lastPlan=null,connected=false;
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
function loadHistory(){
  fetch('/api/history?session=page',{headers:H}).then(function(r){connected=true;return r.json()}).then(function(d){
    (d.messages||[]).forEach(function(m){ addMsg(m.content, m.role==='user'?'user':'arow'); });
  }).catch(function(e){ fail(e); });
}
function loadSkills(){
  fetch('/api/skills',{headers:H}).then(function(r){return r.json()}).then(function(d){
    var sel=$('skill');
    (d.skills||[]).forEach(function(s){ var o=document.createElement('option'); o.value=s.id; o.textContent=(s.sourceType==='bundled'?s.name+' ·内置':s.name); sel.appendChild(o); });
  }).catch(function(){});
}
loadSkills();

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
  var lines=(plan.operations||[]).map(function(o){return o.kind+' → '+o.notePath+(o.locationHint?'（'+o.locationHint+'）':'')}).join('\\n');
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
  }
  else if(e.type==='token'){ if(streamEl){ streamEl.textContent+=e.text; $('msgs').scrollTop=1e9; } }
  else if(e.type==='done'){
    var r=e.result;
    if(streamEl&&r.replyText)streamEl.textContent=r.replyText;
    if(r.usage&&r.usage.promptTokens!=null)addMsg('tokens: 提示 '+r.usage.promptTokens+' / 输出 '+r.usage.completionTokens,'hint');
    if(r.finish==='cancelled')$('stage').textContent='已取消';
    if(r.plan)showPlan(r.plan);
  }
  else if(e.type==='error'){ if(streamEl)streamEl.remove(); addMsg('出错：'+((e.error&&e.error.message)||e.message||''),'err'); }
}

async function send(){
  if(running){ // 生成中再点一次 = 停止
    if(requestId)fetch('/api/stop',{method:'POST',headers:H,body:JSON.stringify({requestId:requestId})});
    return;
  }
  var raw=$('in').value.trim(); if(!raw)return;
  var pr=parseInput(raw); if(!pr.input){addMsg('只写了引用，请补充问题','hint');return;}
  addMsg(raw,'user'); $('in').value=''; $('in').style.height='auto'; $('plan').style.display='none';
  streamEl=addMsg('','arow'); setRunning(true);
  try{
    var resp=await fetch('/api/run',{method:'POST',headers:H,body:JSON.stringify({
      sessionId:'page', input:pr.input, context:pr.ctx, skillId:$('skill').value||undefined, mode:$('rewrite').checked?'rewrite-selection':'chat'
    })});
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
$('in').addEventListener('keydown',function(e){ if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();} });
$('in').addEventListener('input',function(){ this.style.height='auto'; this.style.height=Math.min(this.scrollHeight,200)+'px'; });
loadHistory();
</script>
</body>
</html>`;
