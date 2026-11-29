export type ConfigData = Record<string, unknown>;
export type WorkflowMode = 'parse-only' | 'reading' | 'knowledge-base' | 'custom';

export interface SelectOption {
  value: string;
  label: string;
}

export interface StepProps {
  data: ConfigData;
  onChange: (path: string, value: unknown) => void;
}

export interface MocDefinitionInput {
  name: string;
  keywords: string[];
}

export const workflowModes: Array<{ mode: Exclude<WorkflowMode, 'custom'>; title: string; desc: string }> = [
  { mode: 'parse-only', title: '只解析论文', desc: '生成 Markdown、图片和索引，不调用 AI。' },
  { mode: 'reading', title: '解析 + 阅读材料', desc: '额外生成中文摘要、术语表和问答。' },
  { mode: 'knowledge-base', title: '全量知识库', desc: '启用元数据、双链、术语实体、MOC 与图谱配色。' }
];

export function getValue<T>(data: ConfigData, path: string, fallback: T): T {
  const value = path.split('.').reduce<unknown>((current, key) => isRecord(current) ? current[key] : undefined, data);
  return value === undefined || value === null ? fallback : value as T;
}

export function setNestedValue(data: ConfigData, path: string, value: unknown): ConfigData {
  const next = structuredClone(data);
  const keys = path.split('.');
  let cursor: ConfigData = next;
  for (const key of keys.slice(0, -1)) {
    if (!isRecord(cursor[key])) cursor[key] = {};
    cursor = cursor[key] as ConfigData;
  }
  cursor[keys[keys.length - 1] ?? path] = value;
  return next;
}

export function isRecord(value: unknown): value is ConfigData {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function applyWorkflowMode(
  mode: WorkflowMode,
  data: ConfigData,
  onChange: (path: string, value: unknown) => void
): void {
  const enableReading = mode === 'reading' || mode === 'knowledge-base';
  const enableKnowledgeBase = mode === 'knowledge-base';

  onChange('readingAssets.enabled', enableReading);
  onChange('pairing.enabled', enableKnowledgeBase);
  onChange('glossary.enabled', enableKnowledgeBase);
  onChange('mocs.enabled', enableKnowledgeBase);
  onChange('graphColors.enabled', enableKnowledgeBase);
  onChange('obsidian.autoLink.enabled', enableKnowledgeBase);
  onChange('obsidian.database.enabled', enableKnowledgeBase);
  onChange('metadata.online.enabled', enableKnowledgeBase);

  if (enableKnowledgeBase && getValue<string[]>(data, 'metadata.online.providers', []).length === 0) {
    onChange('metadata.online.providers', ['crossref', 'openalex']);
  }
}

export function getWorkflowMode(data: ConfigData): WorkflowMode {
  const readingAssetsEnabled = getValue(data, 'readingAssets.enabled', true);
  const pairingEnabled = getValue(data, 'pairing.enabled', true);
  const glossaryEnabled = getValue(data, 'glossary.enabled', true);
  const mocsEnabled = getValue(data, 'mocs.enabled', true);
  const graphColorsEnabled = getValue(data, 'graphColors.enabled', true);
  const metadataOnlineEnabled = getValue(data, 'metadata.online.enabled', false);
  const autoLinkEnabled = getValue(data, 'obsidian.autoLink.enabled', true);
  const databaseEnabled = getValue(data, 'obsidian.database.enabled', true);
  const knowledgeEnabled = metadataOnlineEnabled && autoLinkEnabled && databaseEnabled;

  if (!readingAssetsEnabled && !pairingEnabled && !glossaryEnabled && !mocsEnabled && !graphColorsEnabled && !knowledgeEnabled) return 'parse-only';
  if (readingAssetsEnabled && !pairingEnabled && !glossaryEnabled && !mocsEnabled && !graphColorsEnabled && !knowledgeEnabled) return 'reading';
  if (readingAssetsEnabled && pairingEnabled && glossaryEnabled && mocsEnabled && graphColorsEnabled && knowledgeEnabled) return 'knowledge-base';
  return 'custom';
}

export function getEnabledCapabilityLabels(data: ConfigData): string[] {
  const labels = ['PDF 解析', 'Obsidian 文件'];
  if (getValue(data, 'pairing.enabled', true)) labels.push('双语 PDF 配对');
  if (getValue(data, 'readingAssets.enabled', true)) labels.push('AI 阅读材料');
  if (getValue(data, 'glossary.enabled', true)) labels.push('术语实体化');
  if (getValue(data, 'mocs.enabled', true)) labels.push('MOC 知识地图');
  if (getValue(data, 'graphColors.enabled', true)) labels.push('图谱配色');
  if (getValue(data, 'metadata.online.enabled', false)) labels.push('在线元数据');
  if (getValue(data, 'obsidian.autoLink.enabled', true)) labels.push('自动双链');
  if (getValue(data, 'obsidian.database.enabled', true)) labels.push('Bases 数据库');
  return labels;
}

export function updateProvider(providers: string[], provider: 'crossref' | 'openalex', enabled: boolean): string[] {
  const next = new Set(providers.filter((item) => item === 'crossref' || item === 'openalex'));
  if (enabled) next.add(provider);
  else next.delete(provider);
  return Array.from(next);
}

export function getSupportedMineruBackend(value: string): string {
  return value === 'vlm-http-client' ? 'vlm-http-client' : 'pipeline';
}

/**
 * 解析 MOC 定义文本：每行「名称 | 关键词1,关键词2」，支持中文逗号，空行与 # 注释行忽略。
 */
export function parseMocDefinitions(text: string): MocDefinitionInput[] {
  const definitions: MocDefinitionInput[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const [name, keywordsPart] = line.split('|').map((part) => part.trim());
    if (!name) continue;
    const keywords = (keywordsPart ?? '')
      .split(/[,，]/)
      .map((keyword) => keyword.trim())
      .filter(Boolean);
    definitions.push({ name, keywords });
  }
  return definitions;
}

export function serializeMocDefinitions(definitions: MocDefinitionInput[]): string {
  return definitions
    .filter((item) => item.name.trim())
    .map((item) => `${item.name.trim()} | ${item.keywords.join(', ')}`)
    .join('\n');
}
