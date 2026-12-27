use super::{valid_id, with_queue, Queue};
use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    io::{BufReader, Cursor},
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Clone)]
pub struct ImageGenThumbnailSlots(Arc<tokio::sync::Semaphore>);

impl Default for ImageGenThumbnailSlots {
    fn default() -> Self {
        Self(Arc::new(tokio::sync::Semaphore::new(2)))
    }
}

const CACHE_BYTES: i64 = 64 * 1024 * 1024;

#[derive(Clone, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct GalleryOptimizationPlan {
    pub path: String,
    pub database_bytes: u64,
    pub thumbnail_count: u64,
    pub thumbnail_bytes: u64,
    pub unused_page_bytes: u64,
    pub revision: String,
}

fn optimization_plan(directory: &Path) -> Result<GalleryOptimizationPlan, String> {
    use sha2::{Digest, Sha256};
    let path = directory.join("gallery.sqlite3");
    let mut plan = GalleryOptimizationPlan {
        path: path.display().to_string(),
        database_bytes: 0,
        thumbnail_count: 0,
        thumbnail_bytes: 0,
        unused_page_bytes: 0,
        revision: String::new(),
    };
    if path.exists() {
        crate::storage::scan::regular(&path, false)?;
        // Read-only: merely opening Settings must not create or mutate a DB.
        let connection =
            Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(|e| e.to_string())?;
        connection
            .busy_timeout(std::time::Duration::from_secs(3))
            .map_err(|e| e.to_string())?;
        let (count, bytes): (u64, u64) = connection
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(LENGTH(image)),0) FROM thumbnails",
                [],
                |row| Ok((row.get::<_, i64>(0)? as u64, row.get::<_, i64>(1)? as u64)),
            )
            .map_err(|e| e.to_string())?;
        let pages: u64 = connection
            .query_row("PRAGMA freelist_count", [], |r| {
                r.get::<_, i64>(0).map(|value| value as u64)
            })
            .map_err(|e| e.to_string())?;
        let page_size: u64 = connection
            .query_row("PRAGMA page_size", [], |r| {
                r.get::<_, i64>(0).map(|value| value as u64)
            })
            .map_err(|e| e.to_string())?;
        plan.database_bytes = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
        plan.thumbnail_count = count;
        plan.thumbnail_bytes = bytes;
        plan.unused_page_bytes = pages.saturating_mul(page_size);
    }
    plan.revision = format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(
            serde_json::to_vec(&(
                &plan.path,
                plan.database_bytes,
                plan.thumbnail_count,
                plan.thumbnail_bytes,
                plan.unused_page_bytes
            ))
            .map_err(|e| e.to_string())?
        ))
    );
    Ok(plan)
}

fn optimize(directory: &Path, expected: GalleryOptimizationPlan) -> Result<u64, String> {
    let actual = optimization_plan(directory)?;
    if actual.revision != expected.revision {
        return Err("缓存占用已变化，请重新预览".into());
    }
    if actual.database_bytes == 0 {
        return Ok(0);
    }
    let connection = database(directory)?;
    connection
        .execute("DELETE FROM thumbnails", [])
        .map_err(|e| e.to_string())?;
    connection
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;")
        .map_err(|e| e.to_string())?;
    let after = std::fs::metadata(directory.join("gallery.sqlite3"))
        .map_err(|e| e.to_string())?
        .len();
    Ok(actual.database_bytes.saturating_sub(after))
}

#[tauri::command]
pub async fn preview_image_gen_storage_optimization(
) -> Result<GalleryOptimizationPlan, crate::error::AppError> {
    preview_image_gen_storage_optimization_cmd_inner()
        .await
        .map_err(crate::error::AppError::Io)
}
async fn preview_image_gen_storage_optimization_cmd_inner(
) -> Result<GalleryOptimizationPlan, String> {
    crate::blocking::run(|| {
        // Do not initialize the image queue just to measure storage.
        optimization_plan(&crate::paths::config_dir().join("image-gen-history"))
    })
    .await?
}

#[tauri::command]
pub async fn optimize_image_gen_storage(
    expected: GalleryOptimizationPlan,
) -> Result<u64, crate::error::AppError> {
    optimize_image_gen_storage_cmd_inner(expected)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn optimize_image_gen_storage_cmd_inner(
    expected: GalleryOptimizationPlan,
) -> Result<u64, String> {
    crate::blocking::run(move || with_queue(|q| optimize(&q.directory, expected))).await?
}

fn database(directory: &Path) -> Result<Connection, String> {
    let path = directory.join("gallery.sqlite3");
    if path.exists()
        && std::fs::symlink_metadata(&path)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
    {
        return Err("图库数据库不能是符号链接".into());
    }
    let connection = Connection::open(path).map_err(|e| e.to_string())?;
    connection
        .busy_timeout(std::time::Duration::from_secs(3))
        .map_err(|e| e.to_string())?;
    connection.execute_batch("CREATE TABLE IF NOT EXISTS favorites (
        task_id TEXT NOT NULL, path TEXT PRIMARY KEY, created_at INTEGER NOT NULL
    ); CREATE TABLE IF NOT EXISTS thumbnails (
        path TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, image BLOB NOT NULL, accessed INTEGER NOT NULL
    ); PRAGMA user_version = 1;").map_err(|e| e.to_string())?;
    Ok(connection)
}

fn validate_result(q: &Queue, id: &str, path: &str) -> Result<(), String> {
    valid_id(id)?;
    if !q
        .tasks
        .iter()
        .any(|task| task.id == id && task.results.iter().any(|result| result.path == path))
    {
        return Err("图片已删除或不属于该历史".into());
    }
    Ok(())
}

fn favorites(q: &Queue) -> Result<Vec<String>, String> {
    let connection = database(&q.directory)?;
    let mut statement = connection
        .prepare("SELECT task_id, path FROM favorites ORDER BY created_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let rows = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    drop(statement);
    let mut found = Vec::new();
    for (id, path) in rows {
        if validate_result(q, &id, &path).is_ok() {
            found.push(path);
        } else {
            connection
                .execute("DELETE FROM favorites WHERE path = ?1", [&path])
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(found)
}

fn favorite(q: &Queue, id: &str, path: &str, value: bool) -> Result<(), String> {
    validate_result(q, id, path)?;
    let connection = database(&q.directory)?;
    if value {
        connection
            .execute(
                "INSERT INTO favorites(task_id, path, created_at) VALUES (?1, ?2, ?3)
            ON CONFLICT(path) DO NOTHING",
                params![id, path, super::now() as i64],
            )
            .map_err(|e| e.to_string())?;
    } else {
        connection
            .execute(
                "DELETE FROM favorites WHERE task_id = ?1 AND path = ?2",
                params![id, path],
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(super) fn forget(directory: &Path, paths: &[String]) -> Result<(), String> {
    if !directory.join("gallery.sqlite3").exists() {
        return Ok(());
    }
    let mut connection = database(directory)?;
    let transaction = connection.transaction().map_err(|e| e.to_string())?;
    for path in paths {
        transaction
            .execute("DELETE FROM favorites WHERE path = ?1", [path])
            .map_err(|e| e.to_string())?;
        transaction
            .execute("DELETE FROM thumbnails WHERE path = ?1", [path])
            .map_err(|e| e.to_string())?;
    }
    transaction.commit().map_err(|e| e.to_string())
}

fn image_path(directory: &Path, id: &str, path: &str) -> Result<(PathBuf, String), String> {
    let root = directory.canonicalize().map_err(|e| e.to_string())?;
    let task_dir = directory
        .join(id)
        .canonicalize()
        .map_err(|_| "图片目录不存在")?;
    let image_path = Path::new(path)
        .canonicalize()
        .map_err(|_| "图片文件不存在")?;
    if task_dir != root.join(id) || image_path.parent() != Some(task_dir.as_path()) {
        return Err("图片路径不属于该历史".into());
    }
    let metadata = std::fs::metadata(&image_path).map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > 64 * 1024 * 1024 {
        return Err("图片超过读取上限".into());
    }
    Ok((
        image_path,
        format!(
            "{}:{:?}",
            metadata.len(),
            metadata.modified().map_err(|e| e.to_string())?
        ),
    ))
}

fn render_thumbnail(source: &Path) -> Result<Vec<u8>, String> {
    let mut reader = image::ImageReader::new(BufReader::new(
        std::fs::File::open(source).map_err(|e| e.to_string())?,
    ))
    .with_guessed_format()
    .map_err(|e| e.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|_| "图片无法解码")?;
    let mut output = Cursor::new(Vec::new());
    decoded
        .thumbnail(360, 360)
        .write_to(&mut output, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(output.into_inner())
}

fn thumbnail(id: &str, path: &str) -> Result<String, String> {
    let directory = with_queue(|q| {
        validate_result(q, id, path)?;
        Ok(q.directory.clone())
    })?;
    let (source, fingerprint) = image_path(&directory, id, path)?;
    let connection = database(&directory)?;
    let cached: Option<Vec<u8>> = connection
        .query_row(
            "SELECT image FROM thumbnails WHERE path = ?1 AND fingerprint = ?2 AND length(image) <= 1048576",
            params![path, fingerprint],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(bytes) = cached {
        connection
            .execute(
                "UPDATE thumbnails SET accessed = ?1 WHERE path = ?2",
                params![super::now() as i64, path],
            )
            .map_err(|e| e.to_string())?;
        return Ok(format!(
            "data:image/png;base64,{}",
            base64::engine::Simd::standard(base64::engine::general_purpose::PAD).encode(bytes)
        ));
    }
    drop(connection);
    let bytes = render_thumbnail(&source)?;
    // Deletion may complete while decoding; never repopulate the cache for it.
    with_queue(|q| {
        validate_result(q, id, path)?;
        let mut connection = database(&q.directory)?;
        let tx = connection.transaction().map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO thumbnails(path, fingerprint, image, accessed) VALUES (?1, ?2, ?3, ?4)
            ON CONFLICT(path) DO UPDATE SET fingerprint=excluded.fingerprint, image=excluded.image, accessed=excluded.accessed",
            params![path, fingerprint, bytes, super::now() as i64]).map_err(|e| e.to_string())?;
        loop {
            let total: i64 = tx
                .query_row(
                    "SELECT COALESCE(SUM(length(image)), 0) FROM thumbnails",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            if total <= CACHE_BYTES {
                break;
            }
            tx.execute("DELETE FROM thumbnails WHERE path = (SELECT path FROM thumbnails ORDER BY accessed LIMIT 1)", []).map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    })?;
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::Simd::standard(base64::engine::general_purpose::PAD).encode(bytes)
    ))
}

#[tauri::command]
pub async fn list_image_gen_favorites() -> Result<Vec<String>, crate::error::AppError> {
    list_image_gen_favorites_cmd_inner()
        .await
        .map_err(crate::error::AppError::Io)
}
async fn list_image_gen_favorites_cmd_inner() -> Result<Vec<String>, String> {
    crate::blocking::run(|| with_queue(|q| favorites(q))).await?
}
#[tauri::command]
pub async fn set_image_gen_favorite(
    id: String,
    path: String,
    value: bool,
) -> Result<(), crate::error::AppError> {
    set_image_gen_favorite_cmd_inner(id, path, value)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn set_image_gen_favorite_cmd_inner(
    id: String,
    path: String,
    value: bool,
) -> Result<(), String> {
    crate::blocking::run(move || with_queue(|q| favorite(q, &id, &path, value))).await?
}
#[tauri::command]
pub async fn read_image_gen_thumbnail(
    slots: tauri::State<'_, ImageGenThumbnailSlots>,
    id: String,
    path: String,
) -> Result<String, crate::error::AppError> {
    read_image_gen_thumbnail_cmd_inner(slots.inner().clone(), id, path)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn read_image_gen_thumbnail_cmd_inner(
    slots: ImageGenThumbnailSlots,
    id: String,
    path: String,
) -> Result<String, String> {
    let _permit = slots.0.acquire().await.map_err(|e| e.to_string())?;
    crate::blocking::run(move || thumbnail(&id, &path)).await?
}

#[cfg(test)]
mod tests {
    use super::super::{Request, ResultFile, Task};
    use super::*;
    use crate::image_gen::ImageGenRequest;
    use std::sync::atomic::{AtomicU64, Ordering};
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "lml-gallery-test-{}-{}-{}",
                std::process::id(),
                super::super::now(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(path.join("task-0001")).unwrap();
            Self(path)
        }
        fn queue(&self) -> Queue {
            Queue {
                directory: self.0.clone(),
                workers: 0,
                halted: false,
                tasks: vec![Task {
                    id: "task-0001".into(),
                    request: Request::Generate(ImageGenRequest {
                        service_id: "service".into(),
                        model: None,
                        prompt: "prompt".into(),
                        quality: "auto".into(),
                        aspect_ratio: "auto".into(),
                        count: 2,
                        reference_image_paths: None,
                        background: None,
                        output_format: None,
                    }),
                    state: super::super::ImageGenTaskState::Succeeded,
                    created_at: 1,
                    started_at: Some(1),
                    finished_at: Some(2),
                    error: None,
                    retry_of: None,
                    results: (0..2)
                        .map(|i| ResultFile {
                            path: self
                                .0
                                .join(format!("task-0001/{i}.png"))
                                .to_string_lossy()
                                .into_owned(),
                            output_format: "png".into(),
                            revised_prompt: None,
                        })
                        .collect(),
                }],
            }
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn optimization_discards_only_rebuildable_thumbnails_and_compacts_database() {
        let fixture = Fixture::new();
        let q = fixture.queue();
        let path = q.tasks[0].results[0].path.clone();
        favorite(&q, "task-0001", &path, true).unwrap();
        let db = database(&fixture.0).unwrap();
        db.execute(
            "INSERT INTO thumbnails VALUES (?1, 'stamp', zeroblob(524288), 1)",
            [&path],
        )
        .unwrap();
        drop(db);
        let plan = optimization_plan(&fixture.0).unwrap();
        assert_eq!(plan.thumbnail_count, 1);
        assert!(optimize(&fixture.0, plan).unwrap() > 400_000);
        assert_eq!(favorites(&q).unwrap(), vec![path]);
        assert_eq!(optimization_plan(&fixture.0).unwrap().thumbnail_count, 0);
        assert!(fixture.0.join("task-0001").exists());
    }

    #[test]
    fn favorites_persist_per_image_and_are_idempotent() {
        let fixture = Fixture::new();
        let q = fixture.queue();
        let first = &q.tasks[0].results[0].path;
        let second = &q.tasks[0].results[1].path;
        favorite(&q, "task-0001", first, true).unwrap();
        favorite(&q, "task-0001", first, true).unwrap();
        assert_eq!(favorites(&fixture.queue()).unwrap(), vec![first.clone()]);
        favorite(&q, "task-0001", second, true).unwrap();
        favorite(&q, "task-0001", first, false).unwrap();
        assert_eq!(favorites(&fixture.queue()).unwrap(), vec![second.clone()]);
        assert!(favorite(&q, "other-0001", first, true).is_err());
        assert!(favorite(&q, "task-0001", "outside.png", true).is_err());
    }

    #[test]
    fn image_deletion_removes_favorite_and_thumbnail_without_touching_other_images() {
        let fixture = Fixture::new();
        let mut q = fixture.queue();
        let first = q.tasks[0].results[0].path.clone();
        let second = q.tasks[0].results[1].path.clone();
        favorite(&q, "task-0001", &first, true).unwrap();
        favorite(&q, "task-0001", &second, true).unwrap();
        let db = database(&fixture.0).unwrap();
        db.execute(
            "INSERT INTO thumbnails VALUES (?1, 'stamp', x'010203', 1)",
            [&first],
        )
        .unwrap();
        forget(&fixture.0, std::slice::from_ref(&first)).unwrap();
        assert_eq!(favorites(&q).unwrap(), vec![second.clone()]);
        let cached: i64 = db
            .query_row("SELECT COUNT(*) FROM thumbnails", [], |r| r.get(0))
            .unwrap();
        assert_eq!(cached, 0);
        // Also self-heal stale favorites if a prior deletion stopped before DB cleanup.
        q.tasks.clear();
        assert!(favorites(&q).unwrap().is_empty());
    }

    #[test]
    fn thumbnails_are_bounded_for_png_jpeg_and_webp_and_reject_foreign_paths() {
        let fixture = Fixture::new();
        let pixels = image::RgbImage::from_pixel(720, 480, image::Rgb([24, 70, 110]));
        for (name, format) in [
            ("test.png", image::ImageFormat::Png),
            ("test.jpg", image::ImageFormat::Jpeg),
            ("test.webp", image::ImageFormat::WebP),
        ] {
            let path = fixture.0.join("task-0001").join(name);
            image::DynamicImage::ImageRgb8(pixels.clone())
                .save_with_format(&path, format)
                .unwrap();
            let (safe, _) = image_path(&fixture.0, "task-0001", path.to_str().unwrap()).unwrap();
            let thumbnail = image::load_from_memory(&render_thumbnail(&safe).unwrap()).unwrap();
            assert_eq!((thumbnail.width(), thumbnail.height()), (360, 240));
        }
        let foreign = fixture.0.join("foreign.png");
        std::fs::write(&foreign, b"invalid").unwrap();
        assert!(image_path(&fixture.0, "task-0001", foreign.to_str().unwrap()).is_err());
        let corrupt = fixture.0.join("task-0001/corrupt.png");
        std::fs::write(&corrupt, b"invalid").unwrap();
        assert!(render_thumbnail(&corrupt).is_err());
    }
}
