# PDF2Obsidian · 中文论文知识库工作台

> 把一篇论文变成：**原文 Markdown + 中英对照 PDF + 中文阅读材料 + 可检索的知识网络**。

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-10.x-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![License](https://img.shields.io/badge/License-MIT-blue)](LICENSE)
[![local-first](https://img.shields.io/badge/local--first-2563eb)](https://github.com/Xiaoshi777777/PDF2Obsidian)

本项目是 [yeora26/PDF2Obsidian](https://github.com/yeora26/PDF2Obsidian) 的 fork，遵循其 MIT License，并保留上游版权与许可声明。我们保留 PDF 解析与 Obsidian 导出基础，把重点放在更适合中文精读和长期知识沉淀的工作流上。

感谢 [AaronGIG/pdf2zh-desktop](https://github.com/AaronGIG/pdf2zh-desktop) 项目，让英文文献能够便捷地生成中英对照 PDF，为后续精读和知识整理提供了重要基础。

## 这个 fork 的主线

**不做全文翻译，改用“双语 PDF + 中文阅读材料”的双轨方案。**

- 原文由 MinerU 解析为 Markdown，保留标题、段落、图片和代码块等结构；表格与公式可按 MinerU 开关保留。
- 中英对照阅读由 PDF2ZH 生成的双语 PDF 承担；程序可从 Zotero storage 自动配对并归档。
- AI 只生成中文摘要、术语表、问答和一句话概括，让精力集中在精读、复习和知识连接上。

## 使用工作流

本人当前的文献阅读主线是：先在 Zotero 中抓取和管理文献，再用 PDF2ZH Desktop 生成英文原文与中文译文的双语 PDF，随后将文献导入本项目。PDF 的 MinerU 解析由本项目的导入流水线调用配置好的 MinerU 服务完成，解析结果再沉淀进 Obsidian。

```mermaid
flowchart LR
  A[Zotero 抓取文献] --> B[整理原文 PDF]
  B --> C[PDF2ZH Desktop 翻译]
  C --> D[中英对照 PDF]
  B --> E[PDF2Obsidian 导入]
  D --> F[从 Zotero storage 配对双语 PDF]
  E --> G[本项目调用 MinerU 解析原文]
  F --> G
  G --> H[原文 Markdown]
  H --> I[摘要 / 术语 / 问答 / 概括]
  H --> J[术语笔记 / MOC / 参考文献桩]
  H --> K[引用上标 / 自动双链 / Bases]
  I --> L[Obsidian 论文知识库]
  J --> L
  K --> L
```

1. 在 Zotero 中抓取文献、补全元数据，并保存英文原文 PDF。
2. 使用 [PDF2ZH Desktop](https://github.com/AaronGIG/pdf2zh-desktop) 翻译英文 PDF，得到可并排精读的中英对照版；双语文件仍保存在 Zotero 的 storage 目录结构中。
3. 将原文 PDF 导入 PDF2Obsidian。本项目通过 Zotero storage 配对原文与双语 PDF，并在自身的导入流水线中调用配置好的 MinerU（本地环境或官方 API）解析原文，生成结构化 Markdown。
4. 本项目再自动生成中文摘要、术语表、复习问答和一句话概括，并写入中文 frontmatter、术语概念笔记、MOC、参考文献桩和 Obsidian Bases。

> 本项目负责调用 MinerU 解析 PDF、双语 PDF 配对、中文阅读材料与 Obsidian 知识网络；PDF2ZH Desktop 专门负责英文文献的机器翻译与双语版生成。

## 我们的重点能力

| 能力 | 你会得到什么 |
|------|--------------|
| 双语 PDF 自动配对 | 上传原文后，从 Zotero storage 寻找带 PDF2ZH 标记的中英对照版并一并归档；误传双语版时自动交换角色。 |
| 中文阅读材料 | 生成摘要、术语表、复习问答和一句话概括；概括写入索引页并汇入「全部文献 MOC」。 |
| 中文 frontmatter + Bases | 索引页使用「标题、作者、年份、期刊、DOI、关键词、语言、类型、概括、MOC」等中文字段，便于中文检索和汇总。 |
| 术语实体化 + MOC 知识地图 | 把术语写成共享概念笔记，按关键词自动归入主题 MOC，并通过自动双链连接多篇论文。 |
| 引用与参考文献网络 | 将数字引用统一为 Obsidian 原生上标，为参考文献建立桩笔记和被引用反链；文献正式导入后可自动合并桩笔记。 |
| 期刊指标与本地缓存 | 补充影响因子、五年影响因子、JCI、JCR/中科院分区及中文收录等级；同一期刊优先读取 SQLite 缓存，减少重复请求。 |
| SiliconFlow 与备用 AI | Web 向导内置硅基流动预设，支持主服务失败时切换到备用 OpenAI 兼容服务或 Ollama。 |

## 一次导入得到什么

```text
<vault>/
  <documentDir>/
    论文标题/
      论文标题.original.md
      论文标题.index.md
      原论文.pdf
      原论文-双语.pdf         # 配对成功时生成；超长文件名会截断
      摘要.md
      术语表.md
      问答.md
      report.json
      images/
    参考文献/                 # 参考文献桩笔记
    全部文献 MOC.md           # Dataview 文献总览
    数据库.base               # Obsidian Bases
  Glossary/                  # 共享术语概念笔记
```

## 系统要求

- Node.js >= 20.0.0；SQLite 期刊指标缓存需要 Node.js >= 22.5.0。
- pnpm 10.x。
- MinerU 运行环境或 MinerU 官方 API。
- 一个本地 Obsidian Vault；MOC 展示需要 Dataview 插件。
- 可选：SiliconFlow、DeepSeek、其他 OpenAI 兼容服务或 Ollama，用于生成阅读材料。
- 可选：EasyScholar SecretKey，用于补全期刊指标。
- 可选：Zotero storage 与 PDF2ZH 双语 PDF，用于自动配对中英对照版。

## 快速开始

安装依赖：

```bash
pnpm install
```

复制配置模板：

```bash
cp pdf2obsidian.config.example.yaml pdf2obsidian.config.yaml
```

编辑配置：

```yaml
vault:
  # macOS 示例（Windows 注释掉这一行）
  # path: /Users/your-name/Documents/Obsidian Vault
  # Windows 示例（macOS 注释掉这一行）
  path: C:\Users\your-name\Documents\Obsidian Vault
  # 二级目录
  documentDir: Thesis
  # 图片资源目录名
  imageDirName: images
```

运行单篇导入：

```bash
pnpm dev:cli import paper.pdf
```

启动本地 Web 工作台：

```bash
pnpm dev:oss
```

默认地址：

```text
http://localhost:3000
```

## 本地 Web 工作台

本地 Web 用于个人桌面工作流。它会读取根目录的 `pdf2obsidian.config.yaml`，也支持通过环境变量指定配置文件：

```bash
PDF2OBSIDIAN_CONFIG=/path/to/pdf2obsidian.config.yaml pnpm dev:oss
```

主要能力：

- 可视化配置 Vault、MinerU、AI 服务和输出增强。
- 选择单个 PDF 上传，或粘贴 PDF 链接导入。
- 左侧查看任务列表、状态和删除操作。
- 中间预览原 PDF。
- 右侧查看原文笔记、阅读材料、Obsidian 文件和 Bases 内容。
- 自动保存本地任务记录。

本地 Web 的上传文件默认放在：

```text
.pipeline/desktop-web/uploads
```

任务索引默认放在：

```text
.pipeline/desktop-web/tasks/tasks.json
```

## CLI 用法

导入单篇 PDF：

```bash
pnpm dev:cli import paper.pdf
```

指定配置文件：

```bash
pnpm dev:cli import paper.pdf --config ./pdf2obsidian.config.yaml
```

批量导入：

```bash
pnpm dev:cli batch paper1.pdf paper2.pdf
```

批量导入并限制并发：

```bash
pnpm dev:cli batch paper1.pdf paper2.pdf --concurrency 2
```

监听 inbox 目录：

```bash
pnpm dev:cli watch .pipeline/inbox
```

查看任务：

```bash
pnpm dev:cli tasks list
```

查看任务详情：

```bash
pnpm dev:cli tasks show <taskId>
```

重试任务：

```bash
pnpm dev:cli tasks retry <taskId>
```

## 配置说明

配置文件默认是：

```text
pdf2obsidian.config.yaml
```

可以从模板复制：

```text
pdf2obsidian.config.example.yaml
```

### Vault

```yaml
vault:
  path: /Users/your-name/Documents/Obsidian Vault
  documentDir: Thesis
  imageDirName: images
```

- `path`：Obsidian Vault 绝对路径。
- `documentDir`：论文产物写入的目录。
- `imageDirName`：图片资源目录名。

### MinerU

```yaml
mineru:
  command: ./.venv-mineru/bin/mineru
  outputDir: .pipeline/mineru
  mode: official
  backend: pipeline
  apiUrl: http://127.0.0.1:30000
  method: txt
  modelSource: modelscope
  modelVersion: vlm
  apiTokenEnv: MINERU_OFFICIAL_API_TOKEN
  formula: false
  table: false
  imageAnalysis: false
```

常用字段：

- `mode`：解析模式，`official` 使用 MinerU 官方 API，`local` 连接本地服务。
- `backend`：解析后端，常用 `pipeline`（常规）或 `vlm-http-client`（VLM 高精度），也支持 `hybrid-http-client`、`vlm-auto-engine` 和 `hybrid-auto-engine`。
- `apiUrl`：本地或远程 MinerU 服务地址（`mode` 为 `local` 时必需）。
- `command`：本地 MinerU 命令路径，仅用于 `mode: cli`；`mode: local` 需要可用的 HTTP `apiUrl`。
- `method`：解析方案，`auto`、`txt` 或 `ocr`。
- `modelVersion`：官方 API 云端模型版本，`vlm`（高精度）或 `pipeline`（常规），仅 `mode` 为 `official` 时生效。
- `apiTokenEnv`：官方 API Token 或环境变量名，仅 `mode` 为 `official` 时生效。
- `formula`、`table`、`imageAnalysis`：公式、表格和图片分析开关。

### AI 服务

AI 服务只用于生成阅读材料（摘要、术语表、问答），不生成全文译文；中英对照阅读由配对的双语 PDF 承担。

```yaml
translation:
  provider: openai-compatible
  preset: deepseek
  model: deepseek-v4-flash
  baseUrl: https://api.deepseek.com
  apiKeyEnv: DEEPSEEK_API_KEY
```

- `provider`：模型调用协议，支持 `openai-compatible` 或 `ollama`。
- `preset`：OpenAI 兼容服务预设，支持 `deepseek`、`siliconflow`、`cloudflare`、`openai`、`openrouter` 或 `custom`。
- `fallback`：可选，备用 AI 服务，主服务调用失败时自动切换。

SiliconFlow、DeepSeek、Cloudflare Workers AI、OpenAI 和 OpenRouter 共用 OpenAI 兼容客户端，只需配置对应的模型、Base URL 和 API Key。旧配置中的 `provider: deepseek` 会自动迁移。

Cloudflare Workers AI 示例：

```yaml
translation:
  provider: openai-compatible
  preset: cloudflare
  model: "@cf/qwen/qwen3-30b-a3b-fp8"
  baseUrl: https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1
  apiKeyEnv: CLOUDFLARE_API_TOKEN
```

如果使用 DeepSeek，推荐通过环境变量提供密钥：

```bash
export DEEPSEEK_API_KEY=sk-...
```

如果使用 Ollama，`baseUrl` 通常是：

```text
http://127.0.0.1:11434
```

### 任务管理

```yaml
tasks:
  stateDir: .pipeline/tasks
  inboxDir: .pipeline/inbox
  concurrency: 3
  watchPollIntervalMs: 5000
```

- `stateDir`：任务状态持久化目录。
- `inboxDir`：`watch` 模式的监听目录，新 PDF 放入即自动处理。
- `concurrency`：批量处理最大并发数。
- `watchPollIntervalMs`：`watch` 模式轮询间隔（毫秒）。

### 阅读材料

```yaml
readingAssets:
  enabled: true
  summaryFileName: 摘要.md
  termsFileName: 术语表.md
  qaFileName: 问答.md
  maxSourceChars: 50000
  maxRetries: 3
  systemPrompt: '你是严谨的论文阅读助手...'
```

- `enabled`：是否生成阅读材料。
- `systemPrompt`：自定义阅读材料提示词，按需修改。

启用后会额外生成摘要、术语表和问答（均为简体中文，术语表保留英文术语），这些内容会调用已配置的 AI 服务。

### Zotero 与知识网络

```yaml
zotero:
  # Zotero 数据目录下的 storage 目录，留空则跳过双语配对
  storageDir: /path/to/Zotero/data/storage

pairing:
  enabled: true
  markers: [side_by_side, dual, cut, compare, 双语, 对照, bilingual, zh]
  minScore: 0.5

glossary:
  enabled: true
  dirName: Glossary

references:
  dirName: 参考文献

mocs:
  enabled: true
  allPapersEnabled: true
  allPapersFileName: 全部文献 MOC
  definitions:
    - name: 检索增强生成
      keywords: [RAG, retrieval]

graphColors:
  enabled: true
  writeNoteFileName: 图谱配色说明.md
```

- `zotero.storageDir`：Zotero 数据目录下的 `storage` 子目录。上传原文 PDF 时，程序会在其中扫描一级子目录，寻找文件名带标记（如 PDF2ZH 生成的 `-side_by_side`）的对照 PDF，一并复制进论文目录；上传的是双语 PDF 时自动与原文交换角色。直接平铺在 `storage` 根目录的 PDF 不会被扫描。
- `pairing.markers`：双语 PDF 文件名标记，命中任一即认为是对照版；`minScore` 是文件名相似度阈值（0-1）。
- `glossary`：把术语表中的概念写成独立笔记（frontmatter 带 `类型: glossary`），多篇论文共享同一概念笔记，形成反链聚合。
- `references`：为解析出的每条参考文献生成桩笔记（frontmatter 带 `类型: 参考文献`），作为引用双链的落点；`dirName` 是桩笔记目录（相对 `vault.documentDir`）。当某篇被引文献被真正导入时，标题高度相似的桩会自动合并进论文索引并删除（桩提升）。
- `mocs`：生成 Dataview 主题地图笔记；`definitions` 中关键词命中论文标题、关键词、领域或概念名即归入对应 MOC，索引页同时写入 `MOC` frontmatter。
- `graphColors`：向 `.obsidian/graph.json` 追加 Color Groups（蓝=论文、绿=概念、黄=主题地图），并首次写入配色说明笔记。

### 质量检查

```yaml
quality:
  reportFileName: report.json
```

- `reportFileName`：质量报告文件名，写入论文目录。

### 元数据

```yaml
metadata:
  enrichFromMarkdown: true
  online:
    enabled: true
    providers:
      - crossref
      - openalex
    email: your-email@example.com
  journalMetrics:
    sqlite:
      path: .pipeline/journal-metrics.sqlite
    easyScholar:
      enabled: true
      baseUrl: https://www.easyscholar.cc/open/getPublicationRank
      # API Key（直接填写时优先于下面的环境变量名）
      # secretKey: xxx
      secretKeyEnv: EASYSCHOLAR_SECRET_KEY
  overrides: {}
```

- `enrichFromMarkdown`：从 Markdown 正文启发式提取标题、作者、年份、DOI 等。
- `online`：通过 CrossRef 和 OpenAlex API 在线补全元数据。
- `journalMetrics`：期刊指标补全（影响因子、五年影响因子、JCI、JCR 分区、中科院分区）。按「本地 SQLite 缓存 → EasyScholar API」的顺序取值，EasyScholar 结果会写回本地 SQLite，同一期刊只查一次。中文期刊的等级另用一行「中文收录」（北大核心 / CSSCI / CSCD / 科技核心，有值才输出）体现，因为这些指标都是 SCI 口径、不覆盖中文刊。
- `journalMetrics.easyScholar`：调用 EasyScholar 查询期刊指标，需要密钥——直接填 `secretKey`，或用环境变量名 `secretKeyEnv`（环境变量里放 Key 原文，配置里只写变量名）。没有密钥且本地缓存、手动覆盖中也无值时，这几行会显示「未获取」。
- `overrides`：按论文 slug 手动覆盖元数据字段。

### Obsidian

```yaml
obsidian:
  autoLink:
    enabled: true
    scanDirs: []
    excludeDirs:
      - .obsidian
      - .trash
    minAliasLength: 4
    maxLinksPerNote: 30
  database:
    enabled: true
    fileName: 数据库.base
```

`autoLink` 会扫描 Vault 中已有笔记，自动为正文中的已知概念创建 WikiLink。

`database` 会生成 Obsidian Bases 数据库文件。

## 处理流水线

每篇 PDF 会经过以下阶段：

```text
upload -> pair -> mineru -> normalize -> obsidian_export -> quality_check
```

含义：

- `upload`：检查输入路径是否为文件。
- `pair`：在 Zotero storage 中寻找中英对照 PDF（可配置关闭），确定有效原文后计算文件哈希。
- `mineru`：调用 MinerU 解析 PDF。
- `normalize`：整理 Markdown、图片路径和论文基础信息。
- `obsidian_export`：写入 Vault，生成索引、术语概念笔记、MOC 与图谱配色。
- `quality_check`：检查产物质量并写出报告。

## 输出产物

一次成功导入通常会生成：

```text
<vault>/<documentDir>/<paper-slug>/
  <paper-slug>.original.md
  <paper-slug>.index.md
  <原 PDF 名>.pdf
  <原 PDF 名>-双语.pdf     # 配对到的中英对照 PDF（可选）
  摘要.md
  术语表.md
  问答.md
  report.json
  images/
```

如果启用 Bases，还会生成：

```text
<vault>/<documentDir>/数据库.base
```

产物说明：

- `*.original.md`：原文 Markdown。
- `*.index.md`：论文索引页，包含元信息、原文与双语 PDF 链接、阅读材料、MOC 归类和自动关联。
- `*.pdf` / `*-双语.pdf`：原文 PDF 与配对的中英对照 PDF。
- `摘要.md`：核心观点摘要（中文）。
- `术语表.md`：术语（保留英文原文）、中文译名、上下文解释与 `[[概念名]]` 链接。
- `问答.md`：面向复习的中文问答，按第一性原理五维拆解（Task/Challenge/Insight & Novelty/局限与选题/思路追溯）并附 3 条记忆问答。
- `report.json`：质量检查报告。
- `images/`：从 PDF 中提取并改写链接后的图片资源。

启用知识网络后还会生成：

```text
<vault>/<glossary.dirName>/<概念名>.md             # 术语概念笔记（多篇论文共享，反链聚合）
<vault>/<documentDir>/<references.dirName>/<文献标题 slug>.md  # 参考文献桩笔记（引用双链落点）
<vault>/<documentDir>/<MOC 名> MOC.md              # Dataview 主题地图笔记
<vault>/图谱配色说明.md                             # 图谱配色说明（仅首次）
```

## Monorepo 结构

```text
apps/
  cli/             # 命令行入口
  desktop-web/     # 本地 Web 工作台

packages/
  core/            # 配置、Markdown、元数据、Obsidian、质量报告、阅读材料、存储和工具
  providers/       # DeepSeek、Ollama 等 Provider
  pipeline/        # PDF 导入主流水线
  tasks/           # 任务状态、批量执行、监听导入、重试和任务事件协议

docs/              # 项目文档
```

## 开发文档

- [Obsidian 后处理技术说明](docs/obsidian-post-processing.md)：引用上标规范化、正文自动双链、阅读材料生成与修复脚本的设计说明。

## 开发命令

构建共享包：

```bash
pnpm build:packages
```

启动 CLI 开发命令：

```bash
pnpm dev:cli --help
```

启动本地 Web：

```bash
pnpm dev:oss
```

构建 CLI：

```bash
pnpm build:cli
```

构建本地 Web：

```bash
pnpm build:oss
```

## 数据与缓存目录

默认运行过程中会产生以下本地目录或文件：

常见目录如下（实际值以配置为准）：

```text
.pipeline/
  mineru/
  tasks/
  inbox/
  core-assets-cache/          # 代码默认；配置示例使用 reading-assets-cache/
  core-cache/                 # 代码默认；配置示例使用 metadata-cache/
  desktop-web/
    uploads/
    tasks/tasks.json
```

这些目录用于解析中间产物、任务状态、缓存和本地上传文件，不应提交到 Git。大多数相对路径按进程工作目录解析；通过 `pnpm --filter` 启动 Web 时，核心缓存可能出现在 `apps/desktop-web/.pipeline/` 下。Web 上传文件和任务索引由 `apps/desktop-web/lib/paths.ts` 固定到仓库根目录的 `.pipeline/desktop-web/`。

## 常见问题

### 配置文件找不到

确认当前目录存在：

```text
pdf2obsidian.config.yaml
```

或者通过 `--config` / `PDF2OBSIDIAN_CONFIG` 指定路径。

### AI 服务报 API Key 错误

检查配置中的 `translation.apiKeyEnv`，并确认环境变量已设置：

```bash
test -n "$DEEPSEEK_API_KEY" && echo "DEEPSEEK_API_KEY 已设置"
```

### Ollama 无法连接

确认 Ollama 服务已启动，并且 `translation.baseUrl` 指向正确地址：

```text
http://127.0.0.1:11434
```

### 元数据补全失败

可以先关闭在线补全：

```yaml
metadata:
  online:
    enabled: false
```

也可以检查网络、CrossRef/OpenAlex 请求限制和 `metadata.online.email`。

### Obsidian 中图片不显示

检查：

- `vault.path` 是否正确。
- `vault.documentDir` 是否在目标 Vault 内。
- `vault.imageDirName` 是否与产物中的图片路径一致。
- MinerU 是否成功提取图片。

## 致谢

感谢 [MinerU](https://github.com/opendatalab/MinerU) 和 [EasyScholar](https://www.easyscholar.cc/) 为本项目提供免费的 API 服务支持。

## License

本项目基于 [MIT License](LICENSE) 开源。
