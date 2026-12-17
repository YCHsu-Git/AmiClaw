import * as vscode from 'vscode';
import * as os from 'os';
import { Butler, type HealthSnapshot, type Todo } from './Butler';
import { ButlerMemory } from './ButlerMemory';
import { butlerNotifyPhone, butlerWaConnected } from './hooks';
import { getBrowserBridge } from '../browser-bridge';
import { getOllamaUrls, decodeOllamaModel } from '../providers/ProviderUtils';
import paths from '../memdir/paths';
import type { AuditEntry } from '../tools/ToolAuditLog';

const STATE_KEY = 'amiAiClaw.butlerState';

export class ButlerService implements vscode.Disposable {
  private timer?: NodeJS.Timeout;
  private butler?: Butler;
  private memory?: ButlerMemory;
  constructor(private readonly ctx: vscode.ExtensionContext) {}

  private cfg() { return vscode.workspace.getConfiguration('amiAiClaw'); }
  getMemory(): ButlerMemory { return (this.memory ??= new ButlerMemory(paths.getDefaultMemoryDir())); }

  private async llm(system: string, user: string): Promise<string> {
    const c = this.cfg();
    const modelId = (c.get<string>('butler.model', '') || c.get<string>('model', '')).trim();
    if (!modelId || modelId.startsWith('openai::') || modelId.startsWith('copilot::')) { throw new Error('管家需要 Ollama 模型（設定「管家：模型」）。資料不離開本機。'); }
    const { url, model } = decodeOllamaModel(modelId, getOllamaUrls(c));
    const res = await fetch(url.replace(/\/+$/, '') + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(300_000),
      body: JSON.stringify({ model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    });
    if (!res.ok) { throw new Error('Ollama HTTP ' + res.status); }
    return ((await res.json()) as { message?: { content?: string } }).message?.content ?? '';
  }

  private async health(): Promise<HealthSnapshot> {
    let ollamaOk = false;
    try { const { url } = decodeOllamaModel(this.cfg().get<string>('model', '') || 'x', getOllamaUrls(this.cfg())); ollamaOk = (await fetch(url.replace(/\/+$/, '') + '/api/tags', { signal: AbortSignal.timeout(5000) })).ok; } catch { ollamaOk = false; }
    const cutoff = Date.now() - 30 * 60_000;
    const fails = this.ctx.globalState.get<AuditEntry[]>('amiAiClaw.auditLog', []).filter(e => e.error && e.ts > cutoff).length;
    return {
      cpuLoadPerCore: os.platform() === 'win32' ? 0 : os.loadavg()[0] / Math.max(1, os.cpus().length),
      memUsedPct: (1 - os.freemem() / os.totalmem()) * 100,
      ollamaOk, bridgeConnected: !!getBrowserBridge()?.connected,
      whatsappConnected: butlerWaConnected(), recentToolFailures: fails,
    };
  }

  private get b(): Butler {
    return (this.butler ??= new Butler({
      memory: this.getMemory(),
      bridgeSend: async (op, args) => { const br = getBrowserBridge(); return br ? br.send(op, args, 60_000) : { ok: false, error: '瀏覽器橋接未啟用' }; },
      llm: (s, u) => this.llm(s, u),
      notify: (level, text) => { void (level === 'warn' ? vscode.window.showWarningMessage(text) : vscode.window.showInformationMessage(text)); },
      notifyPhone: text => { if (this.cfg().get<boolean>('butler.notifyWhatsApp', true)) { butlerNotifyPhone(text); } },
      health: () => this.health(),
      loadState: () => this.ctx.globalState.get(STATE_KEY, { seen: [] as string[], todos: [] as Todo[], lastDigest: undefined as string | undefined }),
      saveState: s => { void this.ctx.globalState.update(STATE_KEY, s); },
      log: m => console.log('[butler] ' + m),
    }));
  }

  sync(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    if (!this.cfg().get<boolean>('butler.enabled', false)) { return; }
    try { this.getMemory().ensureSeed(); } catch { /* 目錄不可寫時略過 */ }
    const min = Math.max(1, this.cfg().get<number>('butler.intervalMin', 5));
    this.timer = setInterval(() => { void this.b.tick(); }, min * 60_000);
    void this.b.tick();
  }
  dispose(): void { if (this.timer) { clearInterval(this.timer); } }

  runNow(): Promise<void> { return this.b.tick(); }

  /** 管家面板：待辦、回覆草稿（逐次確認後才送出）、回饋、個人化設定。 */
  async openPanel(): Promise<void> {
    const mem = this.getMemory(); const name = mem.read().name;
    const pick = await vscode.window.showQuickPick([
      { label: '回覆草稿', id: 'drafts', description: `${this.b.drafts.size} 則` },
      { label: '待辦事項', id: 'todos', description: `${this.todos().filter(t => !t.done).length} 項未完成` },
      { label: '告訴管家：某人很重要／別打擾', id: 'feedback' },
      { label: '修改名稱、用詞與習慣', id: 'profile' },
      { label: '立即檢查一次', id: 'run' },
    ], { title: name + '｜管家' });
    if (!pick) { return; }
    switch (pick.id) {
      case 'drafts': return this.pickDraft();
      case 'todos': return this.pickTodo();
      case 'feedback': return this.askFeedback();
      case 'profile': return this.editProfile();
      case 'run': await this.runNow(); vscode.window.showInformationMessage('已檢查完畢。'); return;
    }
  }
  private todos(): Todo[] { return this.ctx.globalState.get(STATE_KEY, { todos: [] as Todo[] }).todos ?? []; }

  private async pickDraft(): Promise<void> {
    const ds = [...this.b.drafts.values()];
    if (!ds.length) { vscode.window.showInformationMessage('目前沒有回覆草稿。'); return; }
    const d = await vscode.window.showQuickPick(ds.map(x => ({ label: x.who || x.chat, description: x.chat, detail: x.text, d: x })), { title: '選擇草稿' });
    if (!d) { return; }
    const text = await vscode.window.showInputBox({ title: '確認或修改回覆內容（修改會成為管家學習的語氣依據）', value: d.d.text, ignoreFocusOut: true });
    if (!text?.trim()) { return; }
    const ok = await vscode.window.showWarningMessage(`將送出到 Teams「${d.d.chat}」：\n\n${text}`, { modal: true }, '填入並送出', '只填入不送出');
    if (!ok) { return; }
    const br = getBrowserBridge();
    const res = br ? await br.send('teams_send', { text, confirmed: ok === '填入並送出' }, 30_000) : { ok: false, error: '瀏覽器橋接未啟用' };
    if (!res.ok) { vscode.window.showErrorMessage('送出失敗：' + res.error); return; }
    if (text.trim() !== d.d.text.trim()) { this.getMemory().learn('style', `使用者會修改草稿，修改後版本：「${text.trim().slice(0, 40)}」`); }
    this.b.drafts.delete(d.d.id);
    vscode.window.showInformationMessage(ok === '填入並送出' ? '已送出。' : '已填入草稿，請在 Teams 自行按送出。');
  }

  private async pickTodo(): Promise<void> {
    const st = this.ctx.globalState.get(STATE_KEY, { seen: [] as string[], todos: [] as Todo[] });
    const open = st.todos.filter(t => !t.done);
    if (!open.length) { vscode.window.showInformationMessage('沒有未完成的待辦。'); return; }
    const chosen = await vscode.window.showQuickPick(open.map(t => ({ label: t.text, description: `${t.from}　${t.created}`, t })), { canPickMany: true, title: '勾選已完成的待辦' });
    if (!chosen?.length) { return; }
    for (const c of chosen) { c.t.done = true; }
    await this.ctx.globalState.update(STATE_KEY, st);
  }

  private async askFeedback(): Promise<void> {
    const who = await vscode.window.showInputBox({ title: '對象名稱（人或機器人）' });
    if (!who?.trim()) { return; }
    const k = await vscode.window.showQuickPick([{ label: '很重要，優先通知', k: 'important' as const }, { label: '不重要，別打擾', k: 'unimportant' as const }], { title: who });
    if (k) { this.b.feedback(who.trim(), k.k); vscode.window.showInformationMessage('已記住，並寫入共同記憶。'); }
  }

  /** 名稱、用詞、習慣都可修改：快速編輯，或直接開啟共同記憶檔自由編輯。 */
  async editProfile(): Promise<void> {
    const mem = this.getMemory(); mem.ensureSeed();
    const p = mem.read();
    const pick = await vscode.window.showQuickPick([
      { label: '名稱', description: p.name, id: 'name' },
      { label: '稱呼與用詞', description: p.wording.slice(0, 40), id: 'wording' },
      { label: '個性', description: p.personality.slice(0, 40), id: 'personality' },
      { label: '新增一項習慣／語氣偏好', id: 'style' },
      { label: '開啟檔案自由編輯（含重要聯絡人、靜音、關鍵字）', id: 'file' },
    ], { title: '管家個人化（儲存於共同記憶，AmiClaw 也看得到）' });
    if (!pick) { return; }
    if (pick.id === 'file') { await vscode.window.showTextDocument(vscode.Uri.file(mem.filePath)); return; }
    const cur = pick.id === 'name' ? p.name : pick.id === 'wording' ? p.wording : pick.id === 'personality' ? p.personality : '';
    const v = await vscode.window.showInputBox({ title: pick.label, value: cur, ignoreFocusOut: true });
    if (!v?.trim()) { return; }
    if (pick.id === 'style') { mem.learn('style', v); } else { mem.setProfile({ [pick.id]: v }); }
    vscode.window.showInformationMessage('已更新，下一輪起生效。');
  }
}
