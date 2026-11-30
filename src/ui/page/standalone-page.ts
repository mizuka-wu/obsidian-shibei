// ui/page/standalone-page.ts —— 独立页面（C-003）：与侧栏共享同一 core 门面的第二客户端。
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
<title>拾贝 Shibei</title>
<style>
:root { color-scheme: light dark; --bg:#16181d; --panel:#1f2229; --border:#33373f; --fg:#d8dce3; --muted:#8a919c; --accent:#4c9e7f; --user:#2b2f37; --err:#5a2b2b; }
@media (prefers-color-scheme: light){ :root { --bg:#f5f6f8; --panel:#fff; --border:#d9dce1; --fg:#2b2f37; --muted:#6b7280; --accent:#2e7d5b; --user:#e8eaee; --err:#f6e0e0; } }
* { box-sizing:border-box }
body { margin:0; font:14px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif; background:var(--bg); color:var(--fg); display:flex; flex-direction:column; height:100vh; }
#msgs { flex:1; overflow-y:auto; padding:16px; display:flex; flex-direction:column; gap:10px; }
.msg { max-width:760px; padding:8px 12px; border-radius:10px; white-space:pre-wrap; word-break:break-word; }
.user { align-self:flex-end; background:var(--user) }
.assist { align-self:stretch; background:var(--panel); border:1px solid var(--border) }
.err { align-self:stretch; background:var(--err) }
.usage,.hint { color:var(--muted); font-size:12px }
#stage { min-height:20px; color:var(--muted); font-size:12px; padding:0 16px }
#plan { margin:8px 16px; border:1px solid var(--accent); border-radius:10px; padding:10px 12px; display:none }
#plan pre { white-space:pre-wrap; margin:6px 0; font-size:12px }
footer { display:flex; gap:8px; padding:12px 16px; align-items:center }
footer label { font-size:12px; color:var(--muted); display:flex; gap:4px; align-items:center }
.spacer { flex:1 }
textarea { flex:1; min-height:56px; resize:vertical; background:var(--panel); color:var(--fg); border:1px solid var(--border); border-radius:10px; padding:8px 10px; font:inherit }
button { background:var(--accent); color:#fff; border:0; border-radius:8px; padding:8px 14px; cursor:pointer }
button.ghost { background:transparent; color:var(--muted); border:1px solid var(--border) }
button:disabled { opacity:.5; cursor:default }
header { padding:10px 16px; border-bottom:1px solid var(--border); color:var(--muted); font-size:12px; display:flex; gap:10px; align-items:center }
header b { color:var(--fg) }
</style>
</head>
<body>
<header>拾贝 <b>独立页面</b><span class="hint">当前笔记/选中上下文 = Obsidian 里正在编辑的笔记</span></header>
<div id="msgs"><div class="hint" id="empty" style="padding:4px">输入问题开始对话；@路径/文件 附加笔记，路径以 / 结尾附加整个文件夹。</div></div>
<div id="stage"></div>
<div id="plan"></div>
<footer>
  <label><input type="checkbox" id="rewrite">原地改写选中</label>
  <div class="spacer"></div>
  <textarea id="in" placeholder="输入问题…（Enter 发送，Shift+Enter 换行）"></textarea>
  <button id="send">发送</button>
  <button id="stop" class="ghost">停止</button>
</footer>
<script>
var TOKEN='__TOKEN__';
var H={'x-shibei-token':TOKEN,'Content-Type':'application/json'};
var running=false,requestId=null,streamEl=null,lastPlan=null;
var STAGES={'assemble-context':'装配上下文…','match-skill':'匹配技能…','call-model':'调用模型…','make-plan':'生成写回计划…'};
function $(id){return document.getElementById(id)}
function esc(s){var d=document.createElement('div');d.textContent=s;return d.innerHTML}

function addMsg(text,cls){
  var e=$('empty'); if(e)e.remove();
  var d=document.createElement('div'); d.className='msg '+cls; d.textContent=text;
  $('msgs').appendChild(d); $('msgs').scrollTop=1e9; return d;
}
function loadHistory(){
  fetch('/api/history?session=page',{headers:H}).then(function(r){return r.json()}).then(function(d){
    (d.messages||[]).forEach(function(m){ addMsg(m.content, m.role==='user'?'user':'assist'); });
  }).catch(function(){});
}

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

function setRunning(v){ running=v; $('send').disabled=v; $('in').disabled=v; if(!v){$('stage').textContent='';streamEl=null;} }

function showPlan(plan){
  lastPlan=plan; var p=$('plan');
  var lines=(plan.operations||[]).map(function(o){return o.kind+' → '+o.notePath+(o.locationHint?'（'+o.locationHint+'）':'')}).join('\\n');
  p.innerHTML='<b>写回计划</b><pre>'+esc((plan.summary?plan.summary+'\\n':'')+lines)+'</pre>'+
    '<button id="papply">应用写回</button> <button id="pignore" class="ghost">忽略</button>';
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
  if(running)return;
  var raw=$('in').value.trim(); if(!raw)return;
  var pr=parseInput(raw); if(!pr.input){addMsg('只写了引用，请补充问题','hint');return;}
  addMsg(raw,'user'); $('in').value=''; $('plan').style.display='none';
  streamEl=addMsg('','assist'); setRunning(true);
  try{
    var resp=await fetch('/api/run',{method:'POST',headers:H,body:JSON.stringify({
      sessionId:'page', input:pr.input, context:pr.ctx, mode:$('rewrite').checked?'rewrite-selection':'chat'
    })});
    if(!resp.ok||!resp.body){ addMsg('HTTP '+resp.status,'err'); setRunning(false); return; }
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
  }catch(e){ $('stage').textContent=''; }
  setRunning(false);
}

$('send').onclick=send;
$('in').addEventListener('keydown',function(e){ if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();} });
$('stop').onclick=function(){ if(requestId)fetch('/api/stop',{method:'POST',headers:H,body:JSON.stringify({requestId:requestId})}); };
loadHistory();
</script>
</body>
</html>`;
