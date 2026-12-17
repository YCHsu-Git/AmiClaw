import * as http from 'http';
import * as crypto from 'crypto';

/**
 * 瀏覽器橋接伺服器：讓 OpenHoloTab（瀏覽器擴充功能）主動長輪詢領取指令。
 * 只監聽 127.0.0.1；需 Bearer token；擋掉非擴充功能來源與 DNS rebinding。
 */
export interface BridgeResult { ok: boolean; data?: unknown; error?: string }

interface Pending { resolve: (r: BridgeResult) => void; timer: ReturnType<typeof setTimeout> }
interface Cmd { id: string; op: string; args: Record<string, unknown> }

const POLL_HOLD_MS = 25_000;
const CONNECTED_WINDOW_MS = 45_000;
const MAX_RESULT_BYTES = 2 * 1024 * 1024;

export function newBridgeToken(): string { return crypto.randomBytes(24).toString('base64url'); }

export class BrowserBridge {
  private server?: http.Server;
  private port = 0;
  private lastPoll = 0;
  private readonly queue: Cmd[] = [];
  private waiter?: { res: http.ServerResponse; timer: ReturnType<typeof setTimeout> };
  private readonly pending = new Map<string, Pending>();

  constructor(private token: string) {}

  get running(): boolean { return this.server !== undefined; }
  get listenPort(): number { return this.port; }
  get connected(): boolean { return Date.now() - this.lastPoll < CONNECTED_WINDOW_MS; }
  setToken(t: string): void { this.token = t; }

  async start(port: number, maxTries = 10): Promise<number> {
    if (this.server) { return this.port; }
    let lastErr: unknown;
    for (let i = 0; i < maxTries && port + i <= 65535; i++) {
      try { await this.listenOnce(port + i); this.port = port + i; return this.port; }
      catch (e) { lastErr = e; if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') { throw e; } }
    }
    throw lastErr ?? new Error('no port');
  }

  private listenOnce(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = http.createServer((req, res) => this.handle(req, res));
      s.once('error', reject);
      s.listen(port, '127.0.0.1', () => { s.off('error', reject); this.server = s; resolve(); });
    });
  }

  stop(): void {
    this.server?.close(); this.server?.closeAllConnections?.(); this.server = undefined;
    if (this.waiter) { clearTimeout(this.waiter.timer); this.waiter.res.writeHead(204).end(); this.waiter = undefined; }
    for (const [id, p] of this.pending) { clearTimeout(p.timer); p.resolve({ ok: false, error: '橋接已停止' }); this.pending.delete(id); }
    this.queue.length = 0;
  }

  /** 送出指令並等待瀏覽器回報；逾時視為失敗。 */
  send(op: string, args: Record<string, unknown>, timeoutMs = 60_000): Promise<BridgeResult> {
    if (!this.server) { return Promise.resolve({ ok: false, error: '瀏覽器橋接未啟動（請在設定啟用 browserBridge.enabled）' }); }
    if (!this.connected) { return Promise.resolve({ ok: false, error: '瀏覽器尚未連線：請確認 OpenHoloTab 已安裝、已在選項中啟用橋接並貼上 token。' }); }
    const id = crypto.randomUUID();
    return new Promise<BridgeResult>(resolve => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ ok: false, error: `瀏覽器 ${Math.round(timeoutMs / 1000)} 秒內沒有回應` }); }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.enqueue({ id, op, args });
    });
  }

  private enqueue(cmd: Cmd): void {
    if (this.waiter) {
      const { res, timer } = this.waiter; this.waiter = undefined; clearTimeout(timer);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(cmd));
    } else { this.queue.push(cmd); }
  }

  private authorized(req: http.IncomingMessage): boolean {
    const h = req.headers.authorization ?? '';
    if (!h.startsWith('Bearer ')) { return false; }
    const a = Buffer.from(h.slice(7)); const b = Buffer.from(this.token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const deny = (code: number, msg: string) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: msg })); };
    // DNS rebinding 防護：Host 必須是 loopback
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost') { return deny(403, 'bad host'); }
    // 網頁（非擴充功能）發出的請求帶有 http(s) Origin：一律拒絕
    const origin = req.headers.origin;
    if (origin && !origin.startsWith('chrome-extension://') && !origin.startsWith('moz-extension://')) { return deny(403, 'bad origin'); }
    if (!this.authorized(req)) { return deny(401, 'unauthorized'); }
    const path = (req.url ?? '').split('?')[0];

    if (req.method === 'GET' && path === '/bridge/poll') {
      this.lastPoll = Date.now();
      if (this.waiter) { clearTimeout(this.waiter.timer); this.waiter.res.writeHead(204).end(); this.waiter = undefined; }
      const next = this.queue.shift();
      if (next) { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(next)); return; }
      const timer = setTimeout(() => { if (this.waiter?.res === res) { this.waiter = undefined; } res.writeHead(204).end(); }, POLL_HOLD_MS);
      this.waiter = { res, timer };
      res.on('close', () => { if (this.waiter?.res === res) { clearTimeout(timer); this.waiter = undefined; } });
      return;
    }

    if (req.method === 'POST' && path === '/bridge/result') {
      const chunks: Buffer[] = []; let size = 0; let big = false;
      req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_RESULT_BYTES) { big = true; deny(413, 'too large'); req.destroy(); return; } chunks.push(c); });
      req.on('end', () => {
        if (big) { return; }
        try {
          const j = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: string; ok?: boolean; data?: unknown; error?: string };
          const p = typeof j.id === 'string' ? this.pending.get(j.id) : undefined;
          if (p && j.id) { clearTimeout(p.timer); this.pending.delete(j.id); p.resolve({ ok: !!j.ok, data: j.data, error: j.error }); }
          res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
        } catch { deny(400, 'bad json'); }
      });
      return;
    }
    deny(404, 'not found');
  }
}

let current: BrowserBridge | undefined;
export function setBrowserBridge(b: BrowserBridge | undefined): void { current = b; }
export function getBrowserBridge(): BrowserBridge | undefined { return current; }
