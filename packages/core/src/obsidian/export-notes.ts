import { basename, join } from 'node:path';
import type { AppConfig } from '../config/types.js';
import { copyFileTo, deleteFileIfExists, ensureDirectory, writeTextFile } from '../storage/file-system.js';

export interface ExportNotesInput {
  config: AppConfig;
  slug: string;
  pdfPath: string;
  /** 配对到的中英对照 PDF；未配对时为 undefined */
  bilingualPdfPath?: string | undefined;
  /** 双语 PDF 复制后的文件名；不传时按原 PDF 名 +「-双语」后缀生成 */
  bilingualPdfName?: string | undefined;
  originalNote: string | undefined;
  /** 译文笔记；当前流水线不生成译文，始终传 undefined */
  translatedNote: string | undefined;
  indexNote: string;
  documentRoot: string;
}

export interface ExportNotesResult {
  originalNotePath?: string | undefined;
  translatedNotePath?: string | undefined;
  indexNotePath: string;
  /** 复制进论文目录的双语 PDF 文件名（用于索引页链接） */
  bilingualPdfName?: string | undefined;
}

export async function exportNotes(input: ExportNotesInput): Promise<ExportNotesResult> {
  await ensureDirectory(input.documentRoot);

  // 每篇论文导出为 index/zh/original 三类笔记；original 可关闭，关闭后要清理旧文件。
  // 中文原文文章不生成 .zh.md，只保留 original 与 index。
  const originalNotePath = join(input.documentRoot, `${input.slug}.original.md`);
  const translatedNotePath = join(input.documentRoot, `${input.slug}.zh.md`);
  const indexNotePath = join(input.documentRoot, `${input.slug}.index.md`);

  if (input.originalNote) {
    await writeTextFile(originalNotePath, input.originalNote);
  } else {
    await deleteFileIfExists(originalNotePath);
  }

  if (input.translatedNote) {
    await writeTextFile(translatedNotePath, input.translatedNote);
  } else {
    await deleteFileIfExists(translatedNotePath);
  }
  await writeTextFile(indexNotePath, input.indexNote);
  // PDF 原件放在同一目录下，Obsidian 内部链接和用户手动归档都更直观。
  // 上传文件名含任务前缀且可能超长（论文标题 100+ 字符会叠加文件夹名导致路径超过 Windows 260 限制，
  // Obsidian 内置阅读器会因此无法加载显示 0/0），这里截断到安全长度并保留 .pdf 扩展名。
  const pdfName = truncateFileName(basename(input.pdfPath), 70);
  await copyFileTo(input.pdfPath, join(input.documentRoot, pdfName));

  // 中英对照 PDF 与原文一并放入论文目录，统一加「-双语」后缀避免与原 PDF 截断后重名。
  let bilingualPdfName = input.bilingualPdfName;
  if (input.bilingualPdfPath && !bilingualPdfName) {
    const base = basename(input.pdfPath, '.pdf');
    bilingualPdfName = truncateFileName(`${base}-双语.pdf`, 66);
  }
  if (input.bilingualPdfPath && bilingualPdfName) {
    await copyFileTo(input.bilingualPdfPath, join(input.documentRoot, bilingualPdfName));
  }

  return {
    originalNotePath: input.originalNote ? originalNotePath : undefined,
    translatedNotePath: input.translatedNote ? translatedNotePath : undefined,
    indexNotePath,
    bilingualPdfName
  };
}

/** 截断文件名到指定长度（含扩展名），避免 Vault 内完整路径超过 Windows 260 字符限制。 */
export function truncateFileName(fileName: string, maxLen: number): string {
  if (fileName.length <= maxLen) {
    return fileName;
  }

  const extIndex = fileName.lastIndexOf('.');
  const ext = extIndex > 0 ? fileName.slice(extIndex) : '';
  const stem = extIndex > 0 ? fileName.slice(0, extIndex) : fileName;
  const keep = Math.max(1, maxLen - ext.length);
  return `${stem.slice(0, keep)}${ext}`;
}
