//! Verus checks for the pure identifier and slot laws in `src/ids-model.rs`.

use vstd::prelude::*;

verus! {

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Era(pub u32);

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct View(pub u32);

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Slot(pub u64);

impl Era {
    pub fn next(self) -> (result: Option<Era>)
        ensures
            match result {
                Some(next) => next.0 == self.0 + 1 && self.0 < u32::MAX,
                None => self.0 == u32::MAX,
            },
    {
        match self.0.checked_add(1) {
            Some(next) => Some(Era(next)),
            None => None,
        }
    }
}

impl View {
    pub fn next(self) -> (result: Option<View>)
        ensures
            match result {
                Some(next) => next.0 == self.0 + 1 && self.0 < u32::MAX,
                None => self.0 == u32::MAX,
            },
    {
        match self.0.checked_add(1) {
            Some(next) => Some(View(next)),
            None => None,
        }
    }
}

impl Slot {
    pub fn next(self) -> (result: Option<Slot>)
        ensures
            match result {
                Some(next) => next.0 == self.0 + 1 && self.0 < u64::MAX,
                None => self.0 == u64::MAX,
            },
    {
        match self.0.checked_add(1) {
            Some(next) => Some(Slot(next)),
            None => None,
        }
    }

    pub fn prev(self) -> (result: Option<Slot>)
        ensures
            match result {
                Some(previous) => previous.0 + 1 == self.0 && self.0 > 0,
                None => self.0 == 0,
            },
    {
        match self.0.checked_sub(1) {
            Some(previous) => Some(Slot(previous)),
            None => None,
        }
    }

    pub fn distance_to(self, other: Slot) -> (result: Option<u64>)
        ensures
            match result {
                Some(distance) => self.0 <= other.0 && self.0 + distance == other.0,
                None => other.0 < self.0,
            },
    {
        other.0.checked_sub(self.0)
    }
}

}

fn main() {}
