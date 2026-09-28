use serde::Serialize;
use std::time::{Duration, Instant};
pub type HostChannel<T> = tauri::ipc::Channel<T>;
pub type BinaryResponse = tauri::ipc::Response;

use HostChannel as Channel;

/// Small progress messages only. A disconnected view never fails the operation.
pub struct ProgressChannel<T> {
    channel: Option<Channel<T>>,
    last_sent: Option<Instant>,
}
impl<T: Serialize + Clone> ProgressChannel<T> {
    pub fn new(channel: Option<Channel<T>>) -> Self {
        Self {
            channel,
            last_sent: None,
        }
    }
    pub fn send(&mut self, value: &T, force: bool) {
        if !force
            && self
                .last_sent
                .is_some_and(|last| last.elapsed() < Duration::from_millis(100))
        {
            return;
        }
        if let Some(channel) = &self.channel {
            if channel.send(value.clone()).is_err() {
                self.channel = None;
            }
            self.last_sent = Some(Instant::now());
        }
    }
}
