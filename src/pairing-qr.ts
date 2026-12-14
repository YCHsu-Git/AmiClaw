import * as vscode from 'vscode';
import { buildQrHtml } from './qr-html';

let panel: vscode.WebviewPanel | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;

/** 在 VS Code 內顯示配對 QR code；重複呼叫會取代上一個（舊連結仍依其期限失效）。 */
export async function showPairingQr(link: string, ttlMs: number): Promise<void> {
  const QRCode = require('qrcode') as {
    toDataURL: (text: string, opts?: Record<string, unknown>) => Promise<string>;
  };
  const dataUrl = await QRCode.toDataURL(link, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
  const html = buildQrHtml(dataUrl, link, Math.round(ttlMs / 60_000));

  if (closeTimer) { clearTimeout(closeTimer); closeTimer = undefined; }
  if (panel) {
    panel.webview.html = html;
    panel.reveal(undefined, true);
  } else {
    const p = vscode.window.createWebviewPanel('amiAiClawPairingQr', '手機配對 QR code', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: false });
    p.webview.html = html;
    p.onDidDispose(() => {
      if (closeTimer) { clearTimeout(closeTimer); closeTimer = undefined; }
      if (panel === p) { panel = undefined; }
    });
    panel = p;
  }
  closeTimer = setTimeout(() => { panel?.dispose(); }, ttlMs);
}
