//! Flush the Windows DNS Client resolver cache through dnsapi.dll.
//!
//! `DnsFlushResolverCache` is an undocumented export without a reliable return contract:
//! a completed call only means Windows accepted the request. It does not change DNS
//! configuration, does not spawn `ipconfig`, and cannot report how many entries were dropped.

const AUDIT_KIND: &str = "flush_dns_cache";
const AUDIT_CONTEXT_API: &str = "DnsFlushResolverCache";

/// The command body: runs the native flush and writes exactly one audit entry.
pub(super) fn flush_cache() -> Result<(), String> {
    flush_cache_with(
        native_flush,
        || {
            crate::audit::audit_command_ok(
                AUDIT_KIND,
                serde_json::json!({ "api": AUDIT_CONTEXT_API }),
            )
        },
        |error| {
            crate::audit::audit_command_err(
                AUDIT_KIND,
                serde_json::json!({ "api": AUDIT_CONTEXT_API }),
                error,
            )
        },
    )
}

/// Injectable core so success/failure and both audit paths are testable without dnsapi.
fn flush_cache_with<F, O, E>(flush: F, on_success: O, on_error: E) -> Result<(), String>
where
    F: FnOnce() -> Result<(), String>,
    O: FnOnce(),
    E: FnOnce(&str),
{
    match flush() {
        Ok(()) => {
            on_success();
            Ok(())
        }
        Err(error) => {
            on_error(&error);
            Err(error)
        }
    }
}

#[cfg(windows)]
#[link(name = "dnsapi")]
extern "system" {
    /// Exported by the Windows DNS Client (dnsapi.dll), WINAPI calling convention, no arguments.
    fn DnsFlushResolverCache();
}

#[cfg(windows)]
fn native_flush() -> Result<(), String> {
    // SAFETY: the export takes no arguments and no pointers; dnsapi.dll is a system DLL
    // linked into the process. The export has no reliable documented return value, so a
    // returned call is reported as accepted (`Ok(())`) rather than claiming cache counts.
    unsafe { DnsFlushResolverCache() };
    Ok(())
}

#[cfg(not(windows))]
fn native_flush() -> Result<(), String> {
    Err("仅支持 Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn successful_flush_records_one_success_audit() {
        let trace = RefCell::new(Vec::<String>::new());
        let result = flush_cache_with(
            || {
                trace.borrow_mut().push("flush:ok".into());
                Ok(())
            },
            || trace.borrow_mut().push("audit:ok".into()),
            |error| trace.borrow_mut().push(format!("audit:err:{error}")),
        );
        assert_eq!(result, Ok(()));
        assert_eq!(*trace.borrow(), ["flush:ok", "audit:ok"]);
    }

    #[test]
    fn failed_flush_returns_error_and_records_error_audit() {
        let trace = RefCell::new(Vec::<String>::new());
        let result = flush_cache_with(
            || Err("mock dnsapi failure".into()),
            || panic!("success audit must not run after a failure"),
            |error| trace.borrow_mut().push(format!("audit:err:{error}")),
        );
        assert_eq!(result, Err("mock dnsapi failure".into()));
        assert_eq!(*trace.borrow(), ["audit:err:mock dnsapi failure"]);
    }

    #[test]
    fn error_message_is_propagated_unchanged_to_callers_and_audit() {
        let audited = RefCell::new(String::new());
        let result = flush_cache_with(
            || Err("system rejected the request".into()),
            || panic!("success audit must not run after a failure"),
            |error| audited.borrow_mut().push_str(error),
        );
        assert_eq!(result.unwrap_err(), "system rejected the request");
        assert_eq!(*audited.borrow(), "system rejected the request");
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "native smoke: calls dnsapi!DnsFlushResolverCache and writes one audit entry"]
    fn native_flush_cache_smoke() {
        let result = flush_cache();
        println!("FLUSH_DNS_SMOKE_RESULT={result:?}");
        assert_eq!(result, Ok(()));
    }
}
