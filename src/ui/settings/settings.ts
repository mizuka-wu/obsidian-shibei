// ui/settings/settings.ts —— 设置面板：P0 只有五项（规范 §4.3），key 本机明文必须界面明说
import { PluginSettingTab, Setting, Notice, type App } from 'obsidian';
import type { AISidebarPlugin } from '../../main';
import type { PluginSettings } from '../../shared/types';
import { L } from '../../shared/locale';
import { hostSetEnabled, hostStatus } from '../../adapters/worker-deploy';
import { BUNDLED_SKILLS } from '../../core/skills/builtin';

export class AISettingsTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: AISidebarPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName(L.settings.title).setHeading();
    const s = this.plugin.settings;
    // C-023 magpie 托管提示
    if (this.plugin.magpieOwned) {
      new Setting(containerEl).setName('⛓ magpie 托管中')
        .setDesc('当前模型接入由 magpie 的 Agents 页管理（~/.config/shibei/magpie.json）。此页的 API 地址与模型修改在托管期间会被托管配置覆盖；运行命令「拾贝：重新载入 magpie 接入」可在 magpie 断开后取回本地配置。');
    }

    new Setting(containerEl)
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

    new Setting(containerEl)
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

    new Setting(containerEl)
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

    new Setting(containerEl)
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
    new Setting(containerEl).setName(L.settings.bundledTitle).setDesc(L.settings.bundledDesc);
    for (const b of BUNDLED_SKILLS) {
      new Setting(containerEl)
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

    new Setting(containerEl)
      .setName(L.settings.autoSnapshotName)
      .setDesc(L.settings.autoSnapshotDesc)
      .addToggle((t) =>
        t.setValue(s.autoSnapshot).onChange(async (v) => {
          s.autoSnapshot = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName(L.settings.standaloneName)
      .setDesc(L.settings.standaloneDesc)
      .addToggle((t) =>
        t.setValue(s.standalonePage).onChange(async (v) => {
          s.standalonePage = v;
          await this.plugin.saveSettings();
          await this.plugin.syncPageServer();
          this.display(); // 开启后立刻显示访问链接
        }),
      );

    if (s.standalonePage) {
      const token = this.plugin.ensurePageToken();
      const pageUrl = `http://127.0.0.1:${s.standalonePort}${token ? `/?token=${token}` : ''}`;
      new Setting(containerEl)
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

      new Setting(containerEl)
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

      new Setting(containerEl)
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

    new Setting(containerEl)
      .setName(L.settings.mcpName)
      .setDesc(L.settings.mcpDesc)
      .addToggle((t) =>
        t.setValue(s.mcpEnabled).onChange(async (v) => {
          s.mcpEnabled = v;
          await this.plugin.saveSettings();
        }),
      );

    if (s.mcpEnabled) {
      new Setting(containerEl)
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
    }

    new Setting(containerEl)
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
          }),
      );

    if (s.sandboxBackend === 'remote') {
      new Setting(containerEl)
        .setName(L.settings.sandboxRemoteUrlName)
        .setDesc(L.settings.sandboxRemoteUrlDesc)
        .addText((t) =>
          t.setPlaceholder('http://192.168.3.99:39411 或 https://xxx.workers.dev').setValue(s.sandboxRemoteUrl).onChange(async (v) => {
            s.sandboxRemoteUrl = v.trim();
            await this.plugin.saveSettings();
          }),
        );
      new Setting(containerEl)
        .setName(L.settings.sandboxRemoteTokenName)
        .setDesc(L.settings.sandboxRemoteTokenDesc)
        .addText((t) => {
          t.inputEl.type = 'password';
          t.setValue(s.sandboxRemoteToken).onChange(async (v) => {
            s.sandboxRemoteToken = v;
            await this.plugin.saveSettings();
          });
        });
    }
    if (s.sandboxBackend !== 'direct' && s.sandboxBackend !== 'remote') {
      new Setting(containerEl)
        .setName(L.settings.sandboxImageName)
        .setDesc(L.settings.sandboxImageDesc)
        .addText((t) =>
          t.setPlaceholder('python:3.12-slim').setValue(s.sandboxImage).onChange(async (v) => {
            s.sandboxImage = v.trim() || 'python:3.12-slim';
            await this.plugin.saveSettings();
          }),
        );

      new Setting(containerEl)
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

      new Setting(containerEl)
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

    new Setting(containerEl)
      .setName(L.settings.autoSemanticName)
      .setDesc(L.settings.autoSemanticDesc)
      .addToggle((t) =>
        t.setValue(s.autoSemantic).onChange(async (v) => {
          s.autoSemantic = v;
          await this.plugin.saveSettings();
        }),
      );

    const acpDir = this.plugin.manifest.dir ?? this.app.vault.configDir + '/plugins/shibei';
    const acpSetting = new Setting(containerEl)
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

    new Setting(containerEl)
      .setName(L.settings.entryRootName)
      .setDesc(L.settings.entryRootDesc)
      .addText((t) => {
        t.setPlaceholder('条目');
        t.setValue(this.plugin.settings.entryRoot);
        t.onChange(async (v) => {
          this.plugin.settings.entryRoot = v.trim() || '条目';
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl).setName(L.cloudExt.wizardTitle).setHeading();
    for (const line of s.extPlatform === 'custom' ? L.cloudExt.wizardCustom : L.cloudExt.wizard) containerEl.createEl('p', { text: line, cls: 'sb-mcp-json' });
    new Setting(containerEl).setName(L.cloudExt.platformName).setDesc(L.cloudExt.platformDesc).addDropdown((d) => d.addOption('cloudflare', L.cloudExt.platformCf).addOption('custom', L.cloudExt.platformCustom).setValue(s.extPlatform).onChange(async (v) => { s.extPlatform = v as 'cloudflare' | 'custom'; await this.plugin.saveSettings(); }));
    if (s.extPlatform === 'custom') {
      new Setting(containerEl).setName(L.cloudExt.customUrlName).setDesc(L.cloudExt.customUrlDesc).addText((t) =>
        t.setPlaceholder('http://192.168.3.99:8791').setValue(s.extCustomUrl).onChange(async (v) => {
          s.extCustomUrl = v.trim().replace(/\/+$/, '');
          await this.plugin.saveSettings();
        }),
      );
      new Setting(containerEl).setName(L.cloudExt.customTokenName).setDesc(L.cloudExt.customTokenDesc).addText((t) => {
        t.inputEl.type = 'password';
        t.setValue(s.extCustomToken).onChange(async (v) => {
          s.extCustomToken = v;
          await this.plugin.saveSettings();
        });
      });
      // C-023 常态化：宿主服务状态 + 动态开关（admin API，跨机可用）
      const hostRow = new Setting(containerEl).setName(L.cloudExt.hostStatusName).setDesc(L.cloudExt.hostUnreachable);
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
    new Setting(containerEl)
      .setName(L.cloudExt.wranglerPathName)
      .setDesc(L.cloudExt.wranglerPathDesc)
      .addText((t) =>
        t.setPlaceholder('/Users/you/Library/pnpm/bin/wrangler').setValue(s.cloudWorkerBin).onChange(async (v) => {
          s.cloudWorkerBin = v.trim();
          await this.plugin.saveSettings();
        }),
      );
    }

    new Setting(containerEl).addButton((b) =>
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
}
