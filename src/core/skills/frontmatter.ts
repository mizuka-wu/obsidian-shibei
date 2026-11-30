// core/skills/frontmatter —— 极简 YAML frontmatter 解析（不引入外部 YAML 库）
// 支持：`key: value` 标量、`key: >-\n  多行折叠`、`key:\n  - 列表项`。够 SKILL.md 与笔记 Skill 用。

export interface Frontmatter {
  data: Record<string, string | string[]>;
  body: string;
}

export function parseFrontmatter(raw: string): Frontmatter {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (!m) return { data: {}, body: raw };
  const data: Record<string, string | string[]> = {};
  const lines = m[1].split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    i++;
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const kv = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    let rest = kv[2].trim();
    if (rest === '>-' || rest === '>' || rest === '|' || rest === '') {
      // 块标量或块列表：吃掉后续缩进行
      const block: string[] = [];
      let isList = false;
      while (i < lines.length && /^\s+\S/.test(lines[i])) {
        const item = /^\s*-\s+(.*)$/.exec(lines[i]);
        if (item) {
          isList = true;
          block.push(stripQuotes(item[1]));
        } else {
          block.push(lines[i].trim());
        }
        i++;
      }
      if (isList) data[key] = block;
      else if (rest === '' && block.length === 1) data[key] = block[0];
      else if (block.length > 0) data[key] = block.join(' ');
      else data[key] = rest === '' ? '' : '';
    } else {
      // 行内数组 [a, b]
      const arr = /^\[(.*)\]$/.exec(rest);
      if (arr) data[key] = arr[1].split(',').map((s) => stripQuotes(s.trim())).filter(Boolean);
      else data[key] = stripQuotes(rest);
    }
  }
  return { data, body: raw.slice(m[0].length) };
}

function stripQuotes(s: string): string {
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1);
  }
  return s;
}

export function asString(v: string | string[] | undefined, fallback = ''): string {
  if (Array.isArray(v)) return v.join(' ');
  return v ?? fallback;
}

export function asStringArray(v: string | string[] | undefined): string[] {
  if (Array.isArray(v)) return v;
  if (v === undefined || v === '') return [];
  return [v];
}
