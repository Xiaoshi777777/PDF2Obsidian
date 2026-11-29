// 一次性回填脚本：为 Vault 中已导入论文生成一句话概括并写入索引 frontmatter「概括」字段，
// 同时给 documentDir 根目录下 MOC 笔记的 Dataview TABLE 补「概括」列。
// 幂等：索引已有「概括」字段的论文跳过；MOC 查询已含「概括」的跳过。
// 用法：node scripts/backfill-gists.mjs [vault路径] [--dry-run]
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatePaperGist, loadConfig } from '../packages/core/dist/index.js';

const workspaceRoot = fileURLToPath(new URL('..', import.meta.url));
const config = await loadConfig(join(workspaceRoot, 'pdf2obsidian.config.yaml'));
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const vaultPath = args.filter((arg) => arg !== '--dry-run')[0] ?? config.vault.path;
const docRoot = join(vaultPath, config.vault.documentDir);

function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

function frontmatterHasKey(frontmatter, key) {
  return new RegExp(`^${key}:`, 'm').test(frontmatter);
}

async function walkPaperDirs(root) {
  const papers = [];
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const indexFile = join(root, entry.name, `${entry.name}.index.md`);
    const originalFile = join(root, entry.name, `${entry.name}.original.md`);
    try {
      await stat(indexFile);
      await stat(originalFile);
    } catch {
      continue;
    }
    papers.push({ indexFile, originalFile });
  }
  return papers;
}

const papers = await walkPaperDirs(docRoot);
let gistCount = 0;
let skippedCount = 0;

for (const paper of papers) {
  const indexMarkdown = await readFile(paper.indexFile, 'utf8');
  const fmMatch = /^---\n([\s\S]*?)\n---\n?/.exec(indexMarkdown);
  if (!fmMatch) {
    skippedCount += 1;
    console.log(`跳过（无 frontmatter）：${paper.indexFile}`);
    continue;
  }

  const frontmatter = fmMatch[1];
  if (frontmatterHasKey(frontmatter, '概括')) {
    skippedCount += 1;
    console.log(`跳过（已有概括）：${paper.indexFile}`);
    continue;
  }

  const title = /^标题:\s*(.+)$/m.exec(frontmatter)?.[1]?.trim();
  if (!title) {
    skippedCount += 1;
    console.log(`跳过（无标题）：${paper.indexFile}`);
    continue;
  }

  const original = await readFile(paper.originalFile, 'utf8');
  const gist = await generatePaperGist({
    title,
    originalMarkdown: original,
    translationConfig: config.translation,
    config: config.readingAssets,
    // 用正文内容哈希做缓存维度；与正式导入的 PDF 哈希不同属正常，回填只运行一次。
    sourceHash: sha256(original)
  });

  if (!gist) {
    console.log(`概括生成失败（AI 服务不可用或已禁用）：${title}`);
    continue;
  }

  console.log(`${dryRun ? '[dry-run] ' : ''}${title} -> ${gist}`);
  if (!dryRun) {
    const rest = indexMarkdown.slice(fmMatch[0].length);
    const next = `---\n${frontmatter.replace(/\n+$/, '')}\n概括: ${JSON.stringify(gist)}\n---\n${rest}`;
    await writeFile(paper.indexFile, next, 'utf8');
  }
  gistCount += 1;
}

// 给 documentDir 根目录的 MOC 笔记补「概括」列（幂等：已含「概括」的跳过）。
const mocEntries = await readdir(docRoot, { withFileTypes: true }).catch(() => []);
for (const entry of mocEntries) {
  if (!entry.isFile() || !entry.name.endsWith(' MOC.md')) continue;
  const file = join(docRoot, entry.name);
  const content = await readFile(file, 'utf8');
  if (content.includes('概括')) continue;
  const next = content.replace('TABLE 标题, 年份, 标签', 'TABLE 标题, 年份, 标签, 概括');
  if (next === content) continue;
  if (!dryRun) {
    await writeFile(file, next, 'utf8');
  }
  console.log(`${dryRun ? '[dry-run] ' : ''}已更新 MOC 查询：${entry.name}`);
}

console.log(dryRun
  ? `[dry-run] 将为 ${gistCount} 篇论文生成概括，跳过 ${skippedCount} 篇。`
  : `完成：生成概括 ${gistCount} 篇，跳过 ${skippedCount} 篇。`);
