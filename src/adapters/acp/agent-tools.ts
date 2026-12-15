// adapters/acp/agent-tools.ts —— 协作 agent 工具口 + 本机 agent 扫描器（C-039/C-039b）
// run_agent：模型把任务派给外部编码 agent（ACP 协议 / exec 桥），产出回流对话——拾贝是发包方。
// 扫描器：识别本机已装的常见 agent CLI，按「可直连 ACP / 需适配器 / 未装」给提示（只提示不代装，用户拍板）。
import type { ToolDefinition } from '../../core/ports/model';
import type { ToolPort } from '../../core/ports/tools';
import { runAgent, type AcpAgentConfig, type RunAgentOpts } from './client';

export function createAgentToolPort(
  agents: () => AcpAgentConfig[],
  opts: () => Omit<RunAgentOpts, 'onChunk'> & { onChunk?: (t: string) => void },
): ToolPort {
  return {
    kind: 'agent',
    serverName: 'agent',

    async listTools(): Promise<ToolDefinition[]> {
      const list = agents();
      if (list.length === 0) return [];
      return [
        {
          name: 'run_agent',
          description: `把任务派给协作 agent 执行并返回产出（${list.map((a) => a.name).join(' / ')}）。写码、跑腿、需要外部编码智能体的活交给它；小任务别派，直接自己做。`,
          parameters: {
            type: 'object',
            properties: {
              agent: { type: 'string', description: `用哪个 agent（${list.map((a) => a.name).join(' / ')}），默认第一个` },
              task: { type: 'string', description: '完整交代任务：目标、约束、验收口径（agent 看不到本对话，要自包含）' },
            },
            required: ['task'],
          },
        },
      ];
    },

    dispose(): void {
      // 一次性进程在 runAgent 内自收自灭；无常驻连接可关
    },

    async callTool(name: string, argsJson: string, signal?: AbortSignal): Promise<string> {
      if (name !== 'run_agent') return `[agent] 未知工具 ${name}`;
      let args: Record<string, unknown>;
      try {
        args = JSON.parse(argsJson) as Record<string, unknown>;
      } catch {
        return '[agent] 参数不是合法 JSON';
      }
      const task = (typeof args.task === 'string' ? args.task : '').trim();
      if (!task) return '[agent] 缺少 task';
      const list = agents();
      const want = typeof args.agent === 'string' ? args.agent : '';
      const cfg = list.find((a) => a.name === want) ?? list[0];
      if (!cfg) return '[agent] 未配置任何协作 agent（设置页「协作 agent」里添加）';
      if (signal?.aborted) return '[agent] 已取消';
      const o = opts();
      const result = await runAgent(cfg, task, { cwd: o.cwd, log: o.log, timeoutMs: o.timeoutMs });
      const head = `[${cfg.name}${result.stopReason ? ` · ${result.stopReason}` : ''} · ${(result.durationMs / 1000).toFixed(1)}s]`;
      return `${head}${result.error ? `\n⚠ ${result.error}` : ''}\n${result.text}`;
    },
  };
}

/* ---------------- 本机 agent 扫描器（C-039b） ---------------- */

export interface KnownAgent {
  id: string;
  label: string;
  /** 检测用命令名 */
  command: string;
  /** ACP 接法：native=原生支持；adapter=有适配器；none=暂无 ACP */
  acp: 'native' | 'adapter' | 'none';
  /** 给用户的提示（怎么启用 ACP / 怎么接进拾贝） */
  hint: string;
  /** 一键填入配置的推荐项（command+args+type） */
  suggest?: Omit<AcpAgentConfig, 'name'>;
}

export const KNOWN_AGENTS: KnownAgent[] = [
  {
    id: 'gemini',
    label: 'Gemini CLI',
    command: 'gemini',
    acp: 'native',
    hint: '原生支持 ACP：gemini --experimental-acp 直接连。',
    suggest: { type: 'acp', command: 'gemini', args: ['--experimental-acp'] },
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    command: 'claude',
    acp: 'adapter',
    hint: '官方 ACP 适配器：npx @zed-industries/claude-code-acp（需已装 claude CLI 并登录）。',
    suggest: { type: 'acp', command: 'npx', args: ['-y', '@zed-industries/claude-code-acp'] },
  },
  {
    id: 'codex',
    label: 'OpenAI Codex CLI',
    command: 'codex',
    acp: 'adapter',
    hint: '0.166 起官方移除 codex acp 子命令；可找第三方 ACP 适配器（搜索 codex acp adapter），或先用 exec 桥：codex exec 一次性任务。',
    suggest: { type: 'exec', command: 'codex', args: ['exec', '--skip-git-repo-check', '{task}'] },
  },
  {
    id: 'opencode',
    label: 'opencode',
    command: 'opencode',
    acp: 'native',
    hint: '原生支持 ACP：opencode acp 直接连。',
    suggest: { type: 'acp', command: 'opencode', args: ['acp'] },
  },
];

export interface AgentScanHit {
  known: KnownAgent;
  installed: boolean;
  versionLine?: string;
}

/** 扫本机：command -v 检测 + --version 抓版本首行（失败不致命）。单命令超时 3s。 */
export async function scanLocalAgents(exec: (cmd: string, timeoutMs: number) => Promise<string>): Promise<AgentScanHit[]> {
  const hits: AgentScanHit[] = [];
  for (const k of KNOWN_AGENTS) {
    let installed = false;
    let versionLine: string | undefined;
    try {
      const which = await exec(`command -v ${k.command}`, 3000);
      installed = which.trim().length > 0;
    } catch {
      /* 保持 false */
    }
    if (installed) {
      try {
        const ver = await exec(`${k.command} --version`, 5000);
        versionLine = ver.trim().split('\n')[0].slice(0, 80);
      } catch {
        versionLine = undefined;
      }
    }
    hits.push({ known: k, installed, versionLine });
  }
  return hits;
}
