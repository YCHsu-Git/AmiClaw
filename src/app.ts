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
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<link rel="manifest" href="/manifest.webmanifest">
<title>AMI-AiClaw Remote</title>
<style>
  body { margin:0; font-family:system-ui,sans-serif; background:#111827; color:#f3f4f6; }
  main { max-width:480px; margin:0 auto; padding:24px 16px; }
  h1 { font-size:1.25rem; margin:0 0 16px; }
  .card { background:#1f2937; border-radius:12px; padding:16px; margin-bottom:16px; }
  .row { display:flex; justify-content:space-between; align-items:center; }
  .dot { width:12px; height:12px; border-radius:50%; background:#6b7280; display:inline-block; margin-right:8px; }
  .ok .dot { background:#22c55e; } .bad .dot { background:#ef4444; }
  button { width:100%; padding:12px; border:0; border-radius:8px; font-size:1rem; background:#2563eb; color:#fff; }
  button.secondary { background:#374151; margin-top:8px; }
  .muted { color:#9ca3af; font-size:.875rem; }
</style>
</head>
<body>
<main>
  <h1>AMI-AiClaw Remote</h1>
  <div class="card">
    <div class="row"><span id="state" class="bad"><span class="dot"></span><span id="stateText">檢查中…</span></span></div>
    <p class="muted" id="detail"></p>
  </div>
  <button id="refresh">重新檢查連線</button>
  <button id="logout" class="secondary">解除此裝置配對</button>
</main>
<script>
(function () {
  var KEY = 'amiClawToken';
  var stateEl = document.getElementById('state');
  var textEl = document.getElementById('stateText');
  var detailEl = document.getElementById('detail');

  function show(ok, text, detail) {
    stateEl.className = ok ? 'ok' : 'bad';
    textEl.textContent = text;
    detailEl.textContent = detail || '';
  }
  function getToken() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function setToken(t) { try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) {} }

  async function pairIfNeeded() {
    var code = new URLSearchParams(location.search).get('code');
    if (!code) return;
    history.replaceState(null, '', '/');          // 立刻從網址與歷史紀錄移除配對碼
    var res = await fetch('/api/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code })
    });
    if (res.ok) { setToken((await res.json()).token); }
    else { show(false, '配對失敗', '配對碼無效、已過期或已使用。請在電腦重新產生連結。'); throw new Error('pair'); }
  }

  async function check() {
    var token = getToken();
    if (!token) { show(false, '尚未配對', '請在電腦執行「產生手機配對連結」，再用手機開啟該連結。'); return; }
    try {
      var res = await fetch('/api/status', { headers: { Authorization: 'Bearer ' + token } });
      if (res.ok) show(true, '已連線', '此裝置已通過配對。');
      else if (res.status === 401) { setToken(null); show(false, '配對已失效', '請在電腦重新產生配對連結。'); }
      else show(false, '伺服器錯誤 (' + res.status + ')', '');
    } catch (e) { show(false, '無法連線', '請確認手機已連上 VPN。'); }
  }

  document.getElementById('refresh').onclick = check;
  document.getElementById('logout').onclick = async function () {
    var token = getToken();
    setToken(null);
    if (token) { try { await fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }); } catch (e) {} }
    check();
  };

  pairIfNeeded().then(check, function () {});
})();
</script>
</body>
</html>`;
