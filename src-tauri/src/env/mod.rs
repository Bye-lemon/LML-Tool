//! 用户级环境变量 profile：按项目切换用户 env。

mod custom;
mod dto;
mod load;
mod parse;
mod platform;

pub use dto::{EnvConfigDto, ManagerEnvStateDto};
pub(crate) use platform::{read_effective_env, read_process_env, read_user_env, set_user_env};
pub use load::{apply_env_profile, get_env_states, load_env_config};
pub(crate) use parse::{normalize_env_project, parse_env_projects, project_secret_vars};
