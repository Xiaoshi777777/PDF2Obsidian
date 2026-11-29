// 一次性修复已产出的阅读材料：
// 1. 摘要.md：把「返回索引」行移到文件末尾
// 2. 问答.md：去掉包裹正文的 ``` 代码块围栏
// 用法：node scripts/fix-produced-assets.mjs <论文目录>
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const paperDir = process.argv[2];
if (!paperDir) {
  console.error('用法：node scripts/fix-produced-assets.mjs <论文目录>');
  process.exit(1);
}

{
  const path = join(paperDir, '摘要.md');
  const content = await readFile(path, 'utf8');
  const backlinkPattern = /^返回索引：\[\[[^\]]+\]\][ \t]*\r?\n/m;
  const match = content.match(backlinkPattern);
  if (!match) {
    console.log('摘要.md 未找到返回索引行，跳过');
  } else {
    const backlinkLine = match[0].trim();
    const rest = content.replace(backlinkPattern, '');
    await writeFile(path, `${rest.replace(/\n{3,}/g, '\n\n').trimEnd()}\n\n${backlinkLine}\n`, 'utf8');
    console.log('摘要.md 已修改：返回索引移到末尾');
  }
}

{
  const path = join(paperDir, '问答.md');
  let content = await readFile(path, 'utf8');
  const before = content;
  content = content.replace(/\n```[^\n]*\n/, '\n');
  content = content.replace(/\n```[ \t]*\r?\n?$/, '\n');
  if (content === before) {
    console.log('问答.md 未找到代码块围栏，跳过');
  } else {
    await writeFile(path, content, 'utf8');
    console.log('问答.md 已修改：代码块围栏已移除');
  }
}
