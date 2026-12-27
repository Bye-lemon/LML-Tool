//! 插件清单：四路归并、版本查询、状态判定。

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use super::dto::*;
use super::{git_path, load_settings, pnpm_path, run_lines, PluginUpdateSettings};

/// 版本比较统一走 semver：预发布低于同号正式版，避免手写切分出错。
fn parse_version(raw: &str) -> Option<semver::Version> {
    semver::Version::parse(raw.trim().trim_start_matches('v')).ok()
}

pub fn compare_versions(a: &str, b: &str) -> i64 {
    match (parse_version(a), parse_version(b)) {
        (Some(left), Some(right)) => match left.cmp(&right) {
            std::cmp::Ordering::Greater => 1,
            std::cmp::Ordering::Less => -1,
            std::cmp::Ordering::Equal => 0,
        },
        // 非法版本号退回字符串比较，至少保证不 panic。
        _ => match a.trim().cmp(b.trim()) {
            std::cmp::Ordering::Greater => 1,
            std::cmp::Ordering::Less => -1,
            std::cmp::Ordering::Equal => 0,
        },
    }
}

pub fn is_prerelease(version: &str) -> bool {
    version.contains('-')
}

/// 读 profile 的 manifest。
#[derive(Debug, Default)]
struct Manifest {
    dependencies: BTreeMap<String, String>,
}

fn read_manifest(profile: &Path) -> Manifest {
    let mut manifest = Manifest::default();
    let Ok(text) = fs::read_to_string(profile.join("package.json")) else {
        return manifest;
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return manifest;
    };
    if let Some(deps) = value.get("dependencies").and_then(|v| v.as_object()) {
        for (name, spec) in deps {
            manifest
                .dependencies
                .insert(name.clone(), spec.as_str().unwrap_or("*").to_string());
        }
    }
    manifest
}

fn package_json_version(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    let value = serde_json::from_str::<serde_json::Value>(&text).ok()?;
    value
        .get("version")
        .and_then(|v| v.as_str())
        .map(str::to_string)
}

fn installed_version(profile: &Path, name: &str) -> String {
    package_json_version(&profile.join("node_modules").join(name).join("package.json"))
        .unwrap_or_default()
}

#[derive(Debug, Default)]
struct DistInfo {
    tags: BTreeMap<String, String>,
    published: BTreeMap<String, String>,
}

/// 版本查询缓存 15 分钟：反复打开页面或反复预演时不再重复调用 pnpm。
const CACHE_TTL: std::time::Duration = std::time::Duration::from_secs(15 * 60);

fn cache_path(registry: &str, name: &str) -> PathBuf {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("{registry}|{name}").as_bytes());
    crate::paths::app_cache_dir()
        .join("dsh-plugins")
        .join(format!("{:x}.json", crate::hash::hexd(digest)))
}

fn read_cache(registry: &str, name: &str) -> Option<DistInfo> {
    let path = cache_path(registry, name);
    let modified = fs::metadata(&path).ok()?.modified().ok()?;
    if SystemTime::now().duration_since(modified).ok()? > CACHE_TTL {
        return None;
    }
    let value = serde_json::from_str::<serde_json::Value>(&fs::read_to_string(&path).ok()?).ok()?;
    let mut info = DistInfo::default();
    for (key, item) in value.get("tags")?.as_object()? {
        if let Some(version) = item.as_str() {
            info.tags.insert(key.clone(), version.to_string());
        }
    }
    for (key, item) in value.get("published")?.as_object()? {
        if let Some(time) = item.as_str() {
            info.published.insert(key.clone(), time.to_string());
        }
    }
    Some(info)
}

fn write_cache(registry: &str, name: &str, info: &DistInfo) {
    let path = cache_path(registry, name);
    let Some(parent) = path.parent() else { return };
    if fs::create_dir_all(parent).is_err() {
        return;
    }
    let payload = serde_json::json!({ "tags": info.tags, "published": info.published });
    let _ = crate::atomic_file::write(&path, payload.to_string().as_bytes());
}

/// 版本信息：先读 registry（纯 HTTP，不启动进程），失败再看缓存。
fn dist_info(_pnpm: &str, name: &str, cwd: &Path) -> (DistInfo, bool) {
    let registry = super::registry_from_files(cwd);
    let (mut info, queried) = match super::registry::dist_tags(&registry, name) {
        Ok(dist) => (
            DistInfo {
                tags: dist.tags,
                published: dist.published,
            },
            true,
        ),
        Err(_) => match read_cache(&registry, name) {
            Some(cached) => (cached, true),
            None => (DistInfo::default(), false),
        },
    };
    if queried && !info.tags.is_empty() {
        info.tags.remove("modified");
        info.published.remove("modified");
        write_cache(&registry, name, &info);
    }
    (info, queried)
}
fn registry_of(_pnpm: &str, cwd: &Path) -> String {
    super::registry_from_files(cwd)
}

fn age_hours(published: &str) -> f64 {
    let Ok(time) = chrono::DateTime::parse_from_rfc3339(published) else {
        return f64::MAX;
    };
    let delta = chrono::Utc::now().signed_duration_since(time);
    delta.num_minutes() as f64 / 60.0
}

/// 归档（unpublished）的版本在 `time` 里没有条目，装不上，不能当候选；
/// 本地缓存里可能还留着归档前的旧数据，这里多判断一道。
fn is_published(info: &DistInfo, version: &str) -> bool {
    info.published.contains_key(version)
}

/// registry 的 latest 标签（已发布的才算数）。
fn tag_latest(info: &DistInfo) -> Option<String> {
    info.tags
        .get("latest")
        .filter(|version| is_published(info, version))
        .cloned()
}

/// 候选版本的封顶，高于它的版本不自动跟进。
///
/// 默认以 registry 的 `latest` 标签为界：别的通道（next/beta）可能已经发布更高版本，
/// 但那是另一个发布节奏，自动跟上去等于擅自换通道。
/// 允许预发布时没有这条界线，取所有已发布标签的最高值。
fn tag_ceiling(info: &DistInfo, allow_prerelease: bool) -> Option<String> {
    if !allow_prerelease {
        if let Some(latest) = tag_latest(info) {
            return Some(latest);
        }
    }
    info.tags
        .values()
        .filter(|version| is_published(info, version))
        .max_by(|a, b| match (parse_version(a), parse_version(b)) {
            (Some(left), Some(right)) => left.cmp(&right),
            _ => a.cmp(b),
        })
        .cloned()
}

fn by_version_desc(a: &str, b: &str) -> std::cmp::Ordering {
    match (parse_version(a), parse_version(b)) {
        (Some(left), Some(right)) => right.cmp(&left),
        _ => b.cmp(a),
    }
}

/// 一次挑选的结果。
#[derive(Debug, Default, Clone)]
struct Picked {
    /// 满足冷却期、可以直接更新的最高版本。
    version: Option<String>,
    /// 没有可用版本时，仍在冷却期里的最高版本（用来说明为什么暂时不能更新）。
    cooling: Option<String>,
}

fn is_cooling(info: &DistInfo, version: &str, min_age_hours: f64) -> bool {
    if min_age_hours <= 0.0 {
        return false;
    }
    let Some(published) = info.published.get(version) else {
        return false;
    };
    let hours = age_hours(published);
    hours >= 0.0 && hours < min_age_hours
}

/// 在 dist-tag 封顶范围内，挑最高的、已经过了冷却期的版本。
///
/// 只取 dist-tags 当候选是不够的：latest 指向的版本往往刚发布、还在冷却期，
/// 那样整行会被判成不可更新。这里向下找第一个过冷却期的版本，
/// 让"能装的最新版"成为更新目标，而不是"最新但装不上的版本"。
fn pick_latest(info: &DistInfo, allow_prerelease: bool, min_age_hours: f64) -> Picked {
    let Some(ceiling) = tag_ceiling(info, allow_prerelease) else {
        return Picked::default();
    };
    let ceiling_parsed = parse_version(&ceiling);

    let mut cooling: Option<String> = None;
    let mut best: Option<String> = None;

    for version in info.published.keys() {
        if version == "created" || version == "modified" {
            continue;
        }
        if !allow_prerelease && is_prerelease(version) {
            continue;
        }
        // 不超过封顶：避免把未打标签的更高版本带进来。
        if let (Some(found), Some(top)) = (parse_version(version), ceiling_parsed.as_ref()) {
            if found > *top {
                continue;
            }
        }
        if is_cooling(info, version, min_age_hours) {
            if cooling
                .as_deref()
                .is_none_or(|current| by_version_desc(version, current).is_lt())
            {
                cooling = Some(version.clone());
            }
            continue;
        }
        if best
            .as_deref()
            .is_none_or(|current| by_version_desc(version, current).is_lt())
        {
            best = Some(version.clone());
        }
    }

    Picked {
        version: best,
        cooling,
    }
}

/// 某个插件的全部可选版本：已发布、按语义版本降序。
/// 冷却期与预发布只做标注，不在这里过滤——由用户决定装哪个。
pub fn versions(
    profile: &Path,
    name: &str,
    installed: &str,
    min_release_age_hours: f64,
) -> Vec<PluginVersionDto> {
    let settings = load_settings();
    let age = if min_release_age_hours > 0.0 {
        min_release_age_hours
    } else {
        settings.min_release_age_hours
    };
    let (info, queried) = dist_info("", name, profile);
    if !queried {
        return Vec::new();
    }
    let latest = tag_latest(&info);
    let mut list = info
        .published
        .keys()
        .filter(|version| version.as_str() != "created" && version.as_str() != "modified")
        .map(|version| {
            let published_at = info.published.get(version).cloned().unwrap_or_default();
            let hours = if published_at.is_empty() {
                f64::MAX
            } else {
                age_hours(&published_at)
            };
            PluginVersionDto {
                version: version.clone(),
                published_at,
                installed: version == installed,
                latest: latest.as_deref() == Some(version.as_str()),
                cooling: hours >= 0.0 && hours < age,
                prerelease: is_prerelease(version),
            }
        })
        .collect::<Vec<_>>();
    list.sort_by(
        |a, b| match (parse_version(&a.version), parse_version(&b.version)) {
            (Some(left), Some(right)) => right.cmp(&left),
            _ => b.version.cmp(&a.version),
        },
    );
    list
}

/// node 版本：每个进程只启动一次，之后复用；读不到时为空串。
fn node_version() -> String {
    use std::sync::OnceLock;
    static VERSION: OnceLock<String> = OnceLock::new();
    VERSION
        .get_or_init(|| {
            let (_, lines) = run_lines("node", &["-v"], None);
            lines
                .first()
                .map(|line| line.trim().trim_start_matches('v').to_string())
                .unwrap_or_default()
        })
        .clone()
}

pub fn dsh_version() -> String {
    std::env::var("DSH_VERSION").unwrap_or_default()
}

/// 磁盘余量走 GetDiskFreeSpaceExW，不启动 PowerShell。
fn disk_free_bytes(profile: &Path) -> i64 {
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let Ok(root) = profile.canonicalize() else {
            return -1;
        };
        let wide = HSTRING::from(root.as_os_str());
        let mut free = 0u64;
        let mut total = 0u64;
        let mut available = 0u64;
        // SAFETY: `wide` is NUL-terminated and output pointers reference valid stack locals for the call.
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                &wide,
                Some(&mut available),
                Some(&mut total),
                Some(&mut free),
            )
        }
        .is_ok();
        if ok {
            available as i64
        } else {
            -1
        }
    }
    #[cfg(not(windows))]
    {
        let _ = profile;
        -1
    }
}

fn dir_writable(profile: &Path) -> bool {
    let probe = profile.join(".lml-write-probe");
    match fs::write(&probe, b"1") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub fn system_check(profile: &Path, inventory: &PluginInventoryDto) -> SystemCheckDto {
    let node = node_version();
    let major = node
        .split('.')
        .next()
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(0);
    SystemCheckDto {
        node_ok: major >= 22,
        node_version: if node.is_empty() {
            "未找到 node".into()
        } else {
            node
        },
        disk_free_bytes: disk_free_bytes(profile),
        disk_needed_bytes: inventory.rows.len() as i64 * 4 * 1024 * 1024,
        writable: dir_writable(profile),
    }
}

/// 构建清单。
/// 只读文件系统的清单：不查询 registry，页面秒开。
pub fn build_inventory(
    profile: &Path,
    settings: &PluginUpdateSettings,
) -> Result<PluginInventoryDto, String> {
    let manifest = read_manifest(profile);
    let pnpm = pnpm_path().unwrap_or_default();
    let registry = if pnpm.is_empty() {
        String::new()
    } else {
        registry_of(&pnpm, profile)
    };
    let mut rows = Vec::new();

    for (name, spec) in &manifest.dependencies {
        rows.push(build_row(profile, settings, &pnpm, &registry, name, spec));
    }
    // 内置 bundle 由 DSH 自己维护，也不在 package.json 的 dependencies 里：
    // 不列进清单，只让依赖里出现的包带上"内置"标记。
    rows.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(PluginInventoryDto {
        profile: profile.to_string_lossy().to_string(),
        rows,
        registry,
        pnpm,
        node: node_version(),
        dsh_version: dsh_version(),
    })
}

fn build_row(
    profile: &Path,
    settings: &PluginUpdateSettings,
    pnpm: &str,
    registry: &str,
    name: &str,
    spec: &str,
) -> PluginRowDto {
    let installed = installed_version(profile, name);
    let is_local = spec.starts_with("link:")
        || spec.starts_with("file:")
        || spec.starts_with("workspace:")
        || spec.starts_with('.');
    let is_git = spec.starts_with("git") || spec.starts_with("github:") || spec.starts_with("git+");
    let has_git_dir = profile
        .join("node_modules")
        .join(name)
        .join(".git")
        .exists();

    if is_local {
        return PluginRowDto {
            name: name.into(),
            version_spec: spec.into(),
            installed,
            latest: String::new(),
            source: PluginSourceKind::Local,
            state: PluginUpdateState::Local,
            registry: registry.into(),
            isolation_hours: 0.0,
            published_at: String::new(),
            note: "本地目录，不参与 npm 更新".into(),
        };
    }

    if is_git || has_git_dir {
        let latest = git_head(profile, name);
        let state = if latest.is_empty() {
            PluginUpdateState::Unknown
        } else if latest == installed {
            PluginUpdateState::Current
        } else {
            PluginUpdateState::Outdated
        };
        return PluginRowDto {
            name: name.into(),
            version_spec: spec.into(),
            installed,
            latest,
            source: PluginSourceKind::Git,
            state,
            registry: registry.into(),
            isolation_hours: 0.0,
            published_at: String::new(),
            note: if state == PluginUpdateState::Outdated {
                "git 跟踪，更新走 pull --ff-only".into()
            } else {
                String::new()
            },
        };
    }

    if pnpm.is_empty() {
        return PluginRowDto {
            name: name.into(),
            version_spec: spec.into(),
            installed,
            latest: String::new(),
            source: PluginSourceKind::Npm,
            state: PluginUpdateState::Unknown,
            registry: registry.into(),
            isolation_hours: 0.0,
            published_at: String::new(),
            note: "没有找到 pnpm".into(),
        };
    }

    let (info, queried) = dist_info(pnpm, name, profile);
    let picked = pick_latest(
        &info,
        settings.allow_prerelease,
        settings.min_release_age_hours,
    );
    let latest = picked.version.clone();
    let published_at = latest
        .as_ref()
        .and_then(|version| info.published.get(version).cloned())
        .unwrap_or_default();
    let hours = if published_at.is_empty() {
        0.0
    } else {
        age_hours(&published_at)
    };
    // registry 最新版还在冷却期、于是退到更早版本时，把这件事说清楚。
    let skipped_newer = picked
        .cooling
        .as_ref()
        .filter(|cooling| Some((*cooling).clone()) != latest)
        .map(|cooling| {
            format!(
                "更新的 {} 发布不足 {} 小时，暂不更新",
                cooling, settings.min_release_age_hours as i64
            )
        });

    let mut note = String::new();
    let state = if !queried {
        note = "查询失败，可换源后重试".into();
        PluginUpdateState::Unknown
    } else if latest.is_none() {
        let only_prerelease = !settings.allow_prerelease
            && info.published.keys().any(|version| {
                version != "created" && version != "modified" && is_prerelease(version)
            });
        if let Some(cooling) = &picked.cooling {
            note = format!(
                "{} 发布不足 {} 小时，冷却期内 pnpm 会拒绝安装；暂无更早的可更新版本",
                cooling, settings.min_release_age_hours as i64
            );
            PluginUpdateState::Quarantined
        } else if only_prerelease {
            note = "只有预发布版本".into();
            PluginUpdateState::Prerelease
        } else {
            note = "没有可用的版本".into();
            PluginUpdateState::Unknown
        }
    } else {
        let version = latest.clone().unwrap_or_default();
        let current = if installed.is_empty() {
            ""
        } else {
            installed.as_str()
        };
        let compare = if current.is_empty() {
            compare_versions(&version, "0.0.0")
        } else {
            compare_versions(&version, current)
        };
        if let Some(text) = &skipped_newer {
            note = text.clone();
        }
        if compare <= 0 {
            PluginUpdateState::Current
        } else {
            // 上次安装失败可能把 node_modules 里的目录删了一半：
            // 清单照样要能更新，但要说明这是重装而不是普通升级。
            if installed.is_empty() {
                note = "本地目录不完整（缺 package.json），本次安装会重新装好".into();
            }
            PluginUpdateState::Outdated
        }
    };
    PluginRowDto {
        name: name.into(),
        version_spec: spec.into(),
        installed,
        latest: latest.unwrap_or_default(),
        source: PluginSourceKind::Npm,
        state,
        registry: registry.into(),
        isolation_hours: hours,
        published_at,
        note,
    }
}

fn git_head(profile: &Path, name: &str) -> String {
    let Some(git) = git_path() else {
        return installed_version(profile, name);
    };
    let dir = profile.join("node_modules").join(name);
    let (ok, lines) = run_lines(&git, &["rev-parse", "HEAD"], Some(&dir));
    if ok {
        lines
            .first()
            .map(|line| line.trim().chars().take(7).collect())
            .unwrap_or_default()
    } else {
        installed_version(profile, name)
    }
}

#[allow(dead_code)]
fn _pathbuf_hint(_: PathBuf) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_semantically() {
        assert_eq!(compare_versions("0.19.2", "0.19.1"), 1);
        assert_eq!(compare_versions("0.20.1", "0.62.1"), -1);
        assert_eq!(compare_versions("1.0.0", "1.0.0"), 0);
        assert_eq!(compare_versions("1.0.0", "1.0.0-beta.2"), 1);
        assert_eq!(compare_versions("0.91.0-beta.2", "0.90.0"), 1);
    }

    #[test]
    fn prerelease_detected() {
        assert!(is_prerelease("0.91.0-beta.2"));
        assert!(!is_prerelease("0.91.0"));
    }

    #[test]
    fn unpublished_versions_are_not_candidates() {
        let mut info = DistInfo::default();
        info.tags.insert("latest".into(), "0.19.3".into());
        info.tags.insert("beta".into(), "0.19.4-beta.1".into());
        // 0.19.3 已归档：time 里没有它的条目。
        assert_eq!(pick_latest(&info, false, 0.0).version, None);
        info.published
            .insert("0.19.3".into(), "2026-12-02T01:00:00.000Z".into());
        assert_eq!(
            pick_latest(&info, false, 0.0).version,
            Some("0.19.3".into())
        );
    }

    #[test]
    fn cooling_skips_newest_and_falls_back_to_older() {
        let now = chrono::Utc::now();
        let fresh = (now - chrono::Duration::hours(2)).to_rfc3339();
        let aged = (now - chrono::Duration::hours(72)).to_rfc3339();
        let mut info = DistInfo::default();
        info.tags.insert("latest".into(), "0.19.3".into());
        info.published.insert("0.19.3".into(), fresh);
        info.published.insert("0.19.2".into(), aged);

        // 刚发布的 0.19.3 在冷却期里，退到 0.19.2 而不是判成不可更新。
        let picked = pick_latest(&info, false, 24.0);
        assert_eq!(picked.version, Some("0.19.2".into()));
        assert_eq!(picked.cooling, Some("0.19.3".into()));
    }

    #[test]
    fn cooling_without_older_version_reports_nothing_installable() {
        let fresh = (chrono::Utc::now() - chrono::Duration::hours(2)).to_rfc3339();
        let mut info = DistInfo::default();
        info.tags.insert("latest".into(), "0.19.3".into());
        info.published.insert("0.19.3".into(), fresh);

        let picked = pick_latest(&info, false, 24.0);
        assert_eq!(picked.version, None);
        assert_eq!(picked.cooling, Some("0.19.3".into()));
    }

    #[test]
    fn cooling_never_picks_above_the_latest_tag() {
        let now = chrono::Utc::now();
        let aged = (now - chrono::Duration::days(30)).to_rfc3339();
        let mut info = DistInfo::default();
        info.tags.insert("latest".into(), "0.19.2".into());
        info.tags.insert("next".into(), "0.20.0".into());
        // 0.20.0 已发布且过了冷却期，但只打了 next 标签：不自动跟进。
        info.published.insert("0.19.2".into(), aged.clone());
        info.published.insert("0.20.0".into(), aged);

        assert_eq!(
            pick_latest(&info, false, 24.0).version,
            Some("0.19.2".into())
        );
    }

    #[test]
    fn latest_skips_prerelease_unless_allowed() {
        let mut info = DistInfo::default();
        info.tags.insert("latest".into(), "0.90.0".into());
        info.tags.insert("beta".into(), "0.91.0-beta.2".into());
        info.published
            .insert("0.90.0".into(), "2026-11-01T00:00:00.000Z".into());
        info.published
            .insert("0.91.0-beta.2".into(), "2026-11-20T00:00:00.000Z".into());
        assert_eq!(
            pick_latest(&info, false, 0.0).version,
            Some("0.90.0".into())
        );
        assert_eq!(
            pick_latest(&info, true, 0.0).version,
            Some("0.91.0-beta.2".into())
        );
    }
}
