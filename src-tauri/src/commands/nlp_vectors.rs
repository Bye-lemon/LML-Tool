//! Embedded exact search, versioned tables and reproducible encoding contracts.
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{path::Path, sync::Once, time::Instant};
pub(super) const MAX_ROWS: usize = 5000;
const MAX_STATE_BYTES: usize = 20 * 1024 * 1024;
static EXTENSION: Once = Once::new();

#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VectorRow {
    pub line: usize,
    pub text: String,
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub document_id: Option<String>,
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub metadata: Map<String, Value>,
    pub tokens: usize,
    pub used_tokens: usize,
    pub vector: Vec<f32>,
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub model: String,
    pub revision: String,
    pub dimensions: usize,
    pub count: usize,
    pub created_at: String,
    pub truncated: usize,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embedding_config: Option<Value>,
}
#[derive(Serialize, Deserialize, specta::Type)]
pub struct VectorDataset {
    pub collection: Collection,
    pub rows: Vec<VectorRow>,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VectorPage {
    pub collection: Collection,
    pub rows: Vec<VectorRow>,
    pub next_offset: Option<usize>,
    pub snapshot: String,
}
#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateCollection {
    pub name: String,
    pub model: String,
    pub revision: String,
    pub source: String,
    pub rows: Vec<VectorRow>,
    pub fingerprint: String,
    #[serde(default)]
    pub embedding_config: Option<Value>,
}
#[derive(Deserialize, specta::Type)]
pub struct VectorFilter {
    pub field: String,
    pub value: Value,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub rank: usize,
    pub line: usize,
    pub text: String,
    pub label: Option<String>,
    pub score: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document_id: Option<String>,
    #[serde(skip_serializing_if = "Map::is_empty")]
    pub metadata: Map<String, Value>,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<SearchHit>,
    pub searched: usize,
    pub search_ms: f64,
}

pub(super) fn connect_at(path: &Path) -> Result<Connection, String> {
    // SAFETY: `sqlite_vec::sqlite3_vec_init` has the exact SQLite extension entry-point ABI required by `sqlite3_auto_extension`.
    EXTENSION.call_once(|| unsafe {
        rusqlite::ffi::sqlite3_auto_extension(Some(std::mem::transmute::<
            *const (),
            unsafe extern "C" fn(
                *mut rusqlite::ffi::sqlite3,
                *mut *mut std::ffi::c_char,
                *const rusqlite::ffi::sqlite3_api_routines,
            ) -> std::ffi::c_int,
        >(
            sqlite_vec::sqlite3_vec_init as *const ()
        )));
    });
    let mut conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(10))
        .map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA foreign_keys=ON;")
        .map_err(|e| e.to_string())?;
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if version > 2 {
        return Err("向量库由更新版本程序创建，请升级后打开".into());
    }
    if version < 2 {
        // Copy once transactionally. Keep the v1 table intact as a rollback backup.
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS embedding_collections (id TEXT PRIMARY KEY, manifest TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS embedding_rows_v2 (
                collection_id TEXT NOT NULL REFERENCES embedding_collections(id) ON DELETE CASCADE,
                line INTEGER NOT NULL,text TEXT NOT NULL,label TEXT,tokens INTEGER NOT NULL,used_tokens INTEGER NOT NULL,
                vector BLOB NOT NULL CHECK(typeof(vector)='blob' AND length(vector) BETWEEN 8 AND 16384 AND length(vector)%4=0),
                external_id TEXT,document_id TEXT,metadata TEXT NOT NULL DEFAULT '{}',PRIMARY KEY(collection_id,line));
            CREATE TABLE IF NOT EXISTS embedding_experiment_state (key TEXT PRIMARY KEY,value TEXT NOT NULL);").map_err(|e| e.to_string())?;
        let legacy: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='embedding_rows')", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        if legacy {
            tx.execute_batch("INSERT OR IGNORE INTO embedding_rows_v2(collection_id,line,text,label,tokens,used_tokens,vector) SELECT collection_id,line,text,label,tokens,used_tokens,vector FROM embedding_rows;").map_err(|e| e.to_string())?;
            let missing: usize = tx.query_row("SELECT count(*) FROM embedding_rows a LEFT JOIN embedding_rows_v2 b ON a.collection_id=b.collection_id AND a.line=b.line WHERE b.line IS NULL OR a.vector!=b.vector OR a.text!=b.text OR a.label IS NOT b.label OR a.tokens!=b.tokens OR a.used_tokens!=b.used_tokens", [], |r| r.get::<_, i64>(0).map(|value| value as usize)).map_err(|e| e.to_string())?;
            if missing != 0 {
                return Err("旧向量库迁移校验失败，已回滚；原始数据未改动".into());
            }
        }
        tx.execute_batch("PRAGMA user_version=2;")
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
    }
    let _: String = conn
        .query_row("SELECT vec_version()", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    Ok(conn)
}
fn connect() -> Result<Connection, String> {
    let root = crate::paths::config_dir();
    super::nlp_embedding::regular(&root)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    for suffix in ["", "-journal", "-wal", "-shm"] {
        super::nlp_embedding::regular(&root.join(format!("nlp-vectors.sqlite3{suffix}")))?;
    }
    connect_at(&root.join("nlp-vectors.sqlite3"))
}
fn blob(vector: &[f32]) -> Vec<u8> {
    vector.iter().flat_map(|x| x.to_le_bytes()).collect()
}
fn decode(bytes: &[u8]) -> Vec<f32> {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| f32::from_le_bytes(*c))
        .collect()
}
fn normalized(vector: &[f32], dimensions: usize) -> Result<Vec<f32>, String> {
    if !(2..=4096).contains(&dimensions)
        || vector.len() != dimensions
        || vector.iter().any(|v| !v.is_finite())
    {
        return Err(format!(
            "向量必须为 {dimensions} 维有限数值，支持 2–4096 维"
        ));
    }
    let norm = vector
        .iter()
        .map(|x| (*x as f64).powi(2))
        .sum::<f64>()
        .sqrt();
    if norm < 1e-12 {
        return Err("不能保存或检索零向量".into());
    }
    Ok(vector.iter().map(|v| (*v as f64 / norm) as f32).collect())
}
fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.chars().count() <= 64
        && !["__proto__", "constructor", "prototype"].contains(&key)
        && !key.chars().any(|c| c.is_control() || c == '"' || c == '\\')
}
fn valid_scalar(value: &Value) -> bool {
    match value {
        Value::Null | Value::Bool(_) | Value::Number(_) => true,
        Value::String(s) => s.len() <= 2048,
        _ => false,
    }
}
fn validate_metadata(metadata: &Map<String, Value>) -> Result<String, String> {
    let encoded = serde_json::to_string(metadata).map_err(|e| e.to_string())?;
    if metadata.len() > 64
        || encoded.len() > 16384
        || metadata
            .iter()
            .any(|(k, v)| !valid_key(k) || !valid_scalar(v))
    {
        return Err(
            "元数据最多 64 个安全标量字段、16 KiB；字段名最多 64 字符，文本值最多 2048 字节".into(),
        );
    }
    Ok(encoded)
}
fn create(conn: &mut Connection, input: CreateCollection) -> Result<Collection, String> {
    let spec = super::nlp_embedding_registry::model_spec(&input.model)?;
    let config = serde_json::to_value(&spec).map_err(|e| e.to_string())?;
    create_with_contract(
        conn,
        input,
        &spec.revision,
        spec.dimensions,
        spec.max_tokens,
        &spec.fingerprint,
        config,
    )
}
fn create_with_contract(
    conn: &mut Connection,
    input: CreateCollection,
    revision: &str,
    dimensions: usize,
    max_tokens: usize,
    fingerprint: &str,
    config: Value,
) -> Result<Collection, String> {
    if input.name.trim().is_empty() || input.name.len() > 240 || input.source.len() > 512 {
        return Err("请输入不超过 240 字节的库名称；来源最多 512 字节".into());
    }
    if input.revision != revision || input.fingerprint != fingerprint {
        return Err("模型版本或编码配置指纹不匹配，请重新向量化".into());
    }
    if input
        .embedding_config
        .as_ref()
        .is_some_and(|c| c != &config)
    {
        return Err("模型编码配置与本地注册信息不一致".into());
    }
    if input.rows.is_empty() || input.rows.len() > MAX_ROWS {
        return Err("每个向量库需包含 1–5000 条语料".into());
    }
    let mut total = 0;
    let mut metadata_total = 0;
    let mut lines = std::collections::HashSet::new();
    let mut ids = std::collections::HashSet::new();
    for row in &input.rows {
        total += row.text.len();
        metadata_total += validate_metadata(&row.metadata)?.len();
        if row.line == 0
            || !lines.insert(row.line)
            || row.text.trim().is_empty()
            || row.text.len() > 65536
            || [&row.label, &row.id, &row.document_id].iter().any(|x| {
                x.as_ref()
                    .is_some_and(|s| s.len() > 512 || s.trim().is_empty())
            })
            || row.id.as_ref().is_some_and(|id| !ids.insert(id.clone()))
            || row.used_tokens == 0
            || row.used_tokens > row.tokens
            || row.used_tokens > max_tokens
        {
            return Err("语料行号、文本、唯一 ID、标签或 Token 记录无效".into());
        }
        normalized(&row.vector, dimensions)?;
    }
    if total > 8 * 1024 * 1024 || metadata_total > 8 * 1024 * 1024 {
        return Err("语料或元数据总量超过 8 MiB".into());
    }
    let collection = Collection {
        id: format!("{:032x}", rand::random::<u128>()),
        name: input.name.trim().into(),
        model: input.model,
        revision: input.revision,
        dimensions,
        count: input.rows.len(),
        created_at: chrono::Utc::now().to_rfc3339(),
        truncated: input
            .rows
            .iter()
            .filter(|r| r.tokens > r.used_tokens)
            .count(),
        source: input.source,
        fingerprint: Some(fingerprint.into()),
        embedding_config: Some(config),
    };
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO embedding_collections VALUES (?1,?2)",
        params![
            collection.id,
            serde_json::to_string(&collection).map_err(|e| e.to_string())?
        ],
    )
    .map_err(|e| e.to_string())?;
    {
        let mut insert = tx
            .prepare("INSERT INTO embedding_rows_v2 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)")
            .map_err(|e| e.to_string())?;
        for row in input.rows {
            insert
                .execute(params![
                    collection.id,
                    row.line as i64,
                    row.text,
                    row.label,
                    row.tokens as i64,
                    row.used_tokens as i64,
                    blob(&normalized(&row.vector, dimensions)?),
                    row.id,
                    row.document_id,
                    validate_metadata(&row.metadata)?
                ])
                .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(collection)
}
fn manifest(conn: &Connection, id: &str) -> Result<Collection, String> {
    let value: String = conn
        .query_row(
            "SELECT manifest FROM embedding_collections WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .map_err(|_| "向量库不存在或已删除".to_owned())?;
    serde_json::from_str(&value).map_err(|e| e.to_string())
}
pub(super) fn read(conn: &Connection, id: &str) -> Result<VectorDataset, String> {
    let collection = manifest(conn, id)?;
    let rows = read_rows(conn, id, 0, MAX_ROWS + 1)?;
    if rows.len() != collection.count || rows.len() > MAX_ROWS {
        return Err("向量库记录数量校验失败".into());
    }
    for row in &rows {
        normalized(&row.vector, collection.dimensions)?;
        validate_metadata(&row.metadata)?;
    }
    Ok(VectorDataset { collection, rows })
}
fn read_rows(
    conn: &Connection,
    id: &str,
    offset: usize,
    limit: usize,
) -> Result<Vec<VectorRow>, String> {
    let mut stmt=conn.prepare("SELECT line,text,label,tokens,used_tokens,vector,external_id,document_id,metadata FROM embedding_rows_v2 WHERE collection_id=?1 ORDER BY line LIMIT ?2 OFFSET ?3").map_err(|e|e.to_string())?;
    let rows = stmt
        .query_map(params![id, limit as i64, offset as i64], |r| {
            let raw: String = r.get(8)?;
            let metadata = serde_json::from_str(&raw).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    8,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?;
            Ok(VectorRow {
                line: r.get::<_, i64>(0)? as usize,
                text: r.get(1)?,
                label: r.get(2)?,
                tokens: r.get::<_, i64>(3)? as usize,
                used_tokens: r.get::<_, i64>(4)? as usize,
                vector: decode(&r.get::<_, Vec<u8>>(5)?),
                id: r.get(6)?,
                document_id: r.get(7)?,
                metadata,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}
fn read_page(
    conn: &Connection,
    id: &str,
    offset: usize,
    expected_snapshot: Option<&str>,
) -> Result<VectorPage, String> {
    use sha2::{Digest, Sha256};
    // Collections are immutable once created. Keep manifest and rows on one SQLite snapshot.
    let transaction = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let collection = manifest(&transaction, id)?;
    if collection.count > MAX_ROWS || offset > collection.count {
        return Err("向量分页范围无效".into());
    }
    let snapshot = format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(
            serde_json::to_vec(&collection).map_err(|e| e.to_string())?
        ))
    );
    if expected_snapshot.is_some_and(|expected| expected != snapshot) {
        return Err("向量库已变化，请重新加载".into());
    }
    let mut rows = Vec::new();
    let mut bytes = 0;
    for row in read_rows(&transaction, id, offset, 64)? {
        normalized(&row.vector, collection.dimensions)?;
        validate_metadata(&row.metadata)?;
        let size = serde_json::to_vec(&row).map_err(|e| e.to_string())?.len();
        // Single large rows remain intact; normal pages stay near one MiB.
        if !rows.is_empty() && bytes + size > 1024 * 1024 {
            break;
        }
        bytes += size;
        rows.push(row);
    }
    if rows.is_empty() && offset < collection.count {
        return Err("向量库记录数量校验失败".into());
    }
    let next = offset + rows.len();
    let next_offset = (next < collection.count).then_some(next);
    transaction.commit().map_err(|e| e.to_string())?;
    Ok(VectorPage {
        collection,
        rows,
        next_offset,
        snapshot,
    })
}

#[tauri::command]
pub async fn nlp_vector_page(
    id: String,
    offset: usize,
    snapshot: Option<String>,
) -> Result<VectorPage, crate::error::AppError> {
    nlp_vector_page_cmd_inner(id, offset, snapshot)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_vector_page_cmd_inner(
    id: String,
    offset: usize,
    snapshot: Option<String>,
) -> Result<VectorPage, String> {
    crate::blocking::run(move || read_page(&connect()?, &id, offset, snapshot.as_deref())).await?
}
pub(super) fn read_store(id: &str) -> Result<VectorDataset, String> {
    read(&connect()?, id)
}

#[tauri::command]
pub async fn nlp_vector_list() -> Result<Vec<Collection>, crate::error::AppError> {
    nlp_vector_list_cmd_inner()
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_vector_list_cmd_inner() -> Result<Vec<Collection>, String> {
    crate::blocking::run(|| {
        let conn = connect()?;
        let mut stmt = conn
            .prepare("SELECT manifest FROM embedding_collections ORDER BY rowid DESC")
            .map_err(|e| e.to_string())?;
        let values = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        values
            .iter()
            .map(|s| serde_json::from_str(s).map_err(|e| e.to_string()))
            .collect()
    })
    .await?
}
#[tauri::command]
pub async fn nlp_vector_create(
    input: CreateCollection,
) -> Result<Collection, crate::error::AppError> {
    nlp_vector_create_cmd_inner(input)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_vector_create_cmd_inner(input: CreateCollection) -> Result<Collection, String> {
    crate::blocking::run(move || create(&mut connect()?, input)).await?
}
#[tauri::command]
pub async fn nlp_vector_read(id: String) -> Result<VectorDataset, crate::error::AppError> {
    nlp_vector_read_cmd_inner(id)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_vector_read_cmd_inner(id: String) -> Result<VectorDataset, String> {
    crate::blocking::run(move || read_store(&id)).await?
}
pub(super) fn check_query_contract(
    collection: &Collection,
    model: &str,
    revision: &str,
    fingerprint: Option<&str>,
    current_fingerprint: &str,
) -> Result<(), String> {
    if collection.model != model || collection.revision != revision {
        return Err("Query 与向量库的模型和版本必须一致".into());
    }
    let Some(expected) = collection.fingerprint.as_deref() else {
        return Err("向量库缺少编码配置指纹，请重新建库".into());
    };
    if fingerprint != Some(expected) || expected != current_fingerprint {
        return Err("Query 编码配置指纹与向量库不一致，请重新建库".into());
    }
    Ok(())
}
fn search(
    conn: &Connection,
    collection: &Collection,
    vector: &[f32],
    top_k: usize,
    threshold: f64,
    label: Option<String>,
    filter: Option<VectorFilter>,
) -> Result<SearchResult, String> {
    if !(1..=100).contains(&top_k) || !threshold.is_finite() || !(-1.0..=1.0).contains(&threshold) {
        return Err("Top-K 为 1–100，余弦阈值为 -1 至 1".into());
    }
    let vector = blob(&normalized(vector, collection.dimensions)?);
    let (field, path, value) = if let Some(filter) = filter {
        let field = if filter.field == "document_id" {
            "documentId".to_owned()
        } else {
            filter.field
        };
        let key = field.strip_prefix("metadata.").unwrap_or(&field);
        if !valid_key(key) || !valid_scalar(&filter.value) {
            return Err("过滤字段或值无效；仅支持单个标量字段精确匹配".into());
        }
        (
            Some(field.clone()),
            format!("$.\"{key}\""),
            filter.value.to_string(),
        )
    } else {
        (None, String::new(), "null".to_owned())
    };
    let start = Instant::now();
    // Preserve scalar types: true differs from 1; absent keys do not match explicit null.
    let predicate="collection_id=?1 AND (?3 IS NULL OR label=?3) AND (?6 IS NULL OR CASE ?6 WHEN 'label' THEN label IS json_extract(?8,'$') WHEN 'documentId' THEN document_id IS json_extract(?8,'$') WHEN 'id' THEN external_id IS json_extract(?8,'$') ELSE json_type(metadata,?7)=json_type(?8,'$') AND json_extract(metadata,?7) IS json_extract(?8,'$') END)";
    let count_sql=format!("SELECT count(*) FROM embedding_rows_v2 WHERE {predicate} AND ?2 IS NOT NULL AND ?4 IS NOT NULL AND ?5 IS NOT NULL");
    let searched = conn
        .query_row(
            &count_sql,
            params![
                collection.id,
                vector,
                label,
                threshold,
                top_k as i64,
                field,
                path,
                value
            ],
            |r| r.get::<_, i64>(0).map(|value| value as usize),
        )
        .map_err(|e| e.to_string())?;
    let sql=format!("SELECT line,text,label,max(-1.0,min(1.0,1.0-vec_distance_cosine(vector,?2))) AS score,external_id,document_id,metadata FROM embedding_rows_v2 WHERE {predicate} AND score>=?4 ORDER BY score DESC,line ASC LIMIT ?5");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let mut hits = stmt
        .query_map(
            params![
                collection.id,
                vector,
                label,
                threshold,
                top_k as i64,
                field,
                path,
                value
            ],
            |r| {
                let raw: String = r.get(6)?;
                let metadata = serde_json::from_str(&raw).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        6,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?;
                Ok(SearchHit {
                    rank: 0,
                    line: r.get::<_, i64>(0)? as usize,
                    text: r.get(1)?,
                    label: r.get(2)?,
                    score: r.get(3)?,
                    id: r.get(4)?,
                    document_id: r.get(5)?,
                    metadata,
                })
            },
        )
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    for (i, hit) in hits.iter_mut().enumerate() {
        hit.rank = i + 1;
    }
    Ok(SearchResult {
        hits,
        searched,
        search_ms: start.elapsed().as_secs_f64() * 1000.,
    })
}
#[tauri::command]
// Keep the established flat IPC arguments compatible with existing callers.
#[allow(clippy::too_many_arguments)]
pub async fn nlp_vector_search(
    id: String,
    model: String,
    revision: String,
    vector: Vec<f32>,
    top_k: usize,
    threshold: f64,
    label: Option<String>,
    fingerprint: Option<String>,
    filter: Option<VectorFilter>,
) -> Result<SearchResult, crate::error::AppError> {
    crate::blocking::run(move || {
        let conn = connect()?;
        let collection = manifest(&conn, &id)?;
        let spec = super::nlp_embedding_registry::model_spec(&model)?;
        check_query_contract(
            &collection,
            &model,
            &revision,
            fingerprint.as_deref(),
            &spec.fingerprint,
        )?;
        if collection.dimensions != spec.dimensions {
            return Err("模型维度发生变化，请重新建库".into());
        }
        search(&conn, &collection, &vector, top_k, threshold, label, filter)
    })
    .await
    .map_err(crate::error::AppError::Internal)?
    .map_err(crate::error::AppError::InvalidInput)
}
#[tauri::command]
pub async fn nlp_vector_remove(
    id: String,
    expected_count: usize,
) -> Result<(), crate::error::AppError> {
    nlp_vector_remove_cmd_inner(id, expected_count)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_vector_remove_cmd_inner(id: String, expected_count: usize) -> Result<(), String> {
    crate::blocking::run(move || {
        let mut conn = connect()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let count: usize = tx
            .query_row(
                "SELECT count(*) FROM embedding_rows_v2 WHERE collection_id=?1",
                [&id],
                |r| r.get::<_, i64>(0).map(|value| value as usize),
            )
            .map_err(|e| e.to_string())?;
        if count != expected_count || count == 0 {
            return Err("向量库已变化，请重新确认删除范围".into());
        }
        tx.execute("DELETE FROM embedding_collections WHERE id=?1", [&id])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    })
    .await?
}
fn save_state(conn: &mut Connection, value: Value) -> Result<(), String> {
    if !value.is_object() {
        return Err("实验状态必须为 JSON 对象".into());
    }
    let encoded = serde_json::to_string(&value).map_err(|e| e.to_string())?;
    if encoded.len() > MAX_STATE_BYTES {
        return Err("实验历史超过 20 MiB，请导出并清理部分记录后重试".into());
    }
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO embedding_experiment_state(key,value) VALUES ('workspace',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[encoded]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}
fn load_state(conn: &Connection) -> Result<Value, String> {
    use rusqlite::OptionalExtension;
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM embedding_experiment_state WHERE key='workspace'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match value {
        Some(s) if s.len() <= MAX_STATE_BYTES => {
            serde_json::from_str(&s).map_err(|e| e.to_string())
        }
        Some(_) => Err("保存的实验历史超过容量限制".into()),
        None => Ok(Value::Null),
    }
}
#[tauri::command]
pub async fn nlp_vector_state_load() -> Result<Value, crate::error::AppError> {
    nlp_vector_state_load_cmd_inner()
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_vector_state_load_cmd_inner() -> Result<Value, String> {
    crate::blocking::run(|| load_state(&connect()?)).await?
}
#[tauri::command]
pub async fn nlp_vector_state_save(value: Value) -> Result<(), crate::error::AppError> {
    nlp_vector_state_save_cmd_inner(value)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_vector_state_save_cmd_inner(value: Value) -> Result<(), String> {
    crate::blocking::run(move || save_state(&mut connect()?, value)).await?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn input(dimensions: usize) -> CreateCollection {
        CreateCollection {
            name: "test".into(),
            model: "Xenova/all-MiniLM-L6-v2".into(),
            revision: "test-revision".into(),
            source: "test".into(),
            fingerprint: "test-fingerprint".into(),
            embedding_config: None,
            rows: (1..=3)
                .map(|line| {
                    let mut vector = vec![0.; dimensions];
                    vector[0] = if line == 3 { -1. } else { 1. };
                    VectorRow {
                        line,
                        text: format!("row {line}"),
                        label: Some(if line == 2 { "b" } else { "a" }.into()),
                        id: Some(format!("id-{line}")),
                        document_id: Some("document-one".into()),
                        metadata: json!({"year":2026,"reviewed":line==1,"nullable":null})
                            .as_object()
                            .unwrap()
                            .clone(),
                        tokens: 3,
                        used_tokens: 3,
                        vector,
                    }
                })
                .collect(),
        }
    }
    fn store(
        conn: &mut Connection,
        input: CreateCollection,
        dimensions: usize,
    ) -> Result<Collection, String> {
        create_with_contract(
            conn,
            input,
            "test-revision",
            dimensions,
            256,
            "test-fingerprint",
            json!({"pooling":"mean"}),
        )
    }
    #[test]
    fn variable_dimensions_metadata_and_atomic_storage() {
        for dimensions in [2, 384, 768, 4096] {
            let mut conn = connect_at(Path::new(":memory:")).unwrap();
            let collection = store(&mut conn, input(dimensions), dimensions).unwrap();
            let data = read(&conn, &collection.id).unwrap();
            assert_eq!(data.rows[0].vector.len(), dimensions);
            assert_eq!(data.rows[0].metadata["year"], 2026);
            let result = search(
                &conn,
                &collection,
                &data.rows[0].vector,
                10,
                -1.,
                None,
                None,
            )
            .unwrap();
            assert_eq!(
                result.hits.iter().map(|r| r.line).collect::<Vec<_>>(),
                vec![1, 2, 3]
            );
            assert!((result.hits[2].score + 1.).abs() < 1e-6);
            assert_eq!(
                search(
                    &conn,
                    &collection,
                    &data.rows[0].vector,
                    1,
                    0.,
                    Some("b".into()),
                    None
                )
                .unwrap()
                .hits[0]
                    .line,
                2
            );
            let filter = |field: &str, value: Value| {
                Some(VectorFilter {
                    field: field.into(),
                    value,
                })
            };
            assert_eq!(
                search(
                    &conn,
                    &collection,
                    &data.rows[0].vector,
                    10,
                    -1.,
                    None,
                    filter("metadata.reviewed", json!(true))
                )
                .unwrap()
                .searched,
                1
            );
            assert_eq!(
                search(
                    &conn,
                    &collection,
                    &data.rows[0].vector,
                    10,
                    -1.,
                    None,
                    filter("metadata.reviewed", json!(1))
                )
                .unwrap()
                .searched,
                0
            );
            assert_eq!(
                search(
                    &conn,
                    &collection,
                    &data.rows[0].vector,
                    10,
                    -1.,
                    None,
                    filter("metadata.nullable", Value::Null)
                )
                .unwrap()
                .searched,
                3
            );
            assert_eq!(
                search(
                    &conn,
                    &collection,
                    &data.rows[0].vector,
                    10,
                    -1.,
                    None,
                    filter("metadata.absent", Value::Null)
                )
                .unwrap()
                .searched,
                0
            );
            assert_eq!(
                search(
                    &conn,
                    &collection,
                    &data.rows[0].vector,
                    10,
                    -1.,
                    None,
                    filter("id", json!("id-3"))
                )
                .unwrap()
                .hits[0]
                    .line,
                3
            );
            assert!(search(&conn, &collection, &vec![0.; dimensions], 1, 0., None, None).is_err());
            let mut invalid = input(dimensions);
            invalid.rows[2].vector = vec![0.; dimensions];
            assert!(store(&mut conn, invalid, dimensions).is_err());
            let mut wrong = input(dimensions);
            wrong.fingerprint = "stale".into();
            assert!(store(&mut conn, wrong, dimensions).is_err());
            let mut wrong = input(dimensions);
            wrong.embedding_config = Some(json!({"pooling":"cls"}));
            assert!(store(&mut conn, wrong, dimensions).is_err());
            assert_eq!(
                conn.query_row("SELECT count(*) FROM embedding_collections", [], |r| r
                    .get::<_, i64>(0)
                    .map(|value| value as usize))
                    .unwrap(),
                1
            );
            conn.execute(
                "DELETE FROM embedding_collections WHERE id=?1",
                [&collection.id],
            )
            .unwrap();
            assert_eq!(
                conn.query_row("SELECT count(*) FROM embedding_rows_v2", [], |r| r
                    .get::<_, i64>(0)
                    .map(|value| value as usize))
                    .unwrap(),
                0
            );
        }
    }

    #[test]
    fn pages_bound_rows_and_validate_snapshot_and_offsets() {
        let mut conn = connect_at(Path::new(":memory:")).unwrap();
        let mut values = input(2);
        let template = values.rows[0].clone();
        values.rows = (1..=130)
            .map(|line| {
                let mut row = template.clone();
                row.line = line;
                row.id = Some(format!("row-{line}"));
                row
            })
            .collect();
        let collection = store(&mut conn, values, 2).unwrap();
        let first = read_page(&conn, &collection.id, 0, None).unwrap();
        assert_eq!(first.rows.len(), 64);
        assert_eq!(first.next_offset, Some(64));
        let second = read_page(&conn, &collection.id, 64, Some(&first.snapshot)).unwrap();
        assert_eq!(second.rows[0].line, 65);
        let last = read_page(&conn, &collection.id, 128, Some(&first.snapshot)).unwrap();
        assert_eq!(last.rows.len(), 2);
        assert_eq!(last.next_offset, None);
        assert!(read_page(&conn, &collection.id, 0, Some("old")).is_err());
        assert!(read_page(&conn, &collection.id, 131, None).is_err());
    }
    #[test]
    fn query_requires_current_encoding_fingerprint() {
        let mut conn = connect_at(Path::new(":memory:")).unwrap();
        let collection = store(&mut conn, input(2), 2).unwrap();
        assert!(check_query_contract(
            &collection,
            &collection.model,
            &collection.revision,
            None,
            "test-fingerprint"
        )
        .is_err());
        assert!(check_query_contract(
            &collection,
            &collection.model,
            &collection.revision,
            Some("wrong"),
            "test-fingerprint"
        )
        .is_err());
        assert!(check_query_contract(
            &collection,
            &collection.model,
            &collection.revision,
            Some("test-fingerprint"),
            "changed-runtime"
        )
        .is_err());
        assert!(check_query_contract(
            &collection,
            &collection.model,
            &collection.revision,
            Some("test-fingerprint"),
            "test-fingerprint"
        )
        .is_ok());
        let mut unversioned = collection.clone();
        unversioned.fingerprint = None;
        assert!(check_query_contract(
            &unversioned,
            &unversioned.model,
            &unversioned.revision,
            None,
            "test-fingerprint"
        )
        .is_err());
    }
    #[test]
    fn legacy_migration_preserves_original_and_is_idempotent() {
        let path = std::env::temp_dir().join(format!(
            "lml-vector-migration-{:x}.sqlite3",
            rand::random::<u64>()
        ));
        let original = Connection::open(&path).unwrap();
        original.execute_batch("CREATE TABLE embedding_collections(id TEXT PRIMARY KEY,manifest TEXT NOT NULL); CREATE TABLE embedding_rows(collection_id TEXT,line INTEGER,text TEXT,label TEXT,tokens INTEGER,used_tokens INTEGER,vector BLOB CHECK(length(vector)=1536),PRIMARY KEY(collection_id,line));").unwrap();
        let manifest = json!({"id":"legacy","name":"old","model":"Xenova/all-MiniLM-L6-v2","revision":"old","dimensions":384,"count":1,"createdAt":"old","truncated":0,"source":"old"});
        original
            .execute(
                "INSERT INTO embedding_collections VALUES ('legacy',?1)",
                [manifest.to_string()],
            )
            .unwrap();
        let mut vector = vec![0.; 384];
        vector[0] = 1.;
        original
            .execute(
                "INSERT INTO embedding_rows VALUES ('legacy',8,'original','group',2,2,?1)",
                [blob(&vector)],
            )
            .unwrap();
        drop(original);
        for _ in 0..2 {
            let conn = connect_at(&path).unwrap();
            let data = read(&conn, "legacy").unwrap();
            assert_eq!(data.rows[0].line, 8);
            assert_eq!(data.rows[0].vector, vector);
            assert!(data.collection.fingerprint.is_none());
            assert_eq!(
                conn.query_row("SELECT count(*) FROM embedding_rows", [], |r| r
                    .get::<_, i64>(0)
                    .map(|value| value as usize))
                    .unwrap(),
                1
            );
        }
    }
    #[test]
    fn experiment_state_survives_reopen_and_rejects_oversized_updates() {
        let path = std::env::temp_dir().join(format!(
            "lml-vector-state-{:x}.sqlite3",
            rand::random::<u64>()
        ));
        let mut conn = connect_at(&path).unwrap();
        assert!(load_state(&conn).unwrap().is_null());
        let state = json!({"version":1,"query":"保留输入","history":[{"rank":1}]});
        save_state(&mut conn, state.clone()).unwrap();
        assert!(save_state(&mut conn, json!({"tooLarge":"x".repeat(MAX_STATE_BYTES)})).is_err());
        assert_eq!(load_state(&conn).unwrap(), state);
        drop(conn);
        assert_eq!(load_state(&connect_at(&path).unwrap()).unwrap(), state);
    }
}
