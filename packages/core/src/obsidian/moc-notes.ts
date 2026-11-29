import { join } from 'node:path';
import type { MocsConfig } from '../config/types.js';
import { ensureDirectory, pathExists, writeTextFile } from '../storage/file-system.js';
import { createFrontmatter } from '../utils/frontmatter.js';

export interface EnsureMocNotesResult {
  created: string[];
}

/**
 * 确保 Vault 中存在配置的 MOC 笔记（不存在才创建，避免覆盖用户的手动编辑）。
 * MOC 用 Dataview 查询按 frontmatter 的 类型/paper 与 MOC 字段自动汇总论文。
 */
export async function ensureMocNotes(input: {
  vaultPath: string;
  documentDir: string;
  config: MocsConfig;
}): Promise<EnsureMocNotesResult> {
  const created: string[] = [];
  if (!input.config.enabled) {
    return { created };
  }

  const targets: Array<{ name: string; filterByMoc: boolean }> = [];
  if (input.config.allPapersEnabled) {
    targets.push({ name: input.config.allPapersFileName, filterByMoc: false });
  }
  for (const definition of input.config.definitions) {
    targets.push({ name: definition.name, filterByMoc: true });
  }

  const root = join(input.vaultPath, input.documentDir);
  await ensureDirectory(root);

  for (const target of targets) {
    const noteName = toMocNoteName(target.name);
    const notePath = join(root, `${noteName}.md`);
    if (await pathExists(notePath)) continue;
    await writeTextFile(notePath, buildMocNote(target.name, input.documentDir, target.filterByMoc));
    created.push(noteName);
  }

  return { created };
}

/**
 * 用论文语料（关键词、研究领域、术语概念名）匹配配置的 MOC 关键词，返回命中的 MOC 名称。
 * 关键词匹配为大小写不敏感的子串匹配。
 */
export function matchPaperMocs(corpus: string[], config: MocsConfig): string[] {
  if (!config.enabled || config.definitions.length === 0) {
    return [];
  }

  const normalizedCorpus = corpus.map((item) => item.toLowerCase());
  return config.definitions
    .filter((definition) => definition.keywords.length > 0)
    .filter((definition) => definition.keywords.some((keyword) => {
      const needle = keyword.toLowerCase();
      return normalizedCorpus.some((item) => item.includes(needle));
    }))
    .map((definition) => definition.name);
}

function buildMocNote(name: string, documentDir: string, filterByMoc: boolean): string {
  // Dataview 点号访问只支持 ASCII 标识符；中文键直接用隐式字段裸名（TABLE 列同理），
  // 比 file.frontmatter["类型"] 的方括号写法更简洁。
  const where = filterByMoc
    ? 'WHERE 类型 = "paper" AND contains(MOC, this.file.link)'
    : 'WHERE 类型 = "paper"';
  const body = [
    `# ${name}`,
    '',
    '> 本页由 PDF2Obsidian 自动创建，使用 Dataview 汇总已读论文；可自由补充笔记。',
    ...(filterByMoc
      ? ['> 将论文索引页 frontmatter 中的 MOC 字段加入本页链接，即可把该论文归入本主题。']
      : []),
    '',
    '```dataview',
    'TABLE 标题, 年份, 标签, 概括',
    `FROM "${documentDir}"`,
    where,
    'SORT 年份 DESC',
    '```',
    ''
  ].join('\n');

  return createFrontmatter({
    标题: name,
    类型: 'moc'
  }, body);
}

export function toMocNoteName(name: string): string {
  const trimmed = name.trim();
  return /moc$/i.test(trimmed) ? trimmed : `${trimmed} MOC`;
}
