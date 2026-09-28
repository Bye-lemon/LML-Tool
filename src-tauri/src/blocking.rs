//! Blocking work uses Tauri's runtime and one join-error representation.

pub(crate) fn spawn<F>(future: F)
where
    F: std::future::Future + Send + 'static,
    F::Output: Send + 'static,
{
    tauri::async_runtime::spawn(future);
}

pub(crate) async fn run<T, F>(work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    let task = tauri::async_runtime::spawn_blocking(work);

    task.await.map_err(|error| error.to_string())
}
