import { dirname, join } from 'node:path';
import YAML from 'yaml';
import { pathExists, writeJsonFile } from '../storage/file-system.js';

export interface QualityReport {
  status: 'completed' | 'needs_review';
  warnings: string[];
  metrics: {
    originalHeadingCount: number;
    originalImageCount: number;
    missingImages: string[];
    detectedSourceLanguage: string;
    autoLinkedReferenceCount: number;
    discoveredReferenceAliasCount: number;
    metadataFieldCount: number;
    metadataSources: string[];
    metadataCacheHits: string[];
    readingAssetCount: number;
    readingAssetCacheHitCount: number;
    bilingualPdfName?: string | undefined;
    glossaryConceptCount?: number | undefined;
    mocAssignments: string[];
  };
}

export async function createQualityReport(input: {
  originalNotePath: string;
  originalNote: string;
  detectedSourceLanguage: string;
  autoLinkedReferenceCount: number;
  discoveredReferenceAliasCount: number;
  metadataFieldCount: number;
  metadataSources: string[];
  metadataWarnings: string[];
  metadataCacheHits: string[];
  readingAssets: Array<{
    cacheHit: boolean;
    warnings: string[];
  }>;
  bilingualPdfName?: string | undefined;
  glossaryConceptCount?: number | undefined;
  mocAssignments?: string[] | undefined;
  reportPath: string;
}): Promise<QualityReport> {
  const warnings: string[] = [];
  // 质量报告不改变用户产物，只把结构差异和外部服务告警沉淀成机器可读 JSON。
  const originalHeadingCount = countHeadings(input.originalNote);
  const originalImageRefs = extractImageRefs(input.originalNote);
  const missingImages = await findMissingImages(input.originalNotePath, originalImageRefs);

  validateFrontmatter(input.originalNote, 'original', warnings);
  // metadata/reading 的 warning 统一汇入报告，UI 可以直接显示“需要检查”的原因。
  warnings.push(...input.metadataWarnings.map((warning) => `Metadata warning: ${warning}`));
  warnings.push(...input.readingAssets.flatMap((asset) => asset.warnings.map((warning) => `Reading asset warning: ${warning}`)));

  if (missingImages.length > 0) {
    warnings.push(`Missing image files: ${missingImages.length}`);
  }

  const report: QualityReport = {
    status: warnings.length > 0 ? 'needs_review' : 'completed',
    warnings,
    metrics: {
      originalHeadingCount,
      originalImageCount: originalImageRefs.length,
      missingImages,
      detectedSourceLanguage: input.detectedSourceLanguage,
      autoLinkedReferenceCount: input.autoLinkedReferenceCount,
      discoveredReferenceAliasCount: input.discoveredReferenceAliasCount,
      metadataFieldCount: input.metadataFieldCount,
      metadataSources: input.metadataSources,
      metadataCacheHits: input.metadataCacheHits,
      readingAssetCount: input.readingAssets.length,
      readingAssetCacheHitCount: input.readingAssets.filter((asset) => asset.cacheHit).length,
      bilingualPdfName: input.bilingualPdfName,
      glossaryConceptCount: input.glossaryConceptCount,
      mocAssignments: input.mocAssignments ?? []
    }
  };

  await writeJsonFile(input.reportPath, report);
  return report;
}

function countHeadings(markdown: string): number {
  return markdown.split(/\r?\n/).filter((line) => /^#{1,6}\s+/.test(line.trim())).length;
}

function extractImageRefs(markdown: string): string[] {
  // 只检查本地图片，远程图片和 data URI 不属于当前导出目录的完整性范围。
  return Array.from(markdown.matchAll(/!\[[^\]]*]\(([^)]+)\)/g))
    .map((match) => match[1])
    .filter((path): path is string => Boolean(path))
    .filter((path) => !path.startsWith('http://') && !path.startsWith('https://') && !path.startsWith('data:'));
}

async function findMissingImages(notePath: string, refs: string[]): Promise<string[]> {
  const noteDir = dirname(notePath);
  const missing: string[] = [];

  for (const ref of refs) {
    const imagePath = join(noteDir, ref);
    if (!(await pathExists(imagePath))) {
      missing.push(imagePath);
    }
  }

  return missing;
}

function validateFrontmatter(markdown: string, label: string, warnings: string[]): void {
  const match = /^---\n([\s\S]*?)\n---/.exec(markdown);
  if (!match?.[1]) {
    warnings.push(`Missing ${label} frontmatter`);
    return;
  }

  try {
    YAML.parse(match[1]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`Invalid ${label} frontmatter: ${message}`);
  }
}
