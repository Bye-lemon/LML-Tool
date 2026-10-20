//! Application-lifetime mirror scheduling. UI observers do not own the timer.
use std::sync::OnceLock;
use tauri::Emitter;
use tokio::sync::Notify;

fn changed() -> &'static Notify {
    static CHANGED: OnceLock<Notify> = OnceLock::new();
    CHANGED.get_or_init(Notify::new)
}

pub(crate) fn settings_changed() {
    changed().notify_one();
}

fn remaining_ms(now: i64, last: Option<i64>, minutes: u32) -> u64 {
    let interval = i64::from(minutes) * 60_000;
    last.map_or(0, |last| {
        interval
            .saturating_sub(now.saturating_sub(last).max(0))
            .max(0) as u64
    })
}
#[cfg(test)]
fn due(now: i64, last: Option<i64>, minutes: u32) -> bool {
    minutes > 0 && remaining_ms(now, last, minutes) == 0
}

pub(crate) fn start(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last_attempt: Option<(String, i64)> = None;
        loop {
            let settings =
                crate::blocking::run(crate::general_settings::load_general_settings_checked).await;
            let mut wait = None;
            if let Ok(Ok(settings)) = settings {
                if settings.webstack_sync_interval_minutes > 0 {
                    let cache =
                        crate::blocking::run(crate::webstack_mirror::load_webstack_mirror_cache)
                            .await;
                    if let Ok(Ok(cache)) = cache {
                        let now = chrono::Utc::now().timestamp_millis();
                        let url = settings.webstack_mirror_url.trim();
                        let cached_time = (cache.source_url == url)
                            .then_some(cache.fetched_at_ms)
                            .flatten();
                        let attempt_time = last_attempt
                            .as_ref()
                            .filter(|(source, _)| source == url)
                            .map(|(_, at)| *at);
                        let last = cached_time.into_iter().chain(attempt_time).max();
                        let remaining =
                            remaining_ms(now, last, settings.webstack_sync_interval_minutes);
                        if remaining == 0 {
                            last_attempt = Some((url.to_owned(), now));
                            let _ =
                                crate::webstack_mirror::sync_webstack_mirror_from_url(url).await;
                            let _ = app.emit("webstack-mirror-updated", ());
                            continue;
                        }
                        wait = Some(std::time::Duration::from_millis(remaining));
                    } else {
                        wait = Some(std::time::Duration::from_secs(60));
                    }
                }
            } else {
                wait = Some(std::time::Duration::from_secs(60));
            }
            if let Some(delay) = wait {
                tokio::select! { _ = changed().notified() => {}, _ = tokio::time::sleep(delay) => {} }
            } else {
                changed().notified().await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interval_disable_boundary_and_clock_rollback() {
        assert!(!due(100_000, None, 0));
        assert!(due(100_000, None, 1));
        assert!(!due(99_999, Some(40_000), 1));
        assert!(due(100_000, Some(40_000), 1));
        assert!(!due(10_000, Some(40_000), 1));
    }
}
