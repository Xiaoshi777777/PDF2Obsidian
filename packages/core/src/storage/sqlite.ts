// node:sqlite 的共享加载器：本地期刊指标缓存（journal-metrics-store）与 Zotero 数据库读取都用它。
// node:sqlite 仅在 Node 22.5+ 可用，加载失败时功能整体降级为「跳过」，只在首次提示一次。

export interface SqliteStatement {
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
  run(...values: unknown[]): unknown;
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): void;
  close(): void;
}

export type SqliteDatabaseSyncConstructor = new (
  path: string,
  options?: { readOnly?: boolean }
) => SqliteDatabase;

export const SQLITE_UNAVAILABLE_MESSAGE = '当前 Node.js 运行环境不支持 node:sqlite，已跳过本地期刊指标相关功能';

let databaseSyncConstructor: SqliteDatabaseSyncConstructor | undefined;
let sqliteUnavailableWarned = false;

export async function getSqliteDatabaseSyncConstructor(): Promise<SqliteDatabaseSyncConstructor | undefined> {
  if (databaseSyncConstructor) {
    return databaseSyncConstructor;
  }

  try {
    const sqliteModule = await import('node:sqlite');
    databaseSyncConstructor = sqliteModule.DatabaseSync as SqliteDatabaseSyncConstructor;
    return databaseSyncConstructor;
  } catch (error) {
    if (!sqliteUnavailableWarned) {
      sqliteUnavailableWarned = true;
      console.warn(`[Core] ${SQLITE_UNAVAILABLE_MESSAGE}：${error instanceof Error ? error.message : String(error)}`);
    }
    return undefined;
  }
}
