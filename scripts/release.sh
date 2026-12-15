#!/usr/bin/env bash
# 发布脚本（C-025）：版本发布唯一入口，禁止手敲 git tag / gh release create。
# 用法：bump manifest.json+package.json 版本并提交后，运行 `npm run release -- "标题" ["说明"]`
# 铁律：Obsidian 社区机器人要求 tag 名 == manifest version（裸版本号，绝不带 v 前缀），
#        且 release 资产必须含 main.js manifest.json styles.css 三件 —— 本脚本全包并逐项验证。
set -euo pipefail
cd "$(dirname "$0")/.."

V=$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")

# —— 防呆断言区 ——
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "✗ manifest version 必须是裸三段数字（got: $V），禁止 v 前缀"; exit 1; }
PV=$(python3 -c "import json; print(json.load(open('package.json'))['version'])")
[[ "$V" == "$PV" ]] || { echo "✗ manifest($V) 与 package.json($PV) 版本不一致，先对齐"; exit 1; }
[[ -z "$(git status --porcelain)" ]] || { echo "✗ 工作区不干净，先提交或还原"; exit 1; }
git rev-parse -q --verify "refs/tags/$V" >/dev/null && { echo "✗ tag $V 已存在"; exit 1; }
# 残留的 v 前缀同名 tag 会让 marketplace 找错 release，直接拒绝
git rev-parse -q --verify "refs/tags/v$V" >/dev/null && { echo "✗ 存在 v$V 幽灵 tag，先删干净（gh release delete v$V --yes && git push origin :refs/tags/v$V）"; exit 1; }

# C-052：社区提交「同款扫描」前置把关（官方要求的机械核验，别等机器人打回）
node scripts/check-community.mjs || { echo "✗ 社区体检不过，禁止发版"; exit 1; }
git pull --rebase --quiet

echo "▶ 构建 v$V"
npm run build

echo "▶ 打 tag 并推送（裸版本号）"
git tag "$V" && git push && git push origin "$V"

echo "▶ 创建 release 并挂资产"
# 发布说明（GitHub 推荐项）：$2 优先；否则提取 docs/CHANGES.md 顶部最新条目全文
NOTES_FILE=$(mktemp)
if [[ -n "${2:-}" ]]; then
  printf '%s\n' "$2" > "$NOTES_FILE"
else
  python3 - "$NOTES_FILE" <<'PYEOF'
import re
import sys

out = sys.argv[1]
txt = open('docs/CHANGES.md', encoding='utf-8').read()
m = re.search(r'^## C-\d+.*?(?=^## |\Z)', txt, re.M | re.S)
body = m.group(0).strip() if m else '详见 docs/CHANGES.md'
tail = '\n\n**Full changelog**: https://github.com/mizuka-wu/obsidian-shibei/blob/main/docs/CHANGES.md'
open(out, 'w', encoding='utf-8').write(body + tail + '\n')
PYEOF
fi
gh release create "$V" main.js manifest.json styles.css \
  --title "$V ${1:-}" --notes-file "$NOTES_FILE"
rm -f "$NOTES_FILE"

echo "▶ 验证资产可达（marketplace 硬依赖）"
ok=1
for f in main.js manifest.json styles.css; do
  code=$(curl -s -o /dev/null -w '%{http_code}' -L "https://github.com/mizuka-wu/obsidian-shibei/releases/download/$V/$f")
  echo "  $f => $code"
  [[ "$code" == "200" ]] || ok=0
done
[[ $ok == 1 ]] || { echo "✗ 有资产不可达，检查 release"; exit 1; }

echo "✓ v$V 发布完成。obsidian-releases 的 data.json 由官方机器人异步更新（通常数小时）；"
echo "  超过一天未动再查 https://github.com/obsidianmd/obsidian-releases/blob/master/data.json 并考虑手动 PR。"
