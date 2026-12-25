/** 手機端 App（PWA）：由配對伺服器直接提供，開啟配對連結即自動配對。 */

export const MANIFEST = JSON.stringify({
  name: 'AMI-AiClaw Remote',
  short_name: 'AiClaw',
  start_url: '/',
  display: 'standalone',
  background_color: '#111827',
  theme_color: '#111827'
});

export const APP_HTML = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<link rel="manifest" href="/manifest.webmanifest">
<title>AMI-AiClaw Remote</title>
<style>
  * { box-sizing:border-box; }
  body { margin:0; font-family:system-ui,sans-serif; background:#111827; color:#f3f4f6; height:100dvh; display:flex; flex-direction:column; }
  header { display:flex; align-items:center; justify-content:space-between; padding:10px 14px; background:#1f2937; flex:none; }
  h1 { font-size:1rem; margin:0; font-weight:600; }
  #state { font-size:.85rem; display:flex; align-items:center; }
  .dot { width:10px; height:10px; border-radius:50%; background:#6b7280; display:inline-block; margin-right:6px; }
  .ok .dot { background:#22c55e; } .bad .dot { background:#ef4444; }
  #notice { background:#7f1d1d; color:#fee2e2; font-size:.85rem; padding:8px 14px; display:none; flex:none; }
  #msgs { flex:1; overflow-y:auto; padding:14px; display:flex; flex-direction:column; gap:10px; }
  .m { max-width:88%; padding:10px 12px; border-radius:14px; white-space:pre-wrap; word-break:break-word; line-height:1.5; font-size:.95rem; }
  .u { align-self:flex-end; background:#2563eb; border-bottom-right-radius:4px; }
  .a { align-self:flex-start; background:#1f2937; border-bottom-left-radius:4px; }
  .e { align-self:center; background:#7f1d1d; color:#fee2e2; font-size:.85rem; }
  .empty { margin:auto; text-align:center; color:#9ca3af; font-size:.9rem; line-height:1.7; }
  #bar { display:flex; gap:8px; padding:10px 12px calc(10px + env(safe-area-inset-bottom)); background:#1f2937; flex:none; align-items:flex-end; }
  textarea { flex:1; resize:none; max-height:30vh; min-height:42px; border:0; border-radius:12px; padding:10px 12px; background:#111827; color:#f3f4f6; font:inherit; font-size:1rem; }
  button { border:0; border-radius:12px; padding:0 16px; height:42px; font-size:1rem; background:#2563eb; color:#fff; }
  button.secondary { background:#374151; }
  #tabs { display:flex; gap:8px; padding:8px 12px; background:#111827; flex:none; }
  #tabs button { flex:1; height:36px; font-size:.9rem; }
  #mrow { display:flex; gap:8px; align-items:center; padding:6px 12px; background:#111827; flex:none; font-size:.85rem; color:#9ca3af; }
  #msel { flex:1; min-width:0; height:36px; border:0; border-radius:10px; padding:0 8px; background:#1f2937; color:#f3f4f6; font:inherit; font-size:.9rem; }
  #mreload { height:36px; padding:0 12px; font-size:.85rem; }
  #agent { display:none; flex:1; flex-direction:column; min-height:0; }
  #astat { margin:10px 12px 0; padding:10px 12px; border-radius:12px; background:#1f2937; font-size:.9rem; line-height:1.6; flex:none; }
  #astat b { font-weight:600; } #astat .sub { color:#9ca3af; font-size:.8rem; word-break:break-word; }
  #aperm { display:none; margin:10px 12px 0; padding:10px 12px; border-radius:12px; background:#78350f; color:#fef3c7; font-size:.9rem; flex:none; }
  #aperm pre { white-space:pre-wrap; word-break:break-word; margin:6px 0; font:inherit; max-height:30vh; overflow:auto; }
  #aperm .row { display:flex; gap:8px; } #aperm button { flex:1; } #aperm .deny { background:#7f1d1d; } #aperm .allow { background:#15803d; }
  #afeed { flex:1; overflow-y:auto; padding:10px 12px; display:flex; flex-direction:column; gap:6px; font-size:.85rem; }
  #afeed .t { color:#93c5fd; } #afeed .d { color:#9ca3af; } #afeed .x { color:#fca5a5; } #afeed .p { color:#fcd34d; } #afeed .i { color:#a7f3d0; }
  #afeed .txt { background:#1f2937; padding:8px 10px; border-radius:10px; white-space:pre-wrap; word-break:break-word; }
  #tools { display:none; padding:8px 14px; background:#111827; gap:8px; flex:none; }
  #tools button { flex:1; height:38px; font-size:.9rem; }
</style>
</head>
<body>
<header>
  <h1>AmiClaw</h1>
  <span id="state" class="bad"><span class="dot"></span><span id="stateText">檢查中…</span></span>
  <button id="menu" class="secondary" style="height:32px;padding:0 12px;font-size:.9rem">選單</button>
</header>
<div id="tools"><button id="refresh" class="secondary">重新檢查連線</button><button id="clear" class="secondary">清除對話</button><button id="logout" class="secondary">解除配對</button></div>
<div id="notice"></div>
<div id="tabs"><button id="tChat">對話</button><button id="tAgent" class="secondary">Agent</button></div>
<div id="mrow"><span>模型</span><select id="msel"><option>讀取中…</option></select><button id="mreload" class="secondary">重整</button></div>
<div id="agent">
  <div id="astat"><b id="aState">連線中…</b><div class="sub" id="aStep"></div><div class="sub" id="aHost"></div></div>
  <div id="aperm"><b>需要您核准</b><pre id="apermText"></pre><div class="row"><button class="deny" id="apDeny">拒絕</button><button class="allow" id="apAllow">允許一次</button></div></div>
  <div id="afeed"></div>
  <div id="abar" style="display:flex;gap:8px;padding:10px 12px calc(10px + env(safe-area-inset-bottom));background:#1f2937;flex:none;align-items:flex-end">
    <textarea id="ainput" rows="1" placeholder="下達任務給電腦上的 Agent"></textarea><button id="arun">執行</button><button id="astop" class="secondary">停止</button>
  </div>
</div>
<div id="msgs"></div>
<div id="bar"><textarea id="input" rows="1" placeholder="輸入訊息"></textarea><button id="send">送出</button></div>
<script>
(function () {
  var KEY = 'amiClawToken', HKEY = 'amiClawHistory';
  var stateEl = document.getElementById('state'), textEl = document.getElementById('stateText');
  var noticeEl = document.getElementById('notice'), msgsEl = document.getElementById('msgs');
  var inputEl = document.getElementById('input'), sendEl = document.getElementById('send'), toolsEl = document.getElementById('tools');
  var history = [], busy = false, ctrl = null, paired = false;

  function show(ok, text, detail) {
    stateEl.className = ok ? 'ok' : 'bad'; textEl.textContent = text;
    noticeEl.style.display = ok || !detail ? 'none' : 'block'; noticeEl.textContent = detail || '';
  }
  function getToken() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function setToken(t) { try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) {} }
  function loadHistory() { try { history = JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch (e) { history = []; } if (!Array.isArray(history)) history = []; }
  function saveHistory() { try { localStorage.setItem(HKEY, JSON.stringify(history.slice(-40))); } catch (e) {} }

  function bubble(cls, text) {
    var d = document.createElement('div'); d.className = 'm ' + cls; d.textContent = text; msgsEl.appendChild(d);
    msgsEl.scrollTop = msgsEl.scrollHeight; return d;
  }
  function renderAll() {
    msgsEl.textContent = '';
    if (!history.length) {
      var e = document.createElement('div'); e.className = 'empty';
      e.textContent = paired ? '已連線到電腦上的 AmiClaw。\\n輸入訊息開始對話。' : '請先在電腦產生配對連結，\\n再用手機開啟。';
      msgsEl.appendChild(e);
    }
    history.forEach(function (m) { bubble(m.role === 'user' ? 'u' : 'a', m.content); });
  }
  function setBusy(b) { busy = b; sendEl.textContent = b ? '停止' : '送出'; sendEl.className = b ? 'secondary' : ''; }

  async function pairIfNeeded() {
    var code = new URLSearchParams(location.search).get('code');
    if (!code) return;
    history_replace();
    var res = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code }) });
    if (res.ok) { setToken((await res.json()).token); }
    else { show(false, '配對失敗', '配對碼無效、已過期或已使用。請在電腦重新產生連結。'); throw new Error('pair'); }
  }
  function history_replace() { window.history.replaceState(null, '', '/'); }

  async function check() {
    var token = getToken();
    if (!token) { paired = false; show(false, '尚未配對', '請在電腦執行「產生手機配對連結」，再用手機開啟該連結。'); renderAll(); return; }
    try {
      var res = await fetch('/api/status', { headers: { Authorization: 'Bearer ' + token } });
      if (res.ok) { paired = true; show(true, '已連線'); if (!modelsLoaded) loadModels(); }
      else if (res.status === 401) { setToken(null); paired = false; show(false, '配對已失效', '請在電腦重新產生配對連結。'); }
      else show(false, '伺服器錯誤 (' + res.status + ')', '');
    } catch (e) { show(false, '無法連線', '請確認手機已連上 Tailscale。'); }
    renderAll();
  }

  async function send() {
    if (busy) { if (ctrl) ctrl.abort(); return; }
    var text = inputEl.value.trim(); var token = getToken();
    if (!text || !token) return;
    inputEl.value = ''; inputEl.style.height = 'auto';
    history.push({ role: 'user', content: text }); renderAll();
    var out = bubble('a', '…'); var acc = ''; setBusy(true); ctrl = new AbortController();
    try {
      var res = await fetch('/api/chat', { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ messages: history }) });
      if (res.status === 401) { setToken(null); out.className = 'm e'; out.textContent = '配對已失效，請重新配對。'; history.pop(); check(); return; }
      if (res.status === 429) { out.className = 'm e'; out.textContent = '上一則訊息仍在處理中。'; history.pop(); return; }
      if (!res.ok || !res.body) { out.className = 'm e'; out.textContent = '伺服器錯誤 (' + res.status + ')'; history.pop(); return; }
      var reader = res.body.getReader(), dec = new TextDecoder(), buf = '', err = '';
      function line(l) {
        if (!l.trim()) return; var j; try { j = JSON.parse(l); } catch (e) { return; }
        if (j.t === 'delta') { acc += j.text; out.textContent = acc; msgsEl.scrollTop = msgsEl.scrollHeight; }
        else if (j.t === 'error') { err = j.message; }
      }
      for (;;) {
        var r = await reader.read(); if (r.done) break;
        buf += dec.decode(r.value, { stream: true }); var i;
        while ((i = buf.indexOf('\\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
      }
      line(buf);
      if (acc) history.push({ role: 'assistant', content: acc }); else history.pop();
      if (err) { var eb = bubble('e', err); }
      if (!acc && !err) { out.className = 'm e'; out.textContent = '模型沒有回應。'; }
    } catch (e) {
      if (e && e.name === 'AbortError') { if (acc) history.push({ role: 'assistant', content: acc }); else history.pop(); }
      else { out.className = 'm e'; out.textContent = '連線中斷，請確認 Tailscale 連線。'; history.pop(); }
    } finally { setBusy(false); ctrl = null; saveHistory(); if (acc || !history.length) renderAll(); }
  }

  sendEl.onclick = send;
  inputEl.addEventListener('input', function () { inputEl.style.height = 'auto'; inputEl.style.height = Math.min(inputEl.scrollHeight, window.innerHeight * 0.3) + 'px'; });
  document.getElementById('menu').onclick = function () { toolsEl.style.display = toolsEl.style.display === 'flex' ? 'none' : 'flex'; };
  document.getElementById('refresh').onclick = check;
  document.getElementById('clear').onclick = function () { if (busy && ctrl) ctrl.abort(); history = []; saveHistory(); renderAll(); toolsEl.style.display = 'none'; };
  document.getElementById('logout').onclick = async function () {
    var token = getToken(); setToken(null); history = []; saveHistory(); toolsEl.style.display = 'none';
    if (token) { try { await fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }); } catch (e) {} }
    check();
  };

  // ───── Agent 主控台 ─────
  var mode = 'chat', evAbort = null, lastSeq = 0, pollT = null, feedEl = document.getElementById('afeed'), lastTextEl = null;
  function aReq(path, body) {
    return fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + getToken(), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  }
  function feed(cls, text) { lastTextEl = null; var d = document.createElement('div'); d.className = cls; d.textContent = text; feedEl.appendChild(d); while (feedEl.childNodes.length > 200) feedEl.removeChild(feedEl.firstChild); feedEl.scrollTop = feedEl.scrollHeight; }
  function feedText(text) {
    if (!lastTextEl) { lastTextEl = document.createElement('div'); lastTextEl.className = 'txt'; feedEl.appendChild(lastTextEl); }
    lastTextEl.textContent += text; feedEl.scrollTop = feedEl.scrollHeight;
  }
  function onEvent(e) {
    if (e.seq) lastSeq = e.seq;
    if (e.kind === 'text') feedText(e.text || '');
    else if (e.kind === 'tool') feed('t', e.text || '');
    else if (e.kind === 'toolDone') feed(e.ok === false ? 'x' : 'd', (e.ok === false ? '失敗：' : '完成：') + (e.text || ''));
    else if (e.kind === 'progress') feed('d', e.text || '');
    else if (e.kind === 'error') feed('x', e.text || '');
    else if (e.kind === 'permission') { feed('p', '需要核准'); refreshAgent(); }
    else if (e.kind === 'permissionEnd') refreshAgent();
    else if (e.kind === 'status') { feed('i', e.running ? '開始執行' : '已結束'); refreshAgent(); }
    else if (e.kind === 'info') feed('i', e.text || '');
  }
  async function streamEvents() {
    if (evAbort) return; evAbort = new AbortController();
    try {
      var res = await aReq('/api/events?since=' + lastSeq);
      if (!res.ok || !res.body) throw new Error('x');
      var reader = res.body.getReader(), dec = new TextDecoder(), buf = '';
      for (;;) {
        var r = await reader.read(); if (r.done) break;
        buf += dec.decode(r.value, { stream: true }); var i;
        while ((i = buf.indexOf('\\n')) >= 0) { var l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) { try { onEvent(JSON.parse(l)); } catch (e) {} } }
      }
    } catch (e) {}
    evAbort = null;
    if (mode === 'agent') setTimeout(streamEvents, 3000);
  }
  async function refreshAgent() {
    var st = document.getElementById('aState'), stepEl = document.getElementById('aStep'), host = document.getElementById('aHost'), perm = document.getElementById('aperm');
    try {
      var res = await aReq('/api/status');
      if (res.status === 401) { setToken(null); check(); return; }
      var j = await res.json(); var a = j.agent;
      if (!a) { st.textContent = '電腦端版本不支援'; return; }
      if (!a.enabled) { st.textContent = '電腦端未啟用手機 Agent 控制'; stepEl.textContent = '請在電腦設定開啟「手機配對：允許手機控制 Agent」。'; host.textContent = ''; perm.style.display = 'none'; return; }
      st.textContent = (a.running ? '執行中' : '閒置') + (a.panelOpen ? '' : '（面板未開啟，下達任務時會自動開啟）');
      stepEl.textContent = (a.step || '') + (a.lastError ? '\\n最近錯誤：' + a.lastError : '');
      host.textContent = '模型 ' + (a.model || '未設定') + '　記憶體 ' + a.host.memUsedPct + '%　瀏覽器橋接 ' + (a.bridgeConnected ? '已連線' : '未連線') + '　開機 ' + a.host.uptimeMin + ' 分';
      if (a.permission) { perm.style.display = 'block'; document.getElementById('apermText').textContent = '[' + a.permission.category + '] ' + a.permission.description; } else perm.style.display = 'none';
    } catch (e) { st.textContent = '無法連線到電腦'; stepEl.textContent = '請確認電腦開機、VS Code 開啟並且手機已連上 Tailscale。'; host.textContent = ''; }
  }
  function setMode(m) {
    mode = m;
    var agent = m === 'agent';
    document.getElementById('agent').style.display = agent ? 'flex' : 'none';
    msgsEl.style.display = agent ? 'none' : 'flex'; document.getElementById('bar').style.display = agent ? 'none' : 'flex';
    document.getElementById('tChat').className = agent ? 'secondary' : ''; document.getElementById('tAgent').className = agent ? '' : 'secondary';
    if (pollT) { clearInterval(pollT); pollT = null; }
    if (agent) { refreshAgent(); pollT = setInterval(refreshAgent, 3000); streamEvents(); } else if (evAbort) { evAbort.abort(); }
  }
  async function runTask() {
    var inp = document.getElementById('ainput'); var p = inp.value.trim(); if (!p) return;
    var res = await aReq('/api/agent/run', { prompt: p });
    var j = {}; try { j = await res.json(); } catch (e) {}
    if (res.ok) { inp.value = ''; feed('i', '已送出任務'); } else feed('x', j.error || ('失敗 (' + res.status + ')'));
    refreshAgent();
  }
  var mselEl = document.getElementById('msel'), modelsLoaded = false;
  async function loadModels() {
    mselEl.disabled = true;
    try {
      var r = await aReq('/api/agent/models'); var j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      mselEl.textContent = '';
      (j.models || []).forEach(function (m) { var o = document.createElement('option'); o.value = m.id; o.textContent = (m.provider ? '[' + m.provider + '] ' : '') + m.label; if (m.id === j.current) o.selected = true; mselEl.appendChild(o); });
      if (!j.models || !j.models.length) { var o = document.createElement('option'); o.textContent = '沒有可用模型'; mselEl.appendChild(o); }
      modelsLoaded = true;
    } catch (e) { mselEl.textContent = ''; var o2 = document.createElement('option'); o2.textContent = '無法讀取模型'; mselEl.appendChild(o2); }
    mselEl.disabled = false;
  }
  mselEl.onchange = async function () {
    var id = mselEl.value; mselEl.disabled = true;
    try {
      var r = await aReq('/api/agent/model', { id: id }); var j = {}; try { j = await r.json(); } catch (e) {}
      if (r.ok) { feed('i', '已切換模型：' + mselEl.options[mselEl.selectedIndex].textContent); } else { feed('x', j.error || ('切換失敗 (' + r.status + ')')); }
    } catch (e) { feed('x', '切換失敗：無法連線'); }
    await loadModels(); if (mode === 'agent') refreshAgent();
  };
  document.getElementById('mreload').onclick = loadModels;
  document.getElementById('tChat').onclick = function () { setMode('chat'); };
  document.getElementById('tAgent').onclick = function () { setMode('agent'); };
  document.getElementById('arun').onclick = runTask;
  document.getElementById('astop').onclick = async function () { await aReq('/api/agent/stop', {}); feed('i', '已要求停止'); refreshAgent(); };
  document.getElementById('apAllow').onclick = async function () { var r = await aReq('/api/agent/permission', { allow: true }); if (!r.ok) feed('x', '核准失敗'); refreshAgent(); };
  document.getElementById('apDeny').onclick = async function () { await aReq('/api/agent/permission', { allow: false }); refreshAgent(); };

  loadHistory(); renderAll();
  pairIfNeeded().then(check, function () {});
})();
</script>
</body>
</html>`;
