#!/usr/bin/env python3
# 发布说明提取（release.sh 与 release-attest.yml 共用单一真源）：
# 取 docs/CHANGES.md 顶部最新条目（## C-NNN 段到下一个 ## 为止）+ changelog 链接。
# 用法：python3 scripts/extract-release-notes.py [changes路径] > notes.md
import re
import sys

path = sys.argv[1] if len(sys.argv) > 1 else 'docs/CHANGES.md'
txt = open(path, encoding='utf-8').read()
m = re.search(r'^## C-\d+.*?(?=^## |\Z)', txt, re.M | re.S)
body = m.group(0).strip() if m else '详见 docs/CHANGES.md'
tail = '\n\n**Full changelog**: https://github.com/mizuka-wu/obsidian-shibei/blob/main/docs/CHANGES.md'
sys.stdout.write(body + tail + '\n')
