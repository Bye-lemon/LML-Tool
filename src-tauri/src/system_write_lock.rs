//! One process-local gate for all native system configuration transactions.
pub(crate) static SYSTEM_WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
