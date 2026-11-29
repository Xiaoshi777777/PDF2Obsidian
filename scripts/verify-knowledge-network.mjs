// 知识网络新模块的冒烟验证脚本（构建后运行）：
//   pnpm build:packages && node scripts/verify-knowledge-network.mjs
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  findBilingualPdf,
  matchPaperMocs,
  parseGlossaryConcepts,
  toMocNoteName,
  upsertGlossaryNotes
} from '../packages/core/dist/index.js';

let failures = 0;
function assert(condition, label, detail = '') {
  if (condition) {
    console.log(`  ok  ${label}`);
  } else {
    failures += 1;
    console.error(`FAIL  ${label}${detail ? `：${detail}` : ''}`);
  }
}

const MINIMAL_PDF_A = Buffer.from('%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n%%EOF\noriginal');
const MINIMAL_PDF_B = Buffer.from('%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n%%EOF\nbilingual');

// ── parseGlossaryConcepts ──────────────────────────────────────────
console.log('parseGlossaryConcepts');
{
  const terms = [
    '| 术语 | 中文译名 | 上下文解释 | 概念名 |',
    '| --- | --- | --- | --- |',
    '| Retrieval-Augmented Generation | 检索增强生成 | 在生成前检索外部知识 | [[RAG]] |',
    '| attention mechanism | 注意力机制 | 加权聚合序列信息 | [[Attention Mechanism]] |',
    '| **diffusion model** | 扩散模型 | 逐步去噪生成 | [[Diffusion Model]] |'
  ].join('\n');
  const concepts = parseGlossaryConcepts(terms);
  assert(concepts.length === 3, '解析 3 条概念', `实际 ${concepts.length}`);
  const rag = concepts.find((item) => item.conceptName === 'RAG');
  assert(Boolean(rag), '概念名来自 [[链接]] 目标');
  assert(rag?.aliases.includes('Retrieval-Augmented Generation') && rag?.aliases.includes('检索增强生成'), '别名含英文术语与中文译名');
  assert(rag?.definition === '在生成前检索外部知识', '上下文解释进入定义');
  assert(concepts.some((item) => item.conceptName === 'Diffusion Model'), '加粗术语行正常解析');

  const fallback = parseGlossaryConcepts('无表格正文，仅有 [[RAG]] 与 [[Multimodal Learning|多模态学习]] 两个链接。');
  assert(fallback.length === 2, '无表格时退化为 [[链接]] 提取', `实际 ${fallback.length}`);
  assert(!fallback.some((item) => item.conceptName === 'INDEX_LINK'), 'INDEX_LINK 被排除');
}

// ── matchPaperMocs / toMocNoteName ─────────────────────────────────
console.log('matchPaperMocs / toMocNoteName');
{
  const config = {
    enabled: true,
    allPapersEnabled: true,
    allPapersFileName: '全部文献 MOC',
    definitions: [
      { name: '检索增强生成', keywords: ['RAG', 'retrieval'] },
      { name: '多模态学习', keywords: ['multimodal', 'VLM'] },
      { name: '无关键词 MOC', keywords: [] }
    ]
  };
  const matched = matchPaperMocs(['Retrieval-Augmented Generation', 'computer vision'], config);
  assert(matched.length === 1 && matched[0] === '检索增强生成', '大小写不敏感子串命中', JSON.stringify(matched));
  assert(matchPaperMocs(['graph neural network'], config).length === 0, '无命中返回空数组');
  assert(matchPaperMocs(['RAG'], { ...config, enabled: false, definitions: config.definitions }).length === 0, 'enabled=false 返回空');
  assert(toMocNoteName('检索增强生成') === '检索增强生成 MOC', 'toMocNoteName 补 MOC 后缀');
  assert(toMocNoteName('全部文献 MOC') === '全部文献 MOC', '已带 MOC 后缀不重复追加');
}

// ── findBilingualPdf ───────────────────────────────────────────────
console.log('findBilingualPdf');
{
  const root = await mkdtemp(join(tmpdir(), 'pdf2obsidian-verify-'));
  try {
    const storage = join(root, 'storage');
    const dirA = join(storage, '7NU6IHDZ'); // 原文条目
    const dirB = join(storage, 'BZNIAXM8'); // PDF2ZH 双语条目
    const dirC = join(storage, 'QQQQQQQQ'); // 无关条目
    await mkdir(dirA, { recursive: true });
    await mkdir(dirB, { recursive: true });
    await mkdir(dirC, { recursive: true });

    const originalName = 'Attention Is All You Need.pdf';
    const bilingualName = 'Attention Is All You Need-side_by_side.pdf';
    const originalPath = join(dirA, originalName);
    const bilingualPath = join(dirB, bilingualName);
    await writeFile(originalPath, MINIMAL_PDF_A);
    await writeFile(bilingualPath, MINIMAL_PDF_B);
    await writeFile(join(dirC, 'Unrelated Survey.pdf'), MINIMAL_PDF_B);

    const config = { enabled: true, markers: ['side_by_side', 'dual', '双语'], minScore: 0.5 };

    // 上传原文（复制一份到上传目录，避免与 storage 同文件）
    const uploadDir = join(root, 'uploads');
    await mkdir(uploadDir);
    const uploadedOriginal = join(uploadDir, `task-${originalName}`);
    await writeFile(uploadedOriginal, MINIMAL_PDF_A);

    const paired = await findBilingualPdf({ pdfPath: uploadedOriginal, storageDir: storage, config });
    assert(paired.originalPdfPath === uploadedOriginal && paired.bilingualPdfPath === bilingualPath && !paired.swapped,
      '上传原文时配对到 side_by_side 双语 PDF');

    // 上传双语版 → 角色交换
    const uploadedBilingual = join(uploadDir, `task-${bilingualName}`);
    await writeFile(uploadedBilingual, MINIMAL_PDF_B);
    const swapped = await findBilingualPdf({ pdfPath: uploadedBilingual, storageDir: storage, config });
    assert(swapped.swapped === true && swapped.originalPdfPath === originalPath && swapped.bilingualPdfPath === uploadedBilingual,
      '上传双语版时交换角色，原文作为 MinerU 输入');

    // 无关 PDF → 无配对
    const uploadedOther = join(uploadDir, 'task-Unrelated Survey.pdf');
    await writeFile(uploadedOther, MINIMAL_PDF_B);
    const none = await findBilingualPdf({ pdfPath: uploadedOther, storageDir: storage, config });
    assert(!none.bilingualPdfPath && !none.swapped && none.warnings.length === 1, '无关 PDF 不配对并给出警告');

    // 内容相同的“伪双语”（翻译产物与原文逐字节相同）→ 跳过
    const dirD = join(storage, 'AAAAAABA'); // 伪双语条目
    const dirE = join(storage, 'BBBBBBBA'); // 第二篇原文条目
    await mkdir(dirD, { recursive: true });
    await mkdir(dirE, { recursive: true });
    await writeFile(join(dirE, 'Second Paper.pdf'), MINIMAL_PDF_A);
    await writeFile(join(dirD, 'Second Paper-双语.pdf'), MINIMAL_PDF_A);
    const sameContent = join(uploadDir, 'task-Second Paper.pdf');
    await writeFile(sameContent, MINIMAL_PDF_A);
    const skip = await findBilingualPdf({ pdfPath: sameContent, storageDir: storage, config });
    assert(!skip.bilingualPdfPath && skip.warnings.some((item) => item.includes('内容相同')), '内容相同候选被跳过');

    // storageDir 缺失 → 降级不抛错
    const degraded = await findBilingualPdf({ pdfPath: uploadedOriginal, storageDir: join(root, 'missing'), config });
    assert(!degraded.bilingualPdfPath && degraded.warnings.length === 1, 'storageDir 无效时降级');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// ── upsertGlossaryNotes ────────────────────────────────────────────
console.log('upsertGlossaryNotes');
{
  const root = await mkdtemp(join(tmpdir(), 'pdf2obsidian-glossary-'));
  try {
    const vault = join(root, 'vault');
    const concepts = [{
      conceptName: 'RAG',
      aliases: ['检索增强生成'],
      definition: '在生成前检索外部知识。'
    }];
    const first = await upsertGlossaryNotes({ concepts, vaultPath: vault, glossaryDir: 'Glossary', paperSlug: 'paper-a', paperTitle: 'Paper A' });
    assert(first.created === 1 && first.merged === 0, '新概念笔记创建');

    const notePath = join(vault, 'Glossary', 'RAG.md');
    const note1 = await readFile(notePath, 'utf8');
    assert(note1.includes('类型: glossary') && note1.includes('别名:') && note1.includes('[[paper-a.index|Paper A]]'), 'frontmatter 与相关文献链接正确');

    // 同 slug 再次导入 → 不重复追加
    const again = await upsertGlossaryNotes({ concepts, vaultPath: vault, glossaryDir: 'Glossary', paperSlug: 'paper-a', paperTitle: 'Paper A' });
    assert(again.created === 0 && again.merged === 0, '同论文重复导入不重复追加');

    // 第二篇论文 → 合并追加
    const second = await upsertGlossaryNotes({ concepts, vaultPath: vault, glossaryDir: 'Glossary', paperSlug: 'paper-b', paperTitle: 'Paper B' });
    assert(second.created === 0 && second.merged === 1, '第二篇论文合并进概念笔记');
    const note2 = await readFile(notePath, 'utf8');
    assert(note2.includes('[[paper-a.index|Paper A]]') && note2.includes('[[paper-b.index|Paper B]]'), '相关文献包含两篇论文');
    assert((note2.match(/\[\[paper-a\.index/g) ?? []).length === 1, '第一篇链接未重复');

    // 旧格式笔记（英文键）→ 合并时迁移为中文键
    await writeFile(join(vault, 'Glossary', 'Legacy.md'), [
      '---',
      '标题: Legacy',
      'type: glossary',
      'aliases:',
      '  - 旧别名',
      '---',
      '',
      '# Legacy',
      '',
      '## 相关文献',
      '',
      '- [[paper-a.index|Paper A]]',
      ''
    ].join('\n'), 'utf8');
    const legacy = await upsertGlossaryNotes({
      concepts: [{ conceptName: 'Legacy', aliases: ['新别名'], definition: '旧概念' }],
      vaultPath: vault,
      glossaryDir: 'Glossary',
      paperSlug: 'paper-c',
      paperTitle: 'Paper C'
    });
    assert(legacy.merged === 1, '旧格式笔记被合并');
    const legacyNote = await readFile(join(vault, 'Glossary', 'Legacy.md'), 'utf8');
    assert(legacyNote.includes('类型: glossary') && legacyNote.includes('别名:') && legacyNote.includes('旧别名') && !legacyNote.includes('type: glossary'), '旧英文键合并后迁移为中文键');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.error(`\n${failures} 项断言失败`);
  process.exit(1);
}
console.log('\n全部断言通过');
