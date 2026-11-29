import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { ReadingAssetsConfig, TranslationConfig } from '../config/types.js';
import { ensureDirectory, pathExists, readTextFile, writeTextFile } from '../storage/file-system.js';
import { createFrontmatter } from '../utils/frontmatter.js';
import { createTextGenerationClientWithFallback, type TextGenerationClient } from '@pdf2obsidian/providers';

// 生成阅读材料的输入
export interface GenerateReadingAssetsInput {
  slug: string;
  title: string;
  originalMarkdown: string;
  documentRoot: string;
  translationConfig: TranslationConfig;
  config: ReadingAssetsConfig;
  sourceHash: string;
  createdAt: string;
}

// 生成阅读材料的结果
export interface ReadingAssetResult {
  kind: ReadingAssetKind;
  path: string;
  cacheHit: boolean;
  warnings: string[];
  /** 一句话概括（仅 kind === 'gist'）：gist 不落盘为笔记，文本直接写入论文索引的「概括」字段。 */
  gist?: string;
}

// 阅读材料类型：gist 是一句话概括，只返回文本不生成笔记文件。
export type ReadingAssetKind = 'summary' | 'terms' | 'qa' | 'gist';

// 阅读材料规范
interface ReadingAssetSpec {
  kind: ReadingAssetKind;
  fileName: string;
  title: string;
  prompt: string;
  minimumItemCount: number;
  /** 是否写为 Obsidian 笔记文件；gist 为 false（只把文本放进结果）。 */
  writeNoteFile?: boolean;
}

/** 缓存键与 sourceContext 共同依赖的最小输入集（generatePaperGist 复用）。 */
interface ReadingSourceInput {
  title: string;
  originalMarkdown: string;
  translationConfig: TranslationConfig;
  config: ReadingAssetsConfig;
  sourceHash: string;
}

/**
 * 生成阅读材料
 * @param input 生成阅读材料的输入
 * @returns 生成阅读材料的结果
 */
export async function generateReadingAssets(input: GenerateReadingAssetsInput): Promise<ReadingAssetResult[]> {
  if (!input.config.enabled) {
    return [];
  }

  await ensureDirectory(input.config.cacheDir);
  await ensureDirectory(input.documentRoot);

  // 阅读材料复用翻译模型，但使用独立 systemPrompt 和 cacheDir，避免和正文翻译缓存相互污染。
  const sourceContext = createSourceContext(input);
  // 主服务失败时自动切换到备用服务（translation.fallback）。
  const fallbackConfig = buildFallbackConfig(input.translationConfig);
  const client = createTextGenerationClientWithFallback(input.translationConfig, fallbackConfig);

  const specs = createReadingAssetSpecs(input, sourceContext);
  const results: ReadingAssetResult[] = [];

  for (const spec of specs) {
    // 缓存维度包含源文档 hash 和具体 prompt，论文不变但产物模板调整时会自动重新生成。
    const cachePath = join(input.config.cacheDir, `${createCacheKey(input, spec)}.md`);
    const cacheHit = await pathExists(cachePath);
    const content = cacheHit
      ? await readTextFile(cachePath)
      : await generateWithRetry({
        client,
        systemPrompt: input.config.systemPrompt,
        prompt: spec.prompt,
        maxRetries: input.config.maxRetries
      });

    if (!cacheHit) {
      await writeTextFile(cachePath, content);
    }

    const warnings = validateReadingAsset(spec, content);
    if (spec.writeNoteFile === false) {
      results.push({
        kind: spec.kind,
        path: '',
        cacheHit,
        warnings,
        gist: content.replace(/\s+/g, ' ').trim()
      });
      continue;
    }

    // 这里统一补 Obsidian frontmatter 和返回索引，保证 AI 偶发漏写占位符时仍可导航。
    const note = createFrontmatter({
      标题: spec.title,
      上级: `[[${input.slug}.index]]`
    }, ensureBacklink(content, input.slug));
    const outputPath = join(input.documentRoot, spec.fileName);
    await writeTextFile(outputPath, note);
    results.push({
      kind: spec.kind,
      path: outputPath,
      cacheHit,
      warnings
    });
  }

  return results;
}

/**
 * 只为单篇论文生成一句话概括（供回填脚本复用）。
 * 与流水线中的 gist 规格共用同一 prompt 与缓存键，避免两处逻辑漂移。
 */
export async function generatePaperGist(input: ReadingSourceInput): Promise<string | undefined> {
  if (!input.config.enabled) {
    return undefined;
  }

  await ensureDirectory(input.config.cacheDir);
  const sourceContext = createSourceContext(input);
  const spec = createGistSpec(sourceContext);
  const fallbackConfig = buildFallbackConfig(input.translationConfig);
  const client = createTextGenerationClientWithFallback(input.translationConfig, fallbackConfig);

  const cachePath = join(input.config.cacheDir, `${createCacheKey(input, spec)}.md`);
  const cacheHit = await pathExists(cachePath);
  const content = cacheHit
    ? await readTextFile(cachePath)
    : await generateWithRetry({
      client,
      systemPrompt: input.config.systemPrompt,
      prompt: spec.prompt,
      maxRetries: input.config.maxRetries
    });

  if (!cacheHit) {
    await writeTextFile(cachePath, content);
  }

  return content.replace(/\s+/g, ' ').trim();
}

function buildFallbackConfig(translationConfig: TranslationConfig) {
  return translationConfig.fallback
    ? { ...translationConfig.fallback, provider: translationConfig.fallback.provider ?? 'openai-compatible' }
    : undefined;
}

function createReadingAssetSpecs(input: GenerateReadingAssetsInput, sourceContext: string): ReadingAssetSpec[] {
  // prompt 使用硬性格式约束，后续 UI/质量报告可以依赖标题、返回链接和最小条目数做轻量校验。
  return [
    {
      kind: 'summary',
      fileName: input.config.summaryFileName,
      title: `${input.title} - 摘要`,
      minimumItemCount: 5,
      prompt: [
        '请为下面论文生成 summary.md。',
        '',
        '硬性要求：',
        '- 第一行标题必须是 `# 摘要`。',
        '- 文件末尾必须是 `返回索引：[[INDEX_LINK]]`，INDEX_LINK 保持原样。',
        '- 包含 5 到 10 条核心观点，使用有序列表。',
        '- 每条观点都必须能从文档中找到依据。',
        '- 不要生成文档中没有依据的结论。',
        '',
        sourceContext
      ].join('\n')
    },
    {
      kind: 'terms',
      fileName: input.config.termsFileName,
      title: `${input.title} - 术语表`,
      minimumItemCount: 8,
      prompt: [
        '请为下面论文生成 terms.md。',
        '',
        '硬性要求：',
        '- 第一行标题必须是 `# 术语表`。',
        '- 文件末尾必须是 `返回索引：[[INDEX_LINK]]`，INDEX_LINK 保持原样。',
        '- 使用 Markdown 表格，列依次为：术语、中文译名、上下文解释、概念名。',
        '- 术语列必须保留论文中的英文原文术语；中文译名和上下文解释用简体中文。',
        '- 概念名列必须是 `[[英文规范概念名]]` 形式的双链（如 [[InVEST Model]]、[[Water Yield]]），无独立概念时用术语本身。',
        '- 至少包含 8 个文档中的关键术语。',
        '- 上下文解释要说明该术语在本文中的含义，不要写泛泛定义。',
        '',
        sourceContext
      ].join('\n')
    },
    {
      kind: 'qa',
      fileName: input.config.qaFileName,
      title: `${input.title} - 问答`,
      minimumItemCount: 15,
      // 问答按「第一性原理」五维拆解（Task/Challenge/Insight & Novelty/Flaw/Motivation）组织，
      // 另附 3 条基于原文具体内容的记忆问答，兼顾深度理解与快速复习。
      prompt: [
        '请为下面论文生成 qa.md。',
        '',
        '你是一名【农业水土工程与物理/生态水文领域的“第一性原理”思考者】，请从物理机理、数据驱动与时空尺度的基本原理出发，把论文拆解成问答。',
        '',
        '硬性要求：',
        '- 第一行标题必须是 `# 问答`。',
        '- 文件末尾必须是 `返回索引：[[INDEX_LINK]]`，INDEX_LINK 保持原样。',
        '- 不要用 ``` 代码块包裹正文，内容直接以普通 Markdown 输出。',
        '- 严禁使用任何 LaTeX 语法，数学表达式与变量直接用纯文本描述（如写“二氧化碳 CO2”，不要写 $CO_2$）。',
        '- 每题格式：`**N. 问：问题**` 换行后接 `**答：** 答案`，N 从 1 开始全文连续编号。',
        '- 答案必须简洁，所有信息都要能从文档中找到依据，不要编造。',
        '- 省略所有客套话与前言，直接输出问答。',
        '',
        '问题按以下 6 组组织（用 `###` 小标题分组，前 5 组每组至少 2 问）：',
        '1. `### Task（问题定义与机理目标）`：本文核心解决什么科学问题或工程痛点？用“输入数据/变量 → 核心机理/映射过程 → 目标产出/评估指标”的结构形式化定义该问题（如：如何从遥感表面温度与气象数据，准确推算斑块尺度的实际蒸散发）。',
        '2. `### Challenge（现有方法的瓶颈）`：传统/既有方法遇到了什么根本性挑战？分别从物理机理层面（假设过于简化、参数物理意义不明确或难以获取等）与时空尺度和数据层面（高空间分辨率与高时间重访率不可兼得、地面观测与遥感像元尺度不匹配、高维多源数据噪声大等）提问。',
        '3. `### Insight & Novelty（洞察与创新）`：作者的灵感来源是什么（现象、物理定律、交叉学科方法或前人异常发现）？核心洞察揭示了什么本质规律？归纳创新点，并逐条按【创新点解决的问题】→【受哪个 Insight 启发】→【具体设计/构建了什么方案】陈述。',
        '4. `### Potential Flaw & Opportunities（局限与潜在发文点）`：当前方法的情境与假设局限（特定作物、下垫面、气候区、水肥条件等），推广到更复杂情境是否会失效；输入数据劣质（云污染、热红外噪声、站点代表性差、土壤水观测稀疏）时的敏感性；哪个局限最值得深挖成高水平论文切入点。',
        '5. `### Motivation & First-Principles（思路追溯）`：用连续推理问句呈现作者“发现痛点 → 回归物理/逻辑本质 → 提出最自然解决路径”的思考过程。示例：传统 ET 估算需要复杂的抗性参数 → 但抗性参数很难从遥感直接观测 → 那么抗性本质上受什么控制？受叶面积和水分胁迫控制 → 碳吸收（GPP）和蒸腾（Tr）共享气孔通道 → 那我们能不能利用遥感光合作用指标来反推气孔抗性，从而绕过传统的经验参数？',
        '6. `### 记忆问答`：补充 3 个基于文档具体内容的随机问题（可覆盖动机、方法细节、实验设置、具体数据或结论），帮助快速回忆。',
        '',
        sourceContext
      ].join('\n')
    },
    createGistSpec(sourceContext)
  ];
}

// 一句话概括：不生成笔记文件，文本写进论文索引的「概括」字段，供 MOC 的 Dataview 表格集中展示。
function createGistSpec(sourceContext: string): ReadingAssetSpec {
  return {
    kind: 'gist',
    fileName: '',
    title: '',
    minimumItemCount: 0,
    writeNoteFile: false,
    prompt: [
      '请用一句话（不超过 50 个字）概括下面论文的核心贡献。',
      '',
      '硬性要求：',
      '- 直接输出这句话本身，不要任何前缀、说明、标题、引号或 Markdown 格式。',
      '- 聚焦这篇论文做了什么、得到了什么主要结果或结论（方法+核心发现）。',
      '- 不要写研究背景、意义或客套话。',
      '- 用简体中文。',
      '',
      sourceContext
    ].join('\n')
  };
}

function createSourceContext(input: ReadingSourceInput): string {
  // 阅读材料直接基于 MinerU 提取的原文生成；中英对照 PDF 承担对照阅读职责。
  const original = trimMarkdownForReading(input.originalMarkdown, input.config.maxSourceChars);

  return [
    `论文标题：${input.title}`,
    '',
    '## 原文摘录',
    original
  ].join('\n');
}

function trimMarkdownForReading(markdown: string, maxChars: number): string {
  const withoutFrontmatter = markdown.replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
  if (withoutFrontmatter.length <= maxChars) {
    return withoutFrontmatter;
  }

  // 长论文只取头部和尾部，保留摘要/引言与结论区域，成本比全文送入模型更可控。
  const headLength = Math.floor(maxChars * 0.72);
  const tailLength = maxChars - headLength;
  return [
    withoutFrontmatter.slice(0, headLength).trim(),
    '',
    '[中间内容因长度限制省略]',
    '',
    withoutFrontmatter.slice(-tailLength).trim()
  ].join('\n');
}

function createCacheKey(input: ReadingSourceInput, spec: ReadingAssetSpec): string {
  return createHash('sha256')
    .update(input.translationConfig.provider)
    .update('\n')
    .update(input.translationConfig.preset ?? '')
    .update('\n')
    .update(input.translationConfig.baseUrl)
    .update('\n')
    .update(input.translationConfig.model)
    .update('\n')
    .update(input.config.systemPrompt)
    .update('\n')
    .update(input.sourceHash)
    .update('\n')
    .update(spec.kind)
    .update('\n')
    .update(spec.prompt)
    .digest('hex');
}

async function generateWithRetry(input: {
  client: TextGenerationClient;
  systemPrompt: string;
  prompt: string;
  maxRetries: number;
}): Promise<string> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= input.maxRetries; attempt += 1) {
    try {
      return await input.client.generateText({
        systemPrompt: input.systemPrompt,
        userPrompt: input.prompt
      });
    } catch (error) {
      lastError = error;
      if (attempt === input.maxRetries) {
        break;
      }
      await wait(1000 * attempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function validateReadingAsset(spec: ReadingAssetSpec, content: string): string[] {
  const warnings: string[] = [];
  // 质量问题只记 warning，不阻断主流水线；阅读材料失败不应该让正文导出失败。
  // gist 不落盘为笔记，不需要返回索引占位符。
  if (spec.writeNoteFile !== false && !content.includes('[[INDEX_LINK]]')) {
    warnings.push(`${spec.kind}: missing index backlink placeholder`);
  }

  if (countMeaningfulItems(content) < spec.minimumItemCount) {
    warnings.push(`${spec.kind}: fewer than ${spec.minimumItemCount} items`);
  }

  // 术语表要求概念名列为 [[概念]] 双链，缺失时 Glossary 概念笔记无法建立。
  if (spec.kind === 'terms') {
    const conceptLinks = content.match(/\[\[[^\]]+\]\]/g)?.filter((link) => !link.includes('INDEX_LINK')) ?? [];
    if (conceptLinks.length < spec.minimumItemCount) {
      warnings.push('terms: concept links fewer than expected');
    }
  }

  return warnings;
}

// 粗略统计结构化条目数：列表项、有序列表、问答行（**N. 问…**）、表格行、小标题。
// 只用于质量告警，不阻断流水线。
function countMeaningfulItems(content: string): number {
  return content
    .split(/\r?\n/)
    .filter((line) => /^(\s*[-*]\s+|\s*\d+[.)]\s+|\s*\*\*\d+[.、)）]\s*问|\|[^|]+.*\|$|#{2,6}\s+)/.test(line.trim()))
    .length;
}

function ensureBacklink(content: string, slug: string): string {
  const backlink = `[[${slug}.index]]`;
  const replaced = content.replaceAll('[[INDEX_LINK]]', backlink);
  // 返回索引统一放到文件末尾：AI 可能把它写在标题之后，先移除任意位置的返回索引行，再在末尾补上。
  const withoutBacklink = replaced
    .split(/\r?\n/)
    .filter((line) => !/^返回索引：\[\[[^\]]+\]\]$/.test(line.trim()))
    .join('\n')
    .trim();
  return withoutBacklink.length > 0
    ? `${withoutBacklink}\n\n返回索引：${backlink}`
    : `返回索引：${backlink}`;
}

async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
