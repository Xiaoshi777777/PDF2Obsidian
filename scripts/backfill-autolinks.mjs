// 一次性回填脚本：按当前流水线逻辑给 Vault 中已有 *.original.md 笔记补正文双链，
// 并同步更新对应索引笔记的「自动关联」小节。
// 正文自动双链包含 Glossary 术语概念（术语实体化）；引用别名发现会改动其他笔记，不在回填范围。
// 幂等：已含双链的笔记（含手动编辑的）跳过；索引小节内容确定重写。
// 用法：node scripts/backfill-autolinks.mjs [vault路径]
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoLinkMarkdown, loadConfig, normalizeSuperscriptCitations } from '../packages/core/dist/index.js';

const workspaceRoot = fileURLToPath(new URL('..', import.meta.url));
const config = await loadConfig(join(workspaceRoot, 'pdf2obsidian.config.yaml'));
const VAULT = process.argv[2] ?? config.vault.path;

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

function rewriteAutoLinkedSection(indexContent, links) {
  const marker = '## 自动关联';
  const start = indexContent.indexOf(marker);
  if (start < 0) {
    return indexContent;
  }
  const head = indexContent.slice(0, start);
  const after = indexContent.slice(start + marker.length);
  const nextSection = after.search(/\n## /);
  const body = links.length === 0
    ? '- 暂无'
    : links.map((link) => `- [[${link.target}|${link.text}]]`).join('\n');
  const block = `${marker}\n\n${body}`;
  const result = nextSection < 0 ? `${head}${block}` : `${head}${block}${after.slice(nextSection)}`;
  return result.endsWith('\n') ? result : `${result}\n`;
}

const originals = (await walkMarkdownFiles(VAULT)).filter((file) => file.endsWith('.original.md'));
if (originals.length === 0) {
  console.log('没有找到 *.original.md 文件。');
  process.exit(0);
}

let linkedCount = 0;
let skippedCount = 0;
let indexUpdated = 0;

for (const file of originals) {
  const content = await readFile(file, 'utf8');
  if (content.includes('[[')) {
    console.log(`跳过（已有双链）：${file}`);
    skippedCount += 1;
    continue;
  }

  const rel = relative(VAULT, file).split(sep).join('/');
  const relIndex = rel.replace(/\.original\.md$/, '.index.md');
  const excludeTargets = [rel.replace(/\.md$/, ''), relIndex.replace(/\.md$/, '')];

  const autoLinked = await autoLinkMarkdown({
    markdown: content,
    vaultPath: VAULT,
    config: config.obsidian.autoLink,
    excludeTargets
  });

  if (autoLinked.links.length === 0) {
    console.log(`无新增双链：${file}`);
    continue;
  }

  const fixed = normalizeSuperscriptCitations(autoLinked.markdown);
  if (fixed !== content) {
    await writeFile(file, fixed, 'utf8');
    linkedCount += 1;
    console.log(`已补双链（${autoLinked.links.length} 条）：${file}`);
    for (const link of autoLinked.links) {
      console.log(`  - ${link.text} -> ${link.target}`);
    }
  }

  const indexFile = join(dirname(file), relIndex.split('/').pop() ?? '');
  const indexContent = await readFile(indexFile, 'utf8').catch(() => '');
  if (indexContent) {
    const updated = rewriteAutoLinkedSection(indexContent, autoLinked.links);
    if (updated !== indexContent) {
      await writeFile(indexFile, updated, 'utf8');
      indexUpdated += 1;
      console.log(`已更新索引自动关联：${indexFile}`);
    }
  }
}

console.log(`完成：补双链 ${linkedCount} 个，跳过 ${skippedCount} 个，更新索引 ${indexUpdated} 个。`);
