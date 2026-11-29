// 一次性修复脚本：把 Vault 中 MOC 笔记的 Dataview 查询统一为简洁的隐式字段写法。
// Dataview 点号访问只支持 ASCII 标识符，中文键（类型）直接用裸字段名，例如 WHERE 类型 = "paper"。
// 用法：node scripts/fix-moc-dataview.mjs <vault路径>
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const VAULT = process.argv[2];
if (!VAULT) {
  console.error('用法：node scripts/fix-moc-dataview.mjs <vault路径>');
  process.exit(1);
}
const REPLACEMENTS = [
  ['contains(file.tags, "type/paper")', '类型 = "paper"'],
  ['file.frontmatter["类型"] == "paper"', '类型 = "paper"'],
  ['file.frontmatter.类型 == "paper"', '类型 = "paper"']
];

async function walkMarkdownFiles(root) {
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
      } else if (extname(name).toLowerCase() === '.md') {
        files.push(path);
      }
    }
  }
  return files;
}

let changed = 0;
for (const file of await walkMarkdownFiles(VAULT)) {
  let content = await readFile(file, 'utf8');
  const before = content;
  for (const [from, to] of REPLACEMENTS) {
    content = content.replaceAll(from, to);
  }
  if (content === before) continue;
  await writeFile(file, content, 'utf8');
  changed += 1;
  console.log(`已修复：${file}`);
}

console.log(changed === 0 ? '没有需要修复的文件。' : `共修复 ${changed} 个文件。`);
