import { join } from 'node:path';
import YAML from 'yaml';
import type { AppConfig } from '../config/types.js';
import { ensureDirectory, writeTextFile } from '../storage/file-system.js';

interface BaseFile {
  filters: string;
  properties: Record<string, { displayName: string }>;
  views: BaseView[];
}

interface BaseView {
  type: 'table';
  name: string;
  order: string[];
  sort?: Array<{
    property: string;
    direction: 'ASC' | 'DESC';
  }>;
  filters?: string;
}

export async function exportObsidianDatabase(config: AppConfig): Promise<string | undefined> {
  if (!config.obsidian.database.enabled) {
    return undefined;
  }

  const databasePath = join(config.vault.path, config.vault.documentDir, config.obsidian.database.fileName);
  await ensureDirectory(join(config.vault.path, config.vault.documentDir));
  await writeTextFile(databasePath, createBaseFile(config));
  return databasePath;
}

function createBaseFile(config: AppConfig): string {
  const base: BaseFile = {
    filters: `(类型 == "paper" || 类型 == "index") && file.inFolder("${config.vault.documentDir}")`,
    properties: {
      'file.name': { displayName: '名称' },
      标题: { displayName: '标题' },
      作者: { displayName: '作者' },
      年份: { displayName: '年份' },
      期刊: { displayName: '期刊' },
      DOI: { displayName: 'DOI' }
    },
    views: [
      {
        type: 'table',
        name: '论文',
        order: [
          'file.name',
          '标题',
          '年份',
          '期刊',
          '作者',
          'DOI'
        ],
        sort: [
          { property: '年份', direction: 'DESC' }
        ]
      },
      {
        type: 'table',
        name: '引用',
        order: [
          'file.name',
          '标题',
          '作者',
          '年份',
          'DOI'
        ],
        sort: [
          { property: '年份', direction: 'DESC' },
          { property: 'file.name', direction: 'ASC' }
        ]
      }
    ]
  };

  return `${YAML.stringify(base)}\n`;
}
