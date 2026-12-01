// 密钥落盘存储（变更记录 C-013）：敏感字段离开 iCloud vault，存 ~/.config/shibei/secrets.json
// 目录 0700、文件 0600；仅本机；data.json 里对应字段永久置空。
import * as fs from 'node:fs';
import * as os from 'node:os';
import type { SecretBundle } from '../shared/types';

function secretPath(): string {
  return os.homedir() + '/.config/shibei/secrets.json';
}

// C-023 magpie 托管：magpie 的 Agents 页通过其 agent 插件写这个文件（连接/切模型/断开恢复）
export interface MagpieWiring { baseUrl: string; model: string; apiKey?: string }

export function loadMagpieWiring(): MagpieWiring | null {
  try {
    const p = os.homedir() + '/.config/shibei/magpie.json';
    if (!fs.existsSync(p)) return null;
    const m = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, unknown>;
    if (typeof m.baseUrl === 'string' && m.baseUrl && typeof m.model === 'string' && m.model) {
      return { baseUrl: m.baseUrl, model: m.model, apiKey: typeof m.apiKey === 'string' ? m.apiKey : undefined };
    }
    return null;
  } catch {
    return null; // 坏文件回退 vault 配置
  }
}

export function loadSecrets(): Partial<SecretBundle> | null {
  try {
    const p = secretPath();
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<SecretBundle>;
  } catch {
    return null;
  }
}

export function saveSecrets(bundle: SecretBundle): boolean {
  try {
    const p = secretPath();
    const dir = p.slice(0, p.lastIndexOf('/'));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(p, JSON.stringify(bundle, null, 2));
    fs.chmodSync(dir, 0o700);
    fs.chmodSync(p, 0o600);
    return true;
  } catch {
    return false;
  }
}
