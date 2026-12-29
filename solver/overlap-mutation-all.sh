#!/bin/bash
# Reproduce every expected-failure mutation, each with its own OpenJML record.
set -euo pipefail

controls=(
    'step0 unequal-array-lengths'
    'step0 duplicate-node-identity'
    'step0 non-strict-majority-at-exact-half'
    'step0 second-shared-member'
    'step0 omit-prospective-qprime-test'
    'step1 array-bound-less-than-or-equal'
    'step1 incorrect-masked-sum-index'
    'step1 prospective-quorum-under-forbidden-old-weights'
    'step2 count-duplicate-twice'
    'step2 admit-sender-outside-qprime'
    'step2 insert-leader-before-cast'
    'step2 planned-promise-as-phase-two-acceptance'
    'step2 accept-stale-target'
    'step3 broadcast-induced-activeq-admission'
    'step3 second-shared-member'
    'step3 readiness-with-required-promise-missing'
    'step3 readiness-from-acceptances-instead-of-promises'
    'step4 cast-before-ready'
    'step4 cast-twice-on-late-reply'
    'step4 retreat-target'
    'step4 old-ballot-proposal-after-cast'
    'step4 abort-claims-quorum-completion'
    'step5 select-nonmaximal-reported-value'
    'step5 empty-report-set-treated-as-bound'
    'step5 commit-from-promise-mask'
    'step5 first-era-weights-for-later-era-slot'
    'step5 commit-tail-with-gap'
    'step6 equal-total-swap'
    'step6 first-row-only-evidence'
    'step6 non-atomic-responder-prefix'
)

for control in "${controls[@]}"; do
    read -r step name <<< "$control"
    bash overlap-mutation-control.sh "$step" "$name"
done
