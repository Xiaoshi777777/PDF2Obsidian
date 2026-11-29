import { join } from 'node:path';
import type { GraphColorsConfig } from '../config/types.js';
import { ensureDirectory, pathExists, readTextFile, writeTextFile } from '../storage/file-system.js';

interface GraphColorGroup {
  query: string;
  color: { a: number; rgb: number };
}

// 蓝=论文、绿=术语实体、黄=主题 MOC，按 frontmatter 的 类型 属性分组
const COLOR_GROUPS: GraphColorGroup[] = [
  { query: '["类型":"paper"]', color: { a: 1, rgb: 5011624 } },    // #4C78A8
  { query: '["类型":"glossary"]', color: { a: 1, rgb: 7061337 } },  // #6BBF59
  { query: '["类型":"moc"]', color: { a: 1, rgb: 15065211 } }       // #E5C07B
];

export interface ApplyGraphColorGroupsResult {
  backedUpPath?: string | undefined;
  added: number;
}

/**
 * 把论文/术语/MOC 三组图谱配色合并进 Vault 的 .obsidian/graph.json。
 * 按 query 去重：用户已有的同名分组不动，只追加缺失分组；写入前先备份。
 * graph.json 缺失或损坏时跳过，不阻断导入。
 */
export async function applyGraphColorGroups(input: {
  vaultPath: string;
  config: GraphColorsConfig;
}): Promise<ApplyGraphColorGroupsResult> {
  if (!input.config.enabled) {
    return { added: 0 };
  }

  const obsidianDir = join(input.vaultPath, '.obsidian');
  const graphPath = join(obsidianDir, 'graph.json');

  let raw: string | undefined;
  let existing: Record<string, unknown> = {};
  if (await pathExists(graphPath)) {
    try {
      raw = await readTextFile(graphPath);
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    } catch {
      return { added: 0 };
    }
  }

  const currentGroups = Array.isArray(existing.colorGroups)
    ? (existing.colorGroups as Array<{ query?: unknown }>)
    : [];
  const existingQueries = new Set(
    currentGroups.map((group) => (typeof group?.query === 'string' ? group.query : ''))
  );
  const missing = COLOR_GROUPS.filter((group) => !existingQueries.has(group.query));
  if (missing.length === 0) {
    await ensureColorNote(input.vaultPath, input.config);
    return { added: 0 };
  }

  await ensureDirectory(obsidianDir);
  let backedUpPath: string | undefined;
  if (raw !== undefined) {
    backedUpPath = join(obsidianDir, `graph.json.bak-${formatTimestamp()}`);
    await writeTextFile(backedUpPath, raw);
  }

  const next = {
    ...existing,
    colorGroups: [...currentGroups, ...missing]
  };
  await writeTextFile(graphPath, `${JSON.stringify(next, null, 2)}\n`);
  await ensureColorNote(input.vaultPath, input.config);
  return { backedUpPath, added: missing.length };
}

async function ensureColorNote(vaultPath: string, config: GraphColorsConfig): Promise<void> {
  const notePath = join(vaultPath, config.writeNoteFileName);
  if (await pathExists(notePath)) return;

  const content = [
    '# 图谱配色说明',
    '',
    'PDF2Obsidian 已按节点类型配置关系图谱颜色分组（在 Obsidian 设置 → 关系图谱 → 颜色分组中可见）：',
    '',
    '- 蓝色 `["类型":"paper"]`：论文索引页',
    '- 绿色 `["类型":"glossary"]`：术语概念笔记',
    '- 黄色 `["类型":"moc"]`：主题 MOC 知识地图',
    '',
    '把论文正文、术语表或 MOC 链接在一起后，关系图谱会自动以概念为枢纽聚合相关论文。',
    '如需调整颜色，在 Obsidian 图谱设置的颜色分组中直接修改即可（工具不会覆盖你的手动改动）。',
    ''
  ].join('\n');
  await writeTextFile(notePath, content);
}

function formatTimestamp(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds())
  ].join('');
}
