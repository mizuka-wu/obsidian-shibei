// magpie agent adapter for 拾贝 Shibei（Obsidian AI 插件）。
// magpie 把接入写进拾贝的全局托管文件 ~/.config/shibei/magpie.json；
// 拾贝启动或运行命令「拾贝：重新载入 magpie 接入」时优先读取它
// （baseUrl/model/apiKey 覆盖 vault 配置，断开后自动回到本地配置）。
export const agent = {
  id: 'shibei',
  name: '拾贝 Shibei',
  dir: '~/.config/shibei', // 检测锚点：拾贝首次存密钥/接入时创建
  config: '~/.config/shibei/magpie.json',
  format: 'json',
  model: 'model',
  // 拾贝靠重载读配置：改接后跑一次它的重载命令即可，无需重启 Obsidian
  notice: '在 Obsidian 里运行「拾贝：重新载入 magpie 接入」立即生效。',
};

// magpie 写入 baseUrl + key（拾贝的 openai-compatible provider 直接吃 /v1 端点；
// key 用 magpie-shibei，Usage 页按拾贝计账）
export function connect({ gateway }) {
  return { baseUrl: gateway.v1, apiKey: gateway.key };
}
