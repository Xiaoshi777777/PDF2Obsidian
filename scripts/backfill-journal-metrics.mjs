// 回填脚本：补全已导入论文索引页元信息里的
// 「影响因子 / 五年影响因子 / JCI / JCR 分区 / 中科院分区」五行。
// 数据来源与流水线一致：本地期刊指标缓存 → EasyScholar API。
// 只替换「未获取」占位，不覆盖任何已有值；幂等，可重复运行。
// 用法：node scripts/backfill-journal-metrics.mjs [vault路径] [--dry-run] [--offline]
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enrichPaperMetadata, formatChineseJournalIndexes, loadConfig } from '../packages/core/dist/index.js';

const workspaceRoot = fileURLToPath(new URL('..', import.meta.url));
const config = await loadConfig(join(workspaceRoot, 'pdf2obsidian.config.yaml'));
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
// --offline：只读本地缓存，不调用 EasyScholar（不消耗额度）。
const offline = args.includes('--offline');
const vaultPath = args.filter((arg) => !arg.startsWith('--'))[0] ?? config.vault.path;
const docRoot = join(vaultPath, config.vault.documentDir);

const metadataConfig = offline
  ? {
      ...config.metadata,
      journalMetrics: {
        ...config.metadata.journalMetrics,
        easyScholar: { ...config.metadata.journalMetrics.easyScholar, enabled: false }
      }
    }
  : config.metadata;
const easyScholar = metadataConfig.journalMetrics.easyScholar;
const hasKey = Boolean(easyScholar.secretKey || (easyScholar.secretKeyEnv && process.env[easyScholar.secretKeyEnv]));
console.log(`数据来源：本地缓存${offline ? '（--offline，不查 EasyScholar）' : ' → EasyScholar'}`);
if (!offline && !hasKey) {
  console.error('EasyScholar 未配置密钥（metadata.journalMetrics.easyScholar.secretKey / secretKeyEnv），请补全或改用 --offline');
  process.exit(1);
}

// 行标签与取值方式，顺序与 import-pdf 的 formatMetadataList 保持一致。
const METRIC_ROWS = [
  ['影响因子', 'impactFactor'],
  ['五年影响因子', 'fiveYearImpactFactor'],
  ['JCI', 'jci'],
  ['JCR 分区', 'jcrQuartile'],
  ['中科院分区', 'casQuartile']
];

async function walkPaperIndexes(root) {
  const indexes = [];
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const indexFile = join(root, entry.name, `${entry.name}.index.md`);
    try {
      await stat(indexFile);
    } catch {
      continue;
    }
    indexes.push(indexFile);
  }
  return indexes;
}

const indexFiles = await walkPaperIndexes(docRoot);
let updatedPapers = 0;
let updatedRows = 0;
let skippedPapers = 0;
const warnings = [];

for (const indexFile of indexFiles) {
  const markdown = await readFile(indexFile, 'utf8');
  const journalMatch = /^- 期刊\/会议：(.+)$/m.exec(markdown);
  if (!journalMatch) {
    skippedPapers += 1;
    console.log(`跳过（元信息无期刊行）：${indexFile}`);
    continue;
  }

  const journal = journalMatch[1].trim();
  // 复用流水线的补全链路：同一份缓存、同一套候选名归一化与字段映射。
  const enriched = await enrichPaperMetadata({
    metadata: { title: '', authors: [], keywords: [], journal },
    config: metadataConfig
  });
  warnings.push(...enriched.warnings.map((warning) => `${journal}: ${warning}`));

  let next = markdown;
  let changedRows = 0;
  for (const [label, field] of METRIC_ROWS) {
    const value = enriched.metadata[field];
    if (value === undefined) continue;

    const pattern = new RegExp(`^- ${label}：未获取$`, 'm');
    if (!pattern.test(next)) continue;
    next = next.replace(pattern, `- ${label}：${value}`);
    changedRows += 1;
  }

  // 「中文收录」有值才出行，所以是插入而不是替换；已有该行（含用户手改）则不动。
  const chineseIndexes = formatChineseJournalIndexes(enriched.metadata.easyScholarRanks);
  if (chineseIndexes && !/^- 中文收录：/m.test(next)) {
    const anchor = /^- 中科院分区：.*$/m.exec(next);
    if (anchor) {
      next = next.replace(anchor[0], `${anchor[0]}\n- 中文收录：${chineseIndexes}`);
      changedRows += 1;
    }
  }

  if (changedRows === 0) {
    skippedPapers += 1;
    console.log(`无新增（${journal}）：命中来源 ${enriched.sources.join(', ') || '无'}`);
    continue;
  }

  updatedPapers += 1;
  updatedRows += changedRows;
  console.log(`${dryRun ? '[dry-run] ' : ''}更新 ${changedRows} 行 ← ${journal}`);
  if (!dryRun) {
    await writeFile(indexFile, next, 'utf8');
  }
}

for (const warning of new Set(warnings)) {
  console.log(`警告：${warning}`);
}
console.log(`\n完成：更新 ${updatedPapers} 篇 / ${updatedRows} 行，跳过 ${skippedPapers} 篇${dryRun ? '（dry-run，未写入）' : ''}`);
