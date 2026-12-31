/**
 * The ring-3 batteries: one replica's choreography driven through the seam
 * driver, step by step. A leader's tick broadcasts the current view; a
 * propose goes out as sends, comes back as peer accepts, and lands as a
 * committed slot; refusals record their reason on the replica; and the
 * observation accessors agree with each other across the whole struct set.
 * No protocol logic is re-proved here: the assertions are of the host's
 * own marshalling, the codec, the ownership laws, and the state the
 * artifact actually reports (observed at `b525e1f`, probe
 * `.tmp/clobber_t8_21.txt` and `.tmp/clobber_t8_22.txt`).
 */
import { EFFECT_KIND, INPUT_KIND } from "../web/marshaller.mjs";
import { uvrWasmBytes } from "./artifact.mjs";
import {
  drainEffects,
  freeCluster,
  lastRefusalOf,
  provisionCluster,
  readJournal,
  readPrimaryOf,
  readProgressOf,
  stepInput,
} from "./driver.mjs";
import { assert, assertEqual, test } from "./harness.mjs";
/**
 * Delivers one peer message to a replica: steps it and drains the effects.
 *
 * @param {import("./driver.mjs").SeamReplica} replica
 * @param {number} from the sender's identity
 * @param {Uint8Array} message the sender's packed message bytes
 * @returns {{ code: number, effects: import("../web/marshaller.mjs").CopiedEffect[] }}
 */
function deliver(replica, from, message) {
  replica.tick += 1;
  const code = stepInput(replica, {
    kind: INPUT_KIND.PEER,
    tick: replica.tick,
    from,
    payload: message,
  });
  return { code, effects: drainEffects(replica) };
}

/**
 * The provisioned fresh state, observed at every provision: the three
 * replicas agree on the current view's primary before anything steps.
 *
 * @param {import("./driver.mjs").SeamReplica[]} cluster
 * @returns {void}
 */
function assertProvisionAgreement(cluster) {
  for (const replica of cluster) {
    assertEqual(
      readPrimaryOf(replica),
      1n,
      `all members name the first voter as the current primary (${replica.id})`,
    );
    assertEqual(
      replica.exports.uvr_replica_is_primary(replica.handle),
      0,
      "a freshly provisioned replica is not yet the serving primary",
    );
  }
}

/**
 * Registers the ring-3 batteries.
 *
 * @returns {void}
 */
export function registerSeamDriverTests() {
  test("seam.tick-startview-peer-round-trip", async () => {
  const cluster = await provisionCluster(await uvrWasmBytes());
  try {
    assertProvisionAgreement(cluster);
    const leader = cluster[0];
    assertEqual(
      stepInput(leader, { kind: INPUT_KIND.TICK, tick: 10 }),
      0,
      "the leader's tick steps cleanly",
    );
    const effects = drainEffects(leader);
    assertEqual(effects.length, 2, "the tick broadcasts to the other two members");
    for (const effect of effects) {
      assertEqual(effect.kind, EFFECT_KIND.SEND, "a tick's effects are sends");
      assertEqual(
        effect.message.length,
        29,
        "the start-of-view message's packed length, as observed",
      );
    }
    const targets = effects.map((effect) => Number(effect.to)).sort((left, right) => left - right);
    assertEqual(targets.join(","), "2,3", "the sends name the other members");
    for (const effect of effects) {
      const follower = /** @type {import("./driver.mjs").SeamReplica} */ (
        cluster.find((entry) => entry.id === Number(effect.to))
      );
      const round = deliver(follower, leader.id, effect.message);
      assertEqual(round.code, 0, "the peer message steps cleanly");
      assertEqual(round.effects.length, 0, "a start-of-view message alone answers nothing");
      assertEqual(lastRefusalOf(follower), null, "no refusal was recorded");
    }
  } finally {
    freeCluster(cluster);
  }
});

test("seam.propose-consensus-advances-frontier", async () => {
  const cluster = await provisionCluster(await uvrWasmBytes());
  try {
    const leader = cluster[0];
    const committedBefore = cluster.map((replica) => readProgressOf(replica).committed);
    const acceptedBefore = cluster.map((replica) => readProgressOf(replica).accepted);
    const journalBefore = readJournal(leader).length;
    assertEqual(
      stepInput(leader, { kind: INPUT_KIND.TICK, tick: 10 }),
      0,
      "the leader's first tick makes it the serving primary",
    );
    for (const effect of drainEffects(leader)) {
      const follower = /** @type {import("./driver.mjs").SeamReplica} */ (
        cluster.find((entry) => entry.id === Number(effect.to))
      );
      deliver(follower, leader.id, effect.message);
    }
    const encoder = new TextEncoder();
    const code = stepInput(leader, {
      kind: INPUT_KIND.PROPOSE,
      tick: 20,
      msb: 7,
      lsb: 9,
      payload: encoder.encode("hello, cluster"),
    });
    assertEqual(code, 0, "the propose steps cleanly");
    // The accepts go out. Observed choreography (probe _27): the first
    // acceptance's step on the leader carries the landing apply (to=0) and
    // re-broadcasts, heartbeats round to the peers until the exchange goes
    // quiet. Bounded here as a guard, not a protocol claim.
    const sends = drainEffects(leader).filter((effect) => effect.kind === EFFECT_KIND.SEND);
    assertEqual(sends.length, 2, "the propose is sent to both peers");
    /** @type {number} */
    let acceptances = 0;
    /** @type {number} */
    let applies = 0;
    for (const send of sends) {
      const follower = /** @type {import("./driver.mjs").SeamReplica} */ (
        cluster.find((entry) => entry.id === Number(send.to))
      );
      const round = deliver(follower, leader.id, send.message);
      assertEqual(round.code, 0, "the accept steps cleanly on the peer");
      for (const effect of round.effects) {
        if (effect.kind !== EFFECT_KIND.SEND) {
          continue;
        }
        acceptances += 1;
        const target = /** @type {import("./driver.mjs").SeamReplica} */ (
          cluster.find((entry) => entry.id === Number(effect.to))
        );
        if (target.id === leader.id) {
          const back = deliver(leader, follower.id, effect.message);
          assertEqual(back.code, 0, "the acceptance steps cleanly on the leader");
          for (const landed of back.effects) {
            if (landed.kind === EFFECT_KIND.APPLY) {
              applies += 1;
            }
          }
        } else {
          deliver(target, follower.id, effect.message);
        }
      }
    }
    assertEqual(acceptances, 2, "both peers accepted");
    for (let round = 0; round < 8; round += 1) {
      const effects = drainEffects(leader);
      if (effects.length === 0) {
        break;
      }
      for (const effect of effects) {
        if (effect.kind === EFFECT_KIND.APPLY) {
          applies += 1;
          continue;
        }
        if (effect.kind !== EFFECT_KIND.SEND) {
          continue;
        }
        const target = cluster.find((entry) => entry.id === Number(effect.to));
        if (target === undefined) {
          continue;
        }
        const answer = deliver(target, leader.id, effect.message);
        for (const reply of answer.effects) {
          if (reply.kind === EFFECT_KIND.APPLY) {
            applies += 1;
          } else if (reply.kind === EFFECT_KIND.SEND) {
            const onward = cluster.find((entry) => entry.id === Number(reply.to));
            if (onward !== undefined && onward.id !== leader.id) {
              deliver(onward, target.id, reply.message);
            }
          }
        }
      }
    }
    assertEqual(applies, 1, "the proposal lands exactly one commit (observed with the first acceptance)");
    const committedAfter = cluster.map((replica) => readProgressOf(replica).committed);
    const acceptedAfter = cluster.map((replica) => readProgressOf(replica).accepted);
    assertEqual(
      Number(committedAfter[0] - committedBefore[0]),
      1,
      "the leader's committed frontier advanced by one slot",
    );
    for (let index = 1; index < cluster.length; index += 1) {
      assertEqual(
        Number(acceptedAfter[index] - acceptedBefore[index]),
        1,
        `the peer accepted the proposed slot (${cluster[index].id})`,
      );
    }
    const journalAfter = readJournal(leader).length;
    assert(journalAfter > journalBefore, `the journal grew with the commit (${journalBefore} -> ${journalAfter} bytes)`);
    assertEqual(lastRefusalOf(leader), null, "no refusal was recorded");
  } finally {
    freeCluster(cluster);
  }
});

test("seam.refusal-accessor-round", async () => {
  const cluster = await provisionCluster(await uvrWasmBytes());
  try {
    const follower = cluster[1];
    const reason = lastRefusalOf(follower);
    assertEqual(reason, null, "a fresh replica has recorded no refusal");
    const garbage = new TextEncoder().encode("\u0001garbage-not-a-message");
    assertEqual(
      stepInput(follower, { kind: INPUT_KIND.PEER, tick: 1, from: 1, payload: garbage }),
      2,
      "a malformed peer message is refused",
    );
    const recorded = /** @type {string} */ (lastRefusalOf(follower));
    assert(
      recorded.includes("the peer payload did not decode"),
      `the refusal names the decode failure: ${recorded}`,
    );
    // The string free is NULL-safe by law; a fresh reason arrives as its own
    // allocation each read, which the driver releases exactly once.
    follower.exports.uvr_string_free(0);
    assertEqual(
      stepInput(follower, { kind: INPUT_KIND.TICK, tick: 2 }),
      0,
      "the follow-up tick steps",
    );
    assertEqual(lastRefusalOf(follower), null, "a successful step clears the reason");
  } finally {
    freeCluster(cluster);
  }
});

test("seam.progress-ballot-agrees-with-progress-struct", async () => {
  const cluster = await provisionCluster(await uvrWasmBytes());
  try {
    assertProvisionAgreement(cluster);
    const leader = cluster[0];
    const wordBefore = leader.exports.uvr_replica_ballot(leader.handle);
    for (const replica of cluster) {
      const progress = readProgressOf(replica);
      assert(
        progress.accepted >= 1n,
        `the provisioned journal is non-empty (${replica.id})`,
      );
      assert(progress.committed <= progress.accepted, "nothing is committed beyond what is accepted");
      assertEqual(
        (BigInt(progress.era) << 32n) | BigInt(progress.view),
        BigInt(wordBefore),
        `the struct's era and view compose the reported ballot word (${replica.id})`,
      );
    }
    assertEqual(
      stepInput(leader, { kind: INPUT_KIND.TICK, tick: 10 }),
      0,
      "the leader's tick steps cleanly",
    );
    drainEffects(leader);
    assertEqual(
      leader.exports.uvr_replica_ballot(leader.handle),
      wordBefore,
      "a benign in-view run does not move the ballot word",
    );
    assertEqual(
      leader.exports.uvr_replica_is_primary(leader.handle),
      1,
      "the leader is the serving primary after its tick",
    );
    assertEqual(
      cluster.filter((replica) => replica.exports.uvr_replica_is_primary(replica.handle) === 1).length,
      1,
      "exactly one replica is the primary",
    );
  } finally {
    freeCluster(cluster);
  }
});

test("seam.journal-length-prefixed-copy", async () => {
  const cluster = await provisionCluster(await uvrWasmBytes());
  try {
    const leader = cluster[0];
    const journal = readJournal(leader);
    assert(journal.length > 0, "the provisioned journal is not empty");
    const prefix = new DataView(journal.buffer).getUint32(0, false);
    assert(prefix >= 4, `the first entry's big-endian length prefix is plausible (${prefix})`);
    assert(4 + Number(prefix) <= journal.length, "the prefix stays inside the buffer");
    // The returned bytes are a copy: mutating them leaves the seam's view
    // untouched.
    const before = journal[0];
    journal[0] = 0xff;
    const reread = readJournal(leader);
    assertEqual(reread[0], before, "a re-read journal is independent of the copied array");
  } finally {
    freeCluster(cluster);
  }
  });
}
