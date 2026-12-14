// adapters/mcp/oauth —— C-028：MCP 远程服务的 OAuth 2.1 + PKCE 客户端
// 授权凭证（动态注册的 client 信息、授权牌、PKCE 校验码）落 ~/.config/shibei/mcp-auth.json
// （目录 0700、文件 0600），不进 vault、不进 data.json、不进日志；
// 浏览器完成授权后回跳 127.0.0.1 临时端口收 code（一次性、用完即关）。
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as http from 'node:http';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';

interface StoredEntry {
  clientInfo?: OAuthClientInformationMixed;
  auth?: OAuthTokens;
  verifier?: string;
}
type AuthFile = Record<string, StoredEntry>;

function authPath(): string {
  return os.homedir() + '/.config/shibei/mcp-auth.json';
}

function readAuthFile(): AuthFile {
  try {
    const p = authPath();
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf8')) as AuthFile;
  } catch {
    return {};
  }
}

function writeAuthFile(data: AuthFile): void {
  try {
    const p = authPath();
    fs.mkdirSync(p.slice(0, p.lastIndexOf('/')), { recursive: true, mode: 0o700 });
    fs.writeFileSync(p, JSON.stringify(data, null, 2));
    fs.chmodSync(p, 0o600);
  } catch {
    /* 存不下下次重授权，不崩对话 */
  }
}

/** 本地回调小服务：浏览器授权完成回跳这里拿 code */
class CallbackHub {
  private server: http.Server | null = null;
  private pending: { ok: (code: string) => void; err: (e: Error) => void } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  port = 0;

  async prepare(): Promise<void> {
    if (this.server) return;
    await new Promise<void>((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        const u = new URL(req.url ?? '/', 'http://127.0.0.1');
        const code = u.searchParams.get('code');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<meta charset="utf-8"><body style="font-family:sans-serif">授权完成，可以回到 Obsidian 了。</body>');
        if (code && this.pending) {
          const p = this.pending;
          this.pending = null;
          p.ok(code);
        }
      });
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        this.port = typeof addr === 'object' && addr ? addr.port : 0;
        this.server = srv;
        resolve();
      });
    });
  }

  get redirectUrl(): string {
    return `http://127.0.0.1:${this.port}/callback`;
  }

  waitForCode(timeoutMs = 120_000): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.pending = { ok: resolve, err: reject };
      this.timer = setTimeout(() => {
        if (this.pending) {
          const p = this.pending;
          this.pending = null;
          p.err(new Error('等待浏览器授权超时（2 分钟）'));
        }
      }, timeoutMs);
    }).finally(() => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    });
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.server?.close();
    this.server = null;
  }
}

/** 打开浏览器的钩子（验收可替换，无头环境不真弹窗） */
export type OpenExternal = (url: string) => void;

export class McpOAuthProvider implements OAuthClientProvider {
  private readonly hub = new CallbackHub();
  private entry: StoredEntry;

  constructor(
    readonly serverName: string,
    private readonly openExternal: OpenExternal = (u) => {
      window.open(u, '_blank');
    },
  ) {
    this.entry = readAuthFile()[serverName] ?? {};
  }

  /** 先起回调服务再走授权（redirectUrl 是同步 getter，得提前备好） */
  async prepare(): Promise<void> {
    await this.hub.prepare();
  }

  get redirectUrl(): string | URL {
    return this.hub.redirectUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Shibei',
      redirect_uris: [this.hub.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.entry.clientInfo;
  }

  async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
    this.entry.clientInfo = info;
    this.persist();
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    return this.entry.auth;
  }

  async saveTokens(t: OAuthTokens): Promise<void> {
    this.entry.auth = t;
    this.persist();
  }

  async saveCodeVerifier(v: string): Promise<void> {
    this.entry.verifier = v;
    this.persist();
  }

  async codeVerifier(): Promise<string> {
    return this.entry.verifier ?? '';
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this.openExternal(authorizationUrl.toString());
  }

  /** 授权回跳的 code：manager 在 auth() 返回 REDIRECT 后取用 */
  waitForCode(timeoutMs?: number): Promise<string> {
    return this.hub.waitForCode(timeoutMs);
  }

  dispose(): void {
    this.hub.stop();
  }

  private persist(): void {
    const all = readAuthFile();
    all[this.serverName] = this.entry;
    writeAuthFile(all);
  }
}
