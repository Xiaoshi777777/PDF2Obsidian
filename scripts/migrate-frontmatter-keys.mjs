// 一次性迁移：把 Vault 中已产出笔记的英文 frontmatter 键改写为中文键。
// 仅处理 PDF2Obsidian 生成的笔记（索引页/概念笔记/MOC），用户手写笔记不动。
// 运行：node scripts/migrate-frontmatter-keys.mjs <vault路径>
import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';

const VAULT = process.argv[2];
if (!VAULT) {
  console.error('用法：node scripts/migrate-frontmatter-keys.mjs <vault路径>');
  process.exit(1);
}
const changes = [];

// ── frontmatter 解析与重写 ───────────────────────────────────────
function parseSections(fmText) {
  const lines = fmText.split(/\r?\n/);
  const sections = [];
  let current = null;
  for (const line of lines) {
    const topKey = /^\s/.test(line) ? null : /^([^:\s][^:]*?):(\s*)(.*)$/.exec(line);
    if (topKey) {
      current = { key: topKey[1], sep: topKey[2], firstValue: topKey[3], rest: [] };
      sections.push(current);
    } else if (current) {
      current.rest.push(line);
    } else {
      sections.push({ key: null, sep: '', firstValue: '', rest: [], raw: [line] });
    }
  }
  return sections;
}

function collectListItems(section, stripItems) {
  const items = [];
  const inline = /^\[(.*)\]$/.exec(section.firstValue.trim());
  if (inline) {
    items.push(...inline[1].split(',').map((item) => item.trim().replace(/^["']|["']$/g, '')).filter(Boolean));
  }
  for (const line of section.rest) {
    const itemMatch = /^\s*-\s+(.+)$/.exec(line);
    if (itemMatch?.[1]) {
      items.push(itemMatch[1].trim());
    }
  }
  return items.filter((item) => !stripItems.has(item));
}

function detectKind(sections) {
  for (const section of sections) {
    if (section.key === 'type' || section.key === '类型') {
      const value = section.firstValue.trim();
      if (value === 'index') return 'index';
      if (value === 'glossary') return 'glossary';
      if (value === 'moc') return 'moc';
    }
  }
  for (const section of sections) {
    if (section.key === 'tags' && collectListItems(section, new Set()).includes('type/moc')) {
      return 'moc';
    }
  }
  return undefined;
}

function renderSections(sections) {
  const lines = [];
  for (const section of sections) {
    if (section.key === null) {
      lines.push(...(section.raw ?? []));
      continue;
    }
    lines.push(`${section.key}:${section.sep}${section.firstValue}`, ...section.rest);
  }
  return lines.join('\n');
}

function rewriteFrontmatter(sections, kind) {
  const hasChineseKey = (key) => sections.some((s) => s.key === key);
  const stripItems = kind === 'index' ? new Set(['type/paper']) : new Set(['type/moc']);
  const next = [];

  for (const section of sections) {
    if (section.key === null) {
      next.push(section);
      continue;
    }

    const key = section.key;
    const value = section.firstValue.trim();

    if (key === '类型' && value === 'index') {
      section.firstValue = 'paper';
    } else if (key === 'type') {
      section.key = '类型';
      if (value === 'index') {
        section.firstValue = 'paper';
      }
    } else if (key === 'aliases') {
      section.key = '别名';
    } else if (key === 'title') {
      if (hasChineseKey('标题')) {
        continue; // 已有中文标题键，删除英文键
      }
      section.key = '标题';
    } else if (key === 'year') {
      if (hasChineseKey('年份')) {
        continue;
      }
      section.key = '年份';
    } else if (key === 'tags') {
      const kept = collectListItems(section, stripItems);
      if (kept.length === 0) {
        continue; // 只剩分类标记（type/paper、type/moc），删除整节
      }
      section.key = '标签';
      section.firstValue = '';
      section.rest = kept.map((item) => `  - ${item}`);
    }

    next.push(section);
  }

  return renderSections(next);
}

function rewriteMocBody(body) {
  return body
    .replaceAll('TABLE title, year, tags', 'TABLE 标题, 年份, 标签')
    .replaceAll('SORT year DESC', 'SORT 年份 DESC')
    .replaceAll('contains(file.tags, "type/paper")', '类型 = "paper"')
    .replaceAll('file.frontmatter["类型"] == "paper"', '类型 = "paper"')
    .replaceAll('file.frontmatter.类型 == "paper"', '类型 = "paper"');
}

async function walkMarkdownFiles(root) {
  const files = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const path = join(dir, name);
      let info;
      try {
        info = await stat(path);
      } catch {
        continue;
      }
      if (info.isDirectory()) {
        stack.push(path);
      } else if (extname(name).toLowerCase() === '.md') {
        files.push(path);
      }
    }
  }
  return files;
}

// ── 主流程 ────────────────────────────────────────────────────────
function normalizeBody(raw) {
  return raw.replace(/^[\r\n]+/, '').trimEnd();
}

for (const file of await walkMarkdownFiles(VAULT)) {
  const content = await readFile(file, 'utf8');
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!fmMatch?.[1]) continue;

  const sections = parseSections(fmMatch[1]);
  const kind = detectKind(sections);
  if (!kind) continue;

  const fmText = rewriteFrontmatter(sections, kind);
  const beforeFm = fmMatch[1];
  const beforeBody = content.slice(fmMatch[0].length);
  let body = beforeBody;
  if (kind === 'moc') {
    body = rewriteMocBody(body);
  }
  const normalizedBody = normalizeBody(body);
  if (fmText === beforeFm && normalizedBody === normalizeBody(beforeBody)) continue;

  const rendered = normalizedBody
    ? `---\n${fmText}\n---\n\n${normalizedBody}\n`
    : `---\n${fmText}\n---\n`;
  await writeFile(file, rendered, 'utf8');
  changes.push(file);
}

// 数据库.base 的 filters
const databasePath = join(VAULT, 'Thesis', '数据库.base');
try {
  const raw = await readFile(databasePath, 'utf8');
  const next = raw.replace('(类型 == "index" || type == "index")', '(类型 == "paper" || 类型 == "index")');
  if (next !== raw) {
    await writeFile(databasePath, next, 'utf8');
    changes.push(databasePath);
  }
} catch {
  // 文件不存在则跳过
}

// .obsidian/graph.json 的颜色分组查询
const graphPath = join(VAULT, '.obsidian', 'graph.json');
try {
  const raw = await readFile(graphPath, 'utf8');
  let next = raw;
  for (const [from, to] of [
    ['#type/paper', '[\\"类型\\":\\"paper\\"]'],
    ['#type/glossary', '[\\"类型\\":\\"glossary\\"]'],
    ['#type/moc', '[\\"类型\\":\\"moc\\"]']
  ]) {
    next = next.replaceAll(from, to);
  }
  if (next !== raw) {
    await writeFile(graphPath, next, 'utf8');
    changes.push(graphPath);
  }
} catch {
  // graph.json 不存在则跳过
}

// 图谱配色说明.md 中的查询示例文字
const colorNotePath = join(VAULT, '图谱配色说明.md');
try {
  const raw = await readFile(colorNotePath, 'utf8');
  let next = raw;
  for (const [from, to] of [
    ['#type/paper', '["类型":"paper"]'],
    ['#type/glossary', '["类型":"glossary"]'],
    ['#type/moc', '["类型":"moc"]']
  ]) {
    next = next.replaceAll(from, to);
  }
  if (next !== raw) {
    await writeFile(colorNotePath, next, 'utf8');
    changes.push(colorNotePath);
  }
} catch {
  // 文件不存在则跳过
}

if (changes.length === 0) {
  console.log('未发现需要迁移的文件（可能已全部迁移，或没有已产出的笔记）。');
} else {
  console.log(`已迁移 ${changes.length} 个文件：`);
  for (const file of changes) {
    console.log(`- ${file}`);
  }
}
