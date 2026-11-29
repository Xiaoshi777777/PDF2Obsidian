import { join } from 'node:path';
import YAML from 'yaml';
import { ensureDirectory, pathExists, readTextFile, writeTextFile } from '../storage/file-system.js';
import { createFrontmatter } from '../utils/frontmatter.js';

export interface GlossaryConcept {
  /** 概念规范名（术语表的 [[概念名]] 链接目标） */
  conceptName: string;
  /** 别名：英文术语、中文译名等 */
  aliases: string[];
  /** 上下文解释（概念笔记的「定义」） */
  definition: string;
}

/**
 * 从术语表 Markdown 解析概念条目。
 * 优先解析表格（列：术语、中文译名、上下文解释、概念名）；
 * 表格不可用时退化为提取全文的 [[概念名]] 双链。
 */
export function parseGlossaryConcepts(termsMarkdown: string): GlossaryConcept[] {
  const concepts = new Map<string, GlossaryConcept>();

  const rows = termsMarkdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|') && line.endsWith('|'));

  for (const row of rows) {
    if (/^\|[\s:|-]+\|$/.test(row)) continue;
    const cells = row
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length < 4) continue;
    if (/^(术语|中文译名|上下文解释|概念名)$/.test(cells[0] ?? '') && /概念名/.test(cells[3] ?? '')) continue;

    const term = stripInlineMarkup(cells[0] ?? '');
    const translation = stripInlineMarkup(cells[1] ?? '');
    const definition = stripInlineMarkup(cells[2] ?? '');
    const concept = extractLinkTarget(cells[3] ?? '') ?? sanitizeConceptName(cells[3] ?? '');
    if (!concept || isPlaceholderText(concept)) continue;

    mergeConcept(concepts, {
      conceptName: concept,
      aliases: [term, translation].filter((item) => item && item !== concept),
      definition
    });
  }

  if (concepts.size === 0) {
    for (const match of termsMarkdown.matchAll(/\[\[([^\]]+)\]\]/g)) {
      const rawTarget = match[1] ?? '';
      const target = rawTarget.split('|')[0]?.trim() ?? '';
      if (!target || target === 'INDEX_LINK' || isPlaceholderText(target)) continue;
      mergeConcept(concepts, {
        conceptName: target,
        aliases: [rawTarget.split('|')[1]?.trim() ?? ''].filter(Boolean),
        definition: ''
      });
    }
  }

  return [...concepts.values()];
}

/**
 * 将概念写入/合并进 Vault 的 Glossary 目录。
 * 已存在的概念笔记：别名并集去重、相关文献按论文 slug 去重追加、定义保留首个不覆盖。
 */
export async function upsertGlossaryNotes(input: {
  concepts: GlossaryConcept[];
  vaultPath: string;
  glossaryDir: string;
  paperSlug: string;
  paperTitle: string;
}): Promise<{ created: number; merged: number }> {
  let created = 0;
  let merged = 0;

  const glossaryRoot = join(input.vaultPath, input.glossaryDir);
  await ensureDirectory(glossaryRoot);

  for (const concept of input.concepts) {
    const fileName = `${sanitizeFileName(concept.conceptName)}.md`;
    const notePath = join(glossaryRoot, fileName);

    if (!(await pathExists(notePath))) {
      await writeTextFile(notePath, buildGlossaryNote(concept, input.paperSlug, input.paperTitle));
      created += 1;
      continue;
    }

    const changed = await mergeGlossaryNote(notePath, concept, input.paperSlug, input.paperTitle);
    if (changed) {
      merged += 1;
    }
  }

  return { created, merged };
}

function buildGlossaryNote(concept: GlossaryConcept, paperSlug: string, paperTitle: string): string {
  const definition = concept.definition || '（待补充）';
  const body = `# ${concept.conceptName}\n\n## 定义\n\n${definition}\n\n## 相关文献\n\n${formatPaperLink(paperSlug, paperTitle)}`;
  return createFrontmatter({
    标题: concept.conceptName,
    类型: 'glossary',
    别名: unique([concept.conceptName, ...concept.aliases])
  }, body);
}

async function mergeGlossaryNote(
  notePath: string,
  concept: GlossaryConcept,
  paperSlug: string,
  paperTitle: string
): Promise<boolean> {
  const existing = await readTextFile(notePath);
  const frontmatterMatch = /^---\n([\s\S]*?)\n---\n?/.exec(existing);
  let body = frontmatterMatch ? existing.slice(frontmatterMatch[0].length) : existing;
  let oldMetadata: Record<string, unknown> = {};
  if (frontmatterMatch?.[1]) {
    try {
      const parsed = YAML.parse(frontmatterMatch[1]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        oldMetadata = parsed as Record<string, unknown>;
      }
    } catch {
      // frontmatter 损坏时按无元数据处理，保留正文
    }
  }

  const oldAliasesValue = oldMetadata['别名'] ?? oldMetadata.aliases;
  const oldAliases = Array.isArray(oldAliasesValue)
    ? oldAliasesValue.map(String)
    : [];
  const aliases = unique([concept.conceptName, ...concept.aliases, ...oldAliases]);
  const aliasesChanged = aliases.length !== oldAliases.length;

  const referenceLine = formatPaperLink(paperSlug, paperTitle);
  let bodyChanged = false;
  if (!body.includes(`[[${paperSlug}.index`)) {
    body = appendReference(body, referenceLine);
    bodyChanged = true;
  }

  if (!aliasesChanged && !bodyChanged) {
    return false;
  }

  const { aliases: _legacyAliases, type: _legacyType, ...rest } = oldMetadata;
  const metadata = { ...rest, 类型: 'glossary', 别名: aliases };
  const rebuilt = createFrontmatter(metadata, body);
  await writeTextFile(notePath, rebuilt);
  return true;
}

function appendReference(body: string, referenceLine: string): string {
  const trimmed = body.trimEnd();
  const sectionMatch = /(^|\n)## 相关文献\s*\n([\s\S]*)$/.exec(trimmed);
  if (sectionMatch) {
    return `${(sectionMatch[1] ?? '').replace(/^\n/, '')}## 相关文献\n${(sectionMatch[2] ?? '').trimEnd()}\n${referenceLine}`;
  }
  return `${trimmed}\n\n## 相关文献\n\n${referenceLine}`;
}

function formatPaperLink(paperSlug: string, paperTitle: string): string {
  return `- [[${paperSlug}.index|${paperTitle}]]`;
}

function mergeConcept(map: Map<string, GlossaryConcept>, concept: GlossaryConcept): void {
  const key = concept.conceptName.toLowerCase();
  const existing = map.get(key);
  if (!existing) {
    map.set(key, concept);
    return;
  }
  map.set(key, {
    ...existing,
    aliases: unique([...existing.aliases, ...concept.aliases]),
    definition: existing.definition || concept.definition
  });
}

function extractLinkTarget(cell: string): string | undefined {
  const match = /\[\[([^\]]+)\]\]/.exec(cell);
  if (!match) return undefined;
  return (match[1] ?? '').split('|')[0]?.trim() || undefined;
}

function sanitizeConceptName(text: string): string | undefined {
  const cleaned = text.replace(/[*_`[\]]/g, '').trim();
  return cleaned || undefined;
}

function stripInlineMarkup(text: string): string {
  return text.replace(/[*_`]/g, '').trim();
}

function isPlaceholderText(text: string): boolean {
  return /^(无|暂无|无概念|-{1,3}|n\/?a)$/i.test(text);
}

function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|#^[\]]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return cleaned || '概念';
}

function unique(items: string[]): string[] {
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
}
