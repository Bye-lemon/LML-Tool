//! Session identities prevent cancelled or superseded inference from inserting text.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Idle,
    Recording,
    Recognizing,
    Polishing,
    Ready,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InputTarget {
    pub window: isize,
    pub process_id: u32,
    /// UI Automation runtime ID, when the focused provider exposes one.
    pub control: Option<Vec<i32>>,
    pub password: bool,
}

#[derive(Debug)]
pub struct Session {
    pub phase: Phase,
    pub target: Option<InputTarget>,
    pub text: Option<String>,
    pub error: Option<String>,
    generation: u64,
    delivery_claimed: bool,
}

impl Default for Session {
    fn default() -> Self {
        Self {
            phase: Phase::Idle,
            target: None,
            text: None,
            error: None,
            generation: 0,
            delivery_claimed: false,
        }
    }
}

impl Session {
    pub fn begin(&mut self, target: InputTarget) -> Result<u64, &'static str> {
        if matches!(
            self.phase,
            Phase::Recording | Phase::Recognizing | Phase::Polishing
        ) {
            return Err("已有语音输入正在进行");
        }
        if target.password {
            return Err("密码输入框不支持语音输入");
        }
        self.generation = self.generation.wrapping_add(1);
        self.phase = Phase::Recording;
        self.target = Some(target);
        self.delivery_claimed = false;
        self.text = None;
        self.error = None;
        Ok(self.generation)
    }

    pub fn release(&mut self, id: u64, has_speech: bool) -> bool {
        if id != self.generation || self.phase != Phase::Recording {
            return false;
        }
        if !has_speech {
            self.cancel();
            return false;
        }
        self.phase = Phase::Recognizing;
        true
    }

    pub fn complete(&mut self, id: u64, text: String) -> bool {
        if id != self.generation || !matches!(self.phase, Phase::Recognizing | Phase::Polishing) {
            return false;
        }
        if text.trim().is_empty() {
            self.cancel();
            return false;
        }
        self.text = Some(text);
        self.phase = Phase::Ready;
        true
    }

    pub fn fail(&mut self, id: u64, error: String) -> bool {
        if id != self.generation
            || !matches!(
                self.phase,
                Phase::Recording | Phase::Recognizing | Phase::Polishing | Phase::Ready
            )
        {
            return false;
        }
        self.error = Some(error);
        self.phase = Phase::Failed;
        true
    }

    /// Call immediately before insertion; preserve the result when focus changed.
    pub fn polishing(&mut self, id: u64) -> bool {
        if id != self.generation || self.phase != Phase::Recognizing {
            return false;
        }
        self.phase = Phase::Polishing;
        true
    }

    pub fn may_insert(&self, id: u64, current: &InputTarget) -> bool {
        id == self.generation
            && self.phase == Phase::Ready
            && !self.delivery_claimed
            && !current.password
            && self.target.as_ref() == Some(current)
    }

    /// Consume the automatic delivery opportunity even if the OS accepts only
    /// part of the sequence. Retrying could duplicate already delivered text.
    pub fn claim_delivery(&mut self, id: u64, current: &InputTarget) -> bool {
        if !self.may_insert(id, current) {
            return false;
        }
        self.delivery_claimed = true;
        true
    }

    pub fn inserted(&mut self, id: u64) -> bool {
        if id != self.generation || self.phase != Phase::Ready {
            return false;
        }
        self.phase = Phase::Idle;
        self.target = None;
        // Keep the last result available for explicit recovery/copy.
        true
    }

    pub fn cancel(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.phase = Phase::Idle;
        self.target = None;
        self.text = None;
        self.error = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn delivery_opportunity_is_consumed_even_before_os_completion() {
        let mut state = Session::default();
        let id = state.begin(target()).unwrap();
        state.release(id, true);
        state.complete(id, "只写一次".into());
        assert!(state.claim_delivery(id, &target()));
        assert!(!state.claim_delivery(id, &target()));
        assert!(!state.may_insert(id, &target()));
        assert!(!state.complete(id, "重复响应".into()));
        assert_eq!(state.text.as_deref(), Some("只写一次"));
    }

    fn target() -> InputTarget {
        InputTarget {
            window: 1,
            process_id: 2,
            control: Some(vec![3]),
            password: false,
        }
    }

    #[test]
    fn cancellation_rejects_late_result_and_next_session_is_independent() {
        let mut state = Session::default();
        let old = state.begin(target()).unwrap();
        assert!(state.release(old, true));
        state.cancel();
        let next = state.begin(target()).unwrap();
        assert!(!state.complete(old, "过期".into()));
        assert!(state.release(next, true));
        assert!(state.complete(next, "当前".into()));
        assert!(state.may_insert(next, &target()));
    }
    #[test]
    fn cancellation_while_polishing_rejects_late_insertion() {
        let mut state = Session::default();
        let id = state.begin(target()).unwrap();
        state.release(id, true);
        assert!(state.polishing(id));
        assert!(state.begin(target()).is_err());
        state.cancel();
        assert!(!state.complete(id, "迟到的整理结果".into()));
        assert!(!state.may_insert(id, &target()));
    }

    #[test]
    fn same_window_different_control_does_not_receive_result() {
        let mut state = Session::default();
        let id = state.begin(target()).unwrap();
        state.release(id, true);
        state.complete(id, "保留结果".into());
        let mut other = target();
        other.control = Some(vec![4]);
        assert!(!state.may_insert(id, &other));
        assert_eq!(state.text.as_deref(), Some("保留结果"));
    }

    #[test]
    fn silent_recording_and_password_never_insert() {
        let mut state = Session::default();
        let mut secret = target();
        secret.password = true;
        assert!(state.begin(secret).is_err());
        let id = state.begin(target()).unwrap();
        assert!(!state.release(id, false));
        assert!(!state.complete(id, "幻觉".into()));
        assert_eq!(state.phase, Phase::Idle);
    }

    #[test]
    fn concurrent_start_rejected_and_failed_delivery_keeps_text() {
        let mut state = Session::default();
        let id = state.begin(target()).unwrap();
        assert!(state.begin(target()).is_err());
        state.release(id, true);
        state.complete(id, "可恢复".into());
        assert!(state.fail(id, "权限不兼容".into()));
        assert_eq!(state.text.as_deref(), Some("可恢复"));
        assert!(!state.may_insert(id, &target()));
        assert!(state.begin(target()).is_ok());
    }
}
