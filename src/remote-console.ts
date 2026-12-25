/**
 * 遠端主控台：把 Agent 面板的即時事件整理成精簡事件流，供手機即時查看狀態、核准權限、下達任務。
 * 純邏輯、不依賴 vscode，方便測試。事件只含摘要，不轉送檔案內容或差異內容。
 */
export interface RemoteState {
  running: boolean; step: string; lastTool: string; lastError: string;
  permission?: { category: string; description: string; forceConfirm: boolean };
  progressPct?: number; updated: number; runStartedAt?: number;
}
export interface RemoteEvent { seq: number; ts: number; kind: 'status' | 'text' | 'tool' | 'toolDone' | 'progress' | 'error' | 'permission' | 'permissionEnd' | 'info'; text?: string; ok?: boolean; running?: boolean }

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, n);

export class RemoteConsole {
  private seq = 0;
  private readonly buf: RemoteEvent[] = [];
  private readonly subs = new Set<(e: RemoteEvent) => void>();
  private textAcc = '';
  private textTimer?: ReturnType<typeof setTimeout>;
  readonly state: RemoteState = { running: false, step: '', lastTool: '', lastError: '', updated: Date.now() };
  constructor(private readonly cap = 300) {}

  private push(e: Omit<RemoteEvent, 'seq' | 'ts'>): void {
    const ev: RemoteEvent = { seq: ++this.seq, ts: Date.now(), ...e };
    this.buf.push(ev);
    if (this.buf.length > this.cap) { this.buf.shift(); }
    this.state.updated = ev.ts;
    for (const s of this.subs) { try { s(ev); } catch { /* 訂閱者錯誤不影響其他人 */ } }
  }
  private flushText(): void {
    if (this.textTimer) { clearTimeout(this.textTimer); this.textTimer = undefined; }
    if (this.textAcc) { const t = this.textAcc; this.textAcc = ''; this.push({ kind: 'text', text: t }); }
  }

  /** 面板每送一則訊息到 webview，就呼叫一次；只挑需要的類型。 */
  publish(msg: Record<string, unknown>): void {
    switch (msg.type) {
      case 'agentStatus': {
        this.flushText();
        const running = msg.running === true;
        this.state.running = running;
        if (running) { this.state.runStartedAt = Date.now(); this.state.lastError = ''; this.state.step = '開始執行'; } else { this.state.step = '閒置'; this.state.permission = undefined; }
        this.push({ kind: 'status', running });
        break;
      }
      case 'assistantChunk': {
        this.textAcc += typeof msg.chunk === 'string' ? msg.chunk : '';
        if (this.textAcc.length > 1500) { this.flushText(); }
        else if (!this.textTimer) { this.textTimer = setTimeout(() => this.flushText(), 800); }
        break;
      }
      case 'modelList': {
        if (Array.isArray(msg.models)) {
          this.models = (msg.models as Array<Record<string, unknown>>).slice(0, 300)
            .map(m => ({ id: clip(m.id, 300), label: clip(m.label, 120) || clip(m.id, 120), provider: clip(m.providerLabel, 30) }))
            .filter(m => m.id);
        }
        break;
      }
      case 'streamEnd': this.flushText(); break;
      case 'agentStep': { this.flushText(); const t = `${clip(msg.icon, 4)} ${clip(msg.title, 160)}`.trim(); this.state.lastTool = t; this.state.step = t; this.push({ kind: 'tool', text: t }); break; }
      case 'agentStepDone': { const t = clip(msg.result, 200); this.push({ kind: 'toolDone', text: t, ok: msg.isError !== true }); break; }
      case 'agentStepProgress': { const t = clip(msg.text, 200); if (t) { this.state.step = t; this.push({ kind: 'progress', text: t }); } break; }
      case 'agentProgress': { if (typeof msg.percent === 'number') { this.state.progressPct = msg.percent; } break; }
      case 'error': { const t = clip(msg.text, 300); this.state.lastError = t; this.push({ kind: 'error', text: t }); break; }
      case 'permissionRequest': {
        const p = { category: clip(msg.category, 20), description: clip(msg.description, 1500), forceConfirm: msg.forceConfirm === true };
        this.state.permission = p; this.push({ kind: 'permission', text: p.description });
        break;
      }
      case 'permissionRequestCancel': { if (this.state.permission) { this.state.permission = undefined; this.push({ kind: 'permissionEnd' }); } break; }
      default: break;
    }
  }

  /** 最近一次面板送出的模型清單（供手機切換模型）。 */
  models: Array<{ id: string; label: string; provider: string }> = [];

  note(text: string): void { this.push({ kind: 'info', text: clip(text, 300) }); }

  /** 回放 since 之後的事件，並訂閱後續事件。回傳取消訂閱函式。 */
  subscribe(since: number, fn: (e: RemoteEvent) => void): () => void {
    for (const e of this.buf) { if (e.seq > since) { fn(e); } }
    this.subs.add(fn);
    return () => { this.subs.delete(fn); };
  }
  get lastSeq(): number { return this.seq; }
  dispose(): void { if (this.textTimer) { clearTimeout(this.textTimer); } this.subs.clear(); }
}

let hub: RemoteConsole | undefined;
export function getRemoteConsole(): RemoteConsole { return (hub ??= new RemoteConsole()); }
