import * as duckdb from "@duckdb/duckdb-wasm";
import wasmUrl from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";
import workerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";

export interface ParquetSqlResult {
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  elapsedMs: number;
}

const REGISTERED_FILE = "parquet_viewer_local_file.parquet";
const MAX_SQL_ROWS = 5001;
let database: duckdb.AsyncDuckDB | null = null;
let connection: duckdb.AsyncDuckDBConnection | null = null;
let databasePromise: Promise<void> | null = null;
let currentFile: File | null = null;

async function ensureDatabase() {
  if (!databasePromise) {
    databasePromise = (async () => {
      const bundle: duckdb.DuckDBBundles = { mvp: { mainModule: wasmUrl, mainWorker: workerUrl } };
      const selected = await duckdb.selectBundle(bundle);
      const worker = new Worker(selected.mainWorker!);
      const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
      await db.instantiate(selected.mainModule, selected.pthreadWorker);
      const conn = await db.connect();
      database = db;
      connection = conn;
    })();
  }
  await databasePromise;
  if (!database || !connection) throw new Error("DuckDB-Wasm 初始化失败。");
  return { database, connection };
}

function readOnlySelect(sql: string): string {
  const statement = sql.trim().replace(/;+\s*$/, "");
  if (!statement) throw new Error("请输入一条 SQL 查询。");
  if (statement.includes(";")) throw new Error("一次只执行一条 SQL 语句。");
  if (!/^(SELECT|WITH|EXPLAIN|DESCRIBE|DESC|SHOW)\b/i.test(statement)) {
    throw new Error("此窗口仅执行 SELECT、WITH、EXPLAIN、DESCRIBE 和 SHOW 查询。");
  }
  return statement;
}

export async function executeParquetSql(file: File, sql: string): Promise<ParquetSqlResult> {
  const start = performance.now();
  const statement = readOnlySelect(sql);
  const { database: db, connection: conn } = await ensureDatabase();
  if (currentFile !== file) {
    await conn.query("DROP VIEW IF EXISTS parquet_data");
    if (currentFile) await db.dropFile(REGISTERED_FILE).catch(() => undefined);
    await db.registerFileHandle(REGISTERED_FILE, file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
    await conn.query(`CREATE VIEW parquet_data AS SELECT * FROM read_parquet('${REGISTERED_FILE}')`);
    currentFile = file;
  }
  const query = /^(SELECT|WITH)\b/i.test(statement)
    ? `SELECT * FROM (${statement}) AS __parquet_viewer_result LIMIT ${MAX_SQL_ROWS}`
    : statement;
  const result = await conn.query(query);
  const columns = result.schema.fields.map((field) => field.name);
  const allRows = result.toArray().map((row) => row.toJSON() as Record<string, unknown>);
  const truncated = allRows.length >= MAX_SQL_ROWS;
  return {
    columns,
    rows: truncated ? allRows.slice(0, MAX_SQL_ROWS - 1) : allRows,
    truncated,
    elapsedMs: performance.now() - start,
  };
}
