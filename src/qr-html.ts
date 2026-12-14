function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 產生配對 QR code 面板的 HTML。dataUrl 必須是 data:image/png;base64,... 格式。 */
export function buildQrHtml(dataUrl: string, link: string, ttlMinutes: number): string {
  if (!/^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
    throw new Error('invalid QR data URL');
  }
  return `<!DOCTYPE html>
<html lang="zh-Hant"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';">
<style>
  body { font-family: var(--vscode-font-family, sans-serif); padding: 24px; text-align: center; }
  img { width: 320px; height: 320px; background: #fff; padding: 12px; border-radius: 8px; image-rendering: pixelated; }
  code { display: block; margin: 16px auto; max-width: 560px; word-break: break-all; text-align: left; opacity: .85; }
  p { opacity: .8; }
</style></head>
<body>
  <h2>手機配對</h2>
  <img src="${dataUrl}" alt="配對 QR code">
  <p>用手機相機掃描上方 QR code（手機需先連上 Tailscale）。</p>
  <p>${ttlMinutes} 分鐘內有效，只能使用一次；視窗會在到期後自動關閉。</p>
  <code>${esc(link)}</code>
</body></html>`;
}
