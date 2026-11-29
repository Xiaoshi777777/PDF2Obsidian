// 桩提升：当一篇论文被真正导入时，若 vault 的参考文献目录里存在标题高度相似的桩笔记
// （此前它只是作为引用双链的临时落点），把桩的别名与「被引用」反链并入新论文的索引笔记，
// 然后删除桩——避免同一文献在知识图谱中出现两个节点。
// 别名必须一并迁移：其他论文正文里的 [[桩标题]] 双链按名称解析，
// 桩删除后只有把桩的标题/文件名/别名写进真实笔记的别名，这些旧链接才能继续解析到真实笔记。
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import YAML from 'yaml';

export interface PromoteReferenceStubsInput {
  vaultPath: string;
  documentDir: string;
  referencesDirName: string;
  paperTitle: string;
  paperYear?: number | undefined;
  /** 新论文索引笔记的绝对路径（合并别名与反链的目标） */
  paperIndexPath: string;
}

export interface PromoteReferenceStubsResult {
  promotedCount: number;
  promotedTitles: string[];
}

// 包含匹配时较短标题的最小长度：防止 "a review" 这类通用碎片误吞不相关论文的桩。
const MIN_CONTAINED_TITLE_LENGTH = 15;
// 非包含情况下的 bigram Jaccard 相似度阈值（与 discover-reference-aliases 同源思路，阈值更严）。
const BIGRAM_SIMILARITY_THRESHOLD = 0.75;

interface StubNote {
  title: string;
  aliases: string[];
  citedBy: string[];
  year?: number | undefined;
}

export async function promoteReferenceStubs(input: PromoteReferenceStubsInput): Promise<PromoteReferenceStubsResult> {
  const stubsDir = join(input.vaultPath, input.documentDir, input.referencesDirName);
  let files: string[];
  try {
    files = (await readdir(stubsDir)).filter((name) => name.endsWith('.md'));
  } catch {
    return { promotedCount: 0, promotedTitles: [] };
  }

  const promotedTitles: string[] = [];
  for (const fileName of files) {
    const stubPath = join(stubsDir, fileName);
    const stub = await readStubNote(stubPath);
    if (!stub || !matchesPaper(input.paperTitle, input.paperYear, stub)) {
      continue;
    }

    await mergeIntoIndexNote(input.paperIndexPath, {
      aliases: [stub.title, basename(fileName, '.md'), ...stub.aliases],
      citedBy: stub.citedBy,
      paperTitle: input.paperTitle
    });
    await unlink(stubPath);
    promotedTitles.push(stub.title);
  }

  return {
    promotedCount: promotedTitles.length,
    promotedTitles
  };
}

async function readStubNote(path: string): Promise<StubNote | undefined> {
  let markdown: string;
  try {
    markdown = await readFile(path, 'utf8');
  } catch {
    return undefined;
  }

  const parts = parseFrontmatter(markdown);
  if (!parts) return undefined;
  // 只提升参考文献桩；其他类型的笔记即使标题相似也不动。
  if (parts.data['类型'] !== '参考文献') return undefined;

  const title = asString(parts.data['标题'] ?? parts.data.title);
  if (!title) return undefined;

  return {
    title,
    aliases: toStringArray(parts.data['别名'] ?? parts.data.aliases),
    citedBy: toStringArray(parts.data['被引用']),
    year: typeof parts.data['年份'] === 'number' ? parts.data['年份'] : undefined
  };
}

function matchesPaper(paperTitle: string, paperYear: number | undefined, stub: StubNote): boolean {
  // 年份冲突是最强的否定信号，直接排除。
  if (paperYear !== undefined && stub.year !== undefined && paperYear !== stub.year) {
    return false;
  }

  const paperNormalized = normalizeForMatch(paperTitle);
  const stubNormalized = normalizeForMatch(stub.title);
  if (paperNormalized.length === 0 || stubNormalized.length === 0) {
    return false;
  }

  // 包含关系（碎片桩是完整标题的子串）时要求较短一侧足够长，避免通用词误匹配。
  const shorter = Math.min(paperNormalized.length, stubNormalized.length);
  if (shorter >= MIN_CONTAINED_TITLE_LENGTH &&
    (paperNormalized.includes(stubNormalized) || stubNormalized.includes(paperNormalized))) {
    return true;
  }

  return bigramSimilarity(paperNormalized, stubNormalized) >= BIGRAM_SIMILARITY_THRESHOLD;
}

async function mergeIntoIndexNote(indexPath: string, input: {
  aliases: string[];
  citedBy: string[];
  paperTitle: string;
}): Promise<void> {
  const markdown = await readFile(indexPath, 'utf8');
  const parts = parseFrontmatter(markdown);
  if (!parts) return;

  const data = parts.data;
  const existingAliases = toStringArray(data['别名'] ?? data.aliases);
  const mergedAliases = dedupeCaseInsensitive([
    ...existingAliases,
    ...input.aliases
  ]).filter((alias) => alias.toLocaleLowerCase() !== input.paperTitle.toLocaleLowerCase());
  if (mergedAliases.length > 0) {
    data['别名'] = mergedAliases;
  }

  const existingCitedBy = toStringArray(data['被引用']);
  const mergedCitedBy = dedupeCaseInsensitive([...existingCitedBy, ...input.citedBy]);
  if (mergedCitedBy.length > 0) {
    data['被引用'] = mergedCitedBy;
  }

  // 与 createFrontmatter 的输出格式保持一致，避免改写正文。
  await writeFile(indexPath, `---\n${YAML.stringify(data)}---\n\n${parts.body.trim()}\n`, 'utf8');
}

function parseFrontmatter(markdown: string): { data: Record<string, unknown>; body: string } | undefined {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(markdown);
  if (!match?.[1]) return undefined;
  try {
    const parsed = YAML.parse(match[1]);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    return {
      data: parsed as Record<string, unknown>,
      body: markdown.slice(match[0].length)
    };
  } catch {
    return undefined;
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
  }
  return asString(value) ? [value as string] : [];
}

function dedupeCaseInsensitive(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// 匹配用归一化：去除非字母数字字符并小写，与标题相似度计算共用。
function normalizeForMatch(title: string): string {
  return title.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

// 双字（bigram）Jaccard 相似度：与 discover-reference-aliases.ts 的 titleSimilarity 同源，
// 阈值更严（0.75），因为桩提升是删除操作，误匹配代价高。
function bigramSimilarity(left: string, right: string): number {
  const leftTokens = createBigrams(left);
  const rightTokens = createBigrams(right);
  if (leftTokens.size === 0 || rightTokens.size === 0) {
    return 0;
  }

  const intersection = Array.from(leftTokens).filter((token) => rightTokens.has(token)).length;
  const union = new Set([...leftTokens, ...rightTokens]).size;
  return intersection / union;
}

function createBigrams(text: string): Set<string> {
  const chars = Array.from(text);
  if (chars.length <= 2) {
    return new Set(chars);
  }

  return new Set(chars.slice(0, -1).map((char, index) => `${char}${chars[index + 1] ?? ''}`));
}
