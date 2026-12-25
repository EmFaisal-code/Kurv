use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

/// Snapshot of undo/redo availability returned alongside curve updates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryStatus {
    pub can_undo: bool,
    pub can_redo: bool,
    pub undo_len: usize,
    pub redo_len: usize,
}

/// Isolated bounded history stack (independent from After Effects' undo stack).
#[derive(Debug, Clone)]
pub struct HistoryStack<T: Clone + PartialEq> {
    current: T,
    undo: VecDeque<T>,
    redo: Vec<T>,
    max_steps: usize,
}

impl<T: Clone + PartialEq> HistoryStack<T> {
    pub fn new(initial: T, max_steps: usize) -> Self {
        Self {
            current: initial,
            undo: VecDeque::new(),
            redo: Vec::new(),
            max_steps: max_steps.max(1),
        }
    }

    pub fn current(&self) -> &T {
        &self.current
    }

    /// Commits a new distinct state, clearing any redo tail.
    pub fn push(&mut self, next: T) -> bool {
        if next == self.current {
            return false;
        }
        let prev = std::mem::replace(&mut self.current, next);
        if self.undo.len() >= self.max_steps {
            self.undo.pop_front();
        }
        self.undo.push_back(prev);
        self.redo.clear();
        true
    }

    /// Replaces the current state transiently without pushing onto the undo stack
    /// (used while continuously dragging Bezier handles).
    pub fn replace_transient(&mut self, next: T) {
        self.current = next;
    }

    pub fn undo(&mut self) -> Option<T> {
        let prev = self.undo.pop_back()?;
        let cur = std::mem::replace(&mut self.current, prev.clone());
        self.redo.push(cur);
        Some(prev)
    }

    pub fn redo(&mut self) -> Option<T> {
        let next = self.redo.pop()?;
        let cur = std::mem::replace(&mut self.current, next.clone());
        if self.undo.len() >= self.max_steps {
            self.undo.pop_front();
        }
        self.undo.push_back(cur);
        Some(next)
    }

    pub fn status(&self) -> HistoryStatus {
        HistoryStatus {
            can_undo: !self.undo.is_empty(),
            can_redo: !self.redo.is_empty(),
            undo_len: self.undo.len(),
            redo_len: self.redo.len(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn undo_redo_bounds_and_dedup() {
        let mut h = HistoryStack::new(1, 2);
        assert!(!h.push(1));
        assert!(h.push(2));
        assert!(h.push(3));
        assert!(h.push(4));

        assert_eq!(h.status().undo_len, 2);
        assert_eq!(h.undo(), Some(3));
        assert_eq!(h.undo(), Some(2));
        assert_eq!(h.undo(), None);
        assert_eq!(h.redo(), Some(3));
        assert!(h.push(99));
        assert!(!h.status().can_redo);
    }
}
