// adapters/vault-tools —— 内置 vault 只读工具（C-026）：模型按需读/搜/列笔记（WorkBuddy 方向）
// 只读零写盘：写入仍走 writeback 计划（计划卡确认）的老管线；读侧由模型自己驱动，
// 不再只靠预装上下文——挖掘「Markdown/数据就在 vault 里」的交互特点。
import type { ToolDefinition } from '../core/ports/model';
import type { ToolPort } from '../core/ports/tools';
import type { NoteReader } from '../core/ports/note';

/** 工具服务名（collectTools 加前缀后模型看到 vault__read_note 等） */
export const VAULT_TOOLS_SERVER = 'vault';

const READ_CHAR_CAP = 16000; // 单篇读取字符上限（超出截断并注明）
const SEARCH_HIT_CAP = 20; // 搜索命中笔记上限
const SEARCH_SCAN_CAP = 2000; // 单次搜索最多扫描笔记数
const LIST_CAP = 300; // 列目录条目上限

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

export interface MemoryOpts {
  /** 记忆笔记路径（空=禁用 memory_save） */
  path: () => string;
  /** 追加一行 */
  append: (path: string, line: string, signal?: AbortSignal) => Promise<void>;
  /** 日期前缀 */
  today: () => string;
}

export function createVaultToolPort(reader: NoteReader, memory?: MemoryOpts): ToolPort {
  return {
    kind: 'vault',
    serverName: VAULT_TOOLS_SERVER,

    async listTools(): Promise<ToolDefinition[]> {
      return [
        {
          name: 'read_note',
          description: '按路径读取一篇笔记的完整 Markdown 正文（含 frontmatter）。path 是 vault 相对路径，.md 后缀可省略。',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string', description: '笔记路径，如 条目/任务/xxx.md' } },
            required: ['path'],
          },
        },
        {
          name: 'search_notes',
          description: '在全部笔记正文里做关键词搜索（大小写不敏感子串匹配），返回命中笔记、行号与片段。适合"记得内容但记不清路径"的场景。',
          parameters: {
            type: 'object',
            properties: { query: { type: 'string', description: '搜索关键词' } },
            required: ['query'],
          },
        },
        {
          name: 'list_folder',
          description: '列出文件夹下的笔记路径（不传 folder 则列全库）。',
          parameters: {
            type: 'object',
            properties: { folder: { type: 'string', description: 'vault 相对文件夹路径，留空=全库' } },
          },
        },
        {
          name: 'memory_save',
          description: '把一条值得长期记住的事实（用户偏好/决定/重要结论）追加进记忆笔记。只记高价值信息，别记流水账。',
          parameters: {
            type: 'object',
            properties: { content: { type: 'string', description: '要记住的一句话' } },
            required: ['content'],
          },
        },
      ];
    },

    async callTool(name: string, argsJson: string, signal?: AbortSignal): Promise<string> {
      let args: Record<string, unknown> = {};
      const raw = argsJson.trim();
      if (raw) {
        try {
          args = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return `参数不是合法 JSON：${raw.slice(0, 200)}`;
        }
      }
      signal?.throwIfAborted();

      if (name === 'read_note') {
        const p = str(args['path']).replace(/^\/+/, '');
        if (!p) return '缺少参数 path';
        const note = await reader.read(/\.md$/i.test(p) ? p : `${p}.md`, signal);
        if (!note) return `笔记不存在：${p}`;
        const body =
          note.content.length > READ_CHAR_CAP
            ? `${note.content.slice(0, READ_CHAR_CAP)}\n...（超出 ${READ_CHAR_CAP} 字符已截断）`
            : note.content;
        return `# ${note.path}\n${body}`;
      }

      if (name === 'search_notes') {
        const q = str(args['query']).toLowerCase();
        if (!q) return '缺少参数 query';
        const paths = (await reader.list('', signal)).slice(0, SEARCH_SCAN_CAP);
        const hits: string[] = [];
        let matchedNotes = 0;
        for (const p of paths) {
          signal?.throwIfAborted();
          const note = await reader.read(p, signal);
          if (!note) continue;
          const lines = note.content.split('\n');
          const shown: string[] = [];
          let matched = 0;
          for (let i = 0; i < lines.length; i++) {
            if (!lines[i].toLowerCase().includes(q)) continue;
            matched++;
            if (shown.length < 3) shown.push(`  L${i + 1}: ${lines[i].trim().slice(0, 120)}`);
          }
          if (matched === 0) continue;
          matchedNotes++;
          hits.push(`${p}（${matched} 行命中）\n${shown.join('\n')}`);
          if (hits.length >= SEARCH_HIT_CAP) break;
        }
        if (hits.length === 0) return `没有笔记包含「${q}」`;
        const tail =
          paths.length >= SEARCH_SCAN_CAP ? `\n（仅扫描了前 ${SEARCH_SCAN_CAP} 篇）` : '';
        return `${hits.join('\n')}\n命中 ${matchedNotes} 篇${tail}`;
      }

      if (name === 'list_folder') {
        const folder = str(args['folder']).replace(/^\/+|\/+$/g, '');
        const paths = await reader.list(folder, signal);
        if (paths.length === 0) return folder ? `文件夹 ${folder} 下没有笔记` : '库里没有笔记';
        const shown = paths.slice(0, LIST_CAP);
        const more = paths.length > shown.length ? `\n...（另有 ${paths.length - shown.length} 篇未列出）` : '';
        return `${shown.join('\n')}${more}`;
      }

      if (name === 'memory_save') {
        if (!memory) return '记忆系统未启用（设置页「记忆笔记路径」为空）';
        const content = typeof args['content'] === 'string' ? args['content'].trim() : '';
        if (!content) return '缺少参数 content';
        const p = memory.path().trim();
        if (!p) return '记忆系统未启用（设置页「记忆笔记路径」为空）';
        const line = `- ${memory.today()} ${content}`;
        await memory.append(p, line, signal);
        return `已记住：${line}`;
      }

      return `未知工具 ${name}`;
    },

    dispose(): void {
      /* 只读无状态，无资源可释放 */
    },
  };
}
