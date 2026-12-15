// main.ts —— 插件入口：仅做装配与注册，不写业务逻辑（规范 §4.1）
// onload 固定顺序：读设置 → 构造 adapters → 构造 core 门面 → 注册视图/命令/设置页 → 注册 vault 事件。
// onunload 逆序释放：取消全部任务 →（Obsidian 自动注销 registerEvent/registerView）→ 清缓存。
import { Debouncer, Platform, Plugin, TFile, debounce } from 'obsidian';

import type { WorkspaceLeaf } from 'obsidian';
import type { PluginSettings } from './shared/types';
import { DEFAULT_SETTINGS } from './shared/types';
import { VIEW_TYPE_AI_SIDEBAR, SKILL_RESCAN_DEBOUNCE_MS } from './shared/constants';
import { Registry } from './core/registry';
import { SessionStore } from './core/session/session';
import { SkillIndexer } from './core/skills/indexer';
import type { SkillSourceProvider } from './core/skills/types';
import { createFileSkillSource, createNoteSkillSource } from './core/skills/sources';
import { createBundledSkillSource } from './core/skills/builtin';
import { FloatingSelectionMenu } from './ui/editor/floating-menu';
import { inlineCompleteExtension } from './ui/editor/inline-complete';
import { SessionsStore } from './adapters/sessions-store';
import { registerBuiltinWritebackOps, type OperationExecutor } from './core/patch/executors';
import type { ModelProviderEntry } from './core/deps';
import { AgentService } from './core/service';
import { VaultNoteReader } from './adapters/vault-fs';
import { createVaultToolPort } from './adapters/vault-tools';
import { createAgentToolPort, scanLocalAgents, type AgentScanHit } from './adapters/acp/agent-tools';
import { parseAgentsJson } from './adapters/acp/client';
import { exec } from 'node:child_process';
import { mcpConfigRel, parseMcpConfig, serializeMcpConfig } from './adapters/mcp-config';
import { EditorWriteback } from './adapters/editor-writeback';
import { VaultSnapshotStore } from './adapters/snapshot-store';
import { loadMagpieWiring, loadSecrets, saveSecrets } from './adapters/secret-store';
import { ConsoleLogger } from './adapters/logger';
import { SystemClock, UuidIdGen } from './adapters/clock';
import { createOpenAiCompatProvider } from './adapters/providers/openai-compat';
import { LazySandbox } from './adapters/sandbox/lazy';
import type { SandboxPort } from './core/ports/sandbox';
import { SidebarView } from './ui/sidebar/view';
import { AISettingsTab } from './ui/settings/settings';
import { registerCommands } from './ui/commands';
import { StandalonePageServer } from './adapters/page-server';
import { TriggerScheduler } from './core/trigger-runner';
import { McpManager } from './adapters/mcp/manager';
import { renderStandalonePage } from './ui/page/standalone-page';
import { PageEmbedView, VIEW_TYPE_PAGE } from './ui/page/embed-view';

export const PROVIDER_OPENAI_COMPAT = 'openai-compat';

export default class AISidebarPlugin extends Plugin {
  settings: PluginSettings = { ...DEFAULT_SETTINGS };
  /** C-023 当前模型配置是否由 magpie 托管（~/.config/shibei/magpie.json） */
  magpieOwned = false;
  /** 托管期间的 vault 原值（防污染 data.json；断开时回退用） */
  private vaultBaseUrl = '';
  private vaultModel = '';
  private serviceRef: AgentService | null = null;
  private logger!: ConsoleLogger;
  private rescanDebounced!: Debouncer<[], void>;
  private providerCache = new Map<string, ModelProviderEntry>();
  private pageServer: StandalonePageServer | null = null;
  private triggerScheduler: TriggerScheduler | null = null;
  private floating: FloatingSelectionMenu | null = null;
  private sessionsStore!: SessionsStore;
  private sessionsReady!: Promise<void>;
  private saveSessionsDebounced!: Debouncer<[], void>;
  private unlistenSessions: (() => void) | null = null;
  private pageBoundPort = 0;
  private mcp: McpManager | null = null;

  /** UI 层拿服务面的入口（构造顺序保证 onload 完成后才可达） */
  get service(): AgentService {
    if (!this.serviceRef) throw new Error('service 尚未装配（onload 未完成）');
    return this.serviceRef;
  }

  /** 设置页 MCP 诊断口（C-028）：逐服务连通性/工具/资源/提示词 */
  async diagnoseMcp(): Promise<Array<{ name: string; type: string; ok: boolean; tools: number; resources: number; prompts: string[]; error?: string }>> {
    return this.mcp ? this.mcp.diagnose() : [];
  }

  async onload(): Promise<void> {
    // 1. 读设置（logger 必须先于 loadSettings 构造：magpie 托管路径的 onSettingsChanged 要用它）
    this.logger = new ConsoleLogger();
    await this.loadSettings();
    this.logger.setSecret(this.settings.apiKey);

    // 1.5 mcp.json 真源同步（C-035）：文件 → 设置（迁移兼容 VS Code/Claude/旧数组三形态）
    await this.syncMcpFile();

    // 2. 构造 adapters
    this.mcp = new McpManager(() => this.settings, this.logger); // C-005：懒启动，onload 不起任何进程
    const reader = new VaultNoteReader(this.app);
    const vaultTools = createVaultToolPort(reader, {
      // C-030 记忆系统：memory_save 走追加口
      path: () => this.settings.memoryNote,
      append: (p, line, signal) => reader.appendLine(p, line, signal),
      today: () => new Date().toISOString().slice(0, 10),
    }); // C-026/C-030：内置 vault 工具（读/搜/列 + 记忆）
    const writeback = new EditorWriteback(this.app, this.app.vault, () => Date.now());
    const snapshots = new VaultSnapshotStore(this.app.vault.adapter, this.app.vault, SystemClock, UuidIdGen);
    const sandbox: SandboxPort = new LazySandbox(() => this.settings, this.logger); // C-007：默认 microsandbox 微 VM 隔离，auto 失败回退直跑

    // 三个扩展点注册表：内置与扩展走同一 API（规范 §4.2）
    const skillSources = new Registry<SkillSourceProvider>('Skill源');
    skillSources.register('file', createFileSkillSource(reader, () => this.settings.skillDirs));
    skillSources.register('note', createNoteSkillSource(reader));
    // C-016：内置技能是「目录」——装了的才进索引（默认全不装），卸载=清安装表，零写盘
    skillSources.register('bundled', createBundledSkillSource(() => new Set(this.settings.installedBundled)));

    const modelProviders = new Registry<ModelProviderEntry>('模型提供方');
    modelProviders.register(PROVIDER_OPENAI_COMPAT, {
      factory: (cfg) => createOpenAiCompatProvider(cfg),
    });

    const writebackOps = new Registry<OperationExecutor>('写回操作');
    registerBuiltinWritebackOps(writebackOps);

    // 3. 构造 core 门面
    const sessions = new SessionStore(() => Date.now());
    const indexer = new SkillIndexer(skillSources);
    const service = new AgentService({
      reader,
      writeback,
      snapshots,
      sandbox,
      logger: this.logger,
      clock: SystemClock,
      ids: UuidIdGen,
      settings: () => this.settings,
      sessions,
      indexer,
      skillSources,
      modelProviders,
      writebackOps,
      toolPorts: async (signal) => {
        const agentPort = createAgentToolPort(
          () => parseAgentsJson(this.settings.agentsJson),
          () => ({
            cwd: this.vaultBasePath(),
            log: (m, e) => (e ? this.logger.warn(m, { error: e instanceof Error ? e.message : JSON.stringify(e) }) : this.logger.info(m)),
          }),
        );
        return [vaultTools, agentPort, ...((await this.mcp?.portsForCurrentSettings(signal)) ?? [])];
      },
      resolveModelProvider: () => {
        const key = `${PROVIDER_OPENAI_COMPAT}|${this.settings.baseUrl}`;
        let entry = this.providerCache.get(key);
        if (!entry) {
          const factory = modelProviders.get(PROVIDER_OPENAI_COMPAT)?.factory;
          if (!factory) throw new Error('内置 openai-compat 提供方未注册');
          entry = { factory };
          this.providerCache.set(key, entry);
        }
        return entry.factory({ baseUrl: this.settings.baseUrl, apiKey: this.settings.apiKey });
      },
    });
    this.serviceRef = service;

    // 会话持久化（C-019）：启动灌回、done/error 事件防抖落盘（插件 data 目录，不进 vault 正文）
    this.sessionsStore = new SessionsStore(this.app.vault);
    // 灌回是异步的：视图首开必须等它，否则历史重绘会抢跑在数据之前
    this.sessionsReady = this.sessionsStore
      .load()
      .then((f) => {
        if (f) service.hydrateSessions(f as never);
      })
      .catch(() => undefined);
    this.saveSessionsDebounced = debounce(() => {
      const snap = service.serializeSessions();
      void this.sessionsStore.save({ version: 1, sessions: snap.sessions });
    }, 800, true);
    this.unlistenSessions = service.onEvent((e) => {
      if (e.type === 'done' || e.type === 'error') this.saveSessionsDebounced();
    });

    // 4. 注册视图 / 命令 / 设置页（唯一视图类型标识；侧栏用 getRightLeaf，不强拆已有侧栏）
    this.registerView(VIEW_TYPE_AI_SIDEBAR, (leaf) =>
      new SidebarView(leaf, service, {
        schedulePersist: () => this.saveSessionsDebounced(),
        rememberActive: (id) => {
          this.settings.lastSessionId = id;
          void this.saveSettings();
        },
        activeId: () => this.settings.lastSessionId || 'main',
        ready: () => this.sessionsReady ?? Promise.resolve(),
      }),
    );
    this.registerView(VIEW_TYPE_PAGE, (leaf) => new PageEmbedView(leaf, this));
    registerCommands(this, this.app);
    this.addSettingTab(new AISettingsTab(this.app, this));
    this.addRibbonIcon('shell', '拾贝 Shibei', () => this.activateView());

    // C-024：启动即在右侧栏挂载视图（不抢焦点）——右轨出现常驻图标可一键开关
    this.app.workspace.onLayoutReady(() => {
      if (!this.settings.sidebarAutoOpen) return;
      if (this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_SIDEBAR).length) return;
      void this.app.workspace
        .getRightLeaf(false)
        ?.setViewState({ type: VIEW_TYPE_AI_SIDEBAR, active: false });
    });

    // 5. 注册 vault 事件：索引防抖重扫（不在 onload 发网络请求，规范 §4.1 第5条）
    this.rescanDebounced = debounce(() => void this.rescanSkills(), SKILL_RESCAN_DEBOUNCE_MS, true);
    this.registerEvent(this.app.vault.on('create', this.rescanDebounced));
    this.registerEvent(this.app.vault.on('modify', this.rescanDebounced));
    this.registerEvent(this.app.vault.on('delete', this.rescanDebounced));
    // 启动即建一次 Skill 索引（纯本地读，不是网络）
    void this.rescanSkills();

    // 独立页面服务（C-003，默认关；开了才监听 localhost）
    void this.syncPageServer();

    // C-051 定时触发器：60s 心跳扫描到点槽位（含错过补跑），结果落主会话
    this.triggerScheduler = new TriggerScheduler(
      service,
      {
        now: () => Date.now(),
        listMarkdown: () => this.app.vault.getMarkdownFiles().map((f) => ({ path: f.path, mtime: f.stat.mtime })),
        readNote: async (p) => {
          const n = await new VaultNoteReader(this.app).read(p);
          return n ? n.content : null;
        },
        log: (msg) => this.logger.info(msg),
      },
      () => this.settings.triggers,
      () => void this.saveSettings(),
    );
    this.triggerScheduler.start();

    // C-054：选区入聊天快捷键（设置项 selectionHotkey，留空停用；Mod=⌘/Ctrl）——
    // 动态注册代替 addCommand 静态 hotkeys（no-default-hotkeys 警告挂 Scorecard），改动即时生效
    const matchCombo = (combo: string, e: KeyboardEvent): boolean => {
      const parts = combo.split('+').map((p) => p.trim().toLowerCase()).filter(Boolean);
      if (parts.length < 2) return false;
      const key = parts[parts.length - 1];
      for (const m of parts.slice(0, -1)) {
        if (m === 'mod') {
          if (!(Platform.isMacOS ? e.metaKey : e.ctrlKey)) return false;
        } else if (m === 'ctrl' || m === 'control') {
          if (!e.ctrlKey) return false;
        } else if (m === 'cmd' || m === 'meta' || m === 'command') {
          if (!e.metaKey) return false;
        } else if (m === 'alt' || m === 'option') {
          if (!e.altKey) return false;
        } else if (m === 'shift') {
          if (!e.shiftKey) return false;
        } else {
          return false;
        }
      }
      return e.key.toLowerCase() === key;
    };
    this.registerDomEvent(activeDocument, 'keydown', (e) => {
      const combo = this.settings.selectionHotkey.trim();
      if (!combo || e.isComposing) return;
      if (!matchCombo(combo, e)) return;
      e.preventDefault();
      (this.app as unknown as { commands: { executeCommandById(id: string): boolean } }).commands.executeCommandById(
        'shibei:send-selection-to-input',
      );
    });

    // 选区浮动菜单（C-017）：编辑器选中文字浮出动作条，全部走侧栏既有流程
    this.floating = new FloatingSelectionMenu(this.app, this, {
      ask: () =>
        void this.sidebarView().then((v) => {
          v?.focusInput();
        }),
      rewrite: () => void this.activateView(true),
      prefill: (text) =>
        void this.sidebarView().then((v) => {
          v?.prefillInput(text, true);
        }),
      fill: (text, ref) =>
        void this.sidebarView().then((v) => {
          // C-038/C-040：选段带来源+定位 → 引用胶囊（标签=文件名:行:字，参考 Cursor）
          v?.prefillInput(text, false, ref?.path ?? this.app.workspace.getActiveFile()?.path, ref);
        }),
    });
    this.floating.register();

    // C-048：编辑器内联补全（Cursor Tab 式幽灵建议；开关在设置「模型」页）
    this.registerEditorExtension(inlineCompleteExtension(() => this.serviceRef, () => this.settings.autocomplete));

    // C-032：右键菜单也能丢进输入框（文件=带 @引用，选区=带原文）
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== 'md') return;
        menu.addItem((item) =>
          item
            .setTitle('发到拾贝输入框')
            .setIcon('message-square')
            .onClick(() => {
              void this.sidebarView().then((v) => v?.focusWithNoteRef(file.path));
            }),
        );
      }),
    );
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor, view) => {
        const sel = editor.getSelection();
        if (!sel) return;
        menu.addItem((item) =>
          item
            .setTitle('选中内容发到拾贝输入框')
            .setIcon('message-square')
            .onClick(() => {
              const from = editor.getCursor('from');
              const path = (view as { file?: { path: string } })?.file?.path ?? this.app.workspace.getActiveFile()?.path;
              void this.sidebarView().then((v) =>
                v?.prefillInput(sel, false, path, { path, line: from.line + 1, ch: from.ch + 1 }),
              );
            }),
        );
      }),
    );
  }

  /** 侧栏动作即时落盘请求（新建/删除/切换会话后调） */
  persistSessionsNow(): void {
    if (!this.serviceRef) return;
    const snap = this.serviceRef.serializeSessions();
    void this.sessionsStore?.save({ version: 1, sessions: snap.sessions });
  }

  onunload(): void {
    // 逆序释放第一步：停独立页面服务 → 取消全部进行中任务并清空内存缓存；
    // 其余监听/视图/命令由 Obsidian 的注册通道自动注销（规范 §4.1 第3条）
    this.unlistenSessions?.();
    this.unlistenSessions = null;
    this.persistSessionsNow();
    this.pageServer?.stop();
    this.pageServer = null;
    this.triggerScheduler?.stop();
    this.triggerScheduler = null;
    this.mcp?.dispose();
    this.mcp = null;
    this.serviceRef?.dispose();
    this.serviceRef = null;
    this.providerCache.clear();
  }

  /**
   * C-035：mcp.json（VS Code 格式 {servers:{...}}）是 MCP 配置真源。
   * 启动：文件→设置（无文件但设置有货=反向迁移写文件）；保存：设置→文件镜像。
   */
  async syncMcpFile(): Promise<void> {
    try {
      const ad = this.app.vault.adapter;
      if (await ad.exists(mcpConfigRel(this.app.vault.configDir))) {
        const list = parseMcpConfig(await ad.read(mcpConfigRel(this.app.vault.configDir)));
        this.settings.mcpServersJson = JSON.stringify(list);
      } else if (this.settings.mcpServersJson.trim() && this.settings.mcpServersJson.trim() !== '[]') {
        await ad.write(mcpConfigRel(this.app.vault.configDir), serializeMcpConfig(parseMcpConfig(this.settings.mcpServersJson)));
      }
    } catch {
      /* 文件坏/读不了：维持设置现状，不崩启动 */
    }
  }

  private mirrorMcpFile(): void {
    try {
      void this.app.vault.adapter.write(mcpConfigRel(this.app.vault.configDir), serializeMcpConfig(parseMcpConfig(this.settings.mcpServersJson)));
    } catch {
      /* 镜像失败下次保存再试 */
    }
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as Partial<PluginSettings> | null;
    const merged = { ...DEFAULT_SETTINGS, ...(data ?? {}) };
    // C-013 密钥外置：~/.config/shibei/secrets.json 为准；data.json 残留旧值一次性搬家并清零
    const legacy = {
      apiKey: merged.apiKey,
      pageToken: merged.pageToken,
      mcpServersJson: merged.mcpServersJson,
      sandboxSecretsJson: merged.sandboxSecretsJson,
      sandboxRemoteToken: merged.sandboxRemoteToken,
    };
    const legacyDirty =
      legacy.apiKey !== '' || legacy.pageToken !== '' || legacy.mcpServersJson !== '[]' || legacy.sandboxSecretsJson !== '{}';
    const stored = loadSecrets();
    if (stored) {
      merged.apiKey = stored.apiKey ?? '';
      merged.pageToken = stored.pageToken ?? '';
      merged.mcpServersJson = stored.mcpServersJson ?? '[]';
      merged.sandboxSecretsJson = stored.sandboxSecretsJson ?? '{}';
      merged.sandboxRemoteToken = stored.sandboxRemoteToken ?? '';
    }
    if (!stored && legacyDirty) saveSecrets(legacy);
    if (stored || legacyDirty) {
      await this.saveData({ ...merged, apiKey: '', pageToken: '', mcpServersJson: '[]', sandboxSecretsJson: '{}' });
    }
    this.settings = merged;
    this.vaultBaseUrl = merged.baseUrl;
    this.vaultModel = merged.model;
    this.applyMagpieWiring();
  }

  /**
   * C-023 magpie 托管：接入文件存在时其 baseUrl/model/apiKey 覆盖 vault 配置（每次启动或命令触发都重读）；
   * magpie 断开（文件删除/恢复原样）后回到 vault 原值。
   */
  applyMagpieWiring(): boolean {
    const w = loadMagpieWiring();
    if (w) {
      this.magpieOwned = true;
      this.settings.baseUrl = w.baseUrl;
      this.settings.model = w.model;
      if (w.apiKey) this.settings.apiKey = w.apiKey;
      this.onSettingsChanged();
    } else if (this.magpieOwned) {
      // 断开：settings 回退 vault 原值（apiKey 从密钥文件读回）
      this.magpieOwned = false;
      this.settings.baseUrl = this.vaultBaseUrl;
      this.settings.model = this.vaultModel;
      this.settings.apiKey = loadSecrets()?.apiKey ?? '';
      this.onSettingsChanged();
    }
    return this.magpieOwned;
  }

  async saveSettings(): Promise<void> {
    this.mirrorMcpFile(); // C-035：设置改动镜像进 mcp.json
    const s = this.magpieOwned
      ? { ...this.settings, baseUrl: this.vaultBaseUrl, model: this.vaultModel } // 托管值不落盘，防污染
      : this.settings;
    const ok = saveSecrets({
      apiKey: s.apiKey,
      pageToken: s.pageToken,
      mcpServersJson: s.mcpServersJson,
      sandboxSecretsJson: s.sandboxSecretsJson,
      sandboxRemoteToken: s.sandboxRemoteToken,
    });
    if (ok) {
      await this.saveData({ ...s, apiKey: '', pageToken: '', mcpServersJson: '[]', sandboxSecretsJson: '{}' });
    } else {
      // 无 node fs 可用的环境（移动端兜底）：维持原样写 data.json
      await this.saveData(s);
    }
  }

  /** 设置里 baseURL/key 改动：清 provider 缓存让下次调用重建（A7 不重启生效） */
  onSettingsChanged(): void {
    this.providerCache.clear();
    this.logger?.setSecret(this.settings.apiKey); // 防御：loadSettings 早期路径 logger 可能尚未构造
  }

  async rescanSkills(): Promise<void> {
    try {
      await this.serviceRef?.loadSkills();
    } catch (e) {
      this.logger?.warn('Skill 索引重扫失败', { error: String(e) });
    }
  }

  /** 独立页面令牌（C-015 起可选）：不自动生成；留空=仅本机免鉴权，填了才校验 */
  ensurePageToken(): string {
    return this.settings.pageToken;
  }

  /** C-051：设置页 ▶ 立即运行触发器（忙或找不到返回 false） */
  runTriggerNow(id: string): Promise<boolean> {
    return this.triggerScheduler ? this.triggerScheduler.runNow(id) : Promise.resolve(false);
  }

  /** 按设置启停/重绑独立页面服务（端口变化时重启） */
  async syncPageServer(): Promise<void> {
    if (!this.serviceRef) return;
    if (!this.settings.standalonePage && !this.settings.acpEnabled) {
      if (this.pageServer?.running) this.pageServer.stop();
      return;
    }
    await this.ensurePageServer();
  }

  /**
   * 把页面服务拉起来（不改 standalonePage 设置——内嵌标签页随时可用）。
   * 返回是否处于运行状态。
   */
  async ensurePageServer(): Promise<boolean> {
    if (!this.serviceRef) return false;
    if (!this.pageServer) {
      const mcpReader = new VaultNoteReader(this.app);
      this.pageServer = new StandalonePageServer({
        service: this.serviceRef,
        reader: mcpReader,
        memory: {
          path: () => this.settings.memoryNote,
          append: (p, line, signal) => mcpReader.appendLine(p, line, signal),
          today: () => new Date().toISOString().slice(0, 10),
        },
        renderPage: renderStandalonePage,
        readNote: async (p) => new VaultNoteReader(this.app).read(p),
        // C-050：页面 / 菜单的命令面（拾贝自有命令；执行回宿主命令注册表）
        listCommands: () =>
          (this.app as unknown as { commands: { listCommands(): { id: string; name: string }[] } })
            .commands.listCommands()
            .filter((c) => c.id.startsWith('shibei:'))
            .map((c) => ({ id: c.id, name: c.name.includes(': ') ? c.name.slice(c.name.indexOf(': ') + 2) : c.name })),
        runCommand: (id) =>
          (this.app as unknown as { commands: { executeCommandById(commandId: string): boolean } }).commands.executeCommandById(id),
        port: () => this.settings.standalonePort,
        token: () => this.settings.pageToken,
        log: (msg, err) => (err ? this.logger.warn(msg, { error: err instanceof Error ? err.message : JSON.stringify(err) }) : this.logger.info(msg)),
      });
    }
    if (this.pageServer.running && this.pageBoundPort !== this.settings.standalonePort) {
      this.pageServer.stop();
    }
    if (!this.pageServer.running) {
      try {
        this.ensurePageToken();
        await this.pageServer.start();
        this.pageBoundPort = this.settings.standalonePort;
      } catch {
        // start() 内部已记日志（常见原因：端口被占用）
        return false;
      }
    }
    return this.pageServer.running;
  }

  /** vault 根目录绝对路径（协作 agent 的工作目录；无 FileSystemAdapter 时空串=进程 cwd） */
  vaultBasePath(): string {
    const ad = this.app.vault.adapter as { getBasePath?: () => string };
    return typeof ad.getBasePath === 'function' ? ad.getBasePath() : '';
  }

  /** C-039b：扫本机已装 agent CLI（只提示不代装，用户拍板） */
  async scanLocalAgents(): Promise<AgentScanHit[]> {
    return scanLocalAgents((cmd, timeoutMs) =>
      new Promise<string>((resolve, reject) => {
        exec(cmd, { timeout: timeoutMs, shell: '/bin/bash' }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
      }),
    );
  }

  /** 内嵌标签页用：服务在跑时给出完整访问 URL（含令牌） */
  pageUrl(): string | null {
    if (!this.pageServer?.running) return null;
    return `http://127.0.0.1:${this.settings.standalonePort}/?token=${this.settings.pageToken}`;
  }

  /** 内嵌页面标签：主工作区新开（或聚焦）一个 tab */
  async activatePageView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_PAGE);
    if (existing.length > 0) {
      void this.app.workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_TYPE_PAGE, active: true });
    void this.app.workspace.revealLeaf(leaf);
  }

  /** 侧栏用 getRightLeaf；已存在就聚焦（A9：重载无重复视图由 registerView 保证） */
  async activateView(rewriteMode = false): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_SIDEBAR);
    let leaf: WorkspaceLeaf;
    if (existing.length > 0) {
      leaf = existing[0];
    } else {
      leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_AI_SIDEBAR, active: true });
    }
    void this.app.workspace.revealLeaf(leaf);
    if (rewriteMode) {
      const view = leaf.view;
      if (view instanceof SidebarView) view.enterRewriteMode();
    }
  }

  /** 浮动菜单路由用：拿侧栏视图实例（顺带确保它开着；轮询等新 leaf 的 onOpen 完成） */
  async sidebarView(): Promise<SidebarView | null> {
    for (let i = 0; i < 20; i++) {
      const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_SIDEBAR)[0];
      if (leaf?.view instanceof SidebarView) {
        if (i === 0) void this.app.workspace.revealLeaf(leaf);
        return leaf.view;
      }
      if (i === 0) await this.activateView();
      else await new Promise((r) => window.setTimeout(r, 100));
    }
    return null;
  }
}

// 具名类型导出：ui 层 import type 使用（运行时入口仍是 default）
export type { AISidebarPlugin };
