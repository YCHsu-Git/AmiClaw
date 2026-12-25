import * as crypto from 'crypto';
import * as http from 'http';
import * as https from 'https';
import * as os from 'os';
import { APP_HTML, MANIFEST } from './app';

/**
 * 手機配對服務（同時提供手機端 PWA）：
 * - createLink() 產生一次性配對連結（配對碼只能使用一次，預設 5 分鐘內有效）
 * - GET  /, /pair              手機端網頁 App
 * - POST /api/pair             { "code": "..." } → { "token": "..." }
 * - GET  /api/status           Authorization: Bearer <token> → { "ok": true }
 * - POST /api/logout           撤銷目前 token
 * 配對碼與 token 皆只儲存 SHA-256 雜湊，不保存明文。
 */
export interface TlsOptions { cert: Buffer | string; key: Buffer | string; }

/** 是否為 Tailscale 位址：IPv4 100.64.0.0/10，或 IPv6 fd7a:115c:a1e0::/48。 */
export function isTailscaleAddress(addr: string | undefined): boolean {
  if (!addr) { return false; }
  const a = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(a);
  if (m) { return Number(m[1]) === 100 && Number(m[2]) >= 64 && Number(m[2]) <= 127; }
  return a.toLowerCase().startsWith('fd7a:115c:a1e0:');
}

/** 找出本機 Tailscale 網卡的 IPv4 位址；找不到回傳 undefined。 */
export function findTailscaleIp(): string | undefined {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && isTailscaleAddress(i.address)) { return i.address; }
    }
  }
  return undefined;
}

export interface TokenStore {
  load(): string[];
  save(hashes: string[]): void;
}

const MAX_FAILS = 10;           // 每個來源 IP 每分鐘最多失敗次數
const FAIL_WINDOW_MS = 60_000;

export interface AgentApi {
  enabled(): boolean;
  status(): Promise<object>;
  subscribe(since: number, emit: (line: object) => void): () => void;
  run(prompt: string): Promise<{ ok: boolean; error?: string }>;
  stop(): { ok: boolean };
  permission(allow: boolean): { ok: boolean; error?: string };
  models(): Promise<{ models: Array<{ id: string; label: string; provider: string }>; current: string }>;
  setModel(id: string): Promise<{ ok: boolean; error?: string }>;
}

export class PairingServer {
  private server?: http.Server | https.Server;
  private readonly pending = new Map<string, number>(); // 配對碼雜湊 → 到期時間戳
  private readonly tokens: Set<string>;                 // token 雜湊
  private readonly fails = new Map<string, { count: number; reset: number }>();
  private readonly chatBusy = new Set<string>();       // 每個 token 同時只允許一個聊天請求

  constructor(
    private readonly ttlMs: number = 5 * 60_000,
    private readonly store?: TokenStore,
    /** 回傳 false 的來源位址會在連線層直接被切斷。 */
    private readonly allowedAddress?: (addr: string | undefined) => boolean,
    /** 手機聊天處理函式；未提供則 /api/chat 回 404。 */
    private readonly chatHandler?: (body: unknown, emit: (line: object) => void, signal: AbortSignal) => Promise<void>,
    /** 遠端主控台：未提供則 /api/agent/* 與 /api/events 回 404。 */
    private readonly agentApi?: AgentApi
  ) {
    this.tokens = new Set(store?.load() ?? []);
  }

  get running(): boolean {
    return this.server !== undefined;
  }

  createLink(baseUrl: string): string {
    this.pruneExpired();
    const code = crypto.randomBytes(24).toString('base64url');
    this.pending.set(PairingServer.hash(code), Date.now() + this.ttlMs);
    return `${baseUrl.replace(/\/+$/, '')}/pair?code=${code}`;
  }

  /** 撤銷所有已配對的裝置。 */
  revokeAll(): void {
    this.tokens.clear();
    this.persist();
  }

  private listenPort?: number;

  /** 實際監聽中的連接埠；尚未啟動時為 undefined。 */
  get port(): number | undefined {
    return this.listenPort;
  }

  /**
   * 啟動伺服器並回傳實際使用的連接埠。
   * 若指定連接埠被佔用（EADDRINUSE），會依序嘗試後面最多 maxTries-1 個連接埠。
   */
  async start(host: string, port: number, tls?: TlsOptions, maxTries = 10): Promise<number> {
    if (this.server && this.listenPort !== undefined) {
      return this.listenPort;
    }
    let lastErr: unknown;
    for (let i = 0; i < maxTries && port + i <= 65535; i++) {
      try {
        await this.listenOnce(host, port + i, tls);
        this.listenPort = port + i;
        return this.listenPort;
      } catch (err) {
        lastErr = err;
        if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') { throw err; }
      }
    }
    throw lastErr;
  }

  private listenOnce(host: string, port: number, tls?: TlsOptions): Promise<void> {
    const handler = (req: http.IncomingMessage, res: http.ServerResponse) => this.handle(req, res);
    const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
    server.on('connection', (socket) => {
      if (this.allowedAddress && !this.allowedAddress(socket.remoteAddress)) {
        socket.destroy();
      }
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        this.server = server;
        resolve();
      });
    });
  }

  stop(): void {
    const server = this.server;
    this.server = undefined;
    this.listenPort = undefined;
    if (server) {
      server.close();
      server.closeAllConnections?.();   // 中斷 keep-alive 連線，確保連接埠立即釋放
    }
  }

  private static hash(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
  }

  private persist(): void {
    this.store?.save([...this.tokens]);
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [k, exp] of this.pending) {
      if (exp < now) { this.pending.delete(k); }
    }
  }

  /** 用配對碼換 token；不論成功或失敗，配對碼都會被移除（一次性）。 */
  private exchange(code: string): string | undefined {
    const key = PairingServer.hash(code);
    const expires = this.pending.get(key);
    this.pending.delete(key);
    if (expires === undefined || Date.now() > expires) {
      return undefined;
    }
    const token = crypto.randomBytes(32).toString('base64url');
    this.tokens.add(PairingServer.hash(token));
    this.persist();
    return token;
  }

  private bearer(req: http.IncomingMessage): string | undefined {
    const h = req.headers.authorization;
    return h && h.startsWith('Bearer ') ? h.slice(7) : undefined;
  }

  private isAuthorized(token: string | undefined): boolean {
    return !!token && this.tokens.has(PairingServer.hash(token));
  }

  private rateLimited(ip: string): boolean {
    const now = Date.now();
    const e = this.fails.get(ip);
    if (!e || now > e.reset) { return false; }
    return e.count >= MAX_FAILS;
  }

  private recordFail(ip: string): void {
    const now = Date.now();
    const e = this.fails.get(ip);
    if (!e || now > e.reset) {
      this.fails.set(ip, { count: 1, reset: now + FAIL_WINDOW_MS });
    } else {
      e.count++;
    }
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const ip = req.socket.remoteAddress ?? 'unknown';
    const path = (req.url ?? '/').split('?')[0];
    const secure = {
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff'
    };
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { ...secure, 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'GET' && (path === '/' || path === '/pair')) {
      res.writeHead(200, {
        ...secure,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'"
      });
      res.end(APP_HTML);
      return;
    }

    if (req.method === 'GET' && path === '/manifest.webmanifest') {
      res.writeHead(200, { ...secure, 'Content-Type': 'application/manifest+json' });
      res.end(MANIFEST);
      return;
    }

    if (req.method === 'POST' && path === '/api/pair') {
      if (this.rateLimited(ip)) {
        json(429, { error: 'too many attempts' });
        req.resume();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let tooLarge = false;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 4096) {
          tooLarge = true;
          json(413, { error: 'payload too large' });
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (tooLarge) { return; }
        let code = '';
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          code = typeof parsed?.code === 'string' ? parsed.code : '';
        } catch {
          code = '';
        }
        const token = code ? this.exchange(code) : undefined;
        if (token) {
          json(200, { token });
        } else {
          this.recordFail(ip);
          json(403, { error: 'invalid or expired code' });
        }
      });
      return;
    }

    if (req.method === 'GET' && path === '/api/status') {
      if (this.isAuthorized(this.bearer(req))) {
        if (this.agentApi) { this.agentApi.status().then(a => json(200, { ok: true, agent: a }), () => json(200, { ok: true })); }
        else { json(200, { ok: true }); }
      } else {
        json(401, { error: 'unauthorized' });
      }
      return;
    }

    if (req.method === 'POST' && path === '/api/logout') {
      const token = this.bearer(req);
      if (this.isAuthorized(token)) {
        this.tokens.delete(PairingServer.hash(token as string));
        this.persist();
        json(200, { ok: true });
      } else {
        json(401, { error: 'unauthorized' });
      }
      return;
    }

    if (req.method === 'POST' && path === '/api/chat') {
      const token = this.bearer(req);
      if (!this.chatHandler) { json(404, { error: 'chat disabled' }); req.resume(); return; }
      if (!this.isAuthorized(token)) { this.recordFail(ip); json(401, { error: 'unauthorized' }); req.resume(); return; }
      const tkey = PairingServer.hash(token as string);
      if (this.chatBusy.has(tkey)) { json(429, { error: 'busy' }); req.resume(); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      let tooLarge = false;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 262144) { tooLarge = true; json(413, { error: 'payload too large' }); req.destroy(); return; }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (tooLarge) { return; }
        let body: unknown;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { json(400, { error: 'bad json' }); return; }
        this.chatBusy.add(tkey);
        const ac = new AbortController();
        res.on('close', () => { ac.abort(); });
        res.writeHead(200, { ...secure, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
        const emit = (line: object) => { if (!res.writableEnded && !res.destroyed) { res.write(JSON.stringify(line) + '\n'); } };
        this.chatHandler!(body, emit, ac.signal)
          .catch(e => emit({ t: 'error', message: e instanceof Error ? e.message : String(e) }))
          .finally(() => { this.chatBusy.delete(tkey); if (!res.writableEnded) { res.end(); } });
      });
      return;
    }

    if (path.startsWith('/api/agent/') || path === '/api/events') {
      const api = this.agentApi;
      if (!api) { json(404, { error: 'not found' }); req.resume(); return; }
      if (!this.isAuthorized(this.bearer(req))) { this.recordFail(ip); json(401, { error: 'unauthorized' }); req.resume(); return; }
      const isModelRoute = path === '/api/agent/models' || path === '/api/agent/model';
      if (!isModelRoute && !api.enabled()) { json(403, { error: 'agent remote disabled' }); req.resume(); return; }
      if (req.method === 'GET' && path === '/api/agent/models') {
        api.models().then(r => json(200, { ok: true, ...r }), e => json(500, { error: e instanceof Error ? e.message : String(e) }));
        return;
      }
      if (req.method === 'GET' && path === '/api/events') {
        const since = Number(new URL(req.url ?? '', 'http://x').searchParams.get('since') ?? 0) || 0;
        res.writeHead(200, { ...secure, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
        const emit = (line: object) => { if (!res.writableEnded && !res.destroyed) { res.write(JSON.stringify(line) + '\n'); } };
        const unsub = api.subscribe(since, emit);
        const hb = setInterval(() => emit({ kind: 'ping' }), 15_000);
        res.on('close', () => { unsub(); clearInterval(hb); });
        return;
      }
      if (req.method === 'POST') {
        const chunks: Buffer[] = []; let size = 0; let big = false;
        req.on('data', (c: Buffer) => { size += c.length; if (size > 65536) { big = true; json(413, { error: 'payload too large' }); req.destroy(); return; } chunks.push(c); });
        req.on('end', async () => {
          if (big) { return; }
          let body: Record<string, unknown> = {};
          try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { json(400, { error: 'bad json' }); return; }
          try {
            if (path === '/api/agent/run') {
              const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 16000) : '';
              if (!prompt) { json(400, { error: 'empty prompt' }); return; }
              const r = await api.run(prompt); json(r.ok ? 200 : 409, r);
            } else if (path === '/api/agent/stop') { json(200, api.stop()); }
            else if (path === '/api/agent/model') {
              const id = typeof body.id === 'string' ? body.id.trim().slice(0, 300) : '';
              if (!id) { json(400, { error: 'empty model id' }); return; }
              const r = await api.setModel(id); json(r.ok ? 200 : 409, r);
            }
            else if (path === '/api/agent/permission') { const r = api.permission(body.allow === true); json(r.ok ? 200 : 409, r); }
            else { json(404, { error: 'not found' }); }
          } catch (e) { json(500, { error: e instanceof Error ? e.message : String(e) }); }
        });
        return;
      }
      json(405, { error: 'method not allowed' }); req.resume(); return;
    }

    json(404, { error: 'not found' });
  }
}
