import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const RENEW_AFTER_MS = 30 * 24 * 3600 * 1000; // 憑證有效 90 天，滿 30 天即更新
const DOMAIN_RE = /^[a-z0-9][a-z0-9.-]*\.ts\.net$/i;

function candidates(): string[] {
  const list = ['tailscale'];
  if (process.platform === 'win32') { list.push('C:\\Program Files\\Tailscale\\tailscale.exe'); }
  if (process.platform === 'darwin') { list.push('/Applications/Tailscale.app/Contents/MacOS/Tailscale'); }
  return list;
}

function run(bin: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    cp.execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) { reject(Object.assign(new Error((stderr || err.message).toString().trim()), { code: (err as NodeJS.ErrnoException).code })); }
      else { resolve(stdout.toString()); }
    });
  });
}

/** 依序嘗試各個可能的 tailscale 執行檔位置，只在「找不到檔案」時換下一個。 */
async function runTailscale(args: string[], timeoutMs: number, bins: string[]): Promise<string> {
  let last: Error | undefined;
  for (const bin of bins) {
    try { return await run(bin, args, timeoutMs); }
    catch (e) {
      last = e as Error;
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { throw e; }
    }
  }
  throw new Error('找不到 tailscale 指令，請確認已安裝 Tailscale。' + (last ? `（${last.message}）` : ''));
}

export interface AutoCert { cert: string; key: string; domain: string; renewed: boolean; }

/**
 * 取得本機 Tailscale 網域並簽發/更新 HTTPS 憑證，存放於 dir。
 * 需要 tailnet 已啟用 MagicDNS 與 HTTPS Certificates。
 */
export async function ensureTailscaleCert(dir: string, bins: string[] = candidates()): Promise<AutoCert> {
  const status = JSON.parse(await runTailscale(['status', '--json'], 15_000, bins));
  const domain = String(status?.Self?.DNSName ?? '').replace(/\.$/, '');
  if (!DOMAIN_RE.test(domain)) {
    throw new Error('無法取得 Tailscale 網域，請確認 Tailscale 已登入並啟用 MagicDNS。');
  }
  fs.mkdirSync(dir, { recursive: true });
  const cert = path.join(dir, `${domain}.crt`);
  const key = path.join(dir, `${domain}.key`);
  const fresh = fs.existsSync(cert) && fs.existsSync(key) &&
    Date.now() - fs.statSync(cert).mtimeMs < RENEW_AFTER_MS;
  if (fresh) { return { cert, key, domain, renewed: false }; }
  await runTailscale(['cert', '--cert-file', cert, '--key-file', key, domain], 60_000, bins);
  try { fs.chmodSync(key, 0o600); } catch { /* Windows 等不支援時略過 */ }
  return { cert, key, domain, renewed: true };
}
