// core/patch/path —— 路径规范化校验：写回范围限当前 vault 内 Markdown，拒绝上级穿越（规范 §4.3）
import { AppError } from '../ports/errors';
import { L } from '../../shared/locale';

/**
 * 规范化 vault 相对路径。
 * - 反斜杠统一为 /
 * - 拒绝绝对路径与含 `..` 的穿越
 * - 强制 .md 结尾（缺省自动补）
 */
export function normalizeVaultPath(raw: string): string {
  const p = raw.trim().replace(/\\/g, '/');
  if (!p) throw new AppError('writeback', L.error.pathEscape(raw), { retriable: false });
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) {
    throw new AppError('writeback', L.error.pathEscape(raw), { retriable: false });
  }
  const segs = p.split('/').filter((s) => s !== '' && s !== '.');
  if (segs.some((s) => s === '..')) {
    throw new AppError('writeback', L.error.pathEscape(raw), { retriable: false });
  }
  const joined = segs.join('/');
  return joined.toLowerCase().endsWith('.md') ? joined : `${joined}.md`;
}
