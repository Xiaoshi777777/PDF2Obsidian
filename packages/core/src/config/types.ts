export interface AppConfig {
  vault: VaultConfig;
  mineru: MineruConfig;
  /** AI 服务配置：阅读材料（摘要/术语表/问答）调用，保留 translation 段名避免配置迁移 */
  translation: TranslationConfig;
  tasks: TaskConfig;
  readingAssets: ReadingAssetsConfig;
  quality: QualityConfig;
  obsidian: ObsidianConfig;
  metadata: MetadataConfig;
  zotero: ZoteroConfig;
  pairing: PairingConfig;
  glossary: GlossaryConfig;
  references: ReferencesConfig;
  mocs: MocsConfig;
  graphColors: GraphColorsConfig;
}

export interface VaultConfig {
  path: string;
  documentDir: string;
  imageDirName: string;
}

export interface MineruConfig {
  command: string;
  outputDir: string;
  mode: 'cli' | 'local' | 'official';
  backend: 'pipeline' | 'vlm-http-client' | 'hybrid-http-client' | 'vlm-auto-engine' | 'hybrid-auto-engine';
  method?: 'auto' | 'txt' | 'ocr' | undefined;
  apiUrl?: string | undefined;
  apiTokenEnv?: string | undefined;
  modelVersion?: 'pipeline' | 'vlm' | undefined;
  modelSource?: string | undefined;
  formula?: boolean | undefined;
  table?: boolean | undefined;
  imageAnalysis?: boolean | undefined;
  allowLocalMode?: boolean | undefined;
}

export interface TranslationConfig {
  provider: TextGenerationProvider;
  preset?: AiServicePreset | undefined;
  model: string;
  baseUrl: string;
  apiKeyEnv?: string | undefined;
  apiKey?: string | undefined;
  /** 备用 AI 服务：主服务调用失败时自动切换，避免单点故障 */
  fallback?: FallbackTranslationConfig | undefined;
}

export interface FallbackTranslationConfig {
  provider?: TextGenerationProvider | undefined;
  preset?: AiServicePreset | undefined;
  model: string;
  baseUrl: string;
  apiKeyEnv?: string | undefined;
  apiKey?: string | undefined;
}

export type AiServicePreset = 'deepseek' | 'siliconflow' | 'cloudflare' | 'openai' | 'openrouter' | 'custom';

export interface TaskConfig {
  stateDir: string;
  inboxDir: string;
  concurrency: number;
  watchPollIntervalMs: number;
}

export interface QualityConfig {
  reportFileName: string;
}

export interface ReadingAssetsConfig {
  enabled: boolean;
  cacheDir: string;
  summaryFileName: string;
  termsFileName: string;
  qaFileName: string;
  maxSourceChars: number;
  maxRetries: number;
  systemPrompt: string;
}

export interface ObsidianConfig {
  autoLink: AutoLinkConfig;
  database: ObsidianDatabaseConfig;
}

export interface ZoteroConfig {
  /** Zotero 数据目录下的 storage 目录（每条文献一个子目录） */
  storageDir: string;
}

export interface PairingConfig {
  enabled: boolean;
  /** 双语 PDF 文件名标记，命中任一即认为是 PDF2ZH 产物 */
  markers: string[];
  /** 文件名相似度阈值（0-1），低于该值不采纳配对 */
  minScore: number;
}

export interface GlossaryConfig {
  enabled: boolean;
  /** 概念笔记目录，相对 vault 根 */
  dirName: string;
}

export interface ReferencesConfig {
  /** 参考文献桩笔记目录，相对 vault.documentDir */
  dirName: string;
}

export interface MocDefinition {
  name: string;
  keywords: string[];
}

export interface MocsConfig {
  enabled: boolean;
  allPapersEnabled: boolean;
  allPapersFileName: string;
  definitions: MocDefinition[];
}

export interface GraphColorsConfig {
  enabled: boolean;
  writeNoteFileName: string;
}

export interface AutoLinkConfig {
  enabled: boolean;
  scanDirs: string[];
  excludeDirs: string[];
  minAliasLength: number;
  maxLinksPerNote: number;
}

export interface ObsidianDatabaseConfig {
  enabled: boolean;
  fileName: string;
}

export interface MetadataConfig {
  enrichFromMarkdown: boolean;
  online: OnlineMetadataConfig;
  journalMetrics: JournalMetricsConfig;
  overrides: Record<string, PaperMetadataOverride>;
}

export interface OnlineMetadataConfig {
  enabled: boolean;
  providers: OnlineMetadataProvider[];
  timeoutMs: number;
  cacheDir: string;
  email?: string | undefined;
}

export type OnlineMetadataProvider = 'crossref' | 'openalex';

export interface JournalMetricsConfig {
  sqlite: JournalMetricsSqliteConfig;
  easyScholar: EasyScholarConfig;
}

export interface JournalMetricsSqliteConfig {
  path: string;
}

export interface EasyScholarConfig {
  enabled: boolean;
  baseUrl: string;
  secretKey?: string | undefined;
  secretKeyEnv?: string | undefined;
  timeoutMs: number;
}

export interface PaperMetadata {
  title: string;
  translatedTitle?: string | undefined;
  metadataSources?: string[] | undefined;
  aliases?: string[] | undefined;
  authors: string[];
  year?: number | undefined;
  venue?: string | undefined;
  journal?: string | undefined;
  publisher?: string | undefined;
  volume?: string | undefined;
  issue?: string | undefined;
  pages?: string | undefined;
  doi?: string | undefined;
  arxivId?: string | undefined;
  abstract?: string | undefined;
  keywords: string[];
  url?: string | undefined;
  openAccessUrl?: string | undefined;
  citationCount?: number | undefined;
  influentialCitationCount?: number | undefined;
  openAlexId?: string | undefined;
  semanticScholarId?: string | undefined;
  fieldsOfStudy?: string[] | undefined;
  impactFactor?: number | undefined;
  fiveYearImpactFactor?: number | undefined;
  jci?: number | undefined;
  jcrQuartile?: string | undefined;
  casQuartile?: string | undefined;
  easyScholarQueryTried?: string[] | undefined;
  easyScholarQueryMatched?: string | undefined;
  easyScholarRanks?: Record<string, string> | undefined;
  citeScore?: number | undefined;
  sjr?: number | undefined;
}

export type PaperMetadataOverride = Partial<Omit<PaperMetadata, 'title' | 'authors' | 'keywords'>> & {
  title?: string | undefined;
  authors?: string[] | undefined;
  keywords?: string[] | undefined;
};
import type { TextGenerationProvider } from '@pdf2obsidian/providers';
