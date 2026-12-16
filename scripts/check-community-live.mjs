// scripts/check-community-live.mjs —— 社区目录持续监控（C-052，「同款扫描」雷达版）
// 定时核三件事：① Updates feed 的最新版本 == manifest.version；② community-plugins.json 里有 shibei（App 搜得到）；
// ③ 插件页评分卡不是 Caution/异常。全绿打 ✓ 退出 0；异常则开/更新一个 issue 报警（退出 1）。
// 用法：node scripts/check-community-live.mjs [--no-issue]（--no-issue 只报不建 issue）
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const noIssue = process.argv.includes('--no-issue');
const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const V = manifest.version;
const findings = [];
const check = (name, ok, detail) => {
  findings.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  —— ' + detail : ''}`);
};

async function grab(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'shibei-ci-monitor' } });
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
  return res.text();
}

// ① Updates feed：第一条 = 社区认账的最新版本
//    异步摄入窗口：新 release 发布后官方机器人认账要几小时——48h 内 feed 落后一版属正常延迟，不报异常
try {
  const xml = await grab('https://community.obsidian.md/plugins/shibei/feed.xml');
  const first = xml.match(/<item><title>Shibei ([^<]+)<\/title>/);
  const feedTop = first ? first[1].trim() : '(空)';
  if (feedTop === V) {
    check('Updates feed 最新版本 == manifest.version', true, `feed=${feedTop}`);
  } else {
    let ageH = Infinity;
    try {
      const rel = await grab(`https://api.github.com/repos/mizuka-wu/obsidian-shibei/releases/tags/${V}`);
      ageH = (Date.now() - Date.parse(JSON.parse(rel).published_at)) / 3.6e6;
    } catch {
      /* 查不到发布时间按超窗处理（宁可误报不可漏报） */
    }
    const lagOk = ageH < 48;
    check(
      'Updates feed 最新版本 == manifest.version',
      lagOk,
      `feed=${feedTop} manifest=${V}${lagOk ? `（发布仅 ${ageH.toFixed(1)}h，异步摄入窗口内）` : ''}`,
    );
  }
} catch (e) {
  check('Updates feed 可达', false, String(e).slice(0, 100));
}

// ② App 目录：community-plugins.json 里必须有 shibei（镜像会剔除异常插件 = App 搜不到）
try {
  const raw = await grab('https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json');
  const list = JSON.parse(raw);
  const hit = list.some((p) => p.id === 'shibei' || String(p.repo || '').includes('obsidian-shibei'));
  check('community-plugins.json 含 shibei（App 可搜）', hit, hit ? '' : '镜像已剔除——插件在 App 里搜不到');
} catch (e) {
  check('community-plugins.json 可达', false, String(e).slice(0, 100));
}

// ③ 插件页评分卡：Review 不该是 Caution/缺失（Health/Review 字样在服务端 HTML 里）
try {
  const html = await grab('https://community.obsidian.md/plugins/shibei');
  const health = html.includes('Health');
  const caution = /\bReview\b[^A-Za-z]{0,40}\bCaution\b/.test(html.replace(/<[^>]+>/g, ' ').replace(/\\+"/g, '"'));
  check('评分卡 Review 非 Caution', !caution, health ? (caution ? 'Review: Caution —— 目录挂起的典型状态' : '') : '页面缺 Health 区块');
} catch (e) {
  check('插件页可达', false, String(e).slice(0, 100));
}

const fails = findings.filter((f) => !f.ok);
if (fails.length === 0) {
  console.log('\n✓ 社区目录状态健康');
  process.exit(0);
}
const body = [
  `社区目录状态异常（自动监控 ${new Date().toISOString()}）：`,
  '',
  ...findings.map((f) => `- ${f.ok ? '✓' : '✗'} ${f.name}${f.detail ? ' —— ' + f.detail : ''}`),
  '',
  `manifest.version = ${V}`,
  '排查参考：skill obsidian-community-submission；评分卡 https://community.obsidian.md/plugins/shibei',
].join('\n');
console.log('\n✗ 状态异常：\n' + body);
if (!noIssue) {
  try {
    const list = JSON.parse(execSync('gh issue list --state open --json number,title', { encoding: 'utf8' }));
    const existing = list.find((i) => i.title === '社区目录状态异常（自动监控）');
    if (existing) {
      execSync(`gh issue comment ${existing.number} --body-file -`, { input: body, encoding: 'utf8' });
      console.log(`已更新 issue #${existing.number}`);
    } else {
      execSync(`gh issue create --title "社区目录状态异常（自动监控）" --body-file -`, { input: body, encoding: 'utf8' });
    }
  } catch (e) {
    console.log('issue 报警失败（不影响退出码）：', String(e).slice(0, 100));
  }
}
process.exit(1);
