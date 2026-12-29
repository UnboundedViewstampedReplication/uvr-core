//! Executable port of `UvrOverlapTest.java` plus exhaustive closed-domain checks.

use solver_verus::overlap::*;

fn boundary() -> Boundary {
    Boundary {
        nodes: vec![10, 20, 30],
        old_weights: vec![1, 1, 1],
        new_weights: vec![0, 1, 2],
        active_q: vec![true, false, true],
        prospective_q_prime: vec![false, true, true],
        leader: 2,
        old_era: 4,
        old_view: 0,
        new_era: 5,
        new_view: 1,
        suffix_boundary: 7,
    }
}

fn ready(b: &Boundary, promises: &Vec<bool>, acceptors: &Vec<bool>) -> bool {
    ready_cast(
        &b.nodes,
        &b.old_weights,
        &b.new_weights,
        &b.active_q,
        &b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
        promises,
        acceptors,
        COLLECTING,
        false,
        true,
        true,
        b.suffix_boundary,
        false,
    )
}

fn runtime_for(b: &Boundary, promises: Vec<bool>) -> Runtime {
    runtime(
        promises,
        b.prospective_q_prime.clone(),
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    )
}

fn cast(b: &Boundary, runtime: &mut Runtime) -> bool {
    runtime.cast(
        &b.nodes,
        &b.old_weights,
        &b.new_weights,
        &b.active_q,
        b.old_era,
        b.old_view,
        &vec![false; b.nodes.len()],
        true,
        true,
        b.suffix_boundary,
        false,
    )
}

#[test]
fn java_surface_and_arithmetic_examples() {
    let b = boundary();
    assert!(valid_surface(
        &b.nodes,
        &b.old_weights,
        &b.new_weights,
        &b.active_q,
        &b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));
    assert_eq!(primary_index(&b.new_weights, b.new_view), 2);
    assert_eq!(sum_to_checked(&b.old_weights, 3), 3);
    assert_eq!(masked_sum_to_checked(&b.old_weights, &b.active_q, 3), 2);
    assert_eq!(total(&b.old_weights), 3);
    assert_eq!(masked_total(&b.old_weights, &b.prospective_q_prime), 2);
    assert!(strict_majority(2, 3));
    assert!(!strict_majority(2, 4));
    assert!(singleton_at_leader(
        &b.active_q,
        &b.prospective_q_prime,
        b.leader,
    ));
    assert!(valid_paper_pivot(
        &b.nodes,
        &b.old_weights,
        &b.new_weights,
        &b.active_q,
        &b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));

    // The singleton prospective set is a new-era majority only: a member
    // of the crossing ballot's phase-one family. G1 accepts it.
    let singleton = vec![false, false, true];
    assert!(strict_majority(
        masked_total(&b.new_weights, &singleton),
        total(&b.new_weights),
    ));
    assert!(valid_paper_pivot(
        &b.nodes,
        &b.old_weights,
        &b.new_weights,
        &b.active_q,
        &singleton,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));
}

#[test]
fn java_evidence_examples_and_every_named_refusal() {
    let b = boundary();
    let mut promises = vec![false; 3];
    assert_eq!(
        admit_promise(
            &mut promises,
            &b.prospective_q_prime,
            b.leader,
            COLLECTING,
            b.new_era,
            b.new_view,
            KIND_PROMISE,
            1,
            b.new_era,
            b.new_view,
            true,
        ),
        ADMITTED,
    );
    assert_eq!(promises, vec![false, true, false]);
    let cases = [
        (KIND_PROMISE, 1, b.new_era, true, UNCHANGED_DUPLICATE),
        (KIND_PROMISE, 9, b.new_era, true, UNCHANGED_UNKNOWN_SENDER),
        (KIND_PROMISE, 0, b.new_era, true, UNCHANGED_NONMEMBER),
        (KIND_PROMISE, 2, b.new_era, true, UNCHANGED_LEADER),
        (KIND_PROMISE, 1, b.old_era, true, UNCHANGED_STALE_TARGET),
        (KIND_ACCEPTANCE, 0, b.new_era, true, UNCHANGED_KIND),
    ];
    for (kind, sender, era, valid, expected) in cases {
        let before = promises.clone();
        assert_eq!(
            admit_promise(
                &mut promises,
                &b.prospective_q_prime,
                b.leader,
                COLLECTING,
                b.new_era,
                b.new_view,
                kind,
                sender,
                era,
                b.new_view,
                valid,
            ),
            expected,
        );
        assert_eq!(promises, before, "refusal {expected} changed evidence");
    }
    let mut invalid_report = vec![false; 3];
    assert_eq!(
        admit_promise(
            &mut invalid_report,
            &b.prospective_q_prime,
            b.leader,
            COLLECTING,
            b.new_era,
            b.new_view,
            KIND_PROMISE,
            1,
            b.new_era,
            b.new_view,
            false,
        ),
        UNCHANGED_REPORT,
    );
    assert_eq!(invalid_report, vec![false; 3]);
    let before = promises.clone();
    assert_eq!(
        admit_promise(
            &mut promises,
            &b.prospective_q_prime,
            b.leader,
            CAST,
            b.new_era,
            b.new_view,
            KIND_PROMISE,
            0,
            b.new_era,
            b.new_view,
            true,
        ),
        UNCHANGED_STATE,
    );
    assert_eq!(promises, before);

    let members = vec![true, true, true];
    let mut acceptors = vec![false; 3];
    assert_eq!(
        admit_acceptance(
            &mut acceptors,
            &members,
            7,
            b.old_era,
            b.old_view,
            KIND_ACCEPTANCE,
            2,
            7,
            b.old_era,
            b.old_view,
            true,
        ),
        ADMITTED,
    );
    assert_eq!(acceptors, vec![false, false, true]);
    assert_eq!(promises, vec![false, true, false]);
    let acceptance_cases = [
        (KIND_ACCEPTANCE, 2, 7, b.old_era, true, UNCHANGED_DUPLICATE),
        (
            KIND_ACCEPTANCE,
            9,
            7,
            b.old_era,
            true,
            UNCHANGED_UNKNOWN_SENDER,
        ),
        (
            KIND_ACCEPTANCE,
            0,
            7,
            b.new_era,
            true,
            UNCHANGED_STALE_TARGET,
        ),
        (KIND_ACCEPTANCE, 0, 8, b.old_era, true, UNCHANGED_SLOT),
        (KIND_PROMISE, 0, 7, b.old_era, true, UNCHANGED_KIND),
        (KIND_ACCEPTANCE, 0, 7, b.old_era, false, UNCHANGED_REPORT),
    ];
    for (kind, sender, slot, era, valid, expected) in acceptance_cases {
        let before = acceptors.clone();
        assert_eq!(
            admit_acceptance(
                &mut acceptors,
                &members,
                7,
                b.old_era,
                b.old_view,
                kind,
                sender,
                slot,
                era,
                b.old_view,
                valid,
            ),
            expected,
        );
        assert_eq!(acceptors, before, "refusal {expected} changed evidence");
    }
    let nonmembers = vec![false, true, true];
    let before = acceptors.clone();
    assert_eq!(
        admit_acceptance(
            &mut acceptors,
            &nonmembers,
            7,
            b.old_era,
            b.old_view,
            KIND_ACCEPTANCE,
            0,
            7,
            b.old_era,
            b.old_view,
            true,
        ),
        UNCHANGED_NONMEMBER,
    );
    assert_eq!(acceptors, before);
}

#[test]
fn java_readiness_cast_abort_and_own_log_selection() {
    let b = boundary();
    let promises = vec![false, true, false];
    let none = vec![false; 3];
    assert!(promises_cover_prospective(
        &promises,
        &b.prospective_q_prime,
        b.leader,
    ));
    assert!(noninterference(
        &b.active_q,
        &b.prospective_q_prime,
        &promises,
        b.leader,
    ));
    assert!(ready(&b, &promises, &none));
    assert!(!ready(&b, &none, &vec![true; 3]));

    let mut early = runtime_for(&b, none.clone());
    assert!(!cast(&b, &mut early));
    assert_eq!(early.state, COLLECTING);
    assert!(!early.self_promised);

    let mut runtime = runtime_for(&b, promises);
    assert!(runtime.may_emit_old_proposal());
    assert!(cast(&b, &mut runtime));
    assert_eq!(runtime.state, CAST);
    assert!(runtime.self_promised);
    assert_eq!((runtime.current_era, runtime.current_view), (5, 1));
    assert!(phase_one_complete(
        &runtime.seen_promise,
        &runtime.prospective_q_prime,
        runtime.leader,
        runtime.self_promised,
    ));
    assert!(!runtime.may_emit_old_proposal());
    assert!(!runtime.may_accept_at_leader(b.old_era, b.old_view));
    assert!(runtime.may_accept_at_leader(b.new_era, b.new_view));
    let cast_snapshot = runtime.clone();
    assert!(!cast(&b, &mut runtime));
    assert_eq!(runtime, cast_snapshot);
    assert_eq!(
        admit_promise(
            &mut runtime.seen_promise,
            &runtime.prospective_q_prime.clone(),
            runtime.leader,
            runtime.state,
            runtime.target_era,
            runtime.target_view,
            KIND_PROMISE,
            0,
            runtime.target_era,
            runtime.target_view,
            true,
        ),
        UNCHANGED_STATE,
    );

    let slots = vec![7, 7, 8];
    let eras = vec![3, 4, 4];
    let views = vec![0, 0, 1];
    let values = vec![100, 200, 300];
    assert!(valid_suffix_reports(
        &slots,
        &eras,
        &views,
        &values,
        b.suffix_boundary,
        b.new_era,
        b.new_view,
    ));
    assert_eq!(
        greatest_report_for_slot(&slots, &eras, &views, &values, 7),
        1
    );
    assert_eq!(
        greatest_report_for_slot(&slots, &eras, &views, &values, 8),
        2
    );
    assert_eq!(
        greatest_report_for_slot(&slots, &eras, &views, &values, 9),
        -1
    );
    assert!(may_propose_at_new_ballot(
        &runtime, &slots, &eras, &views, &values, 7, b.new_era, 200,
    ));
    assert!(!may_propose_at_new_ballot(
        &runtime, &slots, &eras, &views, &values, 7, b.new_era, 100,
    ));
    assert!(may_propose_at_new_ballot(
        &runtime, &slots, &eras, &views, &values, 9, b.new_era, 999,
    ));
    assert!(!may_propose_at_new_ballot(
        &runtime, &slots, &eras, &views, &values, 7, b.old_era, 200,
    ));
    assert!(!may_propose_at_new_ballot(
        &early, &slots, &eras, &views, &values, 7, b.new_era, 200,
    ));
    let bad_eras = vec![3, 5, 4];
    let bad_views = vec![0, 1, 1];
    assert!(!valid_suffix_reports(
        &slots,
        &bad_eras,
        &bad_views,
        &values,
        b.suffix_boundary,
        b.new_era,
        b.new_view,
    ));

    let mut aborted = runtime_for(&b, vec![false, true, false]);
    aborted.abort();
    assert_eq!(aborted.state, ABORTED);
    assert!(!aborted.self_promised);
    assert!(!aborted.may_emit_old_proposal());
    assert_eq!(aborted.seen_promise, vec![false; 3]);
    assert!(!phase_one_complete(
        &aborted.seen_promise,
        &aborted.prospective_q_prime,
        aborted.leader,
        aborted.self_promised,
    ));
}

#[test]
fn java_choice_and_response_set_controls() {
    let rows = vec![vec![2, 0, 0], vec![0, 2, 0]];
    let first_only = vec![true, false, false];
    let no_promises = vec![false; 3];
    assert!(may_choose_at_slot(
        &rows,
        0,
        &first_only,
        &no_promises,
        4,
        5
    ));
    assert!(!may_choose_at_slot(
        &rows,
        1,
        &first_only,
        &no_promises,
        4,
        5
    ));
    assert!(!may_choose_at_slot(
        &vec![vec![1, 1, 1]],
        0,
        &vec![false; 3],
        &vec![true; 3],
        4,
        4,
    ));

    let tail_weights = vec![vec![1, 1, 1], vec![0, 1, 2]];
    let tail_acceptors = vec![vec![true, false, true], vec![false, true, true]];
    let prefixes = vec![vec![true, true, false], vec![true, true, true]];
    assert!(atomic_responder_prefixes(&prefixes));
    assert!(may_choose_tail(
        &tail_weights,
        &tail_acceptors,
        &prefixes,
        &vec![4, 5],
        4,
    ));
    let gapped = vec![vec![true, false, true], vec![true, true, true]];
    assert!(!contiguous_prefix(&gapped[0]));
    assert!(!may_choose_tail(
        &tail_weights,
        &tail_acceptors,
        &gapped,
        &vec![4, 5],
        4,
    ));

    let response = vec![true, false];
    assert!(response_set_preserved(
        &vec![vec![2, 0], vec![1, 0]],
        &response,
    ));
    let swap = vec![vec![2, 0], vec![0, 2]];
    assert!(strict_majority(
        masked_total(&swap[0], &response),
        total(&swap[0])
    ));
    assert_eq!(total(&swap[0]), total(&swap[1]));
    assert!(!response_set_preserved(&swap, &response));
}

fn weights(code: usize, n: usize) -> Vec<i64> {
    let mut code = code;
    (0..n)
        .map(|_| {
            let value = (code % 3) as i64;
            code /= 3;
            value
        })
        .collect()
}

fn mask(code: usize, n: usize) -> Vec<bool> {
    (0..n).map(|i| code & (1 << i) != 0).collect()
}

#[test]
fn exhaustive_primary_surface_and_selection_domains() {
    for n in 0..=3 {
        for old_code in 0..3usize.pow(n as u32) {
            let weights = weights(old_code, n);
            for view in 0..4 {
                let actual = primary_index(&weights, view);
                let positive: Vec<usize> = (0..n).filter(|&i| weights[i] > 0).collect();
                let expected = if positive.is_empty() {
                    -1
                } else {
                    positive[view as usize % positive.len()] as isize
                };
                assert_eq!(actual, expected, "weights={weights:?}, view={view}");
            }
        }
    }

    // Every surface in the two-node closed weight/mask/ballot domain agrees
    // with an independent scalar oracle: the active leg under old-era weights
    // and the prospective leg under new-era weights.
    for n in 0..=2 {
        let nodes: Vec<i64> = (0..n).map(|i| i as i64).collect();
        for old_code in 0..3usize.pow(n as u32) {
            for new_code in 0..3usize.pow(n as u32) {
                for active_code in 0..1usize << n {
                    for prospective_code in 0..1usize << n {
                        for leader in 0..=n {
                            for new_view in 0..3 {
                                for new_era in [4, 5] {
                                    let old = weights(old_code, n);
                                    let new = weights(new_code, n);
                                    let active = mask(active_code, n);
                                    let prospective = mask(prospective_code, n);
                                    let majority = |w: &Vec<i64>, q: &Vec<bool>| {
                                        2 * (0..n).map(|i| if q[i] { w[i] } else { 0 }).sum::<i64>()
                                            > w.iter().sum::<i64>()
                                    };
                                    let positive: Vec<usize> =
                                        (0..n).filter(|&i| new[i] > 0).collect();
                                    let primary_ok = leader < n
                                        && !positive.is_empty()
                                        && positive[new_view as usize % positive.len()] == leader;
                                    let expected = leader < n
                                        && majority(&old, &active)
                                        && majority(&new, &prospective)
                                        && active[leader]
                                        && prospective[leader]
                                        && (0..n)
                                            .all(|i| i == leader || !(active[i] && prospective[i]))
                                        && new_era == 5
                                        && primary_ok;
                                    let actual = valid_surface(
                                        &nodes,
                                        &old,
                                        &new,
                                        &active,
                                        &prospective,
                                        leader,
                                        4,
                                        0,
                                        new_era,
                                        new_view as i64,
                                        7,
                                    );
                                    assert_eq!(
                                        actual, expected,
                                        "n={n} old={old:?} new={new:?} active={active:?} prospective={prospective:?} leader={leader} new_era={new_era} new_view={new_view}",
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    for slot_bits in 0..4 {
        for era_bits in 0..4 {
            for view_bits in 0..4 {
                let slots = vec![6 + (slot_bits & 1), 6 + ((slot_bits >> 1) & 1)];
                let eras = vec![3 + (era_bits & 1), 3 + ((era_bits >> 1) & 1)];
                let views = vec![view_bits & 1, (view_bits >> 1) & 1];
                let values = vec![100, 200];
                let actual = greatest_report_for_slot(&slots, &eras, &views, &values, 7);
                let mut expected = -1isize;
                for i in 0..2 {
                    if slots[i] == 7
                        && (expected < 0
                            || (eras[expected as usize], views[expected as usize])
                                < (eras[i], views[i]))
                    {
                        expected = i as isize;
                    }
                }
                assert_eq!(actual, expected);
                for value in values.clone() {
                    assert_eq!(
                        report_permits_value(&slots, &eras, &views, &values, 7, value),
                        expected < 0 || values[expected as usize] == value,
                    );
                }
            }
        }
    }

    for n in 0..=5 {
        for bits in 0..1usize << n {
            let accepted = mask(bits, n);
            let expected = (0..n).all(|i| !accepted[i] || (0..i).all(|j| accepted[j]));
            assert_eq!(contiguous_prefix(&accepted), expected);
        }
    }
}

#[test]
fn exhaustive_promise_and_acceptance_transitions() {
    let prospective = vec![false, true, true];
    for state in [COLLECTING, CAST, ABORTED] {
        for kind in [0, KIND_PROMISE, KIND_ACCEPTANCE] {
            for sender in [-1, 0, 1, 2, 3] {
                for era in [4, 5] {
                    for duplicate in [false, true] {
                        for valid in [false, true] {
                            let mut seen = vec![false, duplicate, false];
                            let before = seen.clone();
                            let actual = admit_promise(
                                &mut seen,
                                &prospective,
                                2,
                                state,
                                5,
                                1,
                                kind,
                                sender,
                                era,
                                1,
                                valid,
                            );
                            let expected = if state != COLLECTING {
                                UNCHANGED_STATE
                            } else if kind != KIND_PROMISE {
                                UNCHANGED_KIND
                            } else if !(0..3).contains(&sender) {
                                UNCHANGED_UNKNOWN_SENDER
                            } else if era != 5 {
                                UNCHANGED_STALE_TARGET
                            } else if before[sender as usize] {
                                UNCHANGED_DUPLICATE
                            } else if sender == 2 {
                                UNCHANGED_LEADER
                            } else if !prospective[sender as usize] {
                                UNCHANGED_NONMEMBER
                            } else if !valid {
                                UNCHANGED_REPORT
                            } else {
                                ADMITTED
                            };
                            assert_eq!(actual, expected);
                            if expected == ADMITTED {
                                let mut changed = before.clone();
                                changed[sender as usize] = true;
                                assert_eq!(seen, changed);
                            } else {
                                assert_eq!(seen, before);
                            }
                        }
                    }
                }
            }
        }
    }

    let members = vec![false, true, true];
    for kind in [0, KIND_PROMISE, KIND_ACCEPTANCE] {
        for sender in [-1, 0, 1, 2, 3] {
            for era in [4, 5] {
                for slot in [7, 8] {
                    for duplicate in [false, true] {
                        for valid in [false, true] {
                            let mut acceptors = vec![false, duplicate, false];
                            let before = acceptors.clone();
                            let actual = admit_acceptance(
                                &mut acceptors,
                                &members,
                                7,
                                4,
                                0,
                                kind,
                                sender,
                                slot,
                                era,
                                0,
                                valid,
                            );
                            let expected = if kind != KIND_ACCEPTANCE {
                                UNCHANGED_KIND
                            } else if !(0..3).contains(&sender) {
                                UNCHANGED_UNKNOWN_SENDER
                            } else if era != 4 {
                                UNCHANGED_STALE_TARGET
                            } else if slot != 7 {
                                UNCHANGED_SLOT
                            } else if before[sender as usize] {
                                UNCHANGED_DUPLICATE
                            } else if !members[sender as usize] {
                                UNCHANGED_NONMEMBER
                            } else if !valid {
                                UNCHANGED_REPORT
                            } else {
                                ADMITTED
                            };
                            assert_eq!(actual, expected);
                            if expected == ADMITTED {
                                let mut changed = before.clone();
                                changed[sender as usize] = true;
                                assert_eq!(acceptors, changed);
                            } else {
                                assert_eq!(acceptors, before);
                            }
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn malformed_surface_and_live_readiness_guards_are_refused() {
    let b = boundary();
    assert!(!valid_surface(
        &vec![10, 10, 30],
        &b.old_weights,
        &b.new_weights,
        &b.active_q,
        &b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));
    assert!(!valid_surface(
        &b.nodes,
        &vec![1, 1],
        &b.new_weights,
        &b.active_q,
        &b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));
    assert!(!valid_surface(
        &b.nodes,
        &vec![1, 1, 3],
        &b.new_weights,
        &b.active_q,
        &b.prospective_q_prime,
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));
    assert!(!valid_surface(
        &b.nodes,
        &b.old_weights,
        &b.new_weights,
        &b.active_q,
        &vec![true, true, true],
        b.leader,
        b.old_era,
        b.old_view,
        b.new_era,
        b.new_view,
        b.suffix_boundary,
    ));

    let promises = vec![false, true, false];
    let acceptors = vec![false; 3];
    for state in [CAST, ABORTED] {
        assert!(!ready_cast(
            &b.nodes,
            &b.old_weights,
            &b.new_weights,
            &b.active_q,
            &b.prospective_q_prime,
            b.leader,
            b.old_era,
            b.old_view,
            b.new_era,
            b.new_view,
            b.suffix_boundary,
            &promises,
            &acceptors,
            state,
            false,
            true,
            true,
            b.suffix_boundary,
            false,
        ));
    }
    for (self_promised, committed, report, frontier, fence) in [
        (true, true, true, 7, false),
        (false, false, true, 7, false),
        (false, true, false, 7, false),
        (false, true, true, 6, false),
        (false, true, true, 7, true),
    ] {
        assert!(!ready_cast(
            &b.nodes,
            &b.old_weights,
            &b.new_weights,
            &b.active_q,
            &b.prospective_q_prime,
            b.leader,
            b.old_era,
            b.old_view,
            b.new_era,
            b.new_view,
            b.suffix_boundary,
            &promises,
            &acceptors,
            COLLECTING,
            self_promised,
            committed,
            report,
            frontier,
            fence,
        ));
    }
}
