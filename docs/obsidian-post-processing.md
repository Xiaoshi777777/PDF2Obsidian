# Obsidian 后处理技术说明

本文档说明 PDF2Obsidian 在 MinerU 解析产物进入 Vault 前后执行的 Markdown 后处理：**引用上标规范化**、**正文自动双链**、**阅读材料生成**、**期刊指标来源**，以及对应的修复/回填脚本。目标是让解析产物符合 Obsidian 阅读习惯，且所有处理幂等、可重放。

## 1. 引用上标规范化

位置：`packages/core/src/obsidian/superscript-citations.ts`

### 解决的问题

MinerU 提取的引用标记格式不一致：

- 部分引用被识别为 HTML 上标：`<sup>[1]</sup>`
- 部分引用丢失上标语义，退化为裸文本：`[7]`、`[20-21]`、`[4,22]`
- 数学公式被截断时残留 LaTeX 上标写法：`^{[1]}`

统一转换为 Obsidian 原生上标语法：`^[7]^`、`^[20-21]^`。

### 保护区域（完全不处理）

- frontmatter（`---` 围栏）
- 代码围栏（```` ``` ```` 与 `~~~`）
- 数学公式（`$...$`、`$$...$$`、`\(...\)`）：公式内的 `$^{[1]}$` 本身就是合法上标，渲染交给 LaTeX
- 双链 `[[...]]`、Markdown 链接/图片、其他 HTML 标签
- 行首参考文献条目（如 `[1] IPCC, 2021 ...`）：无前导字符，天然不匹配

### 实现要点

1. **掩码**：受保护片段替换为 PUA 字符 token（`\uE000<base36索引>\uE001`），全部处理完再统一还原，保证保护区域内任何内容都不被改写。
2. **逐行状态机**：跟踪 frontmatter / 代码围栏 / 数学块三种跨行状态；状态内的整行直接掩码，不做行内处理。
3. **三条替换规则按序执行**：
   - `<sup>...</sup>` → `^...^`
   - `^{[1]}` / `^{[1,2]}` → `^[1]^` / `^[1,2]^`（LaTeX 残留）
   - 裸引用 `[7]` → `^[7]^`：前导字符必须是汉字（含扩展 A 区）/中文标点/英文标点/引号/收尾括号/token 结尾
4. **幂等性**：结尾 `(?!\^)` 断言保证已是 `^[7]^` 的内容不会被二次转换，重复运行零改动。

### 流水线顺序

正文处理顺序固定在 `packages/pipeline/src/import-pdf.ts`：

```text
rewriteMarkdownAssetLinks → autoLinkMarkdown → normalizeSuperscriptCitations
```

上标规范化把 `[[...]]` 视为受保护片段，因此必须在自动双链之后执行，确保双链产物被完整保护，规范化始终面对最终正文。

## 2. 正文自动双链

位置：`packages/core/src/obsidian/`（`auto-link` 与 `discover-reference-aliases`），接入点在 `import-pdf.ts`。

### 两阶段设计

| 阶段 | 函数 | 作用 | 是否包含 Glossary 概念 |
|------|------|------|------------------------|
| 别名发现 | `discoverReferenceAliases` | 论文正文里出现的「引用标题」若对应 Vault 中其他笔记，把引用文本追加为该笔记的别名（**会修改其他笔记**） | 否（避免把术语概念误判为引用标题） |
| 正文双链 | `autoLinkMarkdown` | 在正文首次出现处插入 `[[目标|文本]]`（**只改本文**） | 是（术语实体化：概念词首次出现处链接到 Glossary 概念笔记） |

### 关键约束

- **排除自链**：`excludeTargets` 排除本文自己的 `*.original` / `*.index`。
- **读取兼容**：索引页「自动关联」小节由 `formatAutoLinkedReferences` 生成；若别名发现命中了引用但正文没有链接，显示「发现引用别名：N 条」。
- 修复历史：`autoLinkMarkdown` 的结果曾只计算未使用（`autoLinked.markdown` 死变量），导致原文笔记无双链；现在原文笔记的正文使用 `normalizeSuperscriptCitations(autoLinked.markdown)`。

## 3. 阅读材料生成

位置：`packages/core/src/reading/generate-reading-assets.ts`

### 产物与统一后处理

生成三种笔记产物：摘要、术语表、问答，外加一份**一句话概括（gist）**。所有笔记产物统一：

- 补 frontmatter（`标题`、`上级`）
- `ensureBacklink` 归一化：无论 AI 把「返回索引」写在开头还是中间，先移除任意位置的返回索引行，再统一补到**文件末尾**

### 一句话概括（gist）

gist 不落盘为笔记（`writeNoteFile: false`），AI 直接输出一句话（≤50 字，聚焦方法+核心发现），文本写入论文索引 frontmatter 的 `概括` 字段，并在「全部文献 MOC」的 Dataview 表格中作为一列集中展示，方便快速定位读过的文献。

- 与摘要/术语表/问答共用同一缓存键体系（含 prompt），修改 gist prompt 自动失效。
- `generatePaperGist` 为独立导出函数，供回填脚本复用（与流水线共用同一 prompt 与缓存键，避免逻辑漂移）。
- 索引页不生成 gist 的链接条目（`formatReadingAssetLinks` 过滤 `gist`）。

### 缓存

缓存 key 包含 provider/preset/baseUrl/model/systemPrompt/sourceHash/kind/prompt。因此**修改任何 prompt 都会自动使旧缓存失效**，论文不变但模板调整时会重新生成。

### 质量校验

`validateReadingAsset` 检查返回索引占位符、最小条目数（`countMeaningfulItems` 统计列表项/问答行/表格行/小标题）、术语表概念双链数。质量问题只记 warning，不阻断流水线（阅读材料失败不应该让正文导出失败）。

### 问答 prompt 结构（qa）

问答按「第一性原理」拆解，兼顾深度理解与快速复习：

- 人设：农业水土工程与物理/生态水文领域的「第一性原理」思考者
- 5 组深度问答（`###` 小标题分组，每组至少 2 问）：
  1. `Task`：用「输入数据/变量 → 核心机理/映射过程 → 目标产出/评估指标」形式化定义问题
  2. `Challenge`：物理机理层面 + 时空尺度与数据层面的瓶颈
  3. `Insight & Novelty`：灵感来源 → 核心洞察 → 创新点逐条【问题 → Insight → 方案】
  4. `Potential Flaw & Opportunities`：情境假设局限、数据敏感性、最值得深挖的发文点
  5. `Motivation & First-Principles`：用连续推理问句呈现「痛点 → 物理本质 → 自然解决路径」
- 1 组 `记忆问答`：3 条基于原文具体内容的随机问题，帮助快速回忆
- 硬性格式：无代码块围栏、无 LaTeX（数学用纯文本描述）、`**N. 问：...**` + `**答：** ...` 全文连续编号、返回索引在文件末尾

## 3. 参考文献桩笔记

位置：`packages/core/src/obsidian/create-reference-stubs.ts`，接入点在 `import-pdf.ts` 导出阶段。

### 来源与用途

从原文参考文献清单解析出结构化条目（`extractStructuredReferences`），为每条文献生成一个桩笔记：

- 用途一：**引用双链的落点**。后续导入的论文正文若出现这些文献标题，`discoverReferenceAliases` 会把引用文本追加为桩笔记别名，正文自动链到桩笔记，构建「论文 → 参考文献」知识网络。
- 用途二：**反向链接聚合**。桩笔记 frontmatter 记录「被引用：[[引用它的论文.index]]」，多篇论文引用同一文献时自动聚合。
- 用途三：**占位**。将来真正导入该文献时，同标题笔记已存在会跳过新建；标题高度相似的桩会被「桩提升」合并进真实笔记（见下）。

### 目录约定

桩笔记写入 `vault.documentDir/<references.dirName>/`（默认 `Thesis/参考文献/`），避免散落在论文根目录。配置：

```yaml
references:
  dirName: 参考文献   # 相对 vault.documentDir
```

已产出的散落桩笔记用 `scripts/move-reference-stubs.mjs` 迁移（幂等，按 frontmatter `类型: 参考文献` 识别）。

### 桩提升（导入真实论文时合并）

位置：`packages/core/src/obsidian/promote-reference-stubs.ts`，在导出阶段 `exportNotes` 之后执行。

当导入的论文与参考文献目录中的桩标题高度相似时，把桩的「别名」「被引用」反链并入新论文索引笔记并删除桩——避免同一文献在知识图谱中出现两个节点，完成桩「临时落点 → 被真实笔记取代」的生命周期。

- 匹配规则：归一化后一方包含另一方且较短侧 ≥15 字符，或 bigram Jaccard ≥0.75；桩与新论文**年份冲突时不提升**（最强否定信号）。
- 别名迁移的必要性：其他论文正文里的 `[[桩标题]]` 双链按名称解析，桩删除后靠迁移的标题/文件名/别名继续解析到真实笔记。
- 只处理 `类型: 参考文献` 的桩；提升失败只告警，不阻断导入。

## 4. 索引页 PDF 链接编码

位置：`import-pdf.ts` 的 `encodePdfLink`。

索引页「来源 PDF」「双语对照」是 Markdown 相对链接。文件名含空格/中文/括号时，Obsidian 阅读模式按 CommonMark 解析会在空格处截断目标导致断链。`encodePdfLink` 用百分号编码包裹文件名（`encodeURI` 处理空格与中文，再补上它不转义的 `()#?`），链接目标文件本身不改名。

已产出的索引页用 `scripts/fix-index-pdf-links.mjs` 修复（幂等：已编码的行跳过，编码后文件不存在的行跳过）。

## 5. 期刊指标来源

位置：`packages/core/src/metadata/enrich-paper-metadata.ts`。

索引页「元信息」小节里有五行期刊指标：`影响因子`、`五年影响因子`、`JCI`、`JCR 分区`、`中科院分区`（另有中文期刊专用的 `中文收录`，见下）。值缺失时渲染为「未获取」。取值按固定顺序进行，**靠后的来源覆盖靠前的**（`mergeMetadata` 用后写值覆盖）：

1. **本地 SQLite 缓存**：`journalMetrics.sqlite.path` 指向的库，避免重复消耗 EasyScholar 额度，也是离线可用性的基础。
2. **EasyScholar API**：按期刊名查询并写回上面的 SQLite 缓存，同一期刊只查一次。

> 缓存存的是扁平化后的五列，不是原始响应。改了字段映射后，旧行不会自动重算——需要删掉对应行（或整表）让它重查。

### EasyScholar 字段映射

`officialRank.all` → 索引行的映射（`parseEasyScholarMetrics`）：

| 索引行 | 字段 |
|--------|------|
| 影响因子 | `sciif` |
| 五年影响因子 | `sciif5` |
| JCI | `jci` |
| JCR 分区 | `sci`，缺失时取 `ssci` |
| 中科院分区 | `sciUp`（升级版），缺失时取 `xr`，最后 `sciBase` |

中科院分区为什么这么排：easyScholar 官方 FAQ 说明 Zotero Style 默认取的 `sciBase` 是**中科院基础版（2021 年已停止更新）**，应改用升级版 `sciUp`。实测 `sciBase` 与升级版口径明显不同（如 Journal of Hydrology 基础版「地学2区」、升级版「地球科学1区」），因此升级版优先。

`xr` 作为兜底：实测 15 本刊里，`xr` 与 `sciUp` 同时存在的 11 条**逐字完全相同（0 条不同）**，且 `xrSmall`/`xrTop` 与 `sciUpSmall`/`sciUpTop` 一一对应——可判定 `xr` 就是升级版同一份数据。个别刊（如 Nature Water）只返回 `xr` 而没有 `sciUp`/`sciBase`，靠它补齐。

`officialRank.all` 里还有大量其它键：`esi`、`eii`、`cpu`、高校期刊目录（`hhu`/`swufe`/`cufe`/`nju`/`sjtu`/`fdu` 等）、中文库字段（`pku` 北大核心、`cscd`、`cssci`、`zhongguokejihexin`、`cju` 科协 T 级）。**这些一律不取**，它们和这五行不是一回事。

### 覆盖范围（实测）

- **中文期刊**没有这五行所需的数据。影响因子来自 JCR（只覆盖 SCI/SSCI/AHCI/ESCI），中科院分区也只覆盖 SCI 期刊；中文刊返回的是北大核心/CSCD/科协分级这类字段。实测《中国生态农业学报》《生态学报》《地理学报》等均无 `sciif`/`sciUp`。导入中文文献时五行会保持「未获取」，属预期行为。
- 期刊名来自 PDF 元数据时可能带 HTML 实体（实测有 `Communications Earth &amp; Environment`），查询前先还原实体，否则必然漏命中。

### 中文收录行

中文期刊的等级由额外的 `- 中文收录：` 行体现，取 EasyScholar 的全国性收录目录字段：

| 字段 | 行内取值 |
|------|----------|
| `pku` | 北大核心 |
| `cssci` | CSSCI（值含「扩展」时为 CSSCI扩展版） |
| `cscd` | CSCD核心库（值含「扩展」时为 CSCD扩展库） |
| `zhongguokejihexin` | 科技核心 |

按上表顺序用 `；` 连接，如 `北大核心；CSCD核心库`。**高校自定目录（`hhu`/`sjtu`/`fdu`/`nju`/`scu` 等）与 `esi`/`eii` 不纳入**——它们是各校或各库自己的分级，与全国性收录不是一回事。

该行**有值才输出**（不像上面五行会渲染「未获取」），所以英文文献不会多出这一行，中文文献若不在任何目录里也不会出现。实现见 `formatChineseJournalIndexes`，数据直接从缓存的 `easyScholarRanks` 派生——缓存里存了原始响应，所以不需要为它加表字段。

### 失败隔离

- 数据库不存在、路径推导不出、缺少 `node:sqlite`：静默降级（只提示一次），其余来源照常工作。
- EasyScholar 未配置密钥：记入报告 warning，五行保持「未获取」，不中断导入。

## 6. 修复/回填脚本

`scripts/` 下的一次性脚本，均幂等，重复运行零改动：

| 脚本 | 作用 | 用法 |
|------|------|------|
| `fix-superscript-citations.mjs` | 把 Vault 已有 `*.original.md` 的引用统一为上标 `^[7]^` | `node scripts/fix-superscript-citations.mjs <vault路径>` |
| `backfill-autolinks.mjs` | 按当前流水线逻辑给已有 `*.original.md` 补正文双链（含 Glossary 概念），并同步更新索引「自动关联」小节；已含双链的文件跳过 | `node scripts/backfill-autolinks.mjs [vault路径]` |
| `move-reference-stubs.mjs` | 把散落在论文根目录的参考文献桩笔记移入 `references.dirName` 子目录 | `node scripts/move-reference-stubs.mjs [vault路径] [--dry-run]` |
| `fix-index-pdf-links.mjs` | 把索引页「来源 PDF/双语对照」链接目标做百分号编码，修复断链 | `node scripts/fix-index-pdf-links.mjs [vault路径] [--dry-run]` |
| `backfill-gists.mjs` | 为已导入论文生成一句话概括写入索引 frontmatter「概括」，并给 MOC 的 Dataview TABLE 补「概括」列 | `node scripts/backfill-gists.mjs [vault路径] [--dry-run]` |
| `backfill-journal-metrics.mjs` | 补全索引页五行期刊指标（复用流水线的「本地缓存 → EasyScholar」链路），并按需插入「中文收录」行；只替换「未获取」，不覆盖已有值 | `node scripts/backfill-journal-metrics.mjs [vault路径] [--dry-run] [--offline]` |
| `fix-produced-assets.mjs` | 修复已产出阅读材料：摘要「返回索引」移末尾、问答去掉代码块围栏 | `node scripts/fix-produced-assets.mjs <论文目录>` |
| `fix-moc-dataview.mjs` | 把 MOC 笔记的 Dataview 查询统一为隐式字段写法（如 `WHERE 类型 = "paper"`） | `node scripts/fix-moc-dataview.mjs <vault路径>` |
| `migrate-frontmatter-keys.mjs` | 把已产出笔记的英文 frontmatter 键迁移为中文键（仅 PDF2Obsidian 生成的笔记） | `node scripts/migrate-frontmatter-keys.mjs <vault路径>` |
| `verify-knowledge-network.mjs` | 知识网络模块的冒烟验证（构建后运行，在临时目录操作） | `pnpm build:packages && node scripts/verify-knowledge-network.mjs` |

约定：修复脚本在真实 Vault 上运行前，先 `--dry-run` 验证；已含目标特征的文件（如已有双链、已编码链接）跳过，避免覆盖用户手工编辑。

## 7. 不变式总结

- **处理顺序**：资源链接改写 → 正文双链 → 引用上标（后两者顺序不可颠倒）。
- **幂等性**：所有规范化函数与修复脚本重复运行不产生新改动。
- **保护优先**：数学公式、代码、链接、frontmatter、行首参考文献条目在任何规范化中保持不变。
- **失败隔离**：阅读材料生成与校验失败只告警，不影响正文导出。
