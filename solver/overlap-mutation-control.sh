#!/bin/bash
# Generate one deliberate source mutation and preserve its own counterexample record.
set -u
set -o pipefail

if [ "$#" -ne 2 ]; then
    echo 'usage: overlap-mutation-control.sh STEP CONTROL' >&2
    exit 2
fi

step=$1
control=$2
root=..
work="$root/.tmp/overlap-mutation/$step-$control"
record="runs/overlap-mutation-$step-$control.log"
mkdir -p "$work"

python3 - "$control" "UvrOverlap.java" "$work/UvrOverlap.java" <<'PY'
from pathlib import Path
import sys

control, source, destination = sys.argv[1:]
text = Path(source).read_text()

def replace(old, new):
    global text
    count = text.count(old)
    if count != 1:
        raise SystemExit(f'control {control}: expected one match, found {count}: {old!r}')
    text = text.replace(old, new)

if control == 'unequal-array-lengths':
    replace('            && nodes.length == newWeights.length\n',
            '            && newWeights.length >= 0\n')
elif control == 'duplicate-node-identity':
    replace('                if (nodes[i] == nodes[j]) {',
            '                if (false && nodes[i] == nodes[j]) {')
elif control == 'non-strict-majority-at-exact-half':
    replace('            && 2 * maskedSumTo(oldWeights, activeQ, nodes.length)\n                > sumTo(oldWeights, nodes.length)',
            '            && 2 * maskedSumTo(oldWeights, activeQ, nodes.length)\n                >= sumTo(oldWeights, nodes.length)')
elif control == 'second-shared-member':
    replace('            if (i != leader && activeQ[i] && prospectiveQPrime[i]) {',
            '            if (false && i != leader && activeQ[i] && prospectiveQPrime[i]) {')
elif control == 'omit-prospective-qprime-test':
    replace('            && 2 * maskedSumTo(newWeights, prospectiveQPrime, nodes.length)\n                > sumTo(newWeights, nodes.length)',
            '            && maskedSumTo(newWeights, prospectiveQPrime, nodes.length) >= 0')
elif control == 'array-bound-less-than-or-equal':
    replace('        while (i < weights.length) {\n            sum += weights[i];\n            i++;\n        }\n        return sum;\n    }\n\n    /// The voting mass of one fixed identity set.',
            '        while (i <= weights.length) {\n            sum += weights[i];\n            i++;\n        }\n        return sum;\n    }\n\n    /// The voting mass of one fixed identity set.')
elif control == 'incorrect-masked-sum-index':
    replace('            if (selected[i]) {\n                sum += weights[i];\n            }',
            '            if (selected[i]) {\n                sum += weights[i - 1];\n            }')
elif control == 'prospective-quorum-under-forbidden-old-weights':
    replace('            && strictMajority(maskedTotal(newWeights, prospectiveQPrime), newTotal)',
            '            && strictMajority(maskedTotal(oldWeights, prospectiveQPrime), oldTotal)')
elif control == 'count-duplicate-twice':
    replace('        if (seenPromise[sender]) {',
            '        if (false && seenPromise[sender]) {')
elif control == 'admit-sender-outside-qprime':
    replace('        if (!prospectiveQPrime[sender]) {',
            '        if (false && !prospectiveQPrime[sender]) {')
elif control == 'insert-leader-before-cast':
    replace('        if (sender == leader) {',
            '        if (false && sender == leader) {')
elif control == 'planned-promise-as-phase-two-acceptance':
    replace('        if (kind != KIND_ACCEPTANCE) {',
            '        if (false && kind != KIND_ACCEPTANCE) {')
elif control == 'accept-stale-target':
    replace('        if (messageEra != targetEra || messageView != targetView) {',
            '        if (false && (messageEra != targetEra || messageView != targetView)) {')
elif control == 'broadcast-induced-activeq-admission':
    replace('        if (!prospectiveQPrime[sender]) {',
            '        if (false && !prospectiveQPrime[sender]) {')
elif control == 'readiness-with-required-promise-missing':
    replace('            if (prospectiveQPrime[i] && i != leader && !seenPromise[i]) {',
            '            if (false && prospectiveQPrime[i] && i != leader && !seenPromise[i]) {')
elif control == 'readiness-from-acceptances-instead-of-promises':
    replace('            && promisesCoverProspective(seenPromise, prospectiveQPrime, leader);',
            '            && promisesCoverProspective(phaseTwoAcceptors, prospectiveQPrime, leader);')
elif control == 'cast-before-ready':
    replace('            if (!readyCast(nodes, oldWeights, newWeights,',
            '            if (false && !readyCast(nodes, oldWeights, newWeights,')
elif control == 'cast-twice-on-late-reply':
    replace('        if (state != COLLECTING) {',
            '        if (false && state != COLLECTING) {')
elif control == 'retreat-target':
    replace('            currentEra = targetEra;',
            '            currentEra = targetEra - 1;')
elif control == 'old-ballot-proposal-after-cast':
    replace('            return state == COLLECTING && oldProposalOpen;',
            '            return oldProposalOpen || state == CAST;')
elif control == 'abort-claims-quorum-completion':
    replace('            selfPromised = false;\n            oldProposalOpen = false;\n            state = ABORTED;',
            '            selfPromised = true;\n            oldProposalOpen = false;\n            state = ABORTED;')
elif control == 'select-nonmaximal-reported-value':
    replace('            if (slots[i] == slot && (best < 0\n                    || ballotEras[best] < ballotEras[i]\n                    || ballotEras[best] == ballotEras[i] && ballotViews[best] < ballotViews[i])) {',
            '            if (slots[i] == slot) {')
elif control == 'empty-report-set-treated-as-bound':
    replace('        return greatest < 0 || value == values[greatest];',
            '        return greatest >= 0 && value == values[greatest];')
elif control == 'commit-from-promise-mask':
    replace('            && strictMajority(maskedTotal(configurationRows[eraRow], acceptors),\n                total(configurationRows[eraRow]));',
            '            && strictMajority(maskedTotal(configurationRows[eraRow], seenPromise),\n                total(configurationRows[eraRow]));')
elif control == 'first-era-weights-for-later-era-slot':
    replace('            && strictMajority(maskedTotal(configurationRows[eraRow], acceptors),\n                total(configurationRows[eraRow]));',
            '            && strictMajority(maskedTotal(configurationRows[0], acceptors),\n                total(configurationRows[0]));')
elif control == 'commit-tail-with-gap':
    replace('        if (!atomicResponderPrefixes(responderPrefixes)) {',
            '        if (false && !atomicResponderPrefixes(responderPrefixes)) {')
elif control == 'equal-total-swap':
    replace('            if (!strictMajority(maskedTotal(configurationRows[i], responseSet),\n                    total(configurationRows[i]))) {',
            '            if (total(configurationRows[i]) != total(configurationRows[0])\n                    || i == 0 && !strictMajority(maskedTotal(configurationRows[i], responseSet),\n                        total(configurationRows[i]))) {')
elif control == 'first-row-only-evidence':
    replace('        while (i < configurationRows.length) {',
            '        while (i < configurationRows.length && i < 1) {')
elif control == 'non-atomic-responder-prefix':
    replace('        if (!atomicResponderPrefixes(responderPrefixes)) {',
            '        if (false && !atomicResponderPrefixes(responderPrefixes)) {')
else:
    raise SystemExit(f'unknown control: {control}')

Path(destination).write_text(text)
PY
if [ "$?" -ne 0 ]; then
    exit 2
fi

command="/Users/Shared/openjml/openjml --esc --counterexample --prover=z3 $work/UvrOverlap.java"
{
    printf '$ /usr/bin/time -p env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH %s\n' "$command"
    /usr/bin/time -p env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH /Users/Shared/openjml/openjml \
        --esc --counterexample --prover=z3 "$work/UvrOverlap.java"
    status=$?
    printf 'openjml_exit=%s\n' "$status"
    exit "$status"
} 2>&1 | tee "$record"
status=${PIPESTATUS[0]}
if [ "$status" -eq 0 ]; then
    printf 'surviving mutation: %s/%s\n' "$step" "$control" | tee -a "$record"
    exit 1
fi
printf 'mutation caught: %s/%s (OpenJML exit %s)\n' "$step" "$control" "$status" | tee -a "$record"
exit 0
