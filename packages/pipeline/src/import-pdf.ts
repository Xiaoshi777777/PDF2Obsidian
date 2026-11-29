import { stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { AppConfig } from '@pdf2obsidian/core';
import { autoLinkMarkdown, createReferenceStubs, discoverReferenceAliases, exportNotes, exportObsidianDatabase, extractStructuredReferences, extractWikiLinksFromMarkdown, promoteReferenceStubs } from '@pdf2obsidian/core';
import { applyGraphColorGroups, ensureMocNotes, matchPaperMocs, parseGlossaryConcepts, toMocNoteName, upsertGlossaryNotes } from '@pdf2obsidian/core';
import { copyDirectory, copyFileTo, deleteDirectory, deleteFileIfExists, ensureDirectory, findPrimaryMarkdown, pathExists, readTextFile, runMineru, truncateFileName, writeJsonFile } from '@pdf2obsidian/core';
import { createFrontmatter, detectMarkdownLanguage, extractFirstHeading, extractTitleByLanguage, normalizeSuperscriptCitations, rewriteMarkdownAssetLinks, sha256File, toSlug, toTitleSlug } from '@pdf2obsidian/core';
import { findBilingualPdf } from '@pdf2obsidian/core';
import { createQualityReport } from '@pdf2obsidian/core';
import { applyPaperMetadataOverride, enrichPaperMetadata, extractPaperMetadata, formatChineseJournalIndexes } from '@pdf2obsidian/core';
import { generateReadingAssets, type ReadingAssetResult } from '@pdf2obsidian/core';

export interface ImportPdfInput {
  pdfPath: string;
  config: AppConfig;
  onStep?: ImportPipelineStepCallback | undefined;
  /** 已完成阶段集合，用于断点续跑时跳过已成功的阶段 */
  completedSteps?: Set<ImportPipelineStep> | undefined;
}

export type ImportPipelineStep = 'upload' | 'pair' | 'mineru' | 'normalize' | 'obsidian_export' | 'quality_check';
export type ImportPipelineStepStatus = 'running' | 'completed' | 'failed' | 'skipped';
export type ImportPipelineStepCallback = (event: {
  step: ImportPipelineStep;
  status: ImportPipelineStepStatus;
  message?: string | undefined;
}) => Promise<void> | void;

export const importPipelineSteps = [
  'upload',
  'pair',
  'mineru',
  'normalize',
  'obsidian_export',
  'quality_check'
] as const satisfies readonly ImportPipelineStep[];

export interface ImportPdfResult {
  sourceHash: string;
  slug: string;
  originalNotePath: string;
  indexNotePath: string;
  databaseNotePath?: string | undefined;
  referenceStubCount?: number | undefined;
  /** 桩提升：与本论文标题高度相似的参考文献桩被合并并删除的数量 */
  stubPromotedCount?: number | undefined;
  /** 配对并复制进论文目录的双语 PDF 文件名 */
  bilingualPdfName?: string | undefined;
  /** 上传的其实是双语 PDF，已与原文交换角色 */
  swapped?: boolean | undefined;
  glossaryConceptCount?: number | undefined;
  mocAssignments?: string[] | undefined;
  configSummary?: {
    mineruMode: string;
    mineruBackend: string;
    readingAssetsEnabled: boolean;
    pairingEnabled: boolean;
    glossaryEnabled: boolean;
    mocsEnabled: boolean;
  } | undefined;
}

export async function importPdf(input: ImportPdfInput): Promise<ImportPdfResult> {
  const resume = input.completedSteps ?? new Set<ImportPipelineStep>();

  // ── upload ────────────────────────────────────────────────────
  await notifyStep(input, 'upload', 'running');
  const sourceStats = await stat(input.pdfPath);
  if (!sourceStats.isFile()) {
    throw new Error(`PDF path is not a file: ${input.pdfPath}`);
  }
  await notifyStep(input, 'upload', 'completed');

  // ── pair ──────────────────────────────────────────────────────
  // 在 Zotero storage 中寻找与上传 PDF 对应的中英对照 PDF；
  // 用户误传双语 PDF 时交换角色，后续阶段统一使用 effectivePdfPath（原文）。
  await notifyStep(input, 'pair', 'running');
  const pairing = await findBilingualPdf({
    pdfPath: input.pdfPath,
    storageDir: input.config.zotero.storageDir,
    config: input.config.pairing
  });
  if (resume.has('pair')) {
    await notifyStep(input, 'pair', 'skipped', '断点续跑：已有配对结果');
  } else {
    await notifyStep(
      input,
      'pair',
      'completed',
      pairing.bilingualPdfPath
        ? `已找到双语 PDF：${basename(pairing.bilingualPdfPath)}${pairing.swapped ? '（已自动交换角色）' : ''}`
        : pairing.warnings[0]
    );
  }

  const effectivePdfPath = pairing.originalPdfPath;
  const bilingualPdfPath = pairing.bilingualPdfPath;

  // sourceHash 基于原文计算：上传原文或双语 PDF 得到相同的解析缓存，不重复消耗 MinerU 配额。
  const sourceHash = await sha256File(effectivePdfPath);

  const baseName = basename(effectivePdfPath, '.pdf');
  const sourceSlug = toSlug(baseName);
  const hashSlug = sourceHash.replace(/[^a-zA-Z0-9]+/g, '-');
  const runId = `${sourceSlug.slice(0, 15)}-${hashSlug.slice(0, 16)}`;
  const mineruOutputRoot = join(input.config.mineru.outputDir, runId);
  await ensureDirectory(mineruOutputRoot);

  // ── mineru ────────────────────────────────────────────────────
  // 同一 PDF（内容哈希相同）的解析产物按 runId 缓存，重复导入直接复用，避免消耗 API 配额。
  let cachedPrimaryMarkdown: string | undefined;
  try {
    cachedPrimaryMarkdown = await findPrimaryMarkdown(mineruOutputRoot, 'document');
  } catch {
    cachedPrimaryMarkdown = undefined;
  }

  if (resume.has('mineru') || cachedPrimaryMarkdown) {
    await notifyStep(input, 'mineru', 'skipped', cachedPrimaryMarkdown ? '复用已有解析产物' : '断点续跑：已有解析产物');
  } else {
    const safePdfPath = join(mineruOutputRoot, 'document.pdf');
    await copyFileTo(effectivePdfPath, safePdfPath);

    await notifyStep(input, 'mineru', 'running');
    try {
      await runMineru({
        pdfPath: safePdfPath,
        outputDir: mineruOutputRoot,
        command: input.config.mineru.command,
        mode: input.config.mineru.mode,
        backend: input.config.mineru.backend,
        method: input.config.mineru.method,
        apiUrl: input.config.mineru.apiUrl,
        apiTokenEnv: input.config.mineru.apiTokenEnv,
        modelVersion: input.config.mineru.modelVersion,
        modelSource: input.config.mineru.modelSource,
        formula: input.config.mineru.formula,
        table: input.config.mineru.table,
        imageAnalysis: input.config.mineru.imageAnalysis
      });
    } finally {
      await deleteFileIfExists(safePdfPath);
    }
    await notifyStep(input, 'mineru', 'completed');
  }

  // ── normalize ─────────────────────────────────────────────────
  // normalize 始终需要运行以定位产物路径（slug 依赖解析结果），但 resume 时可跳过文件复制。
  await notifyStep(input, 'normalize', 'running');
  const primaryMarkdownPath = cachedPrimaryMarkdown ?? await findPrimaryMarkdown(mineruOutputRoot, 'document');
  const originalMarkdown = await readTextFile(primaryMarkdownPath);
  // 语言检测用于标题按文章语言选择和索引页标注。
  const languageDetection = detectMarkdownLanguage(originalMarkdown);
  const originalTitle = extractTitleByLanguage(originalMarkdown, languageDetection.language)
    ?? extractFirstHeading(originalMarkdown) ?? baseName;
  // 论文目录直接以文章题目命名（清洗非法字符后），可读性优于 slug。
  const slug = toTitleSlug(originalTitle) || sourceSlug;

  const documentRoot = join(input.config.vault.path, input.config.vault.documentDir, slug);

  if (resume.has('normalize')) {
    await notifyStep(input, 'normalize', 'skipped', '断点续跑：已有规范化产物');
  } else {
    await deleteDirectory(documentRoot);
    const mineruDocumentRoot = dirname(primaryMarkdownPath);
    const mineruImagesRoot = join(mineruDocumentRoot, 'images');
    const documentImagesRoot = join(documentRoot, input.config.vault.imageDirName);
    await ensureDirectory(documentRoot);
    if (await pathExists(mineruImagesRoot)) {
      await copyDirectory(mineruImagesRoot, documentImagesRoot);
    }
    await notifyStep(input, 'normalize', 'completed');
  }

  // 导出前的准备工作（别名发现、元信息在线补全、AI 阅读材料生成）可能耗时数分钟，
  // 提前进入「写入笔记」运行态，让 Web 端在等待期间显示活动状态而不是停在「整理结构」。
  if (!resume.has('obsidian_export')) {
    await notifyStep(input, 'obsidian_export', 'running', '正在生成阅读材料…');
  }

  const linkedOriginalMarkdown = rewriteMarkdownAssetLinks({
    markdown: originalMarkdown,
    noteDirRelativeToVaultRoot: join(input.config.vault.documentDir, slug),
    noteFileName: `${slug}.original.md`,
    assetRootFromVault: join(input.config.vault.documentDir, slug, input.config.vault.imageDirName)
  });

  // 排除目标：不把本文自己的原文/索引笔记作为双链目标，避免自链。
  const excludeTargets = [
    join(input.config.vault.documentDir, slug, `${slug}.original`),
    join(input.config.vault.documentDir, slug, `${slug}.index`)
  ];

  // 术语概念笔记不参与引用别名发现（避免把 Glossary 词条误判为论文引用标题），
  // 但参与正文自动双链（术语实体化：概念词首次出现处链接到 Glossary 概念笔记）。
  const referenceAliasConfig = input.config.glossary.enabled
    ? {
      ...input.config.obsidian.autoLink,
      excludeDirs: [...input.config.obsidian.autoLink.excludeDirs, input.config.glossary.dirName]
    }
    : input.config.obsidian.autoLink;

  const referenceAliasDiscovery = await discoverReferenceAliases({
    markdown: linkedOriginalMarkdown,
    vaultPath: input.config.vault.path,
    config: referenceAliasConfig,
    excludeTargets
  });
  const autoLinked = await autoLinkMarkdown({
    markdown: linkedOriginalMarkdown,
    vaultPath: input.config.vault.path,
    config: input.config.obsidian.autoLink,
    excludeTargets
  });

  const detectedPaperMetadata = extractPaperMetadata({
    markdown: linkedOriginalMarkdown,
    title: originalTitle,
    slug,
    pdfPath: effectivePdfPath,
    config: input.config.metadata
  });
  const enriched = await enrichPaperMetadata({
    metadata: detectedPaperMetadata,
    config: input.config.metadata
  });
  const paperMetadata = applyPaperMetadataOverride({
    metadata: enriched.metadata,
    slug,
    pdfPath: effectivePdfPath,
    config: input.config.metadata
  });
  const createdAt = new Date().toISOString();
  const languageLabel = formatDetectedLanguage(languageDetection.language);
  // 精简中文 frontmatter：只保留标题、作者、年份、期刊、DOI、关键词、语言，其余工具元数据不写入。
  const paperFrontmatter = createConciseFrontmatter(paperMetadata);

  const originalNote = createFrontmatter({
    标题: originalTitle,
    ...paperFrontmatter,
    语言: languageLabel
    // 自动双链后的正文再统一引用上标（上标规范化会掩码 [[...]]，必须在双链之后执行）。
  }, normalizeSuperscriptCitations(autoLinked.markdown));

  const actualLinkedReferences = extractWikiLinksFromMarkdown({
    markdown: originalNote,
    excludeTargets
  });

  // 阅读材料直接基于原文生成中文摘要/术语表/问答；中英对照 PDF 承担对照阅读职责。
  const readingAssets = await generateReadingAssets({
    slug,
    title: originalTitle,
    originalMarkdown: linkedOriginalMarkdown,
    documentRoot,
    translationConfig: input.config.translation,
    config: input.config.readingAssets,
    sourceHash,
    createdAt
  });

  // 术语实体化：解析术语表的 [[概念名]] 链接，合并进 Vault 的 Glossary 概念笔记。
  let concepts: Awaited<ReturnType<typeof parseGlossaryConcepts>> = [];
  if (input.config.glossary.enabled) {
    const termsPath = join(documentRoot, input.config.readingAssets.termsFileName);
    const termsContent = await pathExists(termsPath) ? await readTextFile(termsPath) : '';
    concepts = parseGlossaryConcepts(termsContent);
  }

  // MOC 分配：论文关键词、研究领域与术语概念名匹配 MOC 关键词。
  const mocCorpus = [
    ...(paperMetadata.keywords ?? []),
    ...(paperMetadata.fieldsOfStudy ?? []),
    ...concepts.map((concept) => concept.conceptName),
    originalTitle
  ];
  const mocAssignments = matchPaperMocs(mocCorpus, input.config.mocs);

  const bilingualPdfName = bilingualPdfPath
    ? truncateFileName(`${baseName}-双语.pdf`, 66)
    : undefined;
  const sourcePdfName = truncateFileName(basename(effectivePdfPath), 70);

  const indexBody = [
    `# ${originalTitle}`,
    '',
    `- 原文：[[${slug}.original]]`,
    ...(bilingualPdfName ? [`- 双语对照：[${bilingualPdfName}](./${encodePdfLink(bilingualPdfName)})`] : []),
    `- 来源 PDF：[${sourcePdfName}](./${encodePdfLink(sourcePdfName)})`,
    `- 语言检测：${languageLabel}`,
    ...formatReadingAssetLinks(readingAssets),
    '',
    '## 元信息',
    '',
    ...formatMetadataList(paperMetadata),
    '',
    '## 自动关联',
    '',
    ...formatMocLinks(mocAssignments),
    ...formatAutoLinkedReferences(actualLinkedReferences, referenceAliasDiscovery.discoveredCount)
  ].join('\n');

  const paperTags = uniqueTags([...(paperMetadata.keywords ?? []), ...(paperMetadata.fieldsOfStudy ?? [])]);
  // 一句话概括：AI 生成的 gist 文本写入索引 frontmatter，供「全部文献 MOC」的 Dataview 表格集中展示。
  const paperGist = readingAssets.find((asset) => asset.kind === 'gist')?.gist;
  const indexNoteFrontmatter = {
    标题: originalTitle,
    ...paperFrontmatter,
    语言: languageLabel,
    类型: 'paper',
    ...(paperGist ? { 概括: paperGist } : {}),
    ...(paperTags.length > 0 ? { 标签: paperTags } : {}),
    ...(mocAssignments.length > 0 ? { MOC: mocAssignments.map((name) => `[[${toMocNoteName(name)}]]`) } : {})
  };
  const indexNote = createFrontmatter(indexNoteFrontmatter, indexBody);

  let exportedNotes: Awaited<ReturnType<typeof exportNotes>> | undefined;
  let referenceStubCount = 0;
  let stubPromotedCount = 0;
  let glossaryConceptCount: number | undefined;

  // ── obsidian_export ───────────────────────────────────────────
  // 「运行中」事件已在前置阶段提前发出（生成阅读材料耗时最长，需要尽早显示进度）。
  if (resume.has('obsidian_export')) {
    await notifyStep(input, 'obsidian_export', 'skipped', '断点续跑：已有导出产物');
  } else {
    exportedNotes = await exportNotes({
      config: input.config,
      slug,
      pdfPath: effectivePdfPath,
      bilingualPdfPath,
      bilingualPdfName,
      originalNote,
      translatedNote: undefined,
      indexNote,
      documentRoot
    });

    // 桩提升：若参考文献目录中存在与本论文标题高度相似的桩（此前作为引用双链的临时落点），
    // 把桩的别名与「被引用」反链并入本论文索引笔记并删除桩，避免同一文献在图中出现两个节点。
    // 失败只告警不阻断：桩提升不是导入的必要环节。
    try {
      const stubPromotion = await promoteReferenceStubs({
        vaultPath: input.config.vault.path,
        documentDir: input.config.vault.documentDir,
        referencesDirName: input.config.references.dirName,
        paperTitle: originalTitle,
        paperYear: paperMetadata.year,
        paperIndexPath: join(documentRoot, `${slug}.index.md`)
      });
      stubPromotedCount = stubPromotion.promotedCount;
      if (stubPromotedCount > 0) {
        await notifyStep(input, 'obsidian_export', 'running',
          `桩提升：合并 ${stubPromotedCount} 个参考文献桩`);
      }
    } catch (error) {
      console.warn(`桩提升失败（不影响导入）：${error instanceof Error ? error.message : String(error)}`);
    }

    // 术语概念笔记：多篇论文提到同一概念时自动聚合（图谱以概念为枢纽）。
    if (input.config.glossary.enabled && concepts.length > 0) {
      const glossaryResult = await upsertGlossaryNotes({
        concepts,
        vaultPath: input.config.vault.path,
        glossaryDir: input.config.glossary.dirName,
        paperSlug: slug,
        paperTitle: originalTitle
      });
      glossaryConceptCount = concepts.length;
      if (glossaryResult.created > 0 || glossaryResult.merged > 0) {
        await notifyStep(input, 'obsidian_export', 'running',
          `概念笔记：新建 ${glossaryResult.created}，合并 ${glossaryResult.merged}`);
      }
    }

    // MOC 知识地图与图谱配色：幂等生成，不覆盖用户已有内容。
    await ensureMocNotes({
      vaultPath: input.config.vault.path,
      documentDir: input.config.vault.documentDir,
      config: input.config.mocs
    });
    await applyGraphColorGroups({
      vaultPath: input.config.vault.path,
      config: input.config.graphColors
    });

    // 结构化参考文献：提取并创建桩笔记（写入 references.dirName 子目录，避免散落在论文根目录）。
    const structuredRefs = extractStructuredReferences(linkedOriginalMarkdown);
    const stubResult = await createReferenceStubs({
      references: structuredRefs,
      citingPaperSlug: slug,
      citingPaperTitle: originalTitle,
      vaultPath: input.config.vault.path,
      documentDir: join(input.config.vault.documentDir, input.config.references.dirName),
      excludeTargets
    });
    referenceStubCount = stubResult.createdCount;

    await notifyStep(input, 'obsidian_export', 'completed',
      stubResult.createdCount > 0
        ? `已创建 ${stubResult.createdCount} 个参考文献桩笔记`
        : undefined
    );
  }

  // ── quality_check ─────────────────────────────────────────────
  if (resume.has('quality_check')) {
    await notifyStep(input, 'quality_check', 'skipped', '断点续跑：已有质检报告');
  } else {
    await notifyStep(input, 'quality_check', 'running');
    await createQualityReport({
      originalNotePath: join(documentRoot, `${slug}.original.md`),
      originalNote,
      detectedSourceLanguage: languageDetection.language,
      autoLinkedReferenceCount: actualLinkedReferences.length,
      discoveredReferenceAliasCount: referenceAliasDiscovery.discoveredCount,
      metadataFieldCount: Object.keys(indexNoteFrontmatter).length,
      metadataSources: enriched.sources,
      metadataWarnings: enriched.warnings,
      metadataCacheHits: enriched.cacheHits,
      readingAssets,
      bilingualPdfName: exportedNotes?.bilingualPdfName ?? bilingualPdfName,
      glossaryConceptCount,
      mocAssignments,
      reportPath: join(documentRoot, input.config.quality.reportFileName)
    });
    await notifyStep(input, 'quality_check', 'completed');
  }

  const databaseNotePath = await exportObsidianDatabase(input.config);

  await writeJsonFile(join(mineruOutputRoot, 'import-result.json'), {
    sourceHash,
    slug,
    databaseNotePath,
    bilingualPdfName,
    mocAssignments
  });

  return {
    sourceHash,
    slug,
    originalNotePath: exportedNotes?.originalNotePath ?? join(documentRoot, `${slug}.original.md`),
    indexNotePath: join(documentRoot, `${slug}.index.md`),
    databaseNotePath,
    referenceStubCount,
    stubPromotedCount,
    bilingualPdfName: exportedNotes?.bilingualPdfName ?? bilingualPdfName,
    swapped: pairing.swapped,
    glossaryConceptCount,
    mocAssignments,
    configSummary: {
      mineruMode: input.config.mineru.mode,
      mineruBackend: input.config.mineru.backend,
      readingAssetsEnabled: input.config.readingAssets.enabled,
      pairingEnabled: input.config.pairing.enabled,
      glossaryEnabled: input.config.glossary.enabled,
      mocsEnabled: input.config.mocs.enabled
    }
  };
}

async function notifyStep(
  input: ImportPdfInput,
  step: ImportPipelineStep,
  status: ImportPipelineStepStatus,
  message?: string
): Promise<void> {
  await input.onStep?.({ step, status, message });
}

/**
 * 精简中文 frontmatter：只保留对阅读和检索有用的论文字段，剔除工具内部元数据。
 */
function createConciseFrontmatter(metadata: {
  title?: string | undefined;
  authors?: string[] | undefined;
  year?: number | undefined;
  journal?: string | undefined;
  venue?: string | undefined;
  doi?: string | undefined;
  keywords?: string[] | undefined;
}): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (metadata.authors?.length) result['作者'] = metadata.authors;
  if (metadata.year) result['年份'] = metadata.year;
  const journal = metadata.journal ?? metadata.venue;
  if (journal) result['期刊'] = journal;
  if (metadata.doi) result['DOI'] = metadata.doi;
  if (metadata.keywords?.length) result['关键词'] = metadata.keywords;
  return result;
}

function formatMetadataList(metadata: ReturnType<typeof extractPaperMetadata>): string[] {
  const rows = [
    ['标题', metadata.title],
    ['元信息来源', metadata.metadataSources?.join(', ')],
    ['作者', metadata.authors.join(', ')],
    ['年份', metadata.year?.toString()],
    ['期刊/会议', metadata.journal ?? metadata.venue],
    ['出版社', metadata.publisher],
    ['卷', metadata.volume],
    ['期', metadata.issue],
    ['页码', metadata.pages],
    ['DOI', metadata.doi],
    ['arXiv', metadata.arxivId],
    ['URL', metadata.url],
    ['开放访问', metadata.openAccessUrl],
    ['引用数', metadata.citationCount?.toString()],
    ['OpenAlex', metadata.openAlexId],
    ['Semantic Scholar', metadata.semanticScholarId],
    ['研究领域', metadata.fieldsOfStudy?.join(', ')],
    ['关键词', metadata.keywords.join(', ')],
    ['影响因子', formatNullableMetadataValue(metadata.impactFactor)],
    ['五年影响因子', formatNullableMetadataValue(metadata.fiveYearImpactFactor)],
    ['JCI', formatNullableMetadataValue(metadata.jci)],
    ['JCR 分区', formatNullableMetadataValue(metadata.jcrQuartile)],
    ['中科院分区', formatNullableMetadataValue(metadata.casQuartile)],
    // 中文期刊没有上面五行所需的数据，等级由这一行体现；不在任何中文目录时整行省略。
    ['中文收录', formatChineseJournalIndexes(metadata.easyScholarRanks)],
    ['EasyScholar 查询', metadata.easyScholarQueryTried?.join(', ')],
    ['EasyScholar 命中', metadata.easyScholarQueryMatched]
  ];

  const lines = rows
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([label, value]) => `- ${label}：${value}`);

  return lines.length > 0 ? lines : ['- 暂未抽取到可用元信息'];
}

function formatNullableMetadataValue(value: number | string | undefined): string {
  return value === undefined || value === '' ? '未获取' : value.toString();
}

function formatDetectedLanguage(language: string): string {
  const labels: Record<string, string> = {
    'zh-CN': '中文',
    en: '英文',
    unknown: '未知'
  };

  return labels[language] ?? language;
}

function formatAutoLinkedReferences(links: Array<{ text: string; target: string }>, discoveredReferenceAliasCount: number): string[] {
  if (links.length === 0) {
    return discoveredReferenceAliasCount > 0
      ? [`- 发现引用别名：${discoveredReferenceAliasCount} 条`, '- 暂无正文链接']
      : ['- 暂无'];
  }

  return [
    ...(discoveredReferenceAliasCount > 0 ? [`- 发现引用别名：${discoveredReferenceAliasCount} 条`] : []),
    ...links.map((link) => `- [[${link.target}|${link.text}]]`)
  ];
}

function formatMocLinks(mocAssignments: string[]): string[] {
  return mocAssignments.map((name) => `- 主题地图：[[${toMocNoteName(name)}]]`);
}

function formatReadingAssetLinks(assets: ReadingAssetResult[]): string[] {
  if (assets.length === 0) {
    return [];
  }

  const labels: Record<Exclude<ReadingAssetResult['kind'], 'gist'>, string> = {
    summary: '摘要',
    terms: '术语表',
    qa: '问答'
  };

  // gist 不落盘为笔记，不生成链接条目（文本已写入索引的「概括」字段）。
  return assets
    .filter((asset) => asset.kind !== 'gist')
    .map((asset) => {
      const kind = asset.kind as Exclude<ReadingAssetResult['kind'], 'gist'>;
      const noteName = basename(asset.path, '.md');
      return `- ${labels[kind]}：[[${noteName}|${labels[kind]}]]`;
    });
}

// Obsidian 的 Markdown 链接目标不能含未转义空格/括号/#/?（阅读模式按 CommonMark 解析会在空格处截断），
// 用百分号编码包裹 PDF 文件名：encodeURI 处理空格与中文，再补上它不转义的 ()#?。
function encodePdfLink(fileName: string): string {
  return encodeURI(fileName).replace(/[()#?]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function uniqueTags(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
}
