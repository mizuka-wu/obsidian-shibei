// ui/settings/settings.ts —— 设置面板：Tab 分组导航（C-024），key 本机明文必须界面明说
import { PluginSettingTab, Setting, Notice, requireApiVersion, type App, type SettingDefinitionItem } from 'obsidian';
import type { AgentScanHit } from '../../adapters/acp/agent-tools';
import type { AISidebarPlugin } from '../../main';
import type { PluginSettings, TriggerSpec } from '../../shared/types';
import { L } from '../../shared/locale';
import { ManagerModal } from '../manager-modal';
import { mcpConfigRel } from '../../adapters/mcp-config';
import { hostSetEnabled, hostStatus } from '../../adapters/worker-deploy';
import { BUNDLED_SKILLS } from '../../core/skills/builtin';

type TabKey = 'model' | 'page' | 'skills' | 'mcp' | 'automation' | 'sandbox' | 'advanced';

export class AISettingsTab extends PluginSettingTab {
  private activeTab: TabKey = 'model';

  constructor(app: App, private readonly plugin: AISidebarPlugin) {
    super(app, plugin);
  }

  /** C-052：宿主入口（1.13+ 契约下 getSettingDefinitions 为空数组时会被调用；弃用警告暂留，UI 重构迁声明式后消失） */
  display(): void {
    this.renderAll();
  }

  /** 实际渲染（宿主 display() 的实现体；改名避免调用点全吃 no-deprecated 警告） */
  renderAll(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;

    // Tab 导航条
    const bar = containerEl.createDiv({ cls: 'sb-tabs' });
    const defs: Array<[TabKey, string]> = [
      ['model', L.settings.tabModel],
      ['page', L.settings.tabPage],
      ['skills', L.settings.tabSkills],
      ['mcp', 'MCP'],
      ['automation', L.triggers.tab],
      ['sandbox', L.settings.tabSandbox],
      ['advanced', L.settings.tabAdvanced],
    ];
    for (const [k, label] of defs) {
      const b = bar.createEl('button', {
        text: label,
        cls: ['sb-tab', ...(this.activeTab === k ? ['is-active'] : [])],
      });
      b.addEventListener('click', () => {
        this.activeTab = k;
        this.renderAll();
      });
    }

    const body = containerEl.createDiv({ cls: 'sb-tab-body' });
    switch (this.activeTab) {
      case 'model': this.renderModel(body, s); break;
      case 'page': this.renderPage(body, s); break;
      case 'skills': this.renderSkills(body, s); break;
      case 'mcp': this.renderMcp(body, s); break;
      case 'automation': this.renderAutomation(body, s); break;
      case 'sandbox': this.renderSandbox(body, s); break;
      case 'advanced': this.renderAdvanced(body, s); break;
    }
  }

  /** C-046：声明式设置定义——进 Obsidian 1.13+ 设置搜索（基座 get/setControlValue 直接读写 plugin.settings） */
  /**
   * C-051 退位桩：必须返回 []——Obsidian 1.13+ 契约：getSettingDefinitions() 非空时宿主
   * 直接按定义清单渲染、display() 永不调用（d.ts 原话），六 Tab 自定义 UI 会被静默顶替。
   * minAppVersion<1.13 的插件官方口径就是走 display() fallback；「设置搜索」等 UI 重构
   * （design.md）用 SettingDefinitionPage 新架构收回。切勿再往这里塞定义项。
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [];
  }

  // —— 模型 ——
  private renderModel(el: HTMLElement, s: PluginSettings): void {
    // C-023 magpie 托管提示
    if (this.plugin.magpieOwned) {
      new Setting(el).setName('⛓ magpie 托管中')
        .setDesc('当前模型接入由 magpie 的 Agents 页管理（~/.config/shibei/magpie.json）。此页的 API 地址与模型修改在托管期间会被托管配置覆盖；运行命令「拾贝：重新载入 magpie 接入」可在 magpie 断开后取回本地配置。');
    }

    new Setting(el)
      .setName(L.settings.baseUrlName)
      .setDesc(L.settings.baseUrlDesc)
      .addText((t) =>
        t
          .setPlaceholder('https://api.openai.com/v1')
          .setValue(s.baseUrl)
          .onChange(async (v) => {
            s.baseUrl = v.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(el)
      .setName(L.settings.apiKeyName)
      .setDesc(L.settings.apiKeyDesc)
      .addText((t) => {
        t.inputEl.type = 'password'; // 掩码显示，但存储仍是本机明文（desc 已声明）
        return t
          .setPlaceholder('sk-…')
          .setValue(s.apiKey)
          .onChange(async (v) => {
            s.apiKey = v.trim();
            this.plugin.onSettingsChanged();
            await this.plugin.saveSettings();
          });
      });

    new Setting(el)
      .setName(L.settings.modelName)
      .setDesc(L.settings.modelDesc)
      .addText((t) =>
        t
          .setPlaceholder('gpt-4o-mini')
          .setValue(s.model)
          .onChange(async (v) => {
            s.model = v.trim();
            this.plugin.onSettingsChanged();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(el).addButton((b) =>
      b.setButtonText(L.settings.testConnection).onClick(async () => {
        try {
          const models = await this.plugin.service.listModels();
          new Notice(L.settings.testOk(models.length));
        } catch (e) {
          new Notice(e instanceof Error ? e.message : String(e));
        }
      }),
    );
  }

  // —— 独立页面与 ACP ——
  private renderPage(el: HTMLElement, s: PluginSettings): void {
    new Setting(el)
      .setName(L.settings.standaloneName)
      .setDesc(L.settings.standaloneDesc)
      .addToggle((t) =>
        t.setValue(s.standalonePage).onChange(async (v) => {
          s.standalonePage = v;
          await this.plugin.saveSettings();
          await this.plugin.syncPageServer();
          this.renderAll(); // 开启后立刻显示访问链接
        }),
      );

    if (s.standalonePage) {
      const token = this.plugin.ensurePageToken();
      const pageUrl = `http://127.0.0.1:${s.standalonePort}${token ? `/?token=${token}` : ''}`;
      new Setting(el)
        .setName(L.settings.pageUrlName)
        .setDesc(L.settings.pageUrlDesc)
        .addText((t) => {
          t.setValue(pageUrl);
          t.inputEl.readOnly = true;
          return t;
        })
        .addButton((b) =>
          b.setButtonText(L.settings.copyUrl).onClick(async () => {
            await navigator.clipboard.writeText(pageUrl);
            new Notice(L.settings.copied);
          }),
        );

      new Setting(el)
        .setName(L.settings.pageTokenName)
        .setDesc(L.settings.pageTokenDesc)
        .addText((t) => {
          t.setPlaceholder(L.settings.pageTokenPlaceholder);
          t.setValue(s.pageToken);
          t.inputEl.addEventListener('change', () => {
            void (async () => {
              s.pageToken = t.getValue().trim();
              await this.plugin.saveSettings();
              await this.plugin.syncPageServer();
              new Notice(L.settings.saved);
            })();
          });
        });

      new Setting(el)
        .setName(L.settings.portName)
        .setDesc(L.settings.portDesc)
        .addText((t) =>
          t
            .setValue(String(s.standalonePort))
            .onChange(async (v) => {
              const n = Number(v.trim());
              if (Number.isInteger(n) && n > 0 && n < 65536) {
                s.standalonePort = n;
                await this.plugin.saveSettings();
                await this.plugin.syncPageServer();
              }
            }),
        );
    }

    const acpDir = this.plugin.manifest.dir ?? this.app.vault.configDir + '/plugins/shibei';
    const acpSetting = new Setting(el)
      .setName(L.settings.acpName)
      .setDesc(L.settings.acpDesc)
      .addToggle((t) =>
        t.setValue(s.acpEnabled).onChange(async (v) => {
          s.acpEnabled = v;
          await this.plugin.saveSettings();
          await this.plugin.syncPageServer();
        }),
      );
    acpSetting.descEl.createEl('pre', {
      text: L.settings.acpSnippet(acpDir, s.pageToken, s.standalonePort),
      cls: 'sb-mcp-json',
    });
  }

  // —— 技能与检索 ——
  /** C-039b：本机 agent 扫描结果（只提示不代装；「填入」一键进配置） */
  private renderAgentScan(host: HTMLElement, hits: AgentScanHit[], ta: HTMLTextAreaElement | null): void {
    host.empty();
    host.createDiv({ text: L.settings.agentsScanTitle, cls: 'sb-agent-scan__title' });
    for (const h of hits) {
      const row = host.createDiv({ cls: 'sb-agent-scan__row' });
      const head = row.createDiv({ cls: 'sb-agent-scan__head' });
      head.createSpan({ text: `${h.known.label}（${h.known.command}）`, cls: 'sb-agent-scan__name' });
      head.createSpan({
        text: h.installed ? (h.versionLine ? `已装 · ${h.versionLine}` : '已装') : '未安装',
        cls: 'sb-agent-scan__state' + (h.installed ? ' is-on' : ''),
      });
      row.createDiv({ text: h.known.hint, cls: 'sb-agent-scan__hint' });
      if (h.installed && h.known.suggest) {
        const btn = row.createEl('button', { text: L.settings.agentsFill, cls: 'sb-agent-scan__fill' });
        btn.addEventListener('click', () => {
          void (async () => {
          let list: Array<Record<string, unknown>> = [];
          try {
            list = JSON.parse(this.plugin.settings.agentsJson || '[]') as Array<Record<string, unknown>>;
          } catch {
            /* 保持 [] */
          }
          list = list.filter((x) => x.name !== h.known.id);
          list.push({ name: h.known.id, ...h.known.suggest });
          this.plugin.settings.agentsJson = JSON.stringify(list);
          await this.plugin.saveSettings();
          if (ta) ta.value = this.plugin.settings.agentsJson;
          new Notice(`${h.known.label} 已加入协作 agent`);
          })();
        });
      }
    }
  }

  private renderSkills(el: HTMLElement, s: PluginSettings): void {
    // C-033：管理器直达（VS Code 扩展管理式）
    new Setting(el)
      .setName(L.manager.title)
      .setDesc(L.manager.search)
      .addButton((b) =>
        b.setButtonText(L.command.manageSkills).onClick(() => new ManagerModal(this.app, this.plugin, 'skills').open()),
      );

    new Setting(el)
      .setName(L.settings.skillDirsName)
      .setDesc(L.settings.skillDirsDesc)
      .addTextArea((t) => {
        t.setValue(s.skillDirs.join('\n')).onChange(async (v) => {
          s.skillDirs = v
            .split('\n')
            .map((x) => x.trim().replace(/\/+$/, ''))
            .filter(Boolean);
          await this.plugin.saveSettings();
          await this.plugin.rescanSkills();
        });
        t.inputEl.rows = 4;
        return t;
      });

    // C-016：内置技能 = 可选目录。装了的才进索引/下拉/自动匹配，默认全不装。
    new Setting(el).setName(L.settings.bundledTitle).setDesc(L.settings.bundledDesc);
    for (const b of BUNDLED_SKILLS) {
      new Setting(el)
        .setName(b.name)
        .setDesc(`${b.description}（${b.permissions.join('/') || '无权限'}）`)
        .addToggle((t) =>
          t.setValue(s.installedBundled.includes(b.slug)).onChange(async (v) => {
            s.installedBundled = v
              ? [...s.installedBundled, b.slug]
              : s.installedBundled.filter((x) => x !== b.slug);
            await this.plugin.saveSettings();
            await this.plugin.rescanSkills();
            new Notice(v ? `${b.name} 已安装` : `${b.name} 已卸载`);
          }),
        );
    }

    new Setting(el)
      .setName(L.settings.memoryNoteName)
      .setDesc(L.settings.memoryNoteDesc)
      .addText((t) =>
        t.setValue(s.memoryNote).onChange(async (v) => {
          s.memoryNote = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(el)
      .setName(L.settings.vaultToolsName)
      .setDesc(L.settings.vaultToolsDesc)
      .addToggle((t) =>
        t.setValue(s.vaultTools).onChange(async (v) => {
          s.vaultTools = v;
          await this.plugin.saveSettings();
        }),
      );

    // C-039：协作 agent——模型派活给外部编码 agent（ACP / exec 桥）
    const scanHost = el.createDiv({ cls: 'sb-agent-scan' });
    let agentTa: HTMLTextAreaElement | null = null;
    new Setting(el)
      .setName(L.settings.agentsName)
      .setDesc(L.settings.agentsDesc)
      .addTextArea((t) => {
        agentTa = t.inputEl;
        t.setValue(s.agentsJson).onChange(async (v) => {
          s.agentsJson = v;
          await this.plugin.saveSettings();
        });
        t.inputEl.rows = 4;
      })
      .addButton((b) =>
        b.setButtonText(L.settings.agentsScan).onClick(async () => {
          b.setDisabled(true);
          try {
            const hits = await this.plugin.scanLocalAgents();
            this.renderAgentScan(scanHost, hits, agentTa);
          } finally {
            b.setDisabled(false);
          }
        }),
      );

    new Setting(el)
      .setName(L.settings.autoSemanticName)
      .setDesc(L.settings.autoSemanticDesc)
      .addToggle((t) =>
        t.setValue(s.autoSemantic).onChange(async (v) => {
          s.autoSemantic = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(el)
      .setName(L.settings.autocompleteName)
      .setDesc(L.settings.autocompleteDesc)
      .addToggle((t) =>
        t.setValue(s.autocomplete).onChange(async (v) => {
          s.autocomplete = v;
          await this.plugin.saveSettings();
        }),
      );
  }

  // —— MCP ——
  private renderMcp(el: HTMLElement, s: PluginSettings): void {
    new Setting(el)
      .setName(L.manager.title)
      .setDesc(L.manager.advanced)
      .addButton((b) =>
        b.setButtonText(L.command.manageMcp).onClick(() => new ManagerModal(this.app, this.plugin, 'mcp').open()),
      );

    new Setting(el)
      .setName(L.settings.mcpName)
      .setDesc(L.settings.mcpDesc)
      .addToggle((t) =>
        t.setValue(s.mcpEnabled).onChange(async (v) => {
          s.mcpEnabled = v;
          await this.plugin.saveSettings();
        }),
      );

    if (s.mcpEnabled) {
      new Setting(el)
        .setName(L.settings.mcpServersName)
        .setDesc(L.settings.mcpServersDesc)
        .addTextArea((t) => {
          t.setValue(s.mcpServersJson).onChange(async (v) => {
            s.mcpServersJson = v;
            await this.plugin.saveSettings();
            try {
              JSON.parse(v || '[]');
            } catch {
              new Notice(L.settings.mcpJsonBad);
            }
          });
          t.inputEl.rows = 6;
          t.inputEl.addClass('sb-mcp-json');
        });

      // C-035：mcp.json 真源入口（VS Code 式大 JSON，文件即配置）
      new Setting(el)
        .setName(L.settings.mcpFileName)
        .setDesc(L.settings.mcpFileDesc)
        .addButton((b) =>
          b.setButtonText(L.settings.mcpFileOpen).onClick(() => {
            const base = (this.app.vault.adapter as unknown as { getBasePath(): string }).getBasePath();
            const abs = base + '/' + mcpConfigRel(this.app.vault.configDir);
            const req = (window as unknown as { require?: (m: string) => { shell?: { openPath(p: string): Promise<string> } } }).require;
            const sh = req ? req('electron').shell : undefined;
            if (sh) void sh.openPath(abs);
            else new Notice(abs);
          }),
        );

      // C-028：诊断面——连通性/工具/资源/提示词实测可见
      const diagOut = el.createDiv({ cls: 'sb-mcp-diag' });
      new Setting(el)
        .setName(L.settings.mcpDiagName)
        .setDesc(L.settings.mcpDiagDesc)
        .addButton((b) =>
          b.setButtonText(L.settings.mcpDiagName).onClick(async () => {
            b.setDisabled(true);
            diagOut.setText(L.settings.mcpDiagRunning);
            try {
              const rows = await this.plugin.diagnoseMcp();
              diagOut.empty();
              if (rows.length === 0) diagOut.setText(L.settings.mcpDiagNone);
              for (const r of rows) {
                const line = diagOut.createDiv({ cls: 'sb-mcp-diag__row' });
                line.createSpan({ text: r.ok ? '✓' : '✗', cls: 'sb-mcp-diag__icon' });
                line.createSpan({ text: `${r.name}（${r.type}）` });
                if (r.ok) {
                  line.createSpan({
                    text: ` 工具 ${r.tools} · 资源 ${r.resources} · 提示词 ${r.prompts.length > 0 ? r.prompts.join('、') : '无'}`,
                    cls: 'sb-mcp-diag__meta',
                  });
                } else {
                  line.createSpan({ text: ` ${r.error ?? ''}`, cls: 'sb-mcp-diag__err' });
                }
              }
            } catch (e) {
              diagOut.setText(e instanceof Error ? e.message : String(e));
            }
            b.setDisabled(false);
          }),
        );
    }
  }

  // —— 沙箱 ——
  private renderSandbox(el: HTMLElement, s: PluginSettings): void {
    new Setting(el)
      .setName(L.settings.sandboxBackendName)
      .setDesc(L.settings.sandboxBackendDesc)
      .addDropdown((d) =>
        d
          .addOption('auto', L.settings.sandboxAuto)
          .addOption('micro', L.settings.sandboxMicro)
          .addOption('direct', L.settings.sandboxDirect)
          .addOption('remote', L.settings.sandboxRemote)
          .setValue(s.sandboxBackend)
          .onChange(async (v) => {
            s.sandboxBackend = v as PluginSettings['sandboxBackend'];
            await this.plugin.saveSettings();
            this.renderAll();
          }),
      );

    // C-041（P5 用户拍板）：默认只显后端一行，深配收进「高级」折叠
    const adv = el.createDiv({ cls: 'sb-adv' });
    adv.hide();
    const advBtn = el.createEl('button', { text: '高级 ▸', cls: 'sb-adv__toggle' });
    advBtn.addEventListener('click', () => {
      if (adv.isShown()) {
        adv.hide();
        advBtn.setText('高级 ▸');
      } else {
        adv.show();
        advBtn.setText('高级 ▾');
      }
    });

    if (s.sandboxBackend === 'remote') {
      new Setting(adv)
        .setName(L.settings.sandboxRemoteUrlName)
        .setDesc(L.settings.sandboxRemoteUrlDesc)
        .addText((t) =>
          t.setPlaceholder('http://192.168.3.99:39411 或 https://xxx.workers.dev').setValue(s.sandboxRemoteUrl).onChange(async (v) => {
            s.sandboxRemoteUrl = v.trim();
            await this.plugin.saveSettings();
          }),
        );
    }
    if (s.sandboxBackend !== 'direct' && s.sandboxBackend !== 'remote') {
      new Setting(adv)
        .setName(L.settings.sandboxImageName)
        .setDesc(L.settings.sandboxImageDesc)
        .addText((t) =>
          t.setPlaceholder('python:3.12-slim').setValue(s.sandboxImage).onChange(async (v) => {
            s.sandboxImage = v.trim() || 'python:3.12-slim';
            await this.plugin.saveSettings();
          }),
        );

      new Setting(adv)
        .setName(L.settings.sandboxResName)
        .addText((t) =>
          t.setPlaceholder('1').setValue(String(s.sandboxCpus)).onChange(async (v) => {
            const n = Number(v);
            if (n >= 1 && n <= 8) {
              s.sandboxCpus = Math.floor(n);
              await this.plugin.saveSettings();
            }
          }),
        )
        .addText((t) => {
          t.setPlaceholder('512').setValue(String(s.sandboxMemoryMb)).onChange(async (v) => {
            const n = Number(v);
            if (n >= 128 && n <= 8192) {
              s.sandboxMemoryMb = Math.floor(n);
              await this.plugin.saveSettings();
            }
          });
          t.inputEl.addEventListener('blur', () => (t.inputEl.placeholder = 'MB'));
        })
        .addText((t) => {
          t.setPlaceholder('1024').setValue(String(s.sandboxDiskMb)).onChange(async (v) => {
            const n = Number(v);
            if (n >= 256 && n <= 20480) {
              s.sandboxDiskMb = Math.floor(n);
              await this.plugin.saveSettings();
            }
          });
          t.inputEl.addEventListener('blur', () => (t.inputEl.placeholder = 'MB'));
        });

      new Setting(adv)
        .setName(L.settings.sandboxSecretsName)
        .setDesc(L.settings.sandboxSecretsDesc)
        .addTextArea((t) => {
          t.setValue(s.sandboxSecretsJson).onChange(async (v) => {
            s.sandboxSecretsJson = v;
            await this.plugin.saveSettings();
            try {
              JSON.parse(v || '{}');
            } catch {
              new Notice(L.settings.sandboxJsonBad);
            }
          });
          t.inputEl.rows = 4;
          t.inputEl.addClass('sb-mcp-json');
        });
    }
  }

  // —— 自动化（C-051）——
  /** C-051：自动化（定时触发器）——列表/表单两态；UI 从简，UI 重构时再精修 */
  private editing: TriggerSpec | null = null;

  private renderAutomation(el: HTMLElement, s: PluginSettings): void {
    el.createEl('p', { text: L.triggers.desc, cls: 'sb-mcp-json' });
    if (this.editing) {
      this.renderTriggerForm(el, s);
      return;
    }
    if (s.triggers.length === 0) el.createEl('p', { text: L.triggers.empty, cls: 'sb-mcp-json' });
    const wd = ['日', '一', '二', '三', '四', '五', '六'];
    const pad2 = (n: number) => (n < 10 ? '0' + n : String(n));
    for (const t of s.triggers) {
      const when =
        t.kind === 'daily'
          ? `${L.triggers.kindDaily} ${pad2(t.hour)}:${pad2(t.minute)}`
          : `${L.triggers.kindWeekly}周${wd[t.weekday ?? 0]} ${pad2(t.hour)}:${pad2(t.minute)}`;
      const row = new Setting(el)
        .setName(t.name)
        .setDesc(`${when} · ${t.prompt.slice(0, 40)}${t.prompt.length > 40 ? '…' : ''}`);
      row.addToggle((tg) =>
        tg.setTooltip(L.triggers.enabled).setValue(t.enabled).onChange(async (v) => {
          t.enabled = v;
          await this.plugin.saveSettings();
        }),
      );
      row.addButton((b) =>
        b.setButtonText(L.triggers.runNow).onClick(() => {
          void this.plugin.runTriggerNow(t.id).then((ok) => {
            new Notice(ok ? L.triggers.runStarted(t.name) : L.triggers.runBusy);
          });
        }),
      );
      row.addButton((b) =>
        b.setButtonText(L.triggers.edit).onClick(() => {
          this.editing = { ...t };
          this.renderAll();
        }),
      );
      row.addButton((b) => {
        b.setButtonText(L.triggers.del);
        if (requireApiVersion('1.13.0')) b.setDestructive(); // 1.13+ 红色警示；更老版本退化为普通按钮
        b.onClick(async () => {
          s.triggers = s.triggers.filter((x) => x.id !== t.id);
          await this.plugin.saveSettings();
          this.renderAll();
        });
      });
    }
    new Setting(el).addButton((b) =>
      b.setButtonText(L.triggers.add).setCta().onClick(() => {
        this.editing = {
          id: 'trg-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          name: '',
          kind: 'daily',
          hour: 9,
          minute: 0,
          prompt: '',
          enabled: true,
          lastRun: Date.now(),
        };
        this.renderAll();
      }),
    );
  }

  private renderTriggerForm(el: HTMLElement, s: PluginSettings): void {
    const draft = this.editing;
    if (!draft) return;
    const pad2 = (n: number) => (n < 10 ? '0' + n : String(n));
    let timeText = `${pad2(draft.hour)}:${pad2(draft.minute)}`;
    new Setting(el).setName(L.triggers.add).setHeading();
    new Setting(el).setName(L.triggers.name).addText((t) => {
      t.setValue(draft.name);
      t.onChange((v) => {
        draft.name = v;
      });
    });
    new Setting(el).setName(L.triggers.kind).addDropdown((d) => {
      d.addOption('daily', L.triggers.kindDaily);
      d.addOption('weekly', L.triggers.kindWeekly);
      d.setValue(draft.kind);
      d.onChange((v) => {
        draft.kind = v as TriggerSpec['kind'];
        this.renderAll();
      });
    });
    new Setting(el).setName(L.triggers.time).addText((t) => {
      t.setPlaceholder('09:00');
      t.setValue(timeText);
      t.onChange((v) => {
        timeText = v;
      });
    });
    if (draft.kind === 'weekly') {
      new Setting(el).setName(L.triggers.weekday).addDropdown((d) => {
        d.addOption('1', '周一');
        d.addOption('2', '周二');
        d.addOption('3', '周三');
        d.addOption('4', '周四');
        d.addOption('5', '周五');
        d.addOption('6', '周六');
        d.addOption('0', '周日');
        d.setValue(String(draft.weekday ?? 1));
        d.onChange((v) => {
          draft.weekday = Number(v);
        });
      });
    }
    new Setting(el).setName(L.triggers.prompt).addTextArea((t) => {
      t.setPlaceholder(L.triggers.promptPlaceholder);
      t.setValue(draft.prompt);
      t.onChange((v) => {
        draft.prompt = v;
      });
    });
    const btns = new Setting(el);
    btns.addButton((b) =>
      b.setButtonText(L.triggers.save).setCta().onClick(async () => {
        const parts = timeText.trim().split(':');
        const hour = Number(parts[0]);
        const minute = Number(parts[1]);
        if (!draft.name.trim()) {
          new Notice(L.triggers.badName);
          return;
        }
        if (parts.length !== 2 || !Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
          new Notice(L.triggers.badTime);
          return;
        }
        if (!draft.prompt.trim()) {
          new Notice(L.triggers.badPrompt);
          return;
        }
        draft.name = draft.name.trim();
        draft.prompt = draft.prompt.trim();
        draft.hour = hour;
        draft.minute = minute;
        const idx = s.triggers.findIndex((x) => x.id === draft.id);
        if (idx >= 0) s.triggers[idx] = draft;
        else s.triggers = [...s.triggers, draft];
        await this.plugin.saveSettings();
        this.editing = null;
        this.renderAll();
        new Notice(L.triggers.saved);
      }),
    );
    btns.addButton((b) =>
      b.setButtonText(L.triggers.cancel).onClick(() => {
        this.editing = null;
        this.renderAll();
      }),
    );
  }

  // —— 高级与条目 ——
  private renderAdvanced(el: HTMLElement, s: PluginSettings): void {
    new Setting(el)
      .setName(L.settings.autoSnapshotName)
      .setDesc(L.settings.autoSnapshotDesc)
      .addToggle((t) =>
        t.setValue(s.autoSnapshot).onChange(async (v) => {
          s.autoSnapshot = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(el)
      .setName(L.settings.autoOpenName)
      .setDesc(L.settings.autoOpenDesc)
      .addToggle((t) =>
        t.setValue(s.sidebarAutoOpen).onChange(async (v) => {
          s.sidebarAutoOpen = v;
          await this.plugin.saveSettings();
        }),
      );

    // C-054：快捷键可配置（留空停用）
    new Setting(el)
      .setName(L.selectionHotkeyName)
      .setDesc(L.selectionHotkeyDesc)
      .addText((t) => {
        t.setPlaceholder('Mod+Shift+L');
        t.setValue(s.selectionHotkey);
        t.onChange(async (v) => {
          s.selectionHotkey = v.trim();
          await this.plugin.saveSettings();
        });
      });

    new Setting(el)
      .setName(L.settings.entryRootName)
      .setDesc(L.settings.entryRootDesc)
      .addText((t) => {
        t.setPlaceholder('条目');
        t.setValue(s.entryRoot);
        t.onChange(async (v) => {
          s.entryRoot = v.trim() || '条目';
          await this.plugin.saveSettings();
        });
      });

    new Setting(el).setName(L.cloudExt.wizardTitle).setHeading();
    for (const line of s.extPlatform === 'custom' ? L.cloudExt.wizardCustom : L.cloudExt.wizard) el.createEl('p', { text: line, cls: 'sb-mcp-json' });
    new Setting(el).setName(L.cloudExt.platformName).setDesc(L.cloudExt.platformDesc).addDropdown((d) => d.addOption('cloudflare', L.cloudExt.platformCf).addOption('custom', L.cloudExt.platformCustom).setValue(s.extPlatform).onChange(async (v) => { s.extPlatform = v as 'cloudflare' | 'custom'; await this.plugin.saveSettings(); this.renderAll(); }));
    if (s.extPlatform === 'custom') {
      new Setting(el).setName(L.cloudExt.customUrlName).setDesc(L.cloudExt.customUrlDesc).addText((t) =>
        t.setPlaceholder('http://192.168.3.99:8791').setValue(s.extCustomUrl).onChange(async (v) => {
          s.extCustomUrl = v.trim().replace(/\/+$/, '');
          await this.plugin.saveSettings();
        }),
      );
      new Setting(el).setName(L.cloudExt.customTokenName).setDesc(L.cloudExt.customTokenDesc).addText((t) => {
        t.inputEl.type = 'password';
        t.setValue(s.extCustomToken).onChange(async (v) => {
          s.extCustomToken = v;
          await this.plugin.saveSettings();
        });
      });
      // C-023 常态化：宿主服务状态 + 动态开关（admin API，跨机可用）
      const hostRow = new Setting(el).setName(L.cloudExt.hostStatusName).setDesc(L.cloudExt.hostUnreachable);
      let hostBtn: { buttonEl: HTMLElement } | null = null;
      const refreshHost = async (): Promise<void> => {
        if (!s.extCustomUrl || !s.extCustomToken) return;
        const st = await hostStatus(s.extCustomUrl, s.extCustomToken);
        if (!st) {
          hostRow.setDesc(L.cloudExt.hostUnreachable);
          return;
        }
        hostRow.setDesc(L.cloudExt.hostOnline(st.enabled, st.exts.length));
        if (hostBtn) hostBtn.buttonEl.remove();
        hostRow.addButton((b) => {
          hostBtn = b;
          return b.setButtonText(st.enabled ? L.cloudExt.turnOff : L.cloudExt.turnOn).onClick(async () => {
            const ok = await hostSetEnabled(s.extCustomUrl, s.extCustomToken, !st.enabled);
            new Notice(ok ? (st.enabled ? L.cloudExt.hostToggledOff : L.cloudExt.hostToggledOn) : L.cloudExt.hostUnreachable);
            await refreshHost();
          });
        });
      };
      void refreshHost();
    } else {
      new Setting(el)
        .setName(L.cloudExt.wranglerPathName)
        .setDesc(L.cloudExt.wranglerPathDesc)
        .addText((t) =>
          t.setPlaceholder('/Users/you/Library/pnpm/bin/wrangler').setValue(s.cloudWorkerBin).onChange(async (v) => {
            s.cloudWorkerBin = v.trim();
            await this.plugin.saveSettings();
          }),
        );
    }
  }
}
