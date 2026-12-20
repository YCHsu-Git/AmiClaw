import * as vscode from 'vscode';
import * as crypto from 'crypto';

/** 由 package.json 的 contributes.configuration 自動產生的設定面板（分組、搜尋、依型別提供控制項）。 */

const PREFIX = 'amiAiClaw.';
const SECRET_RE = /(token|apikey|password|secret|pat)$/i;

interface PropSchema {
  type?: string | string[];
  description?: string;
  markdownDescription?: string;
  default?: unknown;
  enum?: unknown[];
  enumDescriptions?: string[];
  minimum?: number;
  maximum?: number;
  order?: number;
  deprecationMessage?: string;
}
interface Section { title: string; order?: number; properties: Record<string, PropSchema> }

/** 預設顯示的常用設定（其餘歸為「進階」，由面板上的開關展開）與易讀名稱 */
const BASIC: Record<string, string> = {
  urls: 'Ollama 伺服器位址', model: '預設模型', numCtx: '上下文長度', agentToolMode: 'Agent 工具載入模式',
  thinkingLevel: '思考程度', systemPrompt: '角色設定', contextDepth: '專案分析深度', autoMemoryEnabled: '自動記憶',
  agentAutoApproveWrite: '自動允許寫入檔案', autoPilotEnabled: 'AutoPilot 自動核准', sandboxUseDocker: 'Docker 沙盒',
  'browserBridge.enabled': '瀏覽器橋接（OpenHoloTab）', 'pairing.agentEnabled': '允許手機控制 Agent',
  'butler.enabled': 'Teams 智能管家',
};

let panel: vscode.WebviewPanel | undefined;

function loadSections(ctx: vscode.ExtensionContext): Section[] {
  const raw = (ctx.extension.packageJSON as { contributes?: { configuration?: Section | Section[] } }).contributes?.configuration;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return [...list].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function buildModel(ctx: vscode.ExtensionContext) {
  const cfg = vscode.workspace.getConfiguration('amiAiClaw');
  return loadSections(ctx).map(sec => ({
    title: sec.title,
    items: Object.entries(sec.properties)
      .sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0))
      .map(([fullKey, s]) => {
        const key = fullKey.startsWith(PREFIX) ? fullKey.slice(PREFIX.length) : fullKey;
        const ins = cfg.inspect<unknown>(key);
        const type = Array.isArray(s.type) ? s.type[0] : s.type;
        const modified = ins?.globalValue !== undefined || ins?.workspaceValue !== undefined;
        return {
          key,
          label: BASIC[key] ?? key,
          basic: key in BASIC,
          type: s.enum ? 'enum' : (type ?? 'string'),
          desc: s.markdownDescription ?? s.description ?? '',
          deprecated: s.deprecationMessage ?? '',
          def: s.default,
          value: cfg.get<unknown>(key, s.default),
          modified,
          secret: SECRET_RE.test(key),
          enum: s.enum,
          enumDesc: s.enumDescriptions,
          min: s.minimum,
          max: s.maximum,
        };
      }),
  }));
}

function coerce(schema: PropSchema | undefined, value: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  const t = Array.isArray(schema?.type) ? schema?.type[0] : schema?.type;
  if (t === 'number' || t === 'integer') {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) { return { ok: false, error: '請輸入數字' }; }
    if (schema?.minimum !== undefined && n < schema.minimum) { return { ok: false, error: `不可小於 ${schema.minimum}` }; }
    if (schema?.maximum !== undefined && n > schema.maximum) { return { ok: false, error: `不可大於 ${schema.maximum}` }; }
    return { ok: true, value: t === 'integer' ? Math.trunc(n) : n };
  }
  if (t === 'array' || t === 'object') {
    try {
      const v = typeof value === 'string' ? JSON.parse(value) : value;
      if (t === 'array' && !Array.isArray(v)) { return { ok: false, error: '必須是 JSON 陣列' }; }
      if (t === 'object' && (v === null || typeof v !== 'object' || Array.isArray(v))) { return { ok: false, error: '必須是 JSON 物件' }; }
      return { ok: true, value: v };
    } catch { return { ok: false, error: 'JSON 格式錯誤' }; }
  }
  if (t === 'boolean') { return { ok: true, value: !!value }; }
  return { ok: true, value: String(value ?? '') };
}

export function showSettingsPanel(ctx: vscode.ExtensionContext): void {
  if (panel) { panel.reveal(); return; }
  const p = vscode.window.createWebviewPanel('amiAiClawSettings', 'AmiClaw 設定', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
  panel = p;
  const nonce = crypto.randomBytes(16).toString('base64');
  p.webview.html = buildHtml(nonce, p.webview.cspSource);

  const schemaByKey = new Map<string, PropSchema>();
  for (const sec of loadSections(ctx)) {
    for (const [k, v] of Object.entries(sec.properties)) { schemaByKey.set(k.startsWith(PREFIX) ? k.slice(PREFIX.length) : k, v); }
  }
  const push = () => { void p.webview.postMessage({ type: 'init', sections: buildModel(ctx) }); };

  p.webview.onDidReceiveMessage(async (m: { type: string; key?: string; value?: unknown }) => {
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    if (m.type === 'ready') { push(); return; }
    if (m.type === 'openNative') { void vscode.commands.executeCommand('workbench.action.openSettings', '@ext:' + ctx.extension.id); return; }
    if (!m.key || !schemaByKey.has(m.key)) { return; }
    try {
      if (m.type === 'set') {
        const r = coerce(schemaByKey.get(m.key), m.value);
        if (!r.ok) { void p.webview.postMessage({ type: 'error', key: m.key, message: r.error }); return; }
        await cfg.update(m.key, r.value, vscode.ConfigurationTarget.Global);
        void p.webview.postMessage({ type: 'saved', key: m.key });
      } else if (m.type === 'reset') {
        await cfg.update(m.key, undefined, vscode.ConfigurationTarget.Global);
        push();
      }
    } catch (e) {
      void p.webview.postMessage({ type: 'error', key: m.key, message: e instanceof Error ? e.message : String(e) });
    }
  });
  const sub = vscode.workspace.onDidChangeConfiguration(ev => { if (ev.affectsConfiguration('amiAiClaw')) { push(); } });
  p.onDidDispose(() => { sub.dispose(); if (panel === p) { panel = undefined; } });
}

function buildHtml(nonce: string, csp: string): string {
  return `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${csp} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${nonce}">
body{margin:0;font-size:14px;font-family:var(--vscode-font-family);color:var(--vscode-foreground);background:var(--vscode-editor-background);display:flex;height:100vh}
nav{width:200px;border-right:1px solid var(--vscode-panel-border);padding:12px 0;overflow:auto;flex:none}
nav a{display:block;padding:7px 16px;cursor:pointer;color:var(--vscode-foreground)}
nav a:hover{background:var(--vscode-list-hoverBackground)}
nav a.on{background:var(--vscode-list-activeSelectionBackground);color:var(--vscode-list-activeSelectionForeground)}
main{flex:1;overflow:auto;padding:16px 28px 60px}
header{display:flex;gap:8px;position:sticky;top:0;background:var(--vscode-editor-background);padding:4px 0 12px;z-index:2}
input,select,textarea{background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,transparent);padding:5px 8px;font:inherit;border-radius:2px;box-sizing:border-box}
header input{flex:1}
button{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);border:0;padding:5px 10px;cursor:pointer;border-radius:2px;font:inherit}
button:hover{background:var(--vscode-button-secondaryHoverBackground)}
h2{margin:22px 0 6px;font-size:1.25em;font-weight:600}
.item{padding:12px 0 12px 12px;border-left:3px solid transparent;border-bottom:1px solid var(--vscode-panel-border)}
.item.mod{border-left-color:var(--vscode-gitDecoration-modifiedResourceForeground,#e2c08d)}
.name{font-weight:600}.key{opacity:.55;font-size:.85em;margin-left:8px;font-family:var(--vscode-editor-font-family)}
.desc{color:var(--vscode-descriptionForeground);margin:4px 0 8px;white-space:pre-wrap;line-height:1.6;max-width:720px}.more{color:var(--vscode-textLink-foreground);cursor:pointer;margin-left:6px;white-space:nowrap}.adv{display:flex;align-items:center;gap:6px;white-space:nowrap}.item{padding:16px 0 16px 14px}.cnt{opacity:.55;font-size:.85em;margin-left:6px}
.ctl{display:flex;gap:8px;align-items:flex-start}
.ctl input[type=text],.ctl input[type=password],.ctl input[type=number],.ctl select{width:min(520px,100%)}
.ctl textarea{width:min(520px,100%);min-height:70px;font-family:var(--vscode-editor-font-family)}
.msg{font-size:.85em;margin-top:4px;min-height:1em}.err{color:var(--vscode-errorForeground)}.ok{color:var(--vscode-testing-iconPassed,#73c991)}
.dep{color:var(--vscode-editorWarning-foreground);font-size:.85em}
.empty{opacity:.6;padding:30px 0}
</style></head><body>
<nav id="nav"></nav>
<main><header><input id="q" type="search" placeholder="搜尋設定名稱或說明…"><label class="adv"><input type="checkbox" id="adv">顯示進階設定</label><button id="native">原生設定頁</button></header><div id="list"></div></main>
<script nonce="${nonce}">
(function(){
var vs=acquireVsCodeApi(),secs=[],cur='__all',q='',last=null,adv=false;
var nav=document.getElementById('nav'),list=document.getElementById('list'),qi=document.getElementById('q');
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=x;return e}
function send(key,val){vs.postMessage({type:'set',key:key,value:val})}
function ctl(it){
  var wrap=el('div','ctl'),c;
  if(it.type==='boolean'){c=el('input');c.type='checkbox';c.checked=!!it.value;c.onchange=function(){send(it.key,c.checked)};}
  else if(it.type==='enum'){c=el('select');it.enum.forEach(function(v,i){var o=el('option',null,String(v)+(it.enumDesc&&it.enumDesc[i]?' - '+it.enumDesc[i].slice(0,50):''));o.value=String(v);c.appendChild(o)});c.value=String(it.value);c.onchange=function(){send(it.key,c.value)};}
  else if(it.type==='number'||it.type==='integer'){c=el('input');c.type='number';if(it.min!==undefined)c.min=it.min;if(it.max!==undefined)c.max=it.max;c.value=it.value;c.onchange=function(){send(it.key,c.value)};}
  else if(it.type==='array'||it.type==='object'){c=el('textarea');c.value=JSON.stringify(it.value,null,2);c.onchange=function(){send(it.key,c.value)};}
  else{c=el('input');c.type=it.secret?'password':'text';c.value=it.value==null?'':it.value;c.onchange=function(){send(it.key,c.value)};
    if(it.secret){var sh=el('button',null,'顯示');sh.onclick=function(){c.type=c.type==='password'?'text':'password';sh.textContent=c.type==='password'?'顯示':'隱藏'};wrap.appendChild(c);wrap.appendChild(sh);c.id='c_'+it.key;wrap.appendChild(rst(it));return wrap}}
  c.id='c_'+it.key;wrap.appendChild(c);wrap.appendChild(rst(it));return wrap}
function rst(it){var b=el('button',null,'還原預設');b.title='預設值：'+(typeof it.def==='object'?JSON.stringify(it.def):String(it.def));b.style.visibility=it.modified?'visible':'hidden';b.onclick=function(){vs.postMessage({type:'reset',key:it.key})};return b}
function flash(m){var d=document.getElementById('i_'+m.key);if(d){var g=d.querySelector('.msg');g.className='msg '+(m.type==='error'?'err':'ok');g.textContent=m.type==='error'?m.message:'已儲存'}}
function descEl(t){var d=el('div','desc'),i=t.search(/[。\\n]/),short=i>0&&i<t.length-1?t.slice(0,i+1):t;
  if(short===t||t.length<90){d.textContent=t;return d}
  d.textContent=short;var m=el('span','more','更多');m.onclick=function(){d.textContent=t};d.appendChild(m);return d}
function render(){
  nav.textContent='';var all=el('a',cur==='__all'?'on':'','全部');all.onclick=function(){cur='__all';render()};nav.appendChild(all);
  secs.forEach(function(s){var a=el('a',cur===s.title?'on':'',s.title);a.onclick=function(){cur=s.title;render()};nav.appendChild(a)});
  list.textContent='';var n=0,term=q.toLowerCase();
  secs.forEach(function(s){
    if(cur!=='__all'&&cur!==s.title)return;
    var items=s.items.filter(function(it){if(term)return (it.key+' '+it.label+' '+it.desc).toLowerCase().indexOf(term)>=0;return adv||it.basic||it.modified});
    if(!items.length)return;list.appendChild(el('h2',null,s.title));
    items.forEach(function(it){n++;
      var d=el('div','item'+(it.modified?' mod':''));d.id='i_'+it.key;
      var h=el('div');h.appendChild(el('span','name',it.label));if(it.label!==it.key)h.appendChild(el('span','key',it.key));d.appendChild(h);
      if(it.deprecated)d.appendChild(el('div','dep',it.deprecated));
      d.appendChild(descEl(it.desc));d.appendChild(ctl(it));d.appendChild(el('div','msg'));list.appendChild(d)});
  });
  if(!n)list.appendChild(el('div','empty','沒有符合的設定'));
}
document.getElementById('adv').onchange=function(){adv=this.checked;render()};
qi.oninput=function(){q=qi.value;render()};
document.getElementById('native').onclick=function(){vs.postMessage({type:'openNative'})};
window.addEventListener('message',function(e){var m=e.data;
  if(m.type==='init'){var f=document.activeElement&&document.activeElement.id;secs=m.sections;render();if(last)flash(last);if(f){var x=document.getElementById(f);if(x&&x.focus)x.focus()}}
  else if(m.type==='saved'||m.type==='error'){last=m;flash(m)}});
vs.postMessage({type:'ready'});
})();
</script></body></html>`;
}
