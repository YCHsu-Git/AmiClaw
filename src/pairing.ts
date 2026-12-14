import * as crypto from 'crypto';
import * as http from 'http';

/**
 * 手機配對服務：
 * - createLink() 產生一次性配對連結（配對碼只能使用一次，預設 5 分鐘內有效）
 * - POST /api/pair       { "code": "..." } → { "token": "..." }
 * - GET  /api/status     Authorization: Bearer <token> → { "ok": true }
 * 配對碼與 token 皆只儲存 SHA-256 雜湊，不保存明文。
 */
export class PairingServer {
  private server?: http.Server;
  private readonly pending = new Map<string, number>(); // 配對碼雜湊 → 到期時間戳
  private readonly tokens = new Set<string>();          // token 雜湊

  constructor(private readonly ttlMs: number = 5 * 60_000) {}

  get running(): boolean {
    return this.server !== undefined;
  }

  createLink(baseUrl: string): string {
    const code = crypto.randomBytes(24).toString('base64url');
    this.pending.set(PairingServer.hash(code), Date.now() + this.ttlMs);
    return `${baseUrl.replace(/\/+$/, '')}/pair?code=${code}`;
  }

  start(host: string, port: number): Promise<void> {
    if (this.server) {
      return Promise.resolve();
    }
    const server = http.createServer((req, res) => this.handle(req, res));
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', (err) => {
        this.server = undefined;
        reject(err);
      });
      server.listen(port, host, () => resolve());
    });
  }

  stop(): void {
    this.server?.close();
    this.server = undefined;
  }

  private static hash(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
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
    return token;
  }

  private isAuthorized(header: string | undefined): boolean {
    if (!header || !header.startsWith('Bearer ')) {
      return false;
    }
    return this.tokens.has(PairingServer.hash(header.slice(7)));
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'POST' && req.url === '/api/pair') {
      let raw = '';
      let tooLarge = false;
      req.on('data', (chunk: Buffer) => {
        raw += chunk.toString();
        if (raw.length > 4096) {
          tooLarge = true;
          req.destroy();
        }
      });
      req.on('end', () => {
        if (tooLarge) {
          return;
        }
        let code = '';
        try {
          const parsed = JSON.parse(raw);
          code = typeof parsed?.code === 'string' ? parsed.code : '';
        } catch {
          code = '';
        }
        const token = code ? this.exchange(code) : undefined;
        if (token) {
          send(200, { token });
        } else {
          send(403, { error: 'invalid or expired code' });
        }
      });
      return;
    }

    if (req.method === 'GET' && req.url === '/api/status') {
      if (this.isAuthorized(req.headers.authorization)) {
        send(200, { ok: true });
      } else {
        send(401, { error: 'unauthorized' });
      }
      return;
    }

    send(404, { error: 'not found' });
  }
}
