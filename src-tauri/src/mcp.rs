//! MCP service: catalog metadata, tool execution, JSON-RPC and local HTTP transport.
pub mod catalog;
mod protocol;
mod server;
mod tools;

pub use catalog::{ec2_tool_ids, network_tool_ids, proxy_tool_ids, ALL_MCP_TOOL_IDS};
pub use server::run_server;
