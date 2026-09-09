//! 用户级环境变量 profile：按项目切换用户 env。

mod custom;
mod dto;
mod load;
mod parse;
mod platform;
mod transaction;

pub use dto::{EnvConfigDto, ManagerEnvStateDto};
pub use load::{apply_env_profile, get_env_states, load_env_config};
pub(crate) use parse::{normalize_env_project, parse_env_projects, project_secret_vars};
pub(crate) use platform::{
    read_effective_env, read_process_env, read_user_env, set_persisted_user_env, set_user_env,
};
pub(crate) use platform::{NativeEnvStore, NativeSnapshot, ENV_WRITE_LOCK};
pub(crate) use transaction::EnvStore;

pub(crate) fn scene_changes(
    selections: &[(String, String)],
) -> Result<Vec<(String, Option<String>)>, String> {
    let config = parse::parse_env_config(&crate::paths::env_config_path())?;
    let mut result = Vec::new();
    let mut names = std::collections::HashSet::new();
    for (manager, profile) in selections {
        let section = config
            .projects
            .get(manager)
            .ok_or_else(|| format!("环境项目不存在：{manager}"))?;
        for change in custom::project_changes(section, profile)? {
            if !names.insert(change.0.to_uppercase()) {
                return Err(format!("场景内重复设置变量：{}", change.0));
            }
            result.push(change);
        }
    }
    Ok(result)
}
