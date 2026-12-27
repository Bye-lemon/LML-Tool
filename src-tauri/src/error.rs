//! 统一结构化错误类型：与前端 `CommandError` / `TaskError`（`{ code, message, retryable }`）契约对齐。
//! 现有返回 `Result<T, String>` 的命令可渐进迁移，通过 `From<AppError> for String` 保持兼容。

use crate::task_manager::TaskError;
use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error, Clone)]
#[allow(dead_code)]
pub enum AppError {
    #[error("{0}")]
    InvalidInput(String),
    #[error("{0}")]
    Unauthorized(String),
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    Conflict(String),
    #[error("{0}")]
    Network(String),
    #[error("{0}")]
    Io(String),
    #[error("{0}")]
    Internal(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        self.clone().into_task_error().serialize(serializer)
    }
}

impl specta::Type for AppError {
    fn definition(types: &mut specta::Types) -> specta::datatype::DataType {
        <TaskError as specta::Type>::definition(types)
    }
}

#[allow(dead_code)]
impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidInput(_) => "invalid_input",
            Self::Unauthorized(_) => "unauthorized",
            Self::NotFound(_) => "not_found",
            Self::Conflict(_) => "conflict",
            Self::Network(_) => "network",
            Self::Io(_) => "io",
            Self::Internal(_) => "internal",
        }
    }

    pub fn retryable(&self) -> bool {
        matches!(self, Self::Network(_))
    }

    pub fn into_task_error(self) -> TaskError {
        let code = self.code();
        let retryable = self.retryable();
        TaskError::new(code, &self.to_string(), retryable)
    }
}

impl From<AppError> for String {
    fn from(error: AppError) -> Self {
        error.to_string()
    }
}

impl From<std::io::Error> for AppError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_to_task_error_contract() {
        let err = AppError::Network("timeout".into()).into_task_error();
        assert_eq!(err.code, "network");
        assert_eq!(err.message, "timeout");
        assert!(err.retryable);

        let invalid = AppError::InvalidInput("bad field".into()).into_task_error();
        assert_eq!(invalid.code, "invalid_input");
        assert!(!invalid.retryable);
    }

    #[test]
    fn serializes_to_command_error_contract() {
        let json = serde_json::to_value(AppError::Network("timeout".into())).unwrap();
        assert_eq!(json["code"], "network");
        assert_eq!(json["message"], "timeout");
        assert_eq!(json["retryable"], true);
    }
}
