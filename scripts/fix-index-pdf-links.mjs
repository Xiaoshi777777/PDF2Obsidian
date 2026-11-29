// 一次性修复脚本：把索引页「来源 PDF/双语对照」链接目标做百分号编码，
// 修复含空格/中文文件名的 PDF 在 Obsidian 阅读模式下断链的问题。
// 幂等：目标已编码的行跳过；编码后的文件名在目录中不存在则跳过（防误改人工内容）。
// 用法：node scripts/fix-index-pdf-links.mjs [vault路径] [--dry-run]
import { existsSync } from 'node:fs';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../packages/core/dist/index.js';

const workspaceRoot = fileURLToPath(new URL('..', import.meta.url));
const config = await loadConfig(join(workspaceRoot, 'pdf2obsidian.config.yaml'));
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const VAULT = args.filter((arg) => arg !== '--dry-run')[0] ?? config.vault.path;

// 与 import-pdf.ts 的 encodePdfLink 保持一致，避免两处逻辑漂移。
function encodePdfLink(name) {
  return encodeURI(name).replace(/[()#?]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

async function walkIndexFiles(root) {
  const files = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const path = join(dir, name);
      let info;
      try {
        info = await stat(path);
      } catch {
        continue;
      }
      if (info.isDirectory()) {
        stack.push(path);
      } else if (name.endsWith('.index.md')) {
        files.push(path);
      }
    }
  }
  return files;
}

let fixed = 0;
for (const file of await walkIndexFiles(VAULT)) {
  const content = await readFile(file, 'utf8');
  const lines = content.split(/\r?\n/);
  let changed = false;
  const next = lines.map((line) => {
    const match = /^(- (?:来源 PDF|双语对照)：\[[^\]]*\]\(\.\/)(.+)\)$/.exec(line);
    if (!match) return line;
    const raw = match[2];
    let decoded;
    try {
      decoded = decodeURI(raw);
    } catch {
      return line;
    }
    // 解码后与原文不同说明已经编码过，跳过保持幂等。
    if (decoded !== raw) return line;
    if (!existsSync(join(dirname(file), raw))) return line;
    changed = true;
    return `${match[1]}${encodePdfLink(raw)})`;
  });
  if (!changed) continue;
  if (!dryRun) {
    await writeFile(file, next.join('\n'), 'utf8');
  }
  fixed += 1;
  console.log(`${dryRun ? '[dry-run] ' : ''}已修复：${file}`);
}

console.log(dryRun ? `[dry-run] 将修复 ${fixed} 个索引。` : `完成：修复 ${fixed} 个索引。`);
