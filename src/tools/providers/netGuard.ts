// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

import * as dns from 'dns';
import * as net from 'net';

/** IPv4 / IPv6 位址是否屬於本機、內網、link-local（含雲端 metadata 169.254.169.254）或保留網段 */
export function isPrivateAddress(addr: string): boolean {
  const v = net.isIP(addr);
  if (v === 4) {
    const [a, b] = addr.split('.').map(Number);
    return a === 10 || a === 127 || a === 0
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254)
      || (a === 100 && b >= 64 && b <= 127)   // CGNAT
      || a >= 224;                            // multicast / reserved
  }
  if (v === 6) {
    const l = addr.toLowerCase();
    if (l === '::1' || l === '::') { return true; }
    if (l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe8') || l.startsWith('fe9') || l.startsWith('fea') || l.startsWith('feb')) { return true; }
    const m = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);   // IPv4-mapped
    return m ? isPrivateAddress(m[1]) : false;
  }
  return false;
}

/**
 * hostname（或 IP）是否解析到「不是公網」的位址。
 * fetch_url / http_request(GET) 先前完全沒有核准也沒有 SSRF 防護：被 prompt injection 的模型可以讀 localhost 服務、
 * 內網管理頁或雲端 metadata endpoint，再把內容帶出去。命中時由呼叫端改為要求使用者核准。
 */
export async function resolvesToPrivateAddress(hostname: string): Promise<boolean> {
  const h = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(h)) { return isPrivateAddress(h); }
  if (/^localhost$/i.test(h) || /\.(local|internal|lan|home|corp)$/i.test(h)) { return true; }
  try {
    const addrs = await dns.promises.lookup(h, { all: true });
    return addrs.some(a => isPrivateAddress(a.address));
  } catch {
    return false;   // 解析不到：之後的請求本身就會失敗
  }
}
