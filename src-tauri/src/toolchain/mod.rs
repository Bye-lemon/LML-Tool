mod bun;
mod config;
mod detect;
mod discovery;
mod dto;
mod git;
mod install;
mod nvm;
mod node;
mod node_managers;
mod path_env;
mod path_governance;
mod path_util;
mod python;
mod python_path;

pub use detect::run_command;
pub use dto::{
    BunEcosystemDto, DevEnvironmentDto, DiscoveredToolDto, GitEcosystemDto, InstallResultDto,
    NodeEcosystemDto, NvmStatusDto, NvmVersionDto, PathAppendResultDto, PathCleanResultDto,
    PathEntryAuditDto, PathGovernanceDto, PathLayerGovernanceDto, PathSnapshotDto,
    PythonEcosystemDto, PythonPathApplyResultDto,
};
pub use discovery::detect_dev_environment;
pub use path_governance::{
    analyze_path_governance, clean_user_path, path_clean_confirm_token, reveal_path_in_explorer,
};
pub use path_env::{append_user_path_for_tool, path_append_confirm_token};
pub use install::{
    generate_install_confirm_token, install_node_tool, install_python_tool,
};
pub use python_path::{
    apply_preferred_python_path, preferred_python_confirm_token, preferred_python_confirm_key,
};
pub use bun::{detect_bun_ecosystem, effective_bun_registry};
pub use git::detect_git_ecosystem;
pub use node::{detect_node_ecosystem, effective_npm_registry, write_user_npmrc_registry};
pub use nvm::{detect_nvm_status, nvm_list_status, nvm_use};
pub use python::{detect_python_ecosystem, effective_pypi_url};
