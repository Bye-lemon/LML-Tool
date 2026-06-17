//! MCP / Skill 集成：读写各 Agent 配置文件。

mod formats;
pub mod skill;
pub mod targets;

pub use skill::{
    get_skill_integration_targets, skill_integration_apply, skill_integration_remove,
};
pub use targets::{get_integration_targets, integration_apply, integration_remove};
