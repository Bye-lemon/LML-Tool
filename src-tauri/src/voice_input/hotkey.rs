//! Platform-neutral hold-to-talk gesture semantics; hooks only enqueue actions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Begin,
    Release,
    Cancel,
    Configure,
}

#[derive(Debug, Default)]
pub struct Gesture {
    down_at: Option<u64>,
    recording: bool,
    chord: bool,
}

impl Gesture {
    pub const HOLD_MS: u64 = 180;
    pub fn alt_down(&mut self, now: u64, other_modifier: bool) {
        if self.down_at.is_none() {
            self.down_at = Some(now);
            self.chord = other_modifier;
        }
    }
    pub fn tick(&mut self, now: u64) -> Option<Action> {
        if !self.chord
            && !self.recording
            && self
                .down_at
                .is_some_and(|start| now.saturating_sub(start) >= Self::HOLD_MS)
        {
            self.recording = true;
            return Some(Action::Begin);
        }
        None
    }
    pub fn other_key(&mut self) -> Option<Action> {
        if self.down_at.is_some() {
            self.chord = true;
        }
        if self.recording {
            self.recording = false;
            Some(Action::Cancel)
        } else {
            None
        }
    }
    pub fn alt_up(&mut self) -> Option<Action> {
        let result = self.recording.then_some(Action::Release);
        *self = Self::default();
        result
    }
    pub fn cancel(&mut self) -> Action {
        self.recording = false;
        // Keep the chord flag until Alt release: don't restart while still held.
        self.chord = true;
        Action::Cancel
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn short_press_repeat_and_hold() {
        let mut g = Gesture::default();
        g.alt_down(0, false);
        assert_eq!(g.tick(179), None);
        assert_eq!(g.alt_up(), None);
        g.alt_down(1000, false);
        g.alt_down(1100, false);
        assert_eq!(g.tick(1180), Some(Action::Begin));
        assert_eq!(g.tick(1300), None);
        assert_eq!(g.alt_up(), Some(Action::Release));
    }
    #[test]
    fn chords_before_and_after_start_cancel_submission() {
        let mut g = Gesture::default();
        g.alt_down(0, false);
        assert_eq!(g.other_key(), None);
        assert_eq!(g.tick(500), None);
        assert_eq!(g.alt_up(), None);
        g.alt_down(1000, false);
        assert_eq!(g.tick(1200), Some(Action::Begin));
        assert_eq!(g.other_key(), Some(Action::Cancel));
        assert_eq!(g.alt_up(), None);
    }
    #[test]
    fn escape_and_existing_modifier_do_not_restart() {
        let mut g = Gesture::default();
        g.alt_down(0, true);
        assert_eq!(g.tick(500), None);
        g.alt_up();
        g.alt_down(1000, false);
        assert_eq!(g.tick(1200), Some(Action::Begin));
        assert_eq!(g.cancel(), Action::Cancel);
        assert_eq!(g.tick(2000), None);
        assert_eq!(g.alt_up(), None);
    }
}
