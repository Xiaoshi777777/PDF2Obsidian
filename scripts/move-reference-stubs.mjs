// 一次性迁移脚本：把散落在论文根目录（vault.documentDir）的参考文献桩笔记
// （frontmatter 类型 == 参考文献）移入 references.dirName 子目录（默认「参考文献」）。
// 幂等：只扫描 documentDir 根目录一级，已在子目录内的桩不重复处理；目标已存在同名文件则跳过。
// 用法：node scripts/move-reference-stubs.mjs [vault路径] [--dry-run]
import { mkdir, readFile, readdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../packages/core/dist/index.js';

const workspaceRoot = fileURLToPath(new URL('..', import.meta.url));
const config = await loadConfig(join(workspaceRoot, 'pdf2obsidian.config.yaml'));
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const vaultPath = args.filter((arg) => arg !== '--dry-run')[0] ?? config.vault.path;
const docRoot = join(vaultPath, config.vault.documentDir);
const targetDir = join(docRoot, config.references.dirName);

// 桩笔记由流水线生成，frontmatter 中「类型: 参考文献」是纯标量，正则解析足够，避免引入 yaml 依赖。
async function readFrontmatterType(file) {
  const content = await readFile(file, 'utf8');
  const match = /^---\n([\s\S]*?)\n---/.exec(content);
  if (!match) return undefined;
  const typeLine = /^类型:\s*["']?(.+?)["']?\s*$/m.exec(match[1]);
  return typeLine?.[1];
}

const entries = await readdir(docRoot, { withFileTypes: true });
const stubFiles = [];
for (const entry of entries) {
  if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
  const file = join(docRoot, entry.name);
  if (await readFrontmatterType(file) === '参考文献') {
    stubFiles.push(file);
  }
}

if (stubFiles.length === 0) {
  console.log('没有需要迁移的参考文献桩笔记。');
  process.exit(0);
}

let moved = 0;
let skipped = 0;
for (const file of stubFiles) {
  const name = file.split(/[\\/]/).pop();
  const dest = join(targetDir, name);
  let exists = false;
  try {
    await stat(dest);
    exists = true;
  } catch {
    // 目标不存在
  }
  if (exists) {
    console.log(`跳过（目标已存在）：${name}`);
    skipped += 1;
    continue;
  }
  if (dryRun) {
    console.log(`[dry-run] 将移动：${name}`);
  } else {
    await mkdir(targetDir, { recursive: true });
    await rename(file, dest);
    console.log(`已移动：${name}`);
  }
  moved += 1;
}

console.log(dryRun
  ? `[dry-run] 将移动 ${moved} 个，跳过 ${skipped} 个。`
  : `完成：移动 ${moved} 个，跳过 ${skipped} 个。`);
