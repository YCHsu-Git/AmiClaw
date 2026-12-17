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
      if (res.ok) { paired = true; show(true, '已連線'); }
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

  loadHistory(); renderAll();
  pairIfNeeded().then(check, function () {});
})();
</script>
</body>
</html>`;
