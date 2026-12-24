//! Verus checks for the pure identifier and slot laws in `src/ids-model.rs`.

use vstd::prelude::*;

verus! {

use vstd::arithmetic::div_mod::{lemma_fundamental_div_mod, lemma_fundamental_div_mod_converse_mod};

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Era(pub u32);

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct View(pub u32);

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Slot(pub u64);

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Ballot(pub u64);

pub open spec fn era_of(word: u64) -> u32 {
    (word >> 32) as u32
}

pub open spec fn view_of(word: u64) -> u32 {
    word as u32
}

pub open spec fn selection_gap(floor: u32, index: u32, members: u32) -> int {
    let residue = floor % members;
    if residue <= index {
        index - residue
    } else {
        members - (residue - index)
    }
}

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

impl Ballot {
    pub fn from_parts(era: Era, view: View) -> (result: Ballot)
        ensures
            era_of(result.0) == era.0,
            view_of(result.0) == view.0,
    {
        let era_value = era.0;
        let view_value = view.0;
        let word = ((era_value as u64) << 32) | (view_value as u64);
        assert(era_of(word) == era_value) by(bit_vector)
            requires word == ((era_value as u64) << 32) | (view_value as u64);
        assert(view_of(word) == view_value) by(bit_vector)
            requires word == ((era_value as u64) << 32) | (view_value as u64);
        Ballot(word)
    }

    pub fn resolve(self) -> (result: (Era, View))
        ensures
            result.0.0 == era_of(self.0),
            result.1.0 == view_of(self.0),
    {
        (Era((self.0 >> 32) as u32), View(self.0 as u32))
    }

    pub fn era(self) -> (result: Era)
        ensures result.0 == era_of(self.0)
    {
        Era((self.0 >> 32) as u32)
    }

    pub fn view(self) -> (result: View)
        ensures result.0 == view_of(self.0)
    {
        View(self.0 as u32)
    }

    pub fn is_legal_successor(self, next: Ballot) -> (result: bool)
        ensures
            result == (
                view_of(next.0) > view_of(self.0)
                    && (
                        era_of(next.0) == era_of(self.0)
                            || (era_of(self.0) < u32::MAX
                                && era_of(next.0) == era_of(self.0) + 1)
                    )
            ),
    {
        let view_advances = next.view().0 > self.view().0;
        let era_legal = match self.era().next() {
            Some(era_plus_one) => next.era().0 == self.era().0 || next.era().0 == era_plus_one.0,
            None => next.era().0 == self.era().0,
        };
        view_advances && era_legal
    }
}

pub proof fn packed_order_is_lexicographic(a: Ballot, b: Ballot)
    ensures
        (a.0 < b.0) <==> (
            era_of(a.0) < era_of(b.0)
                || (era_of(a.0) == era_of(b.0) && view_of(a.0) < view_of(b.0))
        ),
{
    let a_word = a.0;
    let b_word = b.0;
    assert((a_word < b_word) <==> (
        era_of(a_word) < era_of(b_word)
            || (era_of(a_word) == era_of(b_word) && view_of(a_word) < view_of(b_word))
    )) by(bit_vector);
}

#[verifier::rlimit(50)]
pub fn next_view_selecting(current: View, index: u32, members: u32) -> (result: Option<View>)
    ensures
        match result {
            Some(next) =>
                members > 0
                    && index < members
                    && next.0 > current.0
                    && next.0 % members == index,
            None =>
                members == 0
                    || index >= members
                    || current.0 == u32::MAX
                    || current.0 + 1 + selection_gap(add(current.0, 1), index, members) > u32::MAX,
        },
{
    if members == 0 || index >= members {
        return None;
    }

    let floor = match current.0.checked_add(1) {
        Some(floor) => floor,
        None => return None,
    };
    let residue = floor % members;
    let gap = if residue <= index {
        index - residue
    } else {
        members - (residue - index)
    };

    assert(gap == selection_gap(floor, index, members));
    proof {
        let m = members as int;
        let f = floor as int;
        let i = index as int;
        let q = f / m;
        let selected = f + gap;
        lemma_fundamental_div_mod(f, m);
        if residue <= index {
            assert(selected == m * q + i) by(nonlinear_arith)
                requires
                    selected == f + gap,
                    f == m * q + residue,
                    gap == i - residue;
            lemma_fundamental_div_mod_converse_mod(selected, m, q, i);
        } else {
            assert(selected == m * (q + 1) + i) by(nonlinear_arith)
                requires
                    selected == f + gap,
                    f == m * q + residue,
                    gap == m - (residue - i);
            lemma_fundamental_div_mod_converse_mod(selected, m, q + 1, i);
        }
    }

    match floor.checked_add(gap) {
        Some(selecting) => Some(View(selecting)),
        None => None,
    }
}

}

fn main() {}
