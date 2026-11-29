import { readdir, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { PairingConfig } from '../config/types.js';
import { sha256File } from '../utils/hash.js';

export interface FindBilingualPdfResult {
  /** MinerU 实际输入：用户上传的是双语 PDF 时为交换后的原文路径 */
  originalPdfPath: string;
  /** 配对到的双语 PDF；未找到时为 undefined */
  bilingualPdfPath?: string | undefined;
  /** 上传的其实是双语 PDF，角色已交换 */
  swapped: boolean;
  warnings: string[];
}

interface PdfEntry {
  path: string;
  name: string;
  /** 去掉标记与分隔符后的规范化名（小写，仅保留字母数字与中文） */
  normalized: string;
  marked: boolean;
}

const PDF_EXT = '.pdf';

/**
 * 在 Zotero storage 中为上传的 PDF 寻找对应的中英对照 PDF。
 * PDF2ZH 的双语附件通常与原文件同名加标记（如 `-side_by_side`），
 * 且作为新附件存放在独立的 storage 子目录，因此按全库文件名相似度扫描。
 * 只做目录列表与最终胜出候选的单文件哈希，不全库读文件。
 */
export async function findBilingualPdf(input: {
  pdfPath: string;
  storageDir: string;
  config: PairingConfig;
}): Promise<FindBilingualPdfResult> {
  if (!input.config.enabled) {
    return {
      originalPdfPath: input.pdfPath,
      swapped: false,
      warnings: ['双语 PDF 配对已关闭']
    };
  }

  const uploadedName = basename(input.pdfPath);
  const uploadNormalized = normalizeName(uploadedName, input.config.markers);
  if (!uploadNormalized) {
    return { originalPdfPath: input.pdfPath, swapped: false, warnings: [] };
  }
  const uploadedMarked = hasMarker(uploadedName, input.config.markers);

  if (!input.storageDir || !(await isDirectory(input.storageDir))) {
    return {
      originalPdfPath: input.pdfPath,
      swapped: false,
      warnings: ['未配置有效的 Zotero storage 目录，跳过双语 PDF 配对']
    };
  }

  const entries = await collectPdfEntries(input.storageDir, input.config.markers);
  const candidates = entries.filter((entry) => entry.marked !== uploadedMarked);

  let best: PdfEntry | undefined;
  let bestSimilarity = -1;
  for (const candidate of candidates) {
    const similarity = candidate.normalized === uploadNormalized
      ? 1
      : diceSimilarity(candidate.normalized, uploadNormalized);
    if (similarity < input.config.minScore) continue;
    if (similarity > bestSimilarity) {
      best = candidate;
      bestSimilarity = similarity;
    }
    if (similarity === 1) break;
  }

  if (!best) {
    return {
      originalPdfPath: input.pdfPath,
      swapped: false,
      warnings: [uploadedMarked ? '检测到双语 PDF，但未在 Zotero storage 中找到对应原文' : '未在 Zotero storage 中找到对应的双语 PDF']
    };
  }

  // 最终校验候选不是同一个文件（内容哈希相同则放弃配对）
  const uploadedHash = await sha256File(input.pdfPath);
  if (await sha256File(best.path) === uploadedHash) {
    return { originalPdfPath: input.pdfPath, swapped: false, warnings: ['候选双语 PDF 与上传文件内容相同，已跳过'] };
  }

  if (uploadedMarked) {
    return {
      originalPdfPath: best.path,
      bilingualPdfPath: input.pdfPath,
      swapped: true,
      warnings: []
    };
  }

  return {
    originalPdfPath: input.pdfPath,
    bilingualPdfPath: best.path,
    swapped: false,
    warnings: []
  };
}

async function collectPdfEntries(storageDir: string, markers: string[]): Promise<PdfEntry[]> {
  const entries: PdfEntry[] = [];
  // storage 一级子目录（Zotero 每条文献一个目录）；同时兼容直接指向装 PDF 的目录
  const itemNames = await readdir(storageDir);
  const itemDirs = itemNames.map((name) => join(storageDir, name));
  for (const itemDir of itemDirs) {
    if (!(await isDirectory(itemDir))) continue;
    let files: string[];
    try {
      files = await readdir(itemDir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (extname(file).toLowerCase() !== PDF_EXT) continue;
      entries.push({
        path: join(itemDir, file),
        name: file,
        normalized: normalizeName(file, markers),
        marked: hasMarker(file, markers)
      });
    }
  }
  return entries;
}

function hasMarker(name: string, markers: string[]): boolean {
  const withoutExt = name.slice(0, -PDF_EXT.length);
  return buildMarkerRegex(markers).test(withoutExt);
}

function buildMarkerRegex(markers: string[]): RegExp {
  const escaped = markers
    .map((marker) => marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .filter(Boolean);
  if (escaped.length === 0) {
    return /(?!)/;
  }
  // 用字母数字边界包裹，避免 dual 命中 individual、zh 命中 Zhang
  return new RegExp(`(?<![a-zA-Z0-9])(?:${escaped.join('|')})(?![a-zA-Z0-9])`, 'i');
}

function normalizeName(name: string, markers: string[]): string {
  const withoutExt = name.slice(0, -PDF_EXT.length);
  const stripped = withoutExt.replace(buildMarkerRegex(markers), ' ');
  const cleaned = stripped
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '')
    .trim();
  return cleaned;
}

function diceSimilarity(left: string, right: string): number {
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const leftGrams = bigrams(left);
  const rightGrams = bigrams(right);
  let intersection = 0;
  for (const gram of leftGrams) {
    if (rightGrams.has(gram)) intersection += 1;
  }
  return (2 * intersection) / (leftGrams.size + rightGrams.size);
}

function bigrams(text: string): Set<string> {
  const grams = new Set<string>();
  for (let index = 0; index < text.length - 1; index += 1) {
    grams.add(text.slice(index, index + 2));
  }
  return grams;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
