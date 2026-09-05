//! 工具链偏好配置（~/.lml-tool/config.toml [toolchain.*]）。

use toml::Value;

use crate::unified_config::{read_full_value, update_config};

pub fn read_preferred_python() -> Option<String> {
    let root = read_full_value().ok()?;
    root.get("toolchain")?
        .get("python")?
        .get("preferred_path")?
        .as_str()
        .map(str::to_string)
        .filter(|s| !s.is_empty())
}

pub fn write_preferred_python(path: &str) -> Result<(), String> {
    update_config(|root| {
        let root_table = root
            .as_table_mut()
            .ok_or_else(|| "config.toml 根节点须为表".to_string())?;

        let mut toolchain = root_table
            .get("toolchain")
            .and_then(|v| v.as_table().cloned())
            .unwrap_or_default();

        let mut python = toolchain
            .get("python")
            .and_then(|v| v.as_table().cloned())
            .unwrap_or_default();

        python.insert(
            "preferred_path".to_string(),
            Value::String(path.to_string()),
        );
        toolchain.insert("python".to_string(), Value::Table(python));
        root_table.insert("toolchain".to_string(), Value::Table(toolchain));

        Ok(())
    })
}
