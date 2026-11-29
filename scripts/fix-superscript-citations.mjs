// 一次性修复脚本：把 Vault 中 *.original.md 笔记的引用统一成 Obsidian 原生上标 ^[7]^。
// 处理：<sup>[1]</sup> → ^[1]^；正文中漏识别的裸引用 [7]、[20-21]、[4,22] → 上标。
// 不处理：阅读材料/索引/概念笔记；数学公式、代码、双链、链接、行首参考文献条目原样保留。
// 用法：node scripts/fix-superscript-citations.mjs <vault路径>
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { normalizeSuperscriptCitations } from '../packages/core/dist/index.js';

const VAULT = process.argv[2];
if (!VAULT) {
  console.error('用法：node scripts/fix-superscript-citations.mjs <vault路径>');
  process.exit(1);
}

async function walkOriginalNotes(root) {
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
      } else if (extname(name).toLowerCase() === '.md' && name.endsWith('.original.md')) {
        files.push(path);
      }
    }
  }
  return files;
}

const files = await walkOriginalNotes(VAULT);
if (files.length === 0) {
  console.log('没有找到 *.original.md 文件。');
  process.exit(0);
}

let changed = 0;
for (const file of files) {
  const content = await readFile(file, 'utf8');
  const fixed = normalizeSuperscriptCitations(content);
  if (fixed !== content) {
    await writeFile(file, fixed, 'utf8');
    changed += 1;
    console.log(`已修复：${file}`);
  }
}

console.log(changed === 0 ? '没有需要修复的文件。' : `共修复 ${changed} 个文件。`);
