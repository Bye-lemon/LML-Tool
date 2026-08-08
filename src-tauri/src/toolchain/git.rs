//! Git 工具链检测（只读）。

use std::path::PathBuf;

use super::detect::{first_line, run_command, where_exe};
use super::dto::{
    GitConfigSnippetDto, GitEcosystemDto, GitIdentityDto, SshPublicKeyDto, ToolVersionDto,
};

const SSH_PUBLIC_KEY_NAMES: &[&str] = &["id_ed25519.pub", "id_rsa.pub", "id_ecdsa.pub"];

pub fn detect_git_ecosystem() -> GitEcosystemDto {
    let mut warnings = Vec::new();
    let git = detect_git_tool(&mut warnings);
    let gh = detect_gh_tool();
    let identity = detect_identity(&mut warnings);
    let ssh_public_keys = list_ssh_public_keys(&mut warnings);
    let config_snippets = collect_config_snippets();

    GitEcosystemDto {
        git,
        gh,
        identity,
        ssh_public_keys,
        config_snippets,
        warnings,
    }
}

fn detect_git_tool(warnings: &mut Vec<String>) -> ToolVersionDto {
    let paths = where_exe("git");
    let path = paths.first().cloned();
    let version = path.as_ref().and_then(|_| {
        run_command("git", &["--version"])
            .ok()
            .filter(|o| o.success)
            .and_then(|o| first_line(&o.stdout))
    });
    let available = paths.first().is_some();
    if !available {
        warnings.push("未检测到 Git 可执行文件".to_string());
    }
    ToolVersionDto {
        name: "git".into(),
        path,
        version,
        available,
    }
}

fn detect_gh_tool() -> Option<ToolVersionDto> {
    let paths = where_exe("gh");
    let path = paths.first().cloned()?;
    let version = run_command("gh", &["--version"])
        .ok()
        .filter(|o| o.success)
        .and_then(|o| first_line(&o.stdout));
    Some(ToolVersionDto {
        name: "gh".into(),
        path: Some(path),
        version,
        available: true,
    })
}

fn detect_identity(warnings: &mut Vec<String>) -> GitIdentityDto {
    let name = git_config_global("user.name");
    let email = git_config_global("user.email");

    if name.is_none() || email.is_none() {
        warnings.push("Git 全局身份未完整配置（user.name / user.email）".to_string());
    }

    GitIdentityDto { name, email }
}

/// 读取 `git config --global <key>` 的值。
pub(crate) fn git_config_global(key: &str) -> Option<String> {
    let out = run_command("git", &["config", "--global", key]).ok()?;
    if !out.success {
        return None;
    }
    let v = first_line(&out.stdout)?;
    if v.is_empty() {
        None
    } else {
        Some(v)
    }
}

fn collect_config_snippets() -> Vec<GitConfigSnippetDto> {
    let keys = [
        ("core.autocrlf", "换行符处理"),
        ("init.defaultBranch", "默认分支名"),
    ];
    keys.iter()
        .filter_map(|(key, label)| {
            git_config_global(key).map(|value| GitConfigSnippetDto {
                key: (*key).to_string(),
                label: (*label).to_string(),
                value,
            })
        })
        .collect()
}

fn ssh_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".ssh")
}

/// 列出 ~/.ssh 下已知公钥文件名（不读取私钥）。
pub(crate) fn list_ssh_public_key_filenames(ssh_dir: &std::path::Path) -> Vec<SshPublicKeyDto> {
    let mut keys = Vec::new();
    for name in SSH_PUBLIC_KEY_NAMES {
        let path = ssh_dir.join(name);
        if path.is_file() {
            keys.push(SshPublicKeyDto {
                filename: (*name).to_string(),
                path: path.display().to_string(),
            });
        }
    }
    keys
}

fn list_ssh_public_keys(warnings: &mut Vec<String>) -> Vec<SshPublicKeyDto> {
    let dir = ssh_dir();
    if !dir.is_dir() {
        warnings.push("未找到 ~/.ssh 目录".to_string());
        return Vec::new();
    }
    let keys = list_ssh_public_key_filenames(&dir);
    if keys.is_empty() {
        warnings.push("未检测到 SSH 公钥（id_ed25519.pub / id_rsa.pub）".to_string());
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;

    #[test]
    fn list_ssh_public_keys_from_fixture_dir() {
        let dir = std::env::temp_dir().join(format!(
            "lml-ssh-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("id_ed25519.pub"), "ssh-ed25519 AAAA test").unwrap();
        fs::write(dir.join("id_rsa.pub"), "ssh-rsa AAAA test").unwrap();
        fs::write(dir.join("id_ed25519"), "PRIVATE KEY DATA").unwrap();

        let keys = list_ssh_public_key_filenames(Path::new(&dir));
        assert_eq!(keys.len(), 2);
        assert!(keys.iter().any(|k| k.filename == "id_ed25519.pub"));
        assert!(keys.iter().all(|k| k.filename.ends_with(".pub")));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn git_identity_empty_when_missing() {
        let identity = GitIdentityDto {
            name: None,
            email: None,
        };
        assert!(identity.name.is_none());
        assert!(identity.email.is_none());
    }

    #[test]
    fn config_snippet_structure() {
        let snippet = GitConfigSnippetDto {
            key: "core.autocrlf".into(),
            label: "换行符处理".into(),
            value: "true".into(),
        };
        assert_eq!(snippet.key, "core.autocrlf");
    }
}
