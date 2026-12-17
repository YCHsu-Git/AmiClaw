import type { IToolProvider, ToolExecutionContext } from './IToolProvider';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { getBrowserBridge } from '../../browser-bridge';
import { DevToolsProvider } from './DevToolsProvider';
import { getOllamaUrls } from '../../providers/ProviderUtils';

const TOOLS = new Set(['real_browser']);
const MAX_OUT = 9000;
const SHOT_DIR_NAME = 'amiclaw-screenshots';

/** 啟動時清掉上次異常中斷可能殘留的截圖暫存檔 */
export function cleanupScreenshotTemp(): void {
  try { fs.rmSync(path.join(os.tmpdir(), SHOT_DIR_NAME), { recursive: true, force: true }); } catch { /* ignore */ }
}

function clip(s: string, n = MAX_OUT): string { return s.length > n ? s.slice(0, n) + `\n…（已截斷，共 ${s.length} 字）` : s; }

interface Elem { n?: number; tag?: string; text?: string; selector?: string; type?: string; state?: string; x?: number; y?: number }

function formatObserve(d: Record<string, unknown>): string {
  const lines: string[] = [`分頁 ${d.tabId}｜${d.title}｜${d.url}`];
  const sc = d.scroll as Record<string, unknown> | undefined;
  if (sc) { lines.push(`捲動：${JSON.stringify(sc)}`); }
  lines.push('', '【可見文字】', String(d.text ?? '').trim() || '(無)');
  const els = (d.elements as Elem[] | undefined) ?? [];
  if (els.length) {
    lines.push('', `【可互動元素 ${els.length} 個】（用 selector 操作；沒有 selector 時可用座標 clickAt）`);
    for (const e of els) {
      lines.push(`[${e.n}] <${e.tag}${e.type ? ' ' + e.type : ''}> "${e.text ?? ''}"${e.state ? ' (' + e.state + ')' : ''} selector=${e.selector} @(${e.x},${e.y})`);
    }
  }
  return clip(lines.join('\n'));
}

export class BrowserBridgeProvider implements IToolProvider {
  readonly tools: ReadonlySet<string> = TOOLS;

  async execute(_name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<string> {
    const bridge = getBrowserBridge();
    const action = String(args.action ?? '');
    if (action === 'status') {
      if (!bridge?.running) { return '瀏覽器橋接未啟動。請在 AmiClaw 設定啟用「瀏覽器橋接」，並在 OpenHoloTab 選項貼上 token。'; }
      return bridge.connected ? '瀏覽器已連線（OpenHoloTab）。' : '橋接已啟動，但瀏覽器尚未連線（請確認 OpenHoloTab 已啟用橋接並貼上 token）。';
    }
    if (!bridge) { return '瀏覽器橋接未啟動。請在 AmiClaw 設定啟用 browserBridge.enabled。'; }

    const tabId = typeof args.tab_id === 'number' ? args.tab_id : undefined;
    switch (action) {
      case 'tabs': {
        if (!await ctx.requestPermission('run', '列出瀏覽器中由橋接管理的分頁', 'real_browser')) { return '使用者已拒絕瀏覽器操作'; }
        return this._fmt(await bridge.send('tabs', {}), d => {
          const t = d as { tabId: number; title: string; url: string; opened_by_bridge: boolean }[];
          return t.length ? t.map(x => `分頁 ${x.tabId}｜${x.title}｜${x.url}${x.opened_by_bridge ? '' : '（既有分頁）'}`).join('\n') : '(沒有可操作的分頁；請先用 open 開啟)';
        });
      }
      case 'open': {
        const url = String(args.url ?? '').trim();
        if (!/^https?:\/\//i.test(url)) { return 'open 需要 http/https 的 url'; }
        if (!await ctx.requestPermission('run', `在您的瀏覽器開啟新分頁：${url}`, 'real_browser')) { return '使用者已拒絕瀏覽器操作'; }
        return this._fmt(await bridge.send('open', { url }, 90_000), d => { const o = d as Record<string, unknown>; return `已開啟分頁 ${o.tabId}｜${o.title}｜${o.url}`; });
      }
      case 'observe': {
        if (tabId === undefined) { return 'observe 需要 tab_id'; }
        if (!await ctx.requestPermission('run', `讀取瀏覽器分頁 ${tabId} 的內容（可能含您已登入的資料）`, 'real_browser')) { return '使用者已拒絕瀏覽器操作'; }
        return this._fmt(await bridge.send('observe', { tabId, maxChars: args.max_chars, elements: args.elements }), d => formatObserve(d as Record<string, unknown>));
      }
      case 'act': {
        if (tabId === undefined) { return 'act 需要 tab_id'; }
        const act = args.step;
        if (!act || typeof act !== 'object') { return 'act 需要 step 物件，例如 {"type":"click","selector":"#ok"}'; }
        const desc = JSON.stringify(act).slice(0, 200);
        if (!await ctx.requestPermission('run', `在瀏覽器分頁 ${tabId} 執行操作：${desc}`, 'real_browser')) { return '使用者已拒絕瀏覽器操作'; }
        let r = await bridge.send('act', { tabId, action: act }, 90_000);
        const d = r.data as { needs_confirmation?: boolean; reason?: string } | undefined;
        if (r.ok && d?.needs_confirmation) {
          // 擴充功能的安全規則判定此動作有風險：必須由使用者明確確認，不能由模型自行放行
          const ok = await ctx.requestPermission('run', `⚠️ 瀏覽器安全規則攔下此操作：${d.reason}\n操作：${desc}\n確定要執行嗎？`, 'real_browser');
          if (!ok) { return `使用者已拒絕此有風險的操作（${d.reason}）`; }
          r = await bridge.send('act', { tabId, action: act, confirmed: true }, 90_000);
        }
        return this._fmt(r, x => { const o = x as Record<string, unknown>; return `${o.ok === false ? '操作失敗' : '操作完成'}：${o.message ?? ''}\n目前：${o.title}｜${o.url}\n（需要確認結果請再呼叫 observe）`; });
      }
      case 'screenshot': {
        if (tabId === undefined) { return 'screenshot 需要 tab_id'; }
        if (!await ctx.requestPermission('run', `擷取瀏覽器分頁 ${tabId} 的畫面（可能含您已登入的資料；會短暫切換到該分頁）`, 'real_browser')) { return '使用者已拒絕瀏覽器操作'; }
        const r = await bridge.send('screenshot', { tabId, marks: args.marks, width: args.width }, 60_000);
        if (!r.ok) { return `瀏覽器橋接失敗：${r.error ?? '未知錯誤'}`; }
        const d = r.data as { b64?: string; width?: number; height?: number; url?: string; title?: string; elements?: Elem[] };
        if (!d.b64) { return '瀏覽器沒有回傳圖片'; }
        const cfg = vscode.workspace.getConfiguration('amiAiClaw');
        const visionModel = String(args.vision_model ?? cfg.get<string>('visionModel') ?? '').trim();
        const head = `截圖：${d.title ?? ''}｜${d.url ?? ''}｜${d.width}x${d.height}`;
        if (!visionModel) {
          return `${head}\n（未設定 amiAiClaw.visionModel，無法由視覺模型解讀這張圖，且截圖不會保留；請改用 observe 取得文字與元素，或設定視覺模型。）`;
        }
        // 截圖只在解讀期間暫存於系統暫存目錄，用完（無論成功或失敗）立即刪除，不留在工作區
        const dir = path.join(os.tmpdir(), SHOT_DIR_NAME);
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `shot-${Date.now()}.jpg`);
        fs.writeFileSync(file, Buffer.from(d.b64, 'base64'));
        const question = String(args.question ?? '').trim() || '請描述這個網頁畫面：頁面用途、主要內容、可操作的按鈕與欄位、目前的狀態或錯誤訊息。';
        const marksNote = args.marks === false ? '' : '圖上的紅框與編號對應元素清單的編號。';
        try {
          const desc = await DevToolsProvider._visionChat(getOllamaUrls(cfg)[0], visionModel, `${question}\n${marksNote}請用繁體中文簡潔回答。`, [fs.readFileSync(file).toString('base64')], 120_000);
          const els = (d.elements ?? []).map(e => `[${e.n}] <${e.tag}> "${e.text ?? ''}" selector=${e.selector}`).join('\n');
          return clip(`${head}（截圖已刪除）\n\n【視覺模型 ${visionModel} 的解讀】\n${desc || '(無回應)'}${els ? `\n\n【標記元素（編號對應圖上紅框）】\n${els}` : ''}`);
        } catch (e) {
          return `${head}\n視覺模型解讀失敗：${e instanceof Error ? e.message : String(e)}（請確認 Ollama 已啟動並已 pull ${visionModel}）`;
        } finally {
          try { fs.unlinkSync(file); } catch { /* 已不存在 */ }
        }
      }
      case 'close': {
        if (tabId === undefined) { return 'close 需要 tab_id'; }
        return this._fmt(await bridge.send('close', { tabId }), () => `已關閉分頁 ${tabId}`);
      }
      default:
        return `未知 action「${action}」。可用：status、tabs、open、observe、screenshot、act、close`;
    }
  }

  private _fmt(r: { ok: boolean; data?: unknown; error?: string }, ok: (d: unknown) => string): string {
    return r.ok ? ok(r.data) : `瀏覽器橋接失敗：${r.error ?? '未知錯誤'}`;
  }
}
